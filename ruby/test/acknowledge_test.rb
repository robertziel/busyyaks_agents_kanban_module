# frozen_string_literal: true

require "test_helper"

# ACKNOWLEDGE (Store#acknowledge, card 907, the operator: "Add option to acknowledge PR waiting so it no longer notify
# that PR is waiting"): the operator presses Acknowledge on a card waiting in a gate. The card keeps its column, owner
# session, assignee, position, approval and CI watch; it only stops counting as waiting for the operator — until the
# wait changes (a move to another column, a handoff, an approval). NOT the On hold of Store#hold (which hides the card).
class AcknowledgeTest < Minitest::Test
  include KanbanTest::Setup

  OP = "operator@x"
  AGENT = "claude-shop-lead"
  HANDOFF = { qa: "Open the page at 375 and 1280 px and check the row", pr_url: "https://github.com/o/r/pull/1",
              ci_url: "https://ci.example.com/job/r/1/", ui_change: false, }.freeze

  def setup
    super
    @m = store(board: KanbanTest.board_hash("local_v4", green_ci: true))
    @projects = { "p" => { slug: "p", path: "/nonexistent", remote: nil } }
    att = AgentsKanban::Attachments.new(@m, root: Dir.mktmpdir,
                                            policy: AgentsKanban::AttachmentPolicy.new(max_bytes: 100, types: "image/png"))
    @api = AgentsKanban::Api.new(store: @m, attachments: att, markdown: md, projects: ->(s) { @projects[s] })
    @id = @m.create(slug: "p", title: "ship", by: "me", column: "doing")
    @m.update(@id, { "assignee" => AGENT }, by: AGENT) # a lead never is an assignee, a worker is: any name here
    @m.set_owner(@id, session: "acme_shop", by: AGENT)
  end

  def iso(ts) = AgentsKanban::Store.iso(ts)
  def row(id = @id) = db[:"#{KanbanTest::PREFIX}cards"].where(id: id).first
  def card(id = @id) = @m.card(id)
  def face(id = @id) = @m.card_json(card(id))
  def waiting = @api.waiting([@projects["p"]])[1]
  def boards = @api.boards([@projects["p"]])[1]
  def board = @api.board("p")[1]
  def lines = @m.activity(@id).map { |a| [a[:kind], a[:body]] }
  def pings = db[:"#{KanbanTest::PREFIX}card_pings"].where(card_id: @id).count
  def into_gate!(column = "local_human_review") = @m.move(@id, column: column, by: OP)
  def ack!(on = true) = @m.acknowledge(@id, by: OP, acknowledged: on)
  def refused(msg, &) = assert_match(msg, assert_raises(AgentsKanban::Invalid, &).message)

  # [board waiting, board acknowledged, Projects waiting, Projects acknowledged, Api#waiting total, its acknowledged count]
  def counts
    w = waiting
    [board[:waiting], board[:acknowledged], boards[:waiting], boards[:acknowledged], w[:total],
     w[:acknowledged].sum { |g| g[:count] },]
  end

  # ── what it does ────────────────────────────────────────────────────────────────────────────────

  def test_a_gate_card_stops_waiting_for_you_and_keeps_everything_else
    into_gate!
    assert_equal [1, 0, 1, 0, 1, 0], counts
    assert_equal true, face[:waiting]
    before = row.slice(:column, :position, :owner_session, :assignee, :approved_at, :gate_head, :gate_state)
    @now += 60
    progress = row[:progress_at]
    got = ack!
    assert_equal [progress], [row[:progress_at]], "not progress: the progress watch's stretch is unchanged"
    assert_equal [0, 1, 0, 1, 0, 1], counts
    assert_equal false, face[:waiting], "the face: not needs-you"
    assert_equal({ at: iso(@now), by: OP }, face[:acknowledged])
    assert_equal @now, got[:ack_at]
    assert_equal before, row.slice(*before.keys), "column, owner, assignee, position, approval, CI watch kept"
    refute_nil card[:owner_session]
    assert_nil face[:on_hold], "not On hold: the card stays on the board for agents"
    assert_equal ["acknowledge", "acknowledged the wait in Local: Human review"], lines.last
    assert_equal [@id], @m.board("p")["local_human_review"].map { |c| c[:id] }, "still on the board"
  end

  def test_the_waiting_list_moves_it_to_the_acknowledged_group_with_the_ack_time_as_since
    into_gate!
    @now += 60
    ack!
    w = @m.waiting_cards(["p"])
    assert_empty w.by_slug
    assert_equal [@id], w.acknowledged["p"].map { |c| c[:id] }
    assert_equal @now, w.acknowledged["p"].first[:since]
    api = waiting
    assert_empty api[:projects]
    assert_equal 0, api[:total]
    g = api[:acknowledged].first
    assert_equal ["p", 1, [@id]], [g[:slug], g[:count], g[:cards].map { |c| c[:id] }]
    assert_equal [iso(@now), OP], [g[:cards].first[:since], g[:cards].first[:acknowledged][:by]]
    wc = @m.waiting_counts(["p"])
    assert_equal [0, 1], [wc.waiting["p"], wc.acknowledged["p"]]
  end

  def test_same_value_again_is_a_no_op_with_no_log_line_and_undo_brings_it_back
    into_gate!
    ack!
    n = lines.size
    @now += 60
    ack!
    assert_equal 1_000, row[:ack_at], "the first time stays"
    assert_equal n, lines.size, "no second log line"
    ack!(false)
    assert_equal [1, 0, 1, 0, 1, 0], counts
    assert_nil face[:acknowledged]
    assert_equal ["acknowledge", "undid the acknowledgement of the wait in Local: Human review"], lines.last
    n = lines.size
    ack!(false)
    assert_equal n, lines.size, "undoing what is not acknowledged is a no-op"
  end

  # ── it tells the card's owner session once (card 907, round 2) ─────────────────────────────────

  def ack_pings(id = @id) = db[:"#{KanbanTest::PREFIX}card_pings"].where(card_id: id, reason: "acknowledge").all

  # how many acknowledgements the card's pending pings carry (a burst joins its texts in one row)
  def told(id = @id)
    db[:"#{KanbanTest::PREFIX}card_pings"].where(card_id: id).all.sum { |r| r[:text].scan("acknowledged card #").size }
  end

  def test_pressing_it_queues_one_ping_to_the_owner_session_that_asks_for_no_reply
    into_gate!
    db[:"#{KanbanTest::PREFIX}card_pings"].delete
    ack!
    rows = ack_pings
    assert_equal 1, rows.size
    assert_equal %w[acme_shop pending], [rows.first[:session], rows.first[:status]]
    text = rows.first[:text]
    assert_includes text, "#{OP} acknowledged card ##{@id} \"ship\" (Local: Human review, p)"
    assert_includes text, "do not remind them of this wait"
    assert_includes text, "needs no reply"
    assert_includes text, "kanban_card id=#{@id}"
    assert_includes text, "`acknowledged`"
    refute_includes text, "reply with kanban_comment"
  end

  def test_the_same_value_again_and_undo_queue_nothing_and_a_new_acknowledgement_queues_a_second
    into_gate!
    db[:"#{KanbanTest::PREFIX}card_pings"].delete
    ack!
    ack!
    assert_equal 1, told
    ack!(false)
    assert_equal 1, told, "undo tells nobody"
    ack!
    assert_equal 2, told
  end

  def test_without_an_owner_session_it_works_and_pings_nobody
    into_gate!
    @m.set_owner(@id, session: nil, by: AGENT)
    ack!
    assert_equal [0, 1, 0, 1, 0, 1], counts
    assert_equal 0, told
  end

  def test_a_refused_acknowledgement_queues_nothing
    assert_raises(AgentsKanban::Invalid) { ack! }
    into_gate!
    @m.hold(@id, by: OP)
    assert_raises(AgentsKanban::Invalid) { ack! }
    @m.hold(@id, by: OP, on_hold: false)
    @m.set_owner(@id, session: "acme_shop", by: AGENT)
    @m.ask(@id, question: "which one?", by: AGENT)
    assert_raises(AgentsKanban::Invalid) { ack! }
    @m.comment(@id, body: "this one", author: OP, operator: true)
    @m.block(@id, reason: "upstream down", url: "https://example.com/x", by: AGENT)
    assert_raises(AgentsKanban::Invalid) { ack! }
    assert_equal 0, told, "asking, blocking and the refusals queued no acknowledgement text"
  end

  def test_it_does_not_pass_an_operator_row_for_the_same_session
    into_gate!
    other = @m.create(slug: "p", title: "other", by: "me", column: "doing")
    @m.set_owner(other, session: "acme_shop", by: AGENT)
    db[:"#{KanbanTest::PREFIX}card_pings"].delete
    ack!
    assert_equal 1, told, "its own row is pending too"
    @now += 5
    @m.comment(other, body: "look at this", author: OP, operator: true)
    assert_equal [other], @m.next_pings.map { |p| p[:card_id] }, "the operator's row goes first"
  end

  # ── the refusals ────────────────────────────────────────────────────────────────────────────────

  def test_refused_in_a_column_that_is_not_a_waiting_one
    refused(/card ##{@id} is in In progress: not a waiting column/) { ack! }
    assert_nil row[:ack_at]
  end

  def test_refused_on_an_archived_card
    into_gate!
    @m.archive(@id, by: OP)
    refused(/card ##{@id} is archived/) { ack! }
  end

  def test_refused_on_a_card_on_hold
    into_gate!
    @m.hold(@id, by: OP)
    refused(/card ##{@id} is on hold/) { ack! }
  end

  def test_refused_on_a_session_board_card
    slug = @m.session_board!("s_one", by: "s_one")[:slug]
    id = @m.create(slug: slug, title: "t", by: "s_one", column: "todo")
    e = assert_raises(AgentsKanban::Invalid) { @m.acknowledge(id, by: OP) }
    assert_match(/card ##{id} is on a session board: only its session acts there/, e.message)
  end

  def test_refused_with_an_open_question_and_a_blocked_external_card
    into_gate!
    @m.ask(@id, question: "which one?", by: AGENT)
    refused(/card ##{@id} has an open question: answer it/) { ack! }
    @m.comment(@id, body: "this one", author: OP, operator: true)
    @m.block(@id, reason: "upstream down", url: "https://example.com/x", by: AGENT)
    refused(/card ##{@id} is blocked externally/) { ack! }
  end

  def test_undo_is_allowed_whatever_the_card_became_since
    into_gate!
    ack!
    @m.ask(@id, question: "which one?", by: AGENT)
    assert_equal true, face[:waiting], "the question counts"
    ack!(false)
    assert_nil face[:acknowledged]
  end

  # ── what still counts ───────────────────────────────────────────────────────────────────────────

  def test_an_open_question_on_an_acknowledged_card_still_waits
    into_gate!
    ack!
    @m.ask(@id, question: "which one?", by: AGENT)
    assert_equal [1, 0, 1, 0, 1, 0], counts
    assert_equal true, face[:waiting]
    assert_equal true, waiting[:projects].first[:cards].first[:needs_operator]
    assert_empty waiting[:acknowledged]
  end

  def test_a_progress_stale_acknowledged_gate_card_still_waits
    approve_final!
    ack!
    assert_equal [0, 0, 0, 0, 0, 0], counts, "carried on by its agent: counted as approved, not acknowledged"
    db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).update(progress_at: @now - 5400, progress_stale_at: @now)
    assert_match(/no progress for 90 min/, face[:progress_stale])
    assert_equal true, face[:waiting], "the watch's last step waits for the operator, acknowledged or not"
    assert_equal 1, board[:waiting]
  end

  def test_a_worker_stale_acknowledged_card_still_waits
    into_gate!
    ack!
    c = card
    b = @m.board_of("p")
    @m.stub(:worker_stale, "no worker for 30 min (since 10:00)") do
      assert_equal true, @m.waits_for_operator?(c, b, nil)
    end
    assert_equal false, @m.waits_for_operator?(card, b, nil)
  end

  # ── precedence: question > external > CI held > carried_on > acknowledged ────────────────────────

  def approve_final!
    @m.move(@id, column: "public_human_review", by: OP)
    @m.approve(@id, by: OP)
    assert_equal "awaiting_merge", card[:column]
  end

  def test_an_acknowledged_card_that_is_carried_on_is_counted_as_approved_not_acknowledged
    approve_final!
    ack!
    assert_equal [1, 0, 1, 0], [board[:approved], board[:acknowledged], boards[:approved], boards[:acknowledged]]
    assert_equal 1, waiting[:approved].sum { |g| g[:count] }
    assert_empty waiting[:acknowledged]
  end

  def test_external_wins_over_acknowledged_and_ci_held_wins_too
    into_gate!
    ack!
    @m.block(@id, reason: "upstream", url: "https://example.com/x", by: AGENT)
    assert_equal [1, 0, 0], [board[:external], board[:acknowledged], board[:waiting]]
    assert_empty waiting[:acknowledged]
    @m.unblock(@id, by: AGENT)
    b = @m.board_of("p")
    @m.stub(:gate_holds, { @id => "PR #7: CI failed" }) do
      wc = @m.waiting_counts(["p"], boards: { "p" => b })
      assert_equal [1, 0, 0], [wc.held["p"], wc.acknowledged["p"], wc.waiting["p"]]
    end
  end

  # ── every way it ends (the same transaction as the write) ────────────────────────────────────────

  def test_a_move_to_another_column_ends_it_by_any_actor_and_a_reorder_keeps_it
    into_gate!
    other = @m.create(slug: "p", title: "other", by: "me", column: "local_human_review")
    ack!
    @m.move(@id, column: "local_human_review", position: 1, by: OP)
    refute_nil row[:ack_at], "a reorder inside the column keeps it"
    @m.move(@id, column: "local_human_review", position: 0, by: OP)
    refute_nil row[:ack_at]
    @m.move(@id, column: "doing", by: OP)
    assert_equal [nil, nil], row.values_at(:ack_at, :ack_by)
    into_gate!
    ack!
    @m.move(@id, transition: "Changes requested", by: AGENT, agent: false) # (the operator's edge, any actor path)
    assert_nil row[:ack_at]
    assert_equal "local_author", card[:column]
    refute_nil other
  end

  def test_an_agent_moving_a_gate_card_on_ends_it
    @m.move(@id, transition: "Open local PR", by: AGENT, agent: true)
    @m.handoff(@id, **HANDOFF, by: AGENT)
    assert_equal "local_human_review", card[:column]
    ack!
    @m.move(@id, column: "doing", by: OP)
    assert_nil row[:ack_at]
  end

  def test_a_handoff_ends_it
    @m.move(@id, transition: "Open local PR", by: AGENT, agent: true)
    @m.handoff(@id, **HANDOFF, by: AGENT)
    ack!
    refute_nil row[:ack_at]
    @m.move(@id, column: "local_author", by: OP)
    @m.move(@id, transition: "All threads answered", by: AGENT, agent: true)
    @m.handoff(@id, **HANDOFF, by: AGENT)
    assert_nil row[:ack_at], "handed off again: a new wait"
    assert_equal true, face[:waiting]
  end

  def test_a_handoff_in_place_ends_it
    running = { number: 7, state: "pending", finished_at: nil, head: "a1a1a1a1a1" }
    approval_ci.answer = running
    @m.move(@id, transition: "Open local PR", by: AGENT, agent: true)
    @m.handoff(@id, **HANDOFF, by: AGENT)
    ack!
    refute_nil row[:ack_at]
    approval_ci.answer = running.merge(head: "b2b2b2b2b2")
    @m.handoff(@id, **HANDOFF, by: AGENT)
    assert_equal "local_human_review", row[:column], "in place: the column did not change"
    assert_equal "b2b2b2b2b2", row[:gate_head]
    assert_nil row[:ack_at]
  end

  def test_an_approval_ends_it_in_place_and_along_a_step
    @m.move(@id, column: "awaiting_merge", by: OP) # dragged in, unapproved: approved where it sits
    ack!
    @m.approve(@id, by: OP)
    assert_nil row[:ack_at]
    refute_nil row[:approved_at]
    @m.move(@id, column: "public_human_review", by: OP)
    ack!
    @m.approve(@id, by: OP) # along the step
    assert_nil row[:ack_at]
  end

  def test_force_approve_and_withdrawing_an_approval_end_it
    @m.move(@id, column: "public_human_review", by: OP)
    ack!
    @m.approve(@id, by: OP, force: false)
    assert_nil row[:ack_at]
    @m.move(@id, column: "awaiting_merge", by: OP) if card[:column] != "awaiting_merge"
    ack!
    @m.unapprove(@id, by: OP)
    assert_nil row[:ack_at], "withdrawn: back in the gate it came from, a new wait"
  end

  def test_a_comment_action_move_ends_it
    into_gate!
    ack!
    @m.move(@id, column: "local_human_review", by: OP)
    refute_nil row[:ack_at]
    @m.comment(@id, body: "go on", author: OP, operator: true, transition: "Changes requested", column: "local_author")
    assert_nil row[:ack_at]
  end

  def test_a_plain_comment_keeps_it
    into_gate!
    ack!
    @m.comment(@id, body: "noted", author: OP, operator: true)
    refute_nil row[:ack_at]
  end

  def test_hold_and_archive_clear_it
    into_gate!
    ack!
    @m.hold(@id, by: OP)
    assert_equal [nil, nil], row.values_at(:ack_at, :ack_by)
    @m.hold(@id, by: OP, on_hold: false)
    @m.set_owner(@id, session: "acme_shop", by: AGENT)
    assert_equal true, face[:waiting], "released from hold: a new wait"
    ack!
    @m.archive(@id, by: OP)
    assert_nil row[:ack_at]
    @m.archive(@id, by: OP, archived: false)
    assert_equal true, face[:waiting]
  end

  # the watchdog moves only a WORKING column's card (Board#watchdog.from), never a gate card: a release there keeps it
  def test_a_watchdog_release_of_a_gate_card_keeps_it
    into_gate!
    ack!
    @now += 10_000
    assert_equal [], @m.watch_owners(Set.new, grace: 60), "first sight: marked missing"
    @now += 10_000
    assert_equal [@id], @m.watch_owners(Set.new, grace: 60)
    assert_nil row[:owner_session]
    assert_equal "local_human_review", row[:column]
    refute_nil row[:ack_at]
  end

  def test_renaming_the_column_key_keeps_it
    kb # the coding template
    repo = AgentsKanban::BoardRepo.new(db, tables: kb.tables, host: config, clock: -> { @now }, known: ->(_) { true })
    repo.save("o/other", KanbanTest.board_hash("mirror_v3"), by: "op", cards_in: ->(*) { {} })
    t = ->(n) { db[:"#{KanbanTest::PREFIX}#{n}"] }
    id = t.call(:cards).insert(project_slug: "o/other", column: "mirror_human_review", position: 0, title: "c",
                               created_by: "op", created_at: 100, updated_at: 100, ack_at: 500, ack_by: OP)
    renamed = { "mirror_human_review" => { "key" => "local_human_review", "label" => "Local: Human review" } }
    repo.rename_columns!(columns: renamed,
                         cards_t: t.call(:cards), activity_t: t.call(:card_activity), by: "migration", slugs: ["o/other"])
    assert_equal ["local_human_review", 500, OP], t.call(:cards).where(id: id).get(%i[column ack_at ack_by])
  end

  def test_the_card_json_of_an_unacknowledged_card_says_null
    assert_nil face[:acknowledged]
  end

  def test_the_acknowledged_activity_kind_is_not_progress
    refute_includes AgentsKanban::Store::PROGRESS_KINDS, "acknowledge"
  end
end

# Acknowledge and sub-boards (card 845 × card 907): the split column is no waiting column, a split is a move to another
# column, and a sub-board's own gate is a gate like any other.
class AcknowledgeSubBoardsTest < Minitest::Test
  include KanbanTest::Setup

  OP = "operator@x"

  def setup
    super
    b = JSON.parse(JSON.generate(kb.board_of("g/r").to_h))
    b["columns"].insert(3, { "key" => "subtickets", "label" => "Subtickets", "type" => "split" })
    b["transitions"] << { "name" => "Move out", "from" => "subtickets", "to" => "*", "by" => "operator" }
    kb.board_save("g/r", b, by: "op")
    @gate = kb.board_of("g/r").waiting.first
  end

  def waiting_ids(slug, group = :by_slug) = kb.waiting_cards([slug]).public_send(group).values.flatten.map { |c| c[:id] }
  def split!(id) = kb.split!(id, by: OP, branch: "epic/x")

  def test_an_epic_in_the_split_column_cannot_be_acknowledged
    id = kb.create(slug: "g/r", title: "epic", by: "op", column: "doing")
    split!(id)
    assert_equal "subtickets", kb.card(id)[:column]
    refute_includes kb.board_of("g/r").waiting, "subtickets", "the split column is no waiting column"
    e = assert_raises(AgentsKanban::Invalid) { kb.acknowledge(id, by: OP) }
    assert_match(/not a waiting column/, e.message)
    assert_nil kb.card_json(kb.card(id))[:acknowledged]
  end

  def test_splitting_an_acknowledged_gate_card_ends_the_acknowledgement_and_it_waits_again_when_the_sub_board_returns_it
    id = kb.create(slug: "g/r", title: "epic", by: "op", column: @gate)
    kb.acknowledge(id, by: OP)
    assert_equal [[], [id]], [waiting_ids("g/r"), waiting_ids("g/r", :acknowledged)]
    split!(id)
    c = kb.card(id)
    assert_equal [@gate, nil, nil], [c[:split_from], c[:ack_at], c[:ack_by]], "a split is a move to another column"
    sub = kb.create(slug: "g/r~#{id}", title: "part", by: "op", column: "todo")
    kb.move(sub, column: "done", by: "op")
    back = kb.card(id)
    assert_equal [@gate, nil, nil], [back[:column], back[:ack_at], back[:split_from]], "the epic is back in its gate"
    assert_equal [[id], []], [waiting_ids("g/r"), waiting_ids("g/r", :acknowledged)], "it waits for the operator again"
  end

  def test_a_sub_card_in_its_sub_boards_gate_is_acknowledged_like_any_card
    epic = kb.create(slug: "g/r", title: "epic", by: "op", column: "doing")
    split!(epic)
    slug = "g/r~#{epic}"
    gate = kb.board_of(slug).waiting.first
    sub = kb.create(slug: slug, title: "part", by: "op", column: gate)
    assert_equal [sub], waiting_ids(slug)
    assert_equal 1, kb.waiting_counts([slug])[:waiting][slug]
    kb.acknowledge(sub, by: OP)
    assert_equal [[], [sub]], [waiting_ids(slug), waiting_ids(slug, :acknowledged)]
    assert_equal [0, 1], [kb.waiting_counts([slug])[:waiting][slug], kb.waiting_counts([slug])[:acknowledged][slug]]
    assert_equal "subtickets", kb.card(epic)[:column], "the epic still waits in the split column"
  end
end
