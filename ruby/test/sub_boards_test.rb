# frozen_string_literal: true

require "test_helper"

# SUB-BOARDS (HostConfig#sub_boards): a card is SPLIT into a board of its own — its sub-cards run there, the card
# waits in its board's split column, and the engine sends it back to the column it came from when every live sub-card is
# finished. The slug of the sub-board of card N on board S is "S~N" (nested: "S~N~M"); who may act on it is who may act on
# its root project's board.
class SubBoardsTest < Minitest::Test
  include KanbanTest::Setup

  # The host's LAUNCH port (a lead's key kept by the launcher, like bin/launcher's state).
  class FakeLauncher
    attr_reader :started, :keys

    def initialize = (@started = []; @n = 0; @keys = {})
    def name(project:, base:) = "#{base}_#{@n += 1}"

    def start(**kw)
      @started << kw
      @keys[kw[:session]] = kw[:lead_key] if kw[:lead_key]
      { "ok" => true }
    end

    def lead_key(session:)
      @keys.fetch(session) { raise AgentsKanban::Delivery::Refused, "#{session}: no lead this launcher started" }
    end
  end

  def raw_config
    raw = JSON.parse(File.read(File.join(KanbanTest::ROOT, "fixtures/boards/coding.json")))
    raw["table_prefix"] = KanbanTest::PREFIX
    raw["agent_types"] << {
      "key" => "worker", "label" => "Worker", "launchers" => %w[fullclaude localclaude],
      "model" => { "fullclaude" => "opus", "localclaude" => nil }, "under" => "lead",
      "prompt" => "Worker {session} for {slug}: you own {cards}.",
      "agent_name" => "worker-{session}", "session_name" => "{slug}_worker",
      "takes" => [], "max" => 4, "max_per_project" => nil,
    }
    raw
  end

  def config = (@sub_config ||= AgentsKanban::HostConfig.new(raw_config))

  def setup
    super
    @root = Dir.mktmpdir("sub-boards")
    @projects = { "g/r" => { slug: "g/r", path: @root, remote: nil }, "p" => { slug: "p", path: @root, remote: nil } }
    @live = []
    @l = FakeLauncher.new
    policy = AgentsKanban::AttachmentPolicy.new(max_bytes: 1000, types: "image/png,text/plain")
    @att = AgentsKanban::Attachments.new(kb, root: @root, policy: policy, clock: -> { @now })
    @api = AgentsKanban::Api.new(store: kb, attachments: @att, markdown: md, projects: ->(s) { @projects[s] },
                                 sessions: -> { @live }, launcher: @l, grace: 0)
    @tools = AgentsKanban::Tools.new(store: kb, attachments: nil, projects: ->(s) { @projects[s] },
                                     sessions: -> { @live }, card_url: CARD_URL, grace: 0, launcher: @l)
    with_split_column("g/r")
  end

  def teardown
    FileUtils.rm_rf(@root)
    super
  end

  # the project's board with a split column after In progress (no transition names it: the operator's catch-all moves a card)
  def with_split_column(slug, key: "subtickets")
    b = JSON.parse(JSON.generate(kb.board_of(slug).to_h))
    b["columns"].insert(3, { "key" => key, "label" => "Subtickets", "type" => "split" })
    b["transitions"] << { "name" => "Move out", "from" => key, "to" => "*", "by" => "operator" }
    kb.board_save(slug, b, by: "op")
  end

  def worker!(id, session = "w_epic")
    kb.register_session(session: session, project: "g/r", type: "plain", launcher: "fullclaude",
by: "op") unless kb.open_session(session)
    kb.set_owner(id, session: session, by: "op")
    session
  end

  # a card in In progress on g/r, owned by a registered session, ready to be split
  def epic!(title = "Qemu mode")
    id = kb.create(slug: "g/r", title: title, by: "op", column: "doing")
    [id, worker!(id)]
  end

  def sub!(slug, title = "part", column: "todo") = kb.create(slug: slug, title: title, by: "op", column: column)

  def finish!(id, column = "done") = kb.move(id, column: column, by: "op")

  def call(name, args) = JSON.parse(@tools.call(name, JSON.parse(JSON.generate(args))))

  # ── the config and the board rules ─────────────────────────────────────────────────────────────

  def test_the_config_key_is_checked
    sb = raw_config["sub_boards"]
    [
      [sb.merge("separator" => "/"), /separator must be one of "~"/],
      [sb.merge("separator" => "~~"), /separator/],
      [sb.merge("board" => { "columns" => [] }), /board must be a board/],
      [sb.except("board"), /exactly separator, board/],
    ].each do |bad, msg|
      e = assert_raises(AgentsKanban::ConfigError) { AgentsKanban::HostConfig.new(raw_config.merge("sub_boards" => bad)) }
      assert_match msg, e.message
    end
    assert_equal "~", config.sub_boards.separator
    assert_nil KanbanTest.config("content").sub_boards
    raw = raw_config
    raw.delete("sub_boards")
    assert_match(/missing keys sub_boards/, assert_raises(AgentsKanban::ConfigError) {
 AgentsKanban::HostConfig.new(raw) }.message)
  end

  def test_the_sub_board_shape_is_validated_when_the_store_starts
    raw = raw_config
    raw["sub_boards"]["board"]["columns"].find { |c| c["type"] == "done" }["type"] = "review"
    e = assert_raises(AgentsKanban::ConfigError) { store(AgentsKanban::HostConfig.new(raw)) }
    assert_match(/sub_boards.board: .*no done column/, e.message)
  end

  def test_a_split_column_needs_sub_boards_one_per_board_and_no_agent_edge
    cols = [{ "key" => "a", "label" => "A", "type" => "queued" }, { "key" => "s", "label" => "S", "type" => "split" },
            { "key" => "d", "label" => "D", "type" => "done" },]
    move = { "name" => "Move", "from" => "*", "to" => "*", "by" => "operator" }
    build = ->(c, t, cfg = config) { AgentsKanban::Board.new({ "columns" => c, "transitions" => t }, host: cfg) }
    b = build.(cols, [move])
    assert_equal "s", b.split_column
    assert b.split?("s")
    assert_equal "s", b.rules[:split_column]
    off = AgentsKanban::HostConfig.new(raw_config.merge("sub_boards" => nil))
    assert_match(/a is a split column but the host config has sub_boards: null|s is a split column/,
                 assert_raises(AgentsKanban::Invalid) { build.(cols, [move], off) }.message)
    two = cols + [{ "key" => "s2", "label" => "S2", "type" => "split" }]
    assert_match(/both split/, assert_raises(AgentsKanban::Invalid) { build.(two, [move]) }.message)
    into = { "name" => "Into", "from" => "a", "to" => "s", "by" => "agent" }
    out = { "name" => "Out", "from" => "s", "to" => "a", "by" => "any" }
    assert_match(/Into.*enters .*no way in or out for an agent/, assert_raises(AgentsKanban::Invalid) {
 build.(cols, [into]) }.message)
    assert_match(/Out.*leaves .*no way in or out for an agent/, assert_raises(AgentsKanban::Invalid) {
 build.(cols, [out]) }.message)
    fan = { "name" => "Any", "from" => "a", "to" => "*", "by" => "any" }
    assert build.(cols, [fan, move]), "a fan-out may name it: the Store refuses an agent's move into a split column"
    assert build.(cols, [{ "name" => "Split", "from" => "a", "to" => "s", "by" => "operator" }])
  end

  # ── Store#split! ───────────────────────────────────────────────────────────────────────────────

  def test_split_creates_the_sub_board_and_moves_the_card_into_the_split_column
    id, = epic!
    r = kb.split!(id, by: "w_epic", branch: "epic/qemu", agent: true)
    assert_equal({ slug: "g/r~#{id}", state: "created", branch: "epic/qemu" }, r)
    c = kb.card(id)
    assert_equal %w[subtickets doing w_epic], c.values_at(:column, :split_from, :owner_session)
    assert_match(%r{In progress → Subtickets: split into sub-board g/r~#{id} \(branch epic/qemu\)}, kb.activity(id).last[:body])
    sb = kb.board_of("g/r~#{id}")
    assert_equal config.sub_boards.board["columns"].map { |col| col["key"] }, sb.keys
    assert_equal "epic/qemu", kb.sub_branch("g/r~#{id}")
    again = kb.split!(id, by: "w_epic", branch: "other", agent: true)
    assert_equal({ slug: "g/r~#{id}", state: "split", branch: "epic/qemu" }, again, "a card already split answers its slug")
  end

  def test_split_reopens_a_sub_board_of_a_card_the_operator_took_out
    id, = epic!
    kb.split!(id, by: "w_epic", branch: "epic/a", agent: true)
    sub = sub!("g/r~#{id}", "kept")
    kb.move(id, column: "doing", by: "op")
    assert_nil kb.card(id)[:split_from], "leaving the split column by hand ends the split"
    r = kb.split!(id, by: "w_epic", branch: "epic/a", agent: true)
    assert_equal ["reopened", "epic/a"], r.values_at(:state, :branch)
    assert_equal "todo", kb.card(sub)[:column], "its cards stay"
  end

  def test_split_refusals
    id, = epic!
    split = ->(i = id, **o) { kb.split!(i, by: "w_epic", branch: "b", agent: true, **o) }
    todo = kb.create(slug: "g/r", title: "t", by: "op", column: "todo")
    assert_match(/work column/, assert_raises(AgentsKanban::Denied) { split.(todo) }.message)
    assert_equal "todo", kb.card(todo)[:column]
    kb.block(id, reason: "waits", url: "https://x.test/1", by: "w_epic")
    assert_match(/is flagged/, assert_raises(AgentsKanban::Denied) { split.() }.message)
    kb.unblock(id, by: "w_epic")
    ["", " ", "a b", "a..b", "a//b", "/a", "a/", "a.lock", "a@{b", "-x", "a/.b", "x" * 201, nil].each do |bad|
      assert_raises(AgentsKanban::Invalid, "branch #{bad.inspect}") { split.(id, branch: bad) }
    end
    assert_equal "doing", kb.card(id)[:column]
    kb.hold(id, by: "op")
    assert_match(/no card #{id}/, assert_raises(AgentsKanban::Invalid) { split.() }.message)
    kb.hold(id, by: "op", on_hold: false)
    kb.archive(id, by: "op")
    assert_match(/is archived/, assert_raises(AgentsKanban::Invalid) { split.() }.message)
    kb.archive(id, by: "op", archived: false)
    done = kb.create(slug: "g/r", title: "d", by: "op", column: "merged")
    assert_match(/work is over/, assert_raises(AgentsKanban::Denied) { kb.split!(done, by: "op", branch: "b") }.message)
    ok = kb.create(slug: "g/r", title: "ok", by: "op", column: "todo")
    kb.split!(ok, by: "op", branch: "b")
    assert_equal "subtickets", kb.card(ok)[:column], "the operator splits from any live column"
  end

  def test_split_needs_a_split_column_sub_boards_on_and_a_project_board
    nosplit = kb.create(slug: "p", title: "x", by: "op", column: "doing")
    assert_match(/p has no split column/, assert_raises(AgentsKanban::Invalid) {
 kb.split!(nosplit, by: "op", branch: "b") }.message)
    off = store(AgentsKanban::HostConfig.new(raw_config.merge("sub_boards" => nil)))
    assert_match(/sub-boards are off/, assert_raises(AgentsKanban::Invalid) {
 off.split!(nosplit, by: "op", branch: "b") }.message)
    sess = kb.session_board!("s_one", by: "s_one")[:slug]
    sc = kb.create(slug: sess, title: "mine", by: "s_one")
    assert_match(/session board/, assert_raises(AgentsKanban::Invalid) { kb.split!(sc, by: "s_one", branch: "b") }.message)
  end

  def test_an_agent_never_moves_a_card_into_or_out_of_the_split_column
    id, = epic!
    other = kb.create(slug: "g/r", title: "o", by: "op", column: "doing")
    e = assert_raises(AgentsKanban::Denied) { kb.move(other, column: "subtickets", by: "w_epic", agent: true) }
    assert_match(/kanban_split/, e.message)
    kb.split!(id, by: "w_epic", branch: "b", agent: true)
    e = assert_raises(AgentsKanban::Denied) { kb.move(id, column: "doing", by: "w_epic", agent: true) }
    assert_match(/comes back by itself/, e.message)
    e = assert_raises(AgentsKanban::Denied) { kb.create(slug: "g/r", title: "n", by: "w_epic", agent: true, column: "subtickets") }
    assert_match(/agents cannot create cards in Subtickets/, e.message)
    e = assert_raises(AgentsKanban::Invalid) { kb.create(slug: "g/r", title: "n", by: "op", column: "subtickets") }
    assert_match(/split column is entered by splitting/, e.message)
  end

  # ── the finish ─────────────────────────────────────────────────────────────────────────────────

  def test_the_epic_comes_back_when_every_sub_card_is_done_or_cancelled
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "epic/q", agent: true)[:slug]
    a = sub!(slug, "a")
    b = sub!(slug, "b")
    c = sub!(slug, "c")
    kb.move(a, column: "done", by: "op")
    kb.move(b, column: "cancelled", by: "op")
    assert_equal "subtickets", kb.card(id)[:column], "one sub-card is still open"
    kb.move(c, column: "done", by: "op")
    e = kb.card(id)
    assert_equal ["doing", nil], e.values_at(:column, :split_from)
    assert_equal "w_epic", e[:owner_session]
    assert_match(/sub-board #{Regexp.escape(slug)} finished: 2 done, 1 cancelled → back to In progress/,
kb.activity(id).last[:body])
    ping = kb.db[kb.tables[:card_pings]].where(card_id: id, reason: "sub_board_done").first
    assert_match(
/Sub-board #{Regexp.escape(slug)} of card ##{id}.*finished \(2 done, 1 cancelled\).*back in In progress.*epic\/q/m, ping[:text])
    assert_equal "w_epic", ping[:session]
  end

  def test_archiving_the_last_open_sub_card_finishes_the_board_but_holding_it_does_not
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    a = sub!(slug, "a")
    b = sub!(slug, "b")
    kb.move(a, column: "done", by: "op")
    kb.archive(b, by: "op")
    assert_equal "doing", kb.card(id)[:column]
    id2, = epic!("second")
    slug2 = kb.split!(id2, by: "w_epic", branch: "b", agent: true)[:slug]
    x = sub!(slug2, "x")
    y = sub!(slug2, "y")
    kb.move(x, column: "done", by: "op")
    kb.hold(y, by: "op")
    assert_equal "subtickets", kb.card(id2)[:column], "a held sub-card is unfinished: the epic waits"
  end

  def test_a_later_split_keeps_the_sub_boards_branch
    id, = epic!
    slug = kb.split!(id, by: "op", branch: "epic/one")[:slug]
    kb.move(id, column: "doing", by: "op") # the operator took it out
    e = assert_raises(AgentsKanban::Invalid) { kb.split!(id, by: "op", branch: "epic/two") }
    assert_match(/already targets branch epic\/one: split with that branch \(not epic\/two\)/, e.message)
    assert_equal "epic/one", kb.split!(id, by: "op", branch: "epic/one")[:branch]
  end

  def test_an_empty_sub_board_keeps_the_epic_and_a_later_card_does_not_split_it_again
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    a = sub!(slug)
    assert_equal "subtickets", kb.card(id)[:column]
    kb.move(a, column: "done", by: "op")
    assert_equal "doing", kb.card(id)[:column]
    sub!(slug, "late")
    assert_equal ["doing", nil], kb.card(id).values_at(:column, :split_from)
    kb.move(kb.create(slug: slug, title: "one more", by: "op", column: "done"), column: "done", by: "op") # no-op move
    assert_equal "doing", kb.card(id)[:column]
  end

  def test_a_sub_card_can_be_split_again_and_the_chain_unwinds
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "epic", agent: true)[:slug]
    mid = sub!(slug, "mid", column: "doing")
    kb.set_owner(mid, session: "w_epic", by: "op")
    inner_slug = kb.split!(mid, by: "w_epic", branch: "epic-mid", agent: true)[:slug]
    assert_equal "g/r~#{id}~#{mid}", inner_slug
    leaf = sub!(inner_slug, "leaf")
    info = kb.sub_board_info(inner_slug)
    assert_equal [{ slug: "g/r", epic_id: nil, title: nil }, { slug: slug, epic_id: id, title: "Qemu mode" }], info[:parents]
    assert_equal [mid, slug, "mid", "epic-mid"], info[:epic].values_at(:id, :slug, :title, :branch)
    kb.move(leaf, column: "done", by: "op")
    assert_equal "doing", kb.card(mid)[:column], "the inner epic is back on the first sub-board"
    assert_equal "subtickets", kb.card(id)[:column], "the outer epic waits for its other sub-cards"
    kb.move(mid, column: "done", by: "op")
    assert_equal "doing", kb.card(id)[:column]
  end

  def test_a_workers_cards_on_the_sub_board_are_its_owned_cards
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    sub = sub!(slug, "mine")
    kb.set_owner(sub, session: "w_epic", by: "op")
    reg = kb.owned_cards(["g/r"]).values.first
    assert_equal [id, sub].sort, reg[:cards].map { |c| c[:id] }.sort
    labels = reg[:cards].to_h { |c| [c[:id], [c[:project_slug], c[:column_label]]] }
    assert_equal [["g/r", "Subtickets"], [slug, "To do"]], [labels[id], labels[sub]], "each card is read on its own board"
  end

  # ── JSON ───────────────────────────────────────────────────────────────────────────────────────

  def test_a_held_sub_card_is_in_the_rollup_total_and_counted_as_held_never_as_done
    id, = epic!
    slug = kb.split!(id, by: "op", branch: "epic/h")[:slug]
    kb.move(sub!(slug, "done one"), column: "done", by: "op")
    kb.hold(sub!(slug, "held one"), by: "op")
    roll = @api.board("g/r")[1][:columns].flat_map { |c| c[:cards] }.find { |c| c[:id] == id }[:sub_board]
    assert_equal [2, 1, 1], roll.values_at(:total, :done, :held),
"2/… with one held: the chip cannot read 1/1 while the epic waits"
  end

  def test_the_card_json_carries_the_sub_board_rollup_and_the_board_json_its_epic
    id, = epic!
    plain = kb.create(slug: "g/r", title: "plain", by: "op", column: "todo")
    slug = kb.split!(id, by: "w_epic", branch: "epic/q", agent: true)[:slug]
    sub!(slug, "a")
    sub!(slug, "b", column: "doing")
    kb.move(sub!(slug, "c"), column: "done", by: "op")
    kb.move(sub!(slug, "d"), column: "cancelled", by: "op")
    board = @api.board("g/r")[1]
    cards = board[:columns].flat_map { |c| c[:cards] }.to_h { |c| [c[:id], c] }
    assert_nil cards[plain][:sub_board]
    assert_equal "doing", cards[id][:split_from]
    assert_equal({ slug: slug, branch: "epic/q", total: 4, done: 1, cancelled: 1,
                   columns: [{ key: "todo", label: "To do", count: 1 }, { key: "doing", label: "In progress", count: 1 },
                             { key: "done", label: "Done", count: 1 }, { key: "cancelled", label: "Cancelled", count: 1 },], },
                 cards[id][:sub_board].except(:held))
    assert_equal 0, cards[id][:sub_board][:held]
    s, sub = @api.board(slug)
    assert_equal 200, s
    assert_equal [id, "g/r", "Qemu mode", "subtickets", "epic/q"], sub[:epic].values_at(:id, :slug, :title, :column, :branch)
    assert_equal [{ slug: "g/r", epic_id: nil, title: nil }], sub[:parents]
    assert_equal slug, sub[:project]
    refute @api.board("g/r").last.key?(:epic)
    assert_equal 404, @api.board("g/r~999")[0]
    assert_equal 404, @api.board("zz~#{id}")[0]
  end

  # a query logger counting the statements that touch the cards table with a GROUP BY (the face counts, the rollup)
  class GroupCounter
    attr_reader :n

    def initialize(table) = (@table = table; @n = 0)
    def info(msg) = (@n += 1 if msg.include?(@table.to_s) && msg.include?("GROUP BY"))
    def debug(*) = nil
    def warn(*) = nil
    def error(*) = nil
  end

  def test_the_rollup_is_a_fixed_number_of_queries_however_many_cards_are_split
    count = lambda do
      log = GroupCounter.new(kb.tables[:cards])
      kb.db.loggers << log
      kb.board("g/r")
      kb.db.loggers.delete(log)
      log.n
    end
    id, = epic!("e0")
    kb.split!(id, by: "w_epic", branch: "b0", agent: true)
    one = count.call
    assert_operator one, :>=, 2, "the rollup's grouped count is among them"
    2.times { |i| kb.split!(epic!("e#{i + 1}").first, by: "w_epic", branch: "b#{i + 1}", agent: true) }
    assert_equal one, count.call, "grouped counts per board, never per card"
  end

  # ── who may act on a sub-board ─────────────────────────────────────────────────────────────────

  def test_a_session_of_the_root_project_acts_on_the_sub_board_and_one_of_another_project_does_not
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    sub = sub!(slug, "a")
    kb.register_session(session: "w_two", project: "g/r", type: "plain", launcher: "fullclaude", by: "op")
    kb.claim(sub, assignee: "agent-two", session: "w_two")
    assert_equal "w_two", kb.card(sub)[:owner_session]
    kb.register_session(session: "q_one", project: "p", type: "plain", launcher: "fullclaude", by: "op")
    other = sub!(slug, "b")
    e = assert_raises(AgentsKanban::Denied) { kb.claim(other, assignee: "agent-q", session: "q_one") }
    assert_match(/registered for p: it cannot own a card on #{Regexp.escape(slug)}'s board — leave it to g\/r's sessions/,
e.message)
    made = kb.create(slug: slug, title: "from q", by: "agent-q", agent: true, owner_session: "q_one", column: "backlog")
    assert_nil kb.card(made)[:owner_session], "a session of another project owns nothing there"
    made2 = kb.create(slug: slug, title: "from w", by: "agent-two", agent: true, owner_session: "w_two", column: "backlog")
    assert_equal "w_two", kb.card(made2)[:owner_session]
    assert_equal [slug], kb.sub_slugs_of("g/r")
    assert_equal "g/r", kb.root_slug(slug)
    assert_equal "g/r", kb.root_slug("g/r")
  end

  def test_the_tools_accept_a_sub_board_slug_and_refuse_a_made_up_one
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    @live << "w_epic"
    made = call("kanban_create",
{ "project" => slug, "title" => "agent card", "author" => "w_epic", "tmux_session" => "w_epic" })
    assert_equal slug, made["project"]
    assert_equal "backlog", made["column"]
    board = call("kanban_board", { "project" => slug })
    assert_equal [id, "b"], board["epic"].values_at("id", "branch")
    assert_equal slug, board["project"]
    assert_nil board["backlog_md"]
    assert_equal board["board"]["columns"].map { |c| c["key"] }, config.sub_boards.board["columns"].map { |c| c["key"] }
    assert_raises(AgentsKanban::Invalid) { call("kanban_board", { "project" => "g/r~999" }) }
    assert_raises(AgentsKanban::Invalid) { call("kanban_board", { "project" => "zz~#{id}" }) }
    assert_match(/register for the project/, assert_raises(AgentsKanban::Invalid) {
 call("kanban_register", { "project" => slug, "type" => "plain", "tmux_session" => "w_epic", "author" => "w_epic" }) }.message)
    kb.archive(id, by: "op")
    assert_raises(AgentsKanban::Invalid) { call("kanban_board", { "project" => slug }) }
    assert_equal 404, @api.board(slug)[0], "a sub-board whose epic is archived is gone"
  end

  # ── the tool and the operator's endpoint ──────────────────────────────────────────────────────

  def test_kanban_split_is_listed_with_sub_boards_only_and_splits
    d = @tools.definitions.find { |x| x[:name] == "kanban_split" }
    assert_match(/SUB-BOARD.*Backlog → To do.*"<the card's board>~<card id>"/m, d[:description])
    off = AgentsKanban::Tools.new(store: store(AgentsKanban::HostConfig.new(raw_config.merge("sub_boards" => nil))),
                                  attachments: nil, projects: ->(s) { @projects[s] }, sessions: -> { [] }, card_url: CARD_URL)
    refute(off.definitions.any? { |x| x[:name] == "kanban_split" })
    assert_match(/sub-boards are off/, assert_raises(AgentsKanban::Invalid) {
 off.call("kanban_split", { "id" => 1, "branch" => "b", "author" => "a" }) }.message)
    id, = epic!
    @live << "w_epic"
    assert_equal %w[id branch tmux_session author], d[:inputSchema][:required]
    out = call("kanban_split", { "id" => id, "branch" => "epic/q", "author" => "w_epic", "tmux_session" => "w_epic" })
    assert_equal ["g/r~#{id}", "created", "epic/q"], out.values_at("project", "state", "branch")
    assert_equal "subtickets", out["card"]["column"]
    again = { "id" => id, "branch" => "epic/q", "author" => "w_epic", "tmux_session" => "w_epic" }
    assert_equal "split", call("kanban_split", again)["state"]
  end

  def test_nobody_moves_a_card_into_the_split_column_but_split
    id, = epic!
    e = assert_raises(AgentsKanban::Invalid) { kb.move(id, column: "subtickets", by: "op") }
    assert_equal "use Split into sub-board (kanban_split) to enter Subtickets", e.message
    assert_equal "doing", kb.card(id)[:column]
    kb.split!(id, by: "op", branch: "b")
    kb.move(id, column: "doing", by: "op")
    assert_nil kb.card(id)[:split_from], "the operator's move out clears split_from"
    assert_equal "doing", kb.card(id)[:column]
  end

  def test_kanban_split_needs_the_owner_session_not_just_an_author_string
    id, = epic!
    kb.update(id, { assignee: "claude-w_epic" }, by: "op")
    @live.push("w_epic", "w_other")
    kb.register_session(session: "w_other", project: "g/r", type: "plain", launcher: "fullclaude", by: "op")
    args = { "id" => id, "branch" => "epic/q" }
    # the assignee's name as author, from a session that does not own the card
    e = assert_raises(AgentsKanban::Denied) { call("kanban_split", args.merge("author" => "claude-w_epic", "tmux_session" => "w_other")) }
    assert_match(/is not yours/, e.message)
    # no tmux_session at all: the author string alone is never enough
    assert_raises(AgentsKanban::Invalid) { call("kanban_split", args.merge("author" => "claude-w_epic")) }
    # the owner session with an author that is not the assignee
    assert_raises(AgentsKanban::Denied) { call("kanban_split", args.merge("author" => "someone", "tmux_session" => "w_epic")) }
    assert_equal "doing", kb.card(id)[:column]
  end

  def test_split_refuses_a_sub_board_slug_longer_than_a_board_slug_holds
    slug = "g/r"
    chain = 0
    loop do
      card = kb.create(slug: slug, title: "level #{chain}", by: "op", column: "doing")
      next_slug = kb.sub_slug(slug, card)
      if next_slug.length > AgentsKanban::Schema::SLUG_MAX
        e = assert_raises(AgentsKanban::Invalid) { kb.split!(card, by: "op", branch: "b") }
        assert_match(/over the #{AgentsKanban::Schema::SLUG_MAX} a board slug holds/, e.message)
        break
      end
      slug = kb.split!(card, by: "op", branch: "b")[:slug]
      chain += 1
    end
    assert_operator chain, :>, 30
  end

  def test_the_operator_splits_through_the_api
    id = kb.create(slug: "g/r", title: "ops", by: "op", column: "todo")
    s, j = @api.split(id, { "branch" => "epic/ops" }, by: "op")
    assert_equal 200, s, j.inspect
    assert_equal ["g/r~#{id}", "created", "epic/ops", "subtickets"], [j[:project], j[:state], j[:branch], j[:card][:column]]
    assert_equal 404, @api.split(id + 99, { "branch" => "b" }, by: "op")[0]
    assert_equal 422,
@api.split(kb.create(slug: "g/r", title: "z", by: "op", column: "todo"), { "branch" => "a b" }, by: "op")[0]
    assert_equal 422, @api.split(id, { "branch" => "b", "x" => 1 }, by: "op")[0]
    sess = kb.session_board!("s_one", by: "s_one")[:slug]
    sc = kb.create(slug: sess, title: "mine", by: "s_one")
    assert_equal 422, @api.split(sc, { "branch" => "b" }, by: "op")[0], "a session board is read-only for the operator"
  end

  # ── the epic's worker starts workers for its sub-cards ────────────────────────────────────────

  def lead!
    s, j = @api.launch("g/r", { "type" => "lead", "launcher" => "localclaude" }, by: "op")
    assert_equal 201, s, j.inspect
    @live << j[:session]
    j[:session]
  end

  def spawn(id, session, type: "worker")
    call("kanban_spawn", { "id" => id, "type" => type, "tmux_session" => session, "author" => "claude-#{session}" })
  end

  def test_the_epic_owner_may_not_spawn_for_a_sub_card_only_the_lead_does
    lead = lead!
    id, = epic!
    @live << "w_epic"
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    sub = sub!(slug, "part", column: "todo")
    e = assert_raises(AgentsKanban::Denied) { spawn(sub, "w_epic") }
    assert_match(/not a lead this host started/, e.message)
    assert_nil kb.card(sub)[:owner_session]
    r = spawn(sub, lead)
    assert_equal lead, r["lead"]
    assert_equal "g/r", kb.root_slug(kb.card(sub)[:project_slug])
  end

  def test_the_lead_spawns_for_a_sub_board_card_too_and_the_caps_apply
    lead = lead!
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    cards = Array.new(5) { |i| sub!(slug, "c#{i}") }
    owned = cards.first(4).map { |c| spawn(c, lead)["session"].tap { |w| @live << w } }
    assert_equal 4, owned.uniq.size
    e = assert_raises(AgentsKanban::Denied) { spawn(cards.last, lead) }
    assert_match(%r{4/4 worker sessions are running}, e.message)
    assert_equal ["g/r"], kb.board("g/r~#{id}").values.flatten.map { |c| kb.root_slug(c[:project_slug]) }.uniq
  end

  def test_the_lead_takes_the_sub_boards_ownerless_cards_like_the_projects_own
    lead = lead!
    id, = epic!
    slug = kb.split!(id, by: "w_epic", branch: "b", agent: true)[:slug]
    sub = sub!(slug, "waits")
    kb.adopt_ownerless(live: (@live + ["w_epic"]).to_set)
    assert_equal lead, kb.card(sub)[:owner_session]
    assert(kb.card(sub)[:assignee].nil?)
  end

  # ── the engine's other rules for a split card ────────────────────────────────────────────────

  def test_the_epic_is_not_watched_while_it_waits_and_keeps_its_owner
    id, = epic!
    kb.split!(id, by: "w_epic", branch: "b", agent: true)
    b = kb.board_of("g/r")
    refute_includes b.listened, "subtickets"
    refute_includes b.watched_columns, "subtickets"
    assert_includes b.owner_watched_columns, "subtickets"
    kb.sessions_sync(Set.new, grace: 0)
    kb.watchdog_pass(live: Set.new, grace: 0) if kb.respond_to?(:watchdog_pass)
    assert_equal "subtickets", kb.card(id)[:column], "a gone owner releases the card in place, it is not moved"
  end

  def test_boards_can_be_saved_with_a_split_column_only_when_the_host_allows_it
    off = store(AgentsKanban::HostConfig.new(raw_config.merge("sub_boards" => nil)))
    b = JSON.parse(JSON.generate(off.board_of("p").to_h))
    b["columns"].insert(3, { "key" => "s", "label" => "S", "type" => "split" })
    assert_match(/split column but the host config has sub_boards: null/, assert_raises(AgentsKanban::Invalid) {
 off.board_save("p", b, by: "op") }.message)
  end
end
