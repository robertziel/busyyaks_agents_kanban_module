# frozen_string_literal: true

require "json"
require_relative "errors"
require_relative "store"
require_relative "attachments"
require_relative "rev"
require_relative "backlog_md"
require_relative "launch"
require_relative "team"

module AgentsKanban
  # The OPERATOR's JSON API, framework-neutral: every method takes already-parsed input (a string-keyed Hash body, ids
  # as strings or integers, `by` = the signed-in person) and returns [status, body] — never raises for a client's
  # mistake. A Hanami action or a Rails controller is then one line: parse → call → render. The web user is the
  # operator (no agent restrictions; a comment on an ask-gate card is the answer).
  #
  # Statuses: 200/201 ok, 404 unknown project / card / comment / checklist / item / label / attachment, 422 invalid or
  # refused (the engine's reason), 413 an attachment over the cap, 503 the delivery port unreachable (dialog answers).
  #
  # Ports: store, attachments, markdown (for the preview), projects (->(slug) { project | nil }; a project is a Hash with
  # :slug, :path, :remote — the host's board rows), backlog (->(project, board) { BacklogMd.read | nil } or nil),
  # card_extras (->(card, body) { Hash } merged into every single-card
  # answer — busyyaks adds links, pings, live sessions), board_extras (->(project) { Hash } merged into the board answer —
  # assignee suggestions, sessions), press (->(session:, socket:,
  # hash:, key:) presses a session-dialog key; raises Delivery::Unavailable / Refused), sessions (-> live tmux session
  # names; raises Delivery::*), launcher (the host's LAUNCH port: `name(project:)` → a free tmux session name and
  # `start(session:, project:, type:, launcher:, argv:, prompt_template:, vars:)` → the host's result Hash; raises
  # Delivery::Unavailable / Refused), grace (seconds a registered session counts as running before it is live).
  class Api
    # A session board (HostConfig#session_boards) is its session's own: the operator READS it (session_boards, card,
    # board) and writes nothing on it — every mutation that reaches one of its records is 422. {method => how its
    # first argument names the card}. A create / label create by slug never reaches one: the projects port knows no
    # session slug (404).
    SESSION_READ_ONLY = {
      update: :card, move: :card, assign: :card, archive: :card, split: :card, owner: :card, approve: :card,
      dialog_answer: :card, comment: :card, pr_unassign: :card, checklist_create: :card, attach: :card,
      comment_update: :comment, comment_delete: :comment,
      checklist_update: :checklist, checklist_delete: :checklist, item_create: :checklist,
      item_update: :item, item_delete: :item, item_convert: :item,
      attachment_delete: :attachment, label_update: :label, label_delete: :label,
    }.freeze

    # Prepended: runs before each SESSION_READ_ONLY method.
    module SessionReadOnly
      SESSION_READ_ONLY.each_key do |name|
        define_method(name) do |id, *rest, **kw, &blk|
          slug = session_slug_of(SESSION_READ_ONLY.fetch(name), id)
          next super(id, *rest, **kw, &blk) unless slug

          [422, { error: "#{slug} is session #{@store.session_of(slug)}'s own board — read-only for the operator" }]
        end
      end
    end

    MAX_PREVIEW = 200_000
    CARD_FIELDS = %w[title description labels assignee priority due due_done cover parent metadata].freeze

    def initialize(store:, attachments:, markdown:, projects:,
                   card_extras: ->(_c, _b) { {} }, board_extras: ->(_p) { {} }, backlog: nil, press: nil,
                   sessions: nil, launcher: nil, grace: 60)
      @store = store
      @config = store.config
      @attachments = attachments
      @markdown = markdown
      @projects = projects
      @card_extras = card_extras
      @board_extras = board_extras
      @backlog = backlog
      @press = press
      @sessions = sessions
      @launcher = launcher
      @grace = grace
    end

    attr_reader :store, :config

    # The session board slug a record belongs to (kind: :card | :comment | :checklist | :item | :attachment | :label),
    # nil for a project's record or an unknown id (the method answers its own 404).
    def session_slug_of(kind, id)
      return nil unless @store.session_boards?

      slug = if kind == :label
               @store.labels_t.where(id: Integer(id.to_s, exception: false) || -1).get(:project_slug)
             else
               cid = case kind
                     when :card then id
                     when :comment then @store.comment_card_id(id)
                     when :checklist then @store.checklist_card_id(id)
                     when :item then @store.item_card_id(id)
                     when :attachment then @attachments.card_id_of(id)
                     end
               i = Integer(cid.to_s, exception: false)
               i && @store.card_slugs([i])[i]
             end
      slug && @store.session_slug?(slug) ? slug : nil
    end

    # ── reading ───────────────────────────────────────────────────────────────────────────────────

    # Every board with live cards (or a Backlog.md dir): {columns, columns_order, waiting_columns (the TEMPLATE board's),
    # waiting, held, external, boards: [{project, columns, columns_order, waiting_columns, counts, total, waiting (the
    # waiting columns' cards + the needs_operator cards elsewhere; never a held or an only-blocked_external one), held,
    # external, flagged, backlog_md}]} — each board carries its own columns (a project's board may differ from the
    # template's).
    def boards(projects)
      refusing do
        with_cards = @store.cards
                           .where(archived_at: nil, project_slug: projects.map { |p| p[:slug] })
                           .distinct
                           .select_map(:project_slug)
        shown = projects.select { |p| with_cards.include?(p[:slug]) || (@backlog ? BacklogMd.present?(p[:path]) : false) }
        boards = @store.boards_for(shown.map { |p| p[:slug] } + [Board::TEMPLATE]) # one batch read, the template with it
        counts = @store.counts(slugs: shown.map { |p| p[:slug] }, boards: boards)
        flagged = @store.flagged_counts(shown.map { |p| p[:slug] }, boards: boards)
        waits = @store.waiting_counts(shown.map { |p| p[:slug] }, boards: boards)
        rows = shown.map do |p|
          bm = @backlog ? BacklogMd.present?(p[:path]) : false
          b = boards[p[:slug]]
          c = counts[p[:slug]] || b.keys.to_h { |k| [k, 0] }
          { project: p[:slug], columns: columns_json(b), columns_order: b.keys, waiting_columns: b.waiting,
            counts: c, total: c.values.sum, waiting: waits.waiting[p[:slug]], held: waits.held[p[:slug]],
            external: waits.external[p[:slug]], approved: waits.approved[p[:slug]], flagged: flagged[p[:slug]] || 0,
            workerless: waits.workerless[p[:slug]], acknowledged: waits.acknowledged[p[:slug]],
            backlog_md: bm, }
        end
        tpl = boards[Board::TEMPLATE]
        [200, { columns: columns_json(tpl), columns_order: tpl.keys, waiting_columns: tpl.waiting,
                waiting: rows.sum { |b| b[:waiting] }, held: rows.sum { |b| b[:held] },
                external: rows.sum { |b| b[:external] }, approved: rows.sum { |b| b[:approved] },
                workerless: rows.sum { |b| b[:workerless] }, acknowledged: rows.sum { |b| b[:acknowledged] },
                boards: rows.sort_by { |b| [-b[:total], b[:project]] }, },]
      end
    end

    # The cards waiting for the operator — cards flagged needs_operator (a question) in any column and the cards in
    # each board's WAITING columns (a gate: a handoff to check) — on every board the host lists, live cards only:
    # {waiting_columns (the template's), total, projects: [{slug, count, waiting_columns, cards: [{id, title, column,
    # column_label, since, needs_operator, blocked, question_first_line, blocked_first_line, handoff_first_line}]}]} —
    # projects with a question first, then most-waiting, cards longest waiting first. Aside, never in total: `held` (gate
    # cards waiting for CI), `external` (cards only blocked_external: waiting for the world) and `approved` (gate cards
    # the operator approved that their agent carries on: `carried_on` {next_column, next_label, final}),
    # [{slug, count, cards}]. Every card carries approved, approved_by, owner_session and carried_on (null when not
    # carried on).
    # since = when the flag was set, else when the card entered the column; nil when the log does not say. No clock
    # in the body: the rev changes only when the content does.
    def waiting(projects)
      refusing do
        slugs = projects.map { |p| p[:slug] }
        w = @store.waiting_cards(slugs)
        by_slug = w.by_slug
        boards = w.boards
        groups = by_slug.map do |slug, cs|
          b = boards[slug]
          { slug: slug, count: cs.size, waiting_columns: b.waiting, cards: cs.map { |c| waiting_card(c, b) } }
        end
        sorted = groups.sort_by do |g|
          asks = g[:cards].any? { |c| c[:needs_operator] }
          [asks ? 0 : 1, -g[:count], g[:slug]]
        end
        aside = lambda do |by|
          by.map { |slug, cs| { slug: slug, count: cs.size, cards: cs.map { |c| waiting_card(c, boards[slug]) } } }
            .sort_by { |g| [-g[:count], g[:slug]] }
        end
        [200, { waiting_columns: boards[Board::TEMPLATE].waiting, total: by_slug.values.sum(&:size), projects: sorted,
                held: aside.call(w.held), external: aside.call(w.external), approved: aside.call(w.approved),
                # card 612: the cards waiting for a worker — the lead's to hand out, never counted as needs-you
                workerless: aside.call(w.workerless),
                # card 907: gate cards the operator acknowledged (Store#acknowledge) — kept in their column, never in total
                acknowledged: aside.call(w.acknowledged),
                launch_failures: @store.launch_failures(slugs),
                lead_ends: @store.lead_ends(slugs), },]
      end
    end

    def waiting_rev(projects) = [200, { rev: Rev.of(waiting(projects)[1]) }]

    # The board JSON the React Board renders: columns + cards + the board's shape and rules (`board`) + the host config
    # (`config`) + whatever the host adds (board_extras). A stored board the host no longer fits → 422 with the reason
    # (the client offers the reset).
    # on_hold: true → the board's ON HOLD view (Store#hold): the same columns holding the cards on hold instead.
    def board(slug, column: nil, archived: false, on_hold: false)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        b = @store.board_of(p[:slug])
        body = board_json(p, column: column, archived: archived, board: b, on_hold: on_hold)
        flagged = @store.flagged_counts([p[:slug]], boards: { p[:slug] => b })[p[:slug]] || 0
        # the same counts as Api#boards (Store#waiting_counts: one definition of waiting / held / external)
        w = @store.waiting_counts([p[:slug]], boards: { p[:slug] => b })
        [200, body.merge(columns_order: b.keys, waiting_columns: b.waiting, listened_columns: b.listened,
                         waiting: w.waiting[p[:slug]], held: w.held[p[:slug]], external: w.external[p[:slug]],
                         approved: w.approved[p[:slug]], flagged: flagged, workerless: w.workerless[p[:slug]],
                         acknowledged: w.acknowledged[p[:slug]],
                         # the progress watch: N min, what counts as progress here (null = off)
                         progress_watch: @store.progress_watch_json,
                         priorities: @config.priorities, label_colors: @config.label_colors,
                         lead: lead_json(p[:slug]),
                         **@board_extras.call(p)),]
      end
    end

    def board_rev(slug, archived: false, on_hold: false)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        [200, { rev: Rev.of(board_json(p, archived: archived, board: @store.board_of(p[:slug]), on_hold: on_hold)) }]
      end
    end

    def card(id)
      c = card!(id) or return not_found("no card #{id}")
      [200, card_body(c)]
    end

    def card_rev(id)
      c = card!(id) or return not_found("no card #{id}")
      [200, { rev: Rev.of(card_body(c)) }]
    end

    # {card (+ attachments), activity, pings} + the host's extras. The single-card shape every mutation answers with.
    def card_body(c)
      body = @store.card_body(c)
      body[:card] = body[:card].merge(attachments: @attachments.list_json(c[:id]))
      body[:chain] = @store.chain(c)
      body[:pings] = @store.pings(c[:id], 5).map { |p| @store.ping_json(p) }
      body.merge(@card_extras.call(c, body))
    end

    # ── cards ─────────────────────────────────────────────────────────────────────────────────────

    def create(slug, b, by:)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        raise Invalid, "column is required" unless b.key?("column")

        id = @store.create(slug: p[:slug], title: b["title"], column: b["column"], by: by,
                           notes: b["description"].to_s, labels: b["labels"] || [],
                           assignee: b["assignee"], priority: b["priority"], due: b["due"], parent: b["parent"],
                           metadata: b["metadata"])
        [201, card_body(@store.card(id))]
      end
    end

    def update(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        only!(b, CARD_FIELDS)
        attrs = b.slice(*(CARD_FIELDS - ["description"]))
        attrs["notes"] = b["description"] if b.key?("description")
        [200, card_body(@store.update(c[:id], attrs, by: by))]
      end
    end

    # → {card, counts, delivered} (delivered: who the move pings, or why nobody; null when the column did not change)
    def move(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        moved = @store.move(c[:id], column: b["column"], transition: b["transition"], position: b["position"], by: by,
                                    when_green: when_green!(b))
        delivered = moved[:column] == c[:column] ? nil : @store.delivery(c, by)
        counts = @store.counts(moved[:project_slug])[moved[:project_slug]]
        [200, { card: @store.card_json(moved, description: true), counts: counts, delivered: delivered }]
      end
    end

    def assign(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        raise Invalid, "assignee is required (empty string or null unassigns)" unless b.key?("assignee")

        [200, card_body(@store.update(c[:id], { assignee: b["assignee"] }, by: by))]
      end
    end

    def archive(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        [200, card_body(@store.archive(c[:id], archived: flag!(b, "archived"), by: by))]
      end
    end

    # {branch} → the card split into a sub-board of its own (Store#split!): {project (the sub-board's slug), state:
    # created | reopened | split, branch, card}. The operator splits a card in any column that is not terminal.
    def split(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        only!(b, ["branch"])
        out = @store.split!(c[:id], by: by, branch: b["branch"])
        [200, { project: out[:slug], state: out[:state], branch: out[:branch], card: card_body(@store.card(c[:id]))[:card] }]
      end
    end

    # {on_hold: true|false, also?: [card ids]} → the card put on hold / released, with the cards of its chain the operator
    # confirmed (Store#hold, one transaction) → the card body. Strict: an unknown field, a non-boolean, an `also` that is
    # not a list of integers is 422.
    def hold(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        only!(b, %w[on_hold also])
        also = b.fetch("also", [])
        raise Invalid, "also must be a list of card ids" unless also.is_a?(Array) && also.all?(Integer)

        [200, card_body(@store.hold(c[:id], on_hold: flag!(b, "on_hold"), by: by, also: also))]
      end
    end

    # {acknowledged: true|false} → the card's gate wait acknowledged / the acknowledgement undone (Store#acknowledge, card 907)
    # → the card body. Strict like hold: an unknown field or a non-boolean is 422.
    def acknowledge(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        only!(b, ["acknowledged"])
        [200, card_body(@store.acknowledge(c[:id], acknowledged: flag!(b, "acknowledged"), by: by))]
      end
    end

    def owner(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        @store.set_owner(c[:id], session: b["session"].to_s, socket: (b["socket"] || "default").to_s, by: by)
        [200, card_body(@store.card(c[:id]))]
      end
    end

    # when_green: true | false | absent — "approve once CI is green" (Store#approve); anything else is 422.
    def when_green!(b)
      v = b["when_green"]
      raise Invalid, "when_green must be true or false (got #{v.inspect})" unless [nil, true, false].include?(v)

      v == true
    end

    # The operator approves (approved: true, the default) or withdraws (false). force: true = the Force button: approve
    # without the green-CI gate (Store#approve); only with approved true.
    def approve(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        on = b["approved"].nil? || b["approved"] == true || b["approved"].to_s == "true"
        force = b["force"]
        raise Invalid, "force must be true or false (got #{force.inspect})" unless [nil, true, false].include?(force)
        raise Invalid, "force: true approves; it cannot withdraw (approved: false)" if force && !on

        green = when_green!(b)
        raise Invalid, "when_green: true approves; it cannot withdraw (approved: false)" if green && !on
        raise Invalid, "when_green: true waits for CI and force: true skips it — choose one" if green && force

        on ? @store.approve(c[:id], by: by, force: force == true, when_green: green) : @store.unapprove(c[:id], by: by)
        [200, card_body(@store.card(c[:id]))]
      end
    end

    # The operator presses a session-dialog key through the host's `press` port. 422 changed / vanished / bad key
    # (nothing typed, nothing recorded), 503 the port unreachable.
    def dialog_answer(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      raise ArgumentError, "Api needs a press: port to answer dialogs" unless @press

      refusing do
        only!(b, %w[key])
        press = lambda do |**kw|
          @press.call(**kw)
        rescue Delivery::Refused => e
          raise Invalid, e.message
        end
        @store.answer_dialog(c[:id], key: b["key"], by: by, press: press)
        [200, card_body(@store.card(c[:id]))]
      end
    rescue Delivery::Unavailable => e
      [503, { error: e.message }]
    end

    # ── launches: the agent types, who runs now against the cap, and starting one ─────────────────

    # {types: [{key, label, launchers: [{key, label, kind, model}], model, takes (column types), max, max_per_project,
    #  running}],
    #  concurrency, sessions_error}
    # — the Launch bar's data. The sessions port down: concurrency null + sessions_error (the bar says so; nothing is
    # launched then, since the cap cannot be checked).
    def launches(slug = nil)
      raise ArgumentError, "Api needs a sessions: port to list launches" unless @sessions

      live, err = live_sessions
      conc = live && @store.concurrency(live, grace: @grace)
      types = @config.agent_types.map do |t|
        launchers = t.launchers.map do |k|
          l = @config.launcher(k)
          { key: l.key, label: l.label, kind: l.kind, model: t.model_for(k) }
        end
        here = conc && slug ? conc[:sessions].select { |x| x[:type] == t.key && x[:project] == slug } : nil
        lead = live && slug && t.under ? @store.running_lead(t.under, slug, live: live, grace: @grace) : nil
        # a type under a lead: the running lead it would run under (its launcher is the only one), or nil = no lead
        # runs and the bar greys the type ("launch the lead first") — the server refuses it either way
        follows = lead && { type: lead[:type_key], session: lead[:session], launcher: lead[:launcher_key] }
        { key: t.key, label: t.label, launchers: launchers, model: t.model,
          takes: t.takes, max: t.max, max_per_project: t.max_per_project, prompt: !t.prompt.nil?,
          running: conc && conc[:types][t.key][:running], running_here: here&.size,
          sessions_here: here&.map { |x| x[:session] },
          under: t.under, follows: follows, launchable: t.launchable, launch_label: t.launch_label, }
      end
      [200, { types: types, concurrency: conc, sessions_error: err }]
    end

    # POST {type, launcher?}: a type with launchable: false → 422 (only its lead's kanban_spawn starts one).
    # Team#start — the caps on a fresh live list (422 with who runs); a type under a lead only
    # while the board's lead runs (422 "launch the lead first"), on the lead's launcher; registered (adopting the
    # project's ownerless cards of the type's `takes` columns) before the host starts it; a start that fails ends the
    # registration and releases what it adopted. 201 {session, type, launcher, agent, lead, adopted, result (the
    # host's), concurrency, sessions_error} — never a lead key; concurrency is nil and sessions_error says why when the
    # live list cannot be read after the start · 422 refused · 503 the launcher / sessions port unreachable before it.
    def launch(slug, b, by:)
      raise ArgumentError, "Api needs sessions: and launcher: ports to launch" unless @sessions && @launcher

      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        only!(b, %w[type launcher])
        t = @config.agent_type(b["type"])
        unless t.launchable
          raise Invalid, "#{t.label} (#{t.key}) is not launched from the Launch bar: the board's #{t.under} starts one " \
                         "for a card (kanban_spawn)"
        end
        out = team.start(project: p, type: t.key, by: by, asked_launcher: b["launcher"])
        reg = out[:reg]
        adopted = reg[:adopted].map { |id| @store.card_json(@store.card(id)) }
        live, err = live_sessions # the session is up: a failed read is said beside the answer, never a refusal
        [201, { session: reg[:session], type: t.key, launcher: reg[:launcher], agent: reg[:agent], lead: reg[:lead],
                adopted: adopted, result: out[:result],
                concurrency: live && @store.concurrency(live, grace: @grace), sessions_error: err, },]
      end
    rescue Delivery::Refused => e
      [422, { error: e.message }]
    rescue Delivery::Unavailable => e
      [503, { error: e.message }]
    end

    def team = Team.new(store: @store, launcher: @launcher, sessions: @sessions, grace: @grace)

    # The registered sessions: running (against the live list) and the last `ended` ended ones.
    def sessions(ended: 20)
      raise ArgumentError, "Api needs a sessions: port" unless @sessions

      live, err = live_sessions
      rows = @store.sessions_t
                   .where(ended_at: nil)
                   .order(:launched_at, :id)
                   .all
                   .map { |r| @store.session_json(r, live) }
      done = @store.sessions_t
                   .exclude(ended_at: nil)
                   .order(Sequel.desc(:ended_at), Sequel.desc(:id))
                   .limit(ended)
                   .all
                   .map { |r| @store.session_json(r, live) }
      conc = live && @store.concurrency(live, grace: @grace).slice(:max_sessions, :running, :free, :types)
      [200, { concurrency: conc, registered: rows, ended: done, sessions_error: err }]
    end

    # The session boards (HostConfig#session_boards), read-only for the operator's list: 200 {idle_hours, slug_prefix,
    # session_boards: [{slug, session, archived, last_activity, expires, columns, cards}]}; archived: true lists the
    # archived ones too. Session boards off on this host → 404.
    def session_boards(archived: false)
      sb = @config.session_boards or return not_found("session boards are off on this host (session_boards: null)")

      [200, { idle_hours: sb.idle_hours, slug_prefix: sb.slug_prefix,
              session_boards: @store.session_boards(archived: archived == true), },]
    end

    # ── comments ─────────────────────────────────────────────────────────────────────────────────

    # POST /cards/:id/pr-unassign {pr_url, reason} — the operator takes one PR off the card's list (any PR; logged with
    # the reason, kept in metadata prs_removed). The operator assigns none: PRs are assigned by the agents that open them.
    def pr_unassign(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        only!(b, %w[pr_url reason])
        [200, card_body(@store.unassign_pr(c[:id], url: b["pr_url"], reason: b["reason"], by: by, agent: false))]
      end
    end

    # 201 {card, activity, delivered, counts} — on an ask-gate card the operator's comment is the answer. {transition,
    # column?}: a comment action — the comment posted and the card moved along that transition, or nothing.
    def comment(id, b, by:)
      c = card!(id) or return not_found("no card #{id}")
      refusing do
        @store.comment(c[:id], body: b["body"], author: by, operator: true, transition: b["transition"],
                               column: b["column"], when_green: when_green!(b))
        moved = @store.card(c[:id])
        body = card_body(moved).merge(delivered: @store.delivery(c, by))
        body[:counts] = @store.counts(moved[:project_slug])[moved[:project_slug]] if moved[:column] != c[:column]
        [201, body]
      end
    end

    def comment_update(comment_id, b, by:)
      e = row(comment_id, "no comment") { |i| @store.comment!(i) } or return not_found("no comment #{comment_id}")
      refusing do
        only!(b, %w[body])
        @store.comment_edit(e[:id], body: b["body"], by: by)
        [200, card_body(@store.card(e[:card_id]))]
      end
    end

    def comment_delete(comment_id, by:)
      e = row(comment_id, "no comment") { |i| @store.comment!(i) } or return not_found("no comment #{comment_id}")
      refusing do
        @store.comment_delete(e[:id], by: by)
        [200, card_body(@store.card(e[:card_id]))]
      end
    end

    # ── checklists ───────────────────────────────────────────────────────────────────────────────

    def checklist_create(card_id, b, by:)
      c = card!(card_id) or return not_found("no card #{card_id}")
      refusing do
        only!(b, %w[title items])
        @store.checklist_add(c[:id], title: b["title"], items: b["items"] || [], by: by)
        [201, card_body(@store.card(c[:id]))]
      end
    end

    def checklist_update(id, b, by:)
      cl = row(id) { |i| @store.checklist!(i) } or return not_found("no checklist #{id}")
      refusing do
        only!(b, %w[title])
        @store.checklist_rename(cl[:id], title: b["title"], by: by)
        [200, card_body(@store.card(cl[:card_id]))]
      end
    end

    def checklist_delete(id, by:)
      cl = row(id) { |i| @store.checklist!(i) } or return not_found("no checklist #{id}")
      refusing do
        @store.checklist_delete(cl[:id], by: by)
        [200, card_body(@store.card(cl[:card_id]))]
      end
    end

    def item_create(checklist_id, b, by:)
      cl = row(checklist_id) { |i| @store.checklist!(i) } or return not_found("no checklist #{checklist_id}")
      refusing do
        only!(b, %w[body])
        @store.item_add(cl[:id], body: b["body"], by: by)
        [201, card_body(@store.card(cl[:card_id]))]
      end
    end

    def item_update(id, b, by:)
      item = row(id) { |i| @store.item!(i) } or return not_found("no checklist item #{id}")
      refusing do
        only!(b, %w[body done])
        raise Invalid, "body or done is required" if b.empty?

        @store.item_update(item[:id], body: b["body"], done: b.key?("done") ? flag!(b, "done") : nil, by: by)
        [200, card_body(@store.card(@store.checklist!(item[:checklist_id])[:card_id]))]
      end
    end

    def item_delete(id, by:)
      item = row(id) { |i| @store.item!(i) } or return not_found("no checklist item #{id}")
      refusing do
        card_id = @store.checklist!(item[:checklist_id])[:card_id]
        @store.item_delete(item[:id], by: by)
        [200, card_body(@store.card(card_id))]
      end
    end

    # 201 {card, activity, created: Card} — card/activity are the parent's; created is the new card.
    def item_convert(id, by:)
      item = row(id) { |i| @store.item!(i) } or return not_found("no checklist item #{id}")
      refusing do
        card_id = @store.checklist!(item[:checklist_id])[:card_id]
        new_id = @store.item_convert(item[:id], by: by)
        [201, card_body(@store.card(card_id)).merge(created: @store.card_json(@store.card(new_id)))]
      end
    end

    # ── labels ────────────────────────────────────────────────────────────────────────────────────

    # ── a project's BOARD SHAPE (its columns with types and their order, its transitions): the
    # operator reads, saves (validated as a whole; a column with cards cannot be dropped) and resets it to the template ──

    # → {columns, transitions, rules, types, updated_by, updated} (Store#board_json)
    def board_shape(slug)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing { [200, @store.board_json(p[:slug])] }
    end

    # body {columns, transitions} → the saved shape; 422 with the reason when it does not validate
    def board_shape_save(slug, b, by:)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        only!(b, Board::KEYS + Board::OPTIONAL_KEYS)
        [200, @store.board_save(p[:slug], b, by: by)]
      end
    end

    # → the template instantiated again for the project (refused when cards sit in a column the template lacks)
    def board_shape_reset(slug, by:)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing { [200, @store.board_reset(p[:slug], by: by)] }
    end

    def label_create(slug, b)
      p = project!(slug) or return not_found("no project #{slug}")
      refusing do
        only!(b, %w[name color])
        id = @store.label_create(p[:slug], name: b["name"], color: b["color"])
        [201, { label: @store.label_json(@store.label!(id)), labels: labels_json(p[:slug]) }]
      end
    end

    def label_update(id, b)
      l = row(id) { |i| @store.label!(i) } or return not_found("no label #{id}")
      refusing do
        only!(b, %w[name color])
        raise Invalid, "name or color is required" if b.empty?

        label = @store.label_update(l[:id], name: b["name"], color: b["color"])
        [200, { label: @store.label_json(label), labels: labels_json(l[:project_slug]) }]
      end
    end

    def label_delete(id)
      l = row(id) { |i| @store.label!(i) } or return not_found("no label #{id}")
      refusing do
        @store.label_delete(l[:id])
        [200, { labels: labels_json(l[:project_slug]) }]
      end
    end

    # ── attachments ───────────────────────────────────────────────────────────────────────────────

    # io: the uploaded tempfile (rewindable, with size). 201 {attachment} · 413 over the cap · 422 refused.
    def attach(card_id, filename:, io:, by:, comment_id: nil)
      c = card!(card_id) or return not_found("no card #{card_id}")
      return [422, { error: "file is required (multipart field \"file\")" }] unless io

      a = @attachments.add_file(c[:id], filename: filename.to_s, io: io, by: by, comment_id: comment_id)
      [201, { attachment: @attachments.json(a) }]
    rescue AttachmentPolicy::TooLarge => e
      [413, { error: e.message }]
    rescue AttachmentPolicy::Refused, Invalid => e
      [422, { error: e.message }]
    end

    def attachment_delete(id, by:)
      a = @attachments.find(id) or return not_found("no attachment #{id}")
      refusing do
        @attachments.delete(a[:id], by: by)
        [200, card_body(@store.card(a[:card_id]))]
      end
    end

    # The bytes to serve: [200, {path:, row:, inline:, headers:}] or 404. inline = a picture or a video may render in the
    # browser. headers = the Content-Type, Content-Security-Policy and nosniff the host MUST send with the bytes
    # (AttachmentPolicy.headers; an inline SVG gets a looser CSP than the sandbox-only one, still without script),
    # inline and download alike.
    def attachment_file(id, download: false)
      a = @attachments.find(id) or return not_found("no attachment #{id}")
      return not_found("attachment #{a[:id]} was deleted") if a[:deleted_at]

      path = @attachments.path!(a)
      inline = !download && AttachmentPolicy::INLINE.include?(a[:content_type])
      [200, { path: path, row: a, inline: inline, headers: AttachmentPolicy.headers(a[:content_type], inline: inline) }]
    rescue Invalid => e
      not_found(e.message)
    end

    # ── markdown preview ──────────────────────────────────────────────────────────────────────────

    # {html}: the same server render as saved descriptions / comments (inline: true = a checklist item).
    def markdown_preview(b)
      refusing do
        only!(b, %w[body inline])
        raise Invalid, "body must be a string" unless b["body"].is_a?(String)
        raise Invalid, "body is longer than #{MAX_PREVIEW}" if b["body"].length > MAX_PREVIEW

        [200, { html: b["inline"] == true ? @markdown.inline(b["body"]) : @markdown.card(b["body"]) }]
      end
    end

    # ── helpers ───────────────────────────────────────────────────────────────────────────────────

    def board_json(p, column: nil, archived: false, board: nil, on_hold: false)
      b = board || @store.board_of(p[:slug])
      col = column.to_s.empty? ? nil : column.to_s
      raise Invalid, "column must be one of #{b.keys.join(', ')}" if col && !b.column?(col)

      cols = @store.board(p[:slug], board: b, on_hold: on_hold)
      cols = cols.slice(col) if col
      out = { project: p[:slug], **@store.sub_board_info(p[:slug]), labels: labels_json(p[:slug]),
              columns: cols.map { |k, cs| column_json(b, k, cs) },
              # which view this is, and how many cards the ON HOLD view holds (the toggle's count)
              view: on_hold ? "on_hold" : "board", on_hold_count: @store.on_hold_count(p[:slug]),
              config: @config.to_h, board: @store.board_json(p[:slug], board: b),
              agents: @store.agent_types(p[:slug]), }
      out[:archived] = @store.archived(p[:slug]).map { |c| @store.card_json(c) } if archived
      # a sub-board has no repo of its own: no Backlog.md to read
      out[:backlog_md] = BacklogMd.json(@store.sub_slug?(p[:slug]) ? nil : @backlog&.call(p, b), column: col)
      out
    end

    def columns_json(b) = b.columns.map { |c| { key: c.key, label: c.label, type: c.type.key } }

    private

    def column_json(b, k, cs)
      { column: k, label: b.label(k), type: b.type_of(k).key, operator_only: b.operator_only.include?(k),
        hide_after_hours: b.column(k).hide_after_hours, cards: cs.map { |c| @store.card_json(c) }, }
    end

    def labels_json(slug) = @store.labels(slug).map { |l| @store.label_json(l) }

    # The board's lead (Store#lead_state) for the "no lead: press Launch" line: nil on a host with no lead type or an
    # Api with no sessions port (it launches nothing, so it has no lead to show); the port down → {…, session: nil,
    # error} (unknown, never "no lead").
    def lead_json(slug)
      return nil if @config.lead_types.empty? || @sessions.nil?

      live, err = live_sessions
      lt = @config.lead_types.first
      return { type: lt.key, label: lt.label, launch_label: lt.launch_label, session: nil, error: err } if err

      @store.lead_state(slug, live: live, grace: @grace)
    end

    # [live session names, nil] or [nil, the reason the port could not say]
    def live_sessions
      [@sessions.call, nil]
    rescue Delivery::Unavailable, Delivery::Refused => e
      [nil, e.message]
    end
    # A sub-board is its root project's (repo, links) under its own slug; nil unless it exists with a live epic.
    def project!(slug)
      s = slug.to_s
      return @projects.call(s) unless @store.sub_slug?(s)

      @store.board_exists!(s)
      @projects.call(@store.root_slug(s))&.merge(slug: s)
    rescue Invalid
      nil
    end
    def not_found(msg) = [404, { error: msg }]

    def card!(id)
      i = Integer(id.to_s, exception: false)
      i && @store.card(i)
    end

    # A row by id, or nil when the store says it is not there (its own Invalid).
    def row(id, _msg = nil)
      yield(id.to_s)
    rescue Invalid
      nil
    end

    def refusing
      yield
    rescue Invalid => e
      [422, { error: e.message }]
    end

    def only!(b, keys)
      raise Invalid, "body must be a JSON object" unless b.is_a?(Hash)

      unknown = b.keys - keys
      raise Invalid, "unknown fields: #{unknown.join(', ')}" if unknown.any?
    end

    # true/false from JSON or a form string; anything else → Invalid.
    def flag!(b, key)
      raise Invalid, "#{key} is required" unless b.is_a?(Hash) && b.key?(key)

      v = b[key]
      v = { "true" => true, "false" => false, "1" => true, "0" => false }.fetch(v, v) if v.is_a?(String)
      raise Invalid, "#{key} must be true or false" unless [true, false].include?(v)

      v
    end

    def waiting_card(c, b)
      { id: c[:id], title: c[:title], column: c[:column], column_label: c[:column_label], since: Store.iso(c[:since]),
        needs_operator: !c[:asked_at].nil?, blocked: !c[:blocked_at].nil?,
        # the open question (needs_operator); a blocked card's reason
        question_first_line: c[:asked_at] ? first_line(c[:question]) : nil,
        blocked_first_line: c[:blocked_at] ? first_line(c[:blocked_reason]) : nil,
        # what the agent says to check, in a gate
        handoff_first_line: b.gate?(c[:column]) && c[:handoff_at] ? first_line(c[:qa_notes]) : nil,
        gate_hold: c[:gate_hold], gate_waits_ci: c[:gate_waits_ci],
        # the operator's stored approval {by, at, head} | nil
        approve_when_green: c[:approve_when_green_at] && { by: c[:approve_when_green_by],
                                                           at: Store.iso(c[:approve_when_green_at]),
                                                           head: c[:approve_when_green_head], },
        # the progress watch's reason (no progress for N min), when that is why it waits
        progress_stale: c[:progress_stale],
        # no worker on it ({since, stale} | nil); stale = why it now waits for the operator
        waiting_for_worker: c[:waiting_for_worker],
        # who approved it and when (null = not approved), its owner session, and — carried on by its agent
        # (the one predicate, Store#carried_on_json) — where the agent takes it next; an approved card nobody owns
        # waits here with carried_on null
        approved: Store.iso(c[:approved_at]), approved_by: c[:approved_by], owner_session: c[:owner_session],
        carried_on: @store.carried_on_json(c, b),
        # card 907: {at, by} when the operator acknowledged this wait (null = not)
        acknowledged: c[:ack_at] && { at: Store.iso(c[:ack_at]), by: c[:ack_by] }, }
    end

    # The question's first non-blank line as plain text (markdown emphasis / code / heading marks dropped), ≤ 160 chars.
    def first_line(md)
      line = md.to_s.lines.map(&:strip).find { |l| !l.empty? } or return nil
      t = line.gsub(/\*+|__|`/, "").sub(/\A#+\s*/, "").strip # a single _ is a name (teamlead_worker_3), never emphasis
      t.length > 160 ? "#{t[0, 159]}…" : t
    end

    prepend SessionReadOnly
  end
end
