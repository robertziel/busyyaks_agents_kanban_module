# frozen_string_literal: true

require "test_helper"
require "stringio"

# Approve once CI is green: Approve while CI still runs used to be refused ("approval waits for green CI") and the operator
# had to recheck the ticket again and again. With when_green: true an approval that finds CI still running is STORED and the
# notifier's approval pass carries it out, through the button's own code, the first time CI is green at the pinned head.
class ApproveWhenGreenTest < Minitest::Test
  include KanbanTest::Setup

  class FakeClient
    def notify(**) = { "ok" => true }
    def agents = { "age_s" => 1, "interval_s" => 5, "sessions" => [] }
    def sessions = [{ "name" => "acme_shop" }]
    def dialog(**) = { "ok" => true, "dialog" => nil }
  end

  HANDOFF = { qa: "Open the page at 375 and 1280 px and check the row", pr_url: "https://github.com/o/r/pull/1",
              ci_url: "https://ci.example.com/job/r/1/", ui_change: false, }.freeze
  RUNNING = { number: 7, state: "pending", finished_at: nil, head: "a1a1a1a1a1" }.freeze
  GREEN = { number: 7, state: "success", finished_at: 5, head: "a1a1a1a1a1" }.freeze
  RED = { number: 7, state: "failure", finished_at: 9, head: "a1a1a1a1a1" }.freeze
  LEAD = "claude-shop-lead"
  OP = "operator@x"
  Invalid = AgentsKanban::Invalid

  def setup
    super
    @m = store(board: KanbanTest.board_hash("local_v4", green_ci: true))
    @n = AgentsKanban::Notifier.new(@m, client: FakeClient.new, ci: NoCi.new, clock: -> { @now }, grace: 60,
                                        log: (@log = StringIO.new))
    @id = @m.create(slug: "p", title: "ship", by: "me", column: "doing")
    @m.update(@id, { "assignee" => LEAD }, by: LEAD)
    @m.set_owner(@id, session: "acme_shop", by: LEAD)
    @m.move(@id, transition: "Open local PR", by: LEAD, agent: true)
  end

  def row = db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).first
  def card = @m.card(@id)
  def gate_lines = @m.activity(@id).select { |a| a[:kind] == "gate" }.map { |a| a[:body] }
  def approve_lines = @m.activity(@id).select { |a| a[:kind] == "approve" }.map { |a| a[:body] }
  def stored = row[:approve_when_green_at]
  def hand_off(answer = RUNNING)
    approval_ci.answer = answer
    @m.handoff(@id, **HANDOFF, by: LEAD)
  end

  def store!(**) = @m.approve(@id, by: OP, when_green: true, **)

  def pings(reason) = db[:"#{KanbanTest::PREFIX}card_pings"].where(card_id: @id, reason: reason).count

  def test_a_running_ci_is_stored_by_the_button_and_goes_through_once_green
    hand_off
    assert_raises(Invalid) { @m.approve(@id, by: OP) } # without the flag: refused as ever
    @now += 10
    out = store!
    assert_equal "local_human_review", out[:column]
    assert_equal [OP, "a1a1a1a1a1"], [row[:approve_when_green_by], row[:approve_when_green_head]]
    assert_nil row[:approved_at]
    assert_match(/\Aapproval stored by #{OP}: Local: Human review goes through once CI is green \(PR #7: CI is still running/,
                 gate_lines.last)
    j = @m.card_json(@m.card(@id))
    assert_equal OP, j[:approve_when_green][:by]
    assert_equal "a1a1a1a1a1", j[:approve_when_green][:head]
    @n.watch # still running: nothing happens
    assert_equal ["local_human_review", true], [card[:column], !stored.nil?]
    approval_ci.answer = GREEN
    @n.watch
    assert_equal ["local_merged_pr", OP], card.values_at(:column, :approved_by)
    assert_nil stored
    assert_match(/went through on green CI; approval stored 1970-01-01/, approve_lines.last)
    refute(gate_lines.any? { |l| l.start_with?("ready for your approval") }, "no ready line: it carried itself out")
    assert_equal 1, pings("approve")
    @n.watch # a second pass approves nothing twice
    assert_equal [1, 1], [approve_lines.size, pings("approve")]
  end

  def test_storing_again_keeps_the_first_and_says_nothing_twice
    hand_off
    store!
    at = stored
    @now += 60
    @m.approve(@id, by: "other@x", when_green: true)
    assert_equal [at, OP], [stored, row[:approve_when_green_by]], "the first by and time stay"
    store!
    assert_equal at, stored
    assert_equal 1, gate_lines.count { |l| l.start_with?("approval stored") }
  end

  def test_the_choice_is_explicit_agents_and_force_cannot_make_it
    hand_off
    assert_raises(AgentsKanban::Denied) { @m.move(@id, column: "local_merged_pr", by: LEAD, agent: true, when_green: true) }
    e = assert_raises(AgentsKanban::Denied) { @m.move(@id, transition: "Approve", by: LEAD, agent: true, when_green: true) }
    assert_equal "only the operator stores an approval", e.message
    assert_match(/choose one/, assert_raises(Invalid) { @m.approve(@id, by: OP, force: true, when_green: true) }.message)
    assert_nil stored
  end

  # fail closed: a green answer that names no head cannot show it is the head the reviewer saw
  def test_a_green_answer_with_no_head_keeps_waiting_never_approves_nor_cancels
    hand_off
    store!
    approval_ci.answer = GREEN.except(:head)
    2.times { @n.watch }
    assert_equal ["local_human_review", true], [card[:column], !stored.nil?]
    refute(gate_lines.any? { |l| l.include?("cancelled") })
    approval_ci.answer = GREEN
    @n.watch
    assert_equal "local_merged_pr", card[:column]
  end

  def test_green_approves_at_once_and_a_gate_without_ci_ignores_the_flag
    hand_off(GREEN)
    store!
    assert_equal ["local_merged_pr", nil], [card[:column], stored]
  end

  def test_failure_nochecks_a_host_reason_and_no_pr_are_refused_as_today
    hand_off
    {
      RED => /CI failed/, RUNNING.merge(state: "nochecks") => /no CI checks ran/,
      RUNNING.merge(reason: "o/r PR #7: a prerequisite is not merged") => /a prerequisite is not merged/,
      nil => /no PR whose checks could be read/,
    }.each do |answer, said|
      approval_ci.answer = answer
      assert_match said, assert_raises(Invalid) { store! }.message
      assert_nil stored
    end
    approval_ci.answer = nil
    approval_ci.down = "poller down"
    assert_match(/CI state of card ##{@id} is unknown/, assert_raises(Invalid) { store! }.message)
  end

  def test_unpolled_and_stuck_are_stored_too
    hand_off
    approval_ci.answer = RUNNING.merge(state: "unpolled")
    store!
    assert stored
    @m.unapprove(@id, by: OP)
    approval_ci.answer = RUNNING.merge(state: "stuck", finished_at: 3)
    store!
    assert stored
  end

  def test_a_run_with_no_head_to_pin_is_refused_saying_why
    hand_off
    db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).update(gate_head: nil, gate_state: nil)
    approval_ci.answer = RUNNING.except(:head)
    assert_match(/names no PR head to pin/, assert_raises(Invalid) { store! }.message)
    approval_ci.answer = RUNNING.merge(head: "b2b2b2b2b2") # no handoff head: the answer's head is pinned
    store!
    assert_equal "b2b2b2b2b2", row[:approve_when_green_head]
  end

  def test_a_pr_that_moved_since_the_handoff_is_refused_not_stored
    hand_off
    approval_ci.answer = RUNNING.merge(head: "b2b2b2b2b2")
    assert_match(/new commits since the handoff/, assert_raises(Invalid) { store! }.message)
    assert_nil stored
  end

  def test_red_keeps_the_mark_and_a_green_rerun_of_the_same_head_goes_through
    hand_off
    store!
    approval_ci.answer = RED
    2.times { @n.watch }
    assert stored
    assert_equal 1, pings("gate_red")
    approval_ci.answer = GREEN
    @n.watch
    assert_equal "local_merged_pr", card[:column]
  end

  def test_a_moved_head_cancels_with_a_line_naming_both_and_the_operator_decides_again
    hand_off
    store!
    approval_ci.answer = GREEN.merge(head: "b2b2b2b2b2")
    @n.watch
    assert_nil stored
    assert_equal "local_human_review", card[:column]
    assert_match(/stored approval of #{OP} .* cancelled: the PR is at b2b2b2b, not the a1a1a1a it was stored for/,
                 gate_lines.join("\n"))
    assert_match(/new commits since the handoff/, @m.gate_hold(card, @m.board_of("p")))
  end

  def test_a_handoff_in_place_pins_another_head_cancels_the_same_head_keeps
    hand_off
    store!
    approval_ci.answer = RUNNING
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert stored, "the same head keeps the mark"
    approval_ci.answer = RUNNING.merge(head: "c3c3c3c3c3")
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert_nil stored
    assert_match(/cancelled: the card was handed off again at c3c3c3c, not a1a1a1a/, gate_lines.join("\n"))
  end

  def test_a_question_or_a_block_holds_it_until_cleared
    hand_off
    store!
    @m.ask(@id, question: "which one?", by: LEAD)
    approval_ci.answer = GREEN
    @n.watch
    assert_equal ["local_human_review", true], [card[:column], !stored.nil?]
    @m.comment(@id, body: "this one", author: OP, operator: true)
    @m.block(@id, reason: "upstream", url: "https://example.com/x", by: LEAD)
    @n.watch
    assert_equal "local_human_review", card[:column]
    @m.unblock(@id, by: LEAD)
    @n.watch
    assert_equal "local_merged_pr", card[:column]
  end

  def test_the_mark_survives_a_hold
    hand_off
    store!
    @m.hold(@id, by: OP)
    approval_ci.answer = GREEN
    @n.watch
    assert_equal "local_human_review", card[:column]
    @m.hold(@id, by: OP, on_hold: false)
    @n.watch
    assert_equal "local_merged_pr", card[:column]
  end

  def test_unapprove_cancels_it_with_one_line_and_no_move
    hand_off
    store!
    @m.unapprove(@id, by: OP)
    assert_nil stored
    assert_equal "local_human_review", card[:column]
    assert_equal 1, gate_lines.count { |l| l.include?("cancelled: by #{OP}") }
    approval_ci.answer = GREEN
    @n.watch
    assert_equal "local_human_review", card[:column], "cancelled: nothing goes through"
  end

  def test_force_and_a_drag_approve_at_once_and_clear_it
    hand_off
    store!
    @m.approve(@id, by: OP, force: true)
    assert_equal ["local_merged_pr", nil], [card[:column], stored]
    assert_match(/cancelled: the card moved/, gate_lines.join("\n"))
  end

  def test_any_other_move_and_archive_clear_it
    hand_off
    store!
    @m.move(@id, column: "local_agent_review", by: OP)
    assert_nil stored
    hand_off
    store!
    @m.archive(@id, by: OP)
    assert_nil stored
    assert_match(/cancelled: the card was archived/, gate_lines.join("\n"))
  end

  def test_a_refusal_at_going_through_clears_the_mark_and_the_card_waits_for_the_operator
    hand_off
    store!
    @m.define_singleton_method(:move_check!) { |*, **| raise Invalid, "card ##{@id_x} cannot enter it while it waits" }
    approval_ci.answer = GREEN
    @n.watch
    assert_nil stored
    assert_equal "local_human_review", card[:column]
    assert_match(/refused when CI turned green — card #.* cannot enter it while it waits; the card waits for your approval/,
                 gate_lines.join("\n"))
  end

  def test_a_port_that_is_unavailable_changes_nothing
    hand_off
    store!
    approval_ci.down = "poller down"
    @n.watch
    assert stored
    approval_ci.down = nil
    approval_ci.answer = GREEN
    @n.watch
    assert_equal "local_merged_pr", card[:column]
  end

  def test_the_step_by_its_own_name_and_the_comment_action_store_it_atomically
    hand_off
    @m.move(@id, transition: "Approve", by: OP, when_green: true) # the step's own name
    assert stored
    @m.unapprove(@id, by: OP)
    shape = KanbanTest.board_hash("local_v4", green_ci: true)
    trs = shape["transitions"].map { |t| t["name"] == "Approve" ? t.merge("comment" => true) : t }
    @m.board_save("p", shape.merge("transitions" => trs, "ci_required" => { "o/r" => ["ci"] }), by: "op")
    @m.comment(@id, body: "ship it when green", author: OP, operator: true, transition: "Approve", when_green: true)
    assert stored
    assert_includes @m.activity(@id).map { |a| a[:body] }, "ship it when green"
    @m.unapprove(@id, by: OP)
    approval_ci.answer = RED # refused: the comment is not posted either
    before = @m.activity(@id).size
    assert_raises(Invalid) do
      @m.comment(@id, body: "second", author: OP, operator: true, transition: "Approve", when_green: true)
    end
    assert_equal before, @m.activity(@id).size
    assert_raises(Invalid) { @m.comment(@id, body: "x", author: OP, operator: true, when_green: true) }
  end

  def test_in_place_approval_of_a_card_dragged_unapproved_into_the_gate
    other = @m.create(slug: "p", title: "dragged", by: "me", column: "doing")
    @m.move(other, column: "awaiting_merge", by: OP)
    approval_ci.answer = RUNNING
    @m.approve(other, by: OP, when_green: true)
    row = db[:"#{KanbanTest::PREFIX}cards"].where(id: other).first
    assert_equal [OP, "a1a1a1a1a1"], row.values_at(:approve_when_green_by, :approve_when_green_head)
    approval_ci.answer = GREEN
    @n.watch
    c = @m.card(other)
    assert_equal ["awaiting_merge", OP], [c[:column], c[:approved_by]]
    assert_nil c[:approve_when_green_at]
    line = @m.activity(other).reverse.find { |a| a[:kind] == "approve" }[:body]
    assert_match(/approved in Awaiting merge\).*went through on green CI/, line)
  end

  def test_counts_never_say_it_waits_for_the_operator_not_even_before_the_pass
    hand_off
    base = @m.waiting_counts(["p"]).waiting["p"]
    store!
    # green, the pass has not run: the gate's last view says ready, yet the stored approval is not waiting for the operator
    db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).update(gate_state: "ready")
    counts = @m.waiting_counts(["p"])
    assert_equal [base, 1], [counts.waiting["p"], counts.held["p"]]
    refute(@m.waiting_cards(["p"]).by_slug.fetch("p", []).any? { |c| c[:id] == @id })
    assert(@m.waiting_cards(["p"]).held["p"].any? { |c| c[:id] == @id })
    assert_equal false, @m.card_body(@m.card(@id))[:card][:waiting]
  end

  def test_gate_waits_ci_says_whether_the_hold_is_one_a_stored_approval_waits_out
    hand_off
    j = @m.card_body(@m.card(@id))[:card]
    assert_equal true, j[:gate_waits_ci]
    approval_ci.answer = RED
    @n.watch
    j = @m.card_body(@m.card(@id))[:card]
    assert_equal [false, nil], [j[:gate_waits_ci], j[:approve_when_green]]
  end

  def test_a_cancel_racing_the_pass_wins
    hand_off
    store!
    stale = card # the pass read it
    @m.unapprove(@id, by: OP)
    approval_ci.answer = GREEN
    through = { at: stale[:approve_when_green_at], pr: GREEN }
    assert_nil @m.move(@id, column: "local_merged_pr", by: OP, approval: true, through: through)
    assert_equal "local_human_review", card[:column]
  end

  def api
    @root ||= Dir.mktmpdir("awg-att")
    policy = AgentsKanban::AttachmentPolicy.new(max_bytes: 200, types: "image/png")
    att = AgentsKanban::Attachments.new(@m, root: @root, policy: policy, clock: -> { @now })
    AgentsKanban::Api.new(store: @m, attachments: att, markdown: md, projects: ->(s) { { slug: s, path: @root, remote: nil } })
  end

  def teardown
    FileUtils.rm_rf(@root) if @root
    super
  end

  def test_the_api_takes_when_green_strictly_on_approve_move_and_comment
    hand_off
    a = api
    [{ "when_green" => "yes" }, { "when_green" => 1 }, { "approved" => false, "when_green" => true },
     { "force" => true, "when_green" => true },].each do |body|
      st, j = a.approve(@id, body, by: OP)
      assert_equal 422, st, body.inspect
      assert_match(/when_green|choose one/, j[:error])
    end
    assert_nil stored
    st, j = a.approve(@id, { "when_green" => true }, by: OP)
    assert_equal [200, OP], [st, j[:card][:approve_when_green][:by]]
    assert_equal [200, true], [a.approve(@id, { "approved" => false }, by: OP)[0], stored.nil?] # cancels
    assert_equal 422, a.move(@id, { "transition" => "Approve", "when_green" => "x" }, by: OP)[0]
    assert_equal 200, a.move(@id, { "transition" => "Approve", "when_green" => true }, by: OP)[0]
    assert stored
    assert_equal 422, a.comment(@id, { "body" => "x", "transition" => "Approve", "when_green" => 5 }, by: OP)[0]
    approval_ci.answer = GREEN
    @n.watch
    st, j = a.waiting([{ slug: "p" }])
    assert_equal 200, st
    assert_equal "local_merged_pr", @m.card(@id)[:column]
    assert_nil @m.card_json(@m.card(@id))[:approve_when_green]
    refute_nil j
  end
end
