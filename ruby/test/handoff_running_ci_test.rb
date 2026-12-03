# frozen_string_literal: true

require "test_helper"
require "stringio"

# Hand off while CI runs: a handoff into a gate whose approval waits for green CI no longer waits for a run in
# progress. CI still running on a head the host names → the card enters the gate held "waiting for CI" with that head
# pinned; the operator's Approve still refuses anything but green; the watch pass says "ready for your approval" once it
# turns green and pings the owner once when it turns red. Unread, red, stuck, a host refusal or a run with no head are
# refused as before. From inside such a gate the agent hands off again in place (a fix pushed after red, new commits
# reviewed since the handoff), re-pinning the head.
class HandoffRunningCiTest < Minitest::Test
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
  LEAD = "claude-shop-lead"

  def setup
    super
    @m = store(board: KanbanTest.board_hash("local_v4", green_ci: true))
    @n = AgentsKanban::Notifier.new(@m, client: FakeClient.new, ci: NoCi.new, clock: -> { @now }, grace: 60,
                                        log: StringIO.new)
    @id = @m.create(slug: "p", title: "ship", by: "me", column: "doing")
    @m.update(@id, { "assignee" => LEAD }, by: LEAD)
    @m.set_owner(@id, session: "acme_shop", by: LEAD)
    @m.move(@id, transition: "Open local PR", by: LEAD, agent: true)
  end

  def row = db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).first
  def gate_lines = @m.activity(@id).select { |a| a[:kind] == "gate" }.map { |a| a[:body] }
  def handoff_lines = @m.activity(@id).select { |a| a[:kind] == "handoff" }.map { |a| a[:body] }
  def red_pings = db[:"#{KanbanTest::PREFIX}card_pings"].where(card_id: @id, reason: "gate_red").count
  def hold = @m.gate_hold(@m.card(@id), @m.board_of("p"))
  def approve! = @m.approve(@id, by: "operator@x")

  def test_a_running_ci_hands_off_held_and_the_approve_waits_for_green
    approval_ci.answer = RUNNING
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert_equal ["local_human_review", "a1a1a1a1a1", "PR #7: CI is still running"],
                 [row[:column], row[:gate_head], row[:gate_state]]
    assert_equal "PR #7: CI is still running", hold
    assert_match(/CI still running — waits in the gate until green\z/, handoff_lines.last)
    e = assert_raises(AgentsKanban::Invalid) { approve! }
    assert_match(/\Anot approved \(Local: Human review → Local: Merged\): PR #7 .* CI is still running/, e.message)
    approval_ci.answer = GREEN
    @n.watch
    assert_equal ["ready for your approval: Local: Human review, CI green (was: PR #7: CI is still running)"], gate_lines
    assert_nil hold
    approve!
    assert_equal "local_merged_pr", @m.card(@id)[:column]
  end

  # the pin is what keeps an unreviewed commit out: green on ANOTHER head after a running handoff is held
  def test_green_on_a_new_head_is_held_until_handed_off_again_in_place
    approval_ci.answer = RUNNING
    @m.handoff(@id, **HANDOFF, by: LEAD)
    approval_ci.answer = GREEN.merge(head: "b2b2b2b2b2")
    @n.watch
    assert_equal "new commits since the handoff (a1a1a1a → b2b2b2b): the reviewer has not seen them", hold
    assert_match(/new commits since the handoff/, assert_raises(AgentsKanban::Invalid) { approve! }.message)
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert_equal %w[local_human_review b2b2b2b2b2 ready], [row[:column], row[:gate_head], row[:gate_state]]
    assert_match(/\Ahanded to Local: Human review again \(in place\):/, handoff_lines.last)
    approve!
    assert_equal "local_merged_pr", @m.card(@id)[:column]
  end

  # red in the gate: the owner is pinged once; the fix is handed off again in place while its CI runs
  def test_red_after_a_running_handoff_pings_once_and_the_fix_hands_off_in_place
    approval_ci.answer = RUNNING
    @m.handoff(@id, **HANDOFF, by: LEAD)
    approval_ci.answer = RUNNING.merge(state: "failure", finished_at: 9)
    2.times { @n.watch }
    assert_equal ["PR #7: CI failed", 1], [hold, red_pings]
    approval_ci.answer = RUNNING.merge(head: "c3c3c3c3c3")
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert_equal ["c3c3c3c3c3", "PR #7: CI is still running"], [row[:gate_head], row[:gate_state]]
  end

  def test_unread_red_stuck_a_refusal_or_a_run_with_no_head_is_still_refused
    {
      RUNNING.except(:head) => "PR #7 of card ##{@id} — CI is still running",
      RUNNING.merge(head: "") => "PR #7 of card ##{@id} — CI is still running",
      RUNNING.merge(state: "failure", finished_at: 5) => "PR #7 of card ##{@id} — CI failed",
      RUNNING.merge(state: "stuck", finished_at: 5) =>
        "PR #7 of card ##{@id} — CI is stuck (pending longer than the host allows)",
      { number: 7, state: "unpolled", finished_at: nil, head: "a1a1a1a1a1" } =>
        "PR #7 of card ##{@id} — CI not read yet (asked now — hand off again in a minute)",
      RUNNING.merge(state: "blocked", reason: "ci_url x is not the build of a1a1a1a") =>
        "card ##{@id} — ci_url x is not the build of a1a1a1a",
      RUNNING.merge(rebase: { state: "conflicts", base: "local", base_sha: "e5e5e5e5e5" }) =>
        "card ##{@id} — PR #7 conflicts with local (e5e5e5e): rebase it and re-run CI",
    }.each do |answer, said|
      approval_ci.answer = answer
      e = assert_raises(AgentsKanban::Invalid) { @m.handoff(@id, **HANDOFF, by: LEAD) }
      assert_equal "not handed off (→ Local: Human review): #{said}; hand off once CI is green", e.message
      assert_equal ["local_agent_review", nil], [row[:column], row[:handoff_at]]
    end
  end

  # the host's wording of a run (several PRs: which one runs) is its hold, not a refusal
  def test_a_running_answer_with_the_hosts_words_is_accepted_and_held_with_them
    approval_ci.answer = RUNNING.merge(reason: "o/r PR #7: CI is still running", head: "a1a1a1a1a1+d4d4d4d4d4")
    @m.handoff(@id, **HANDOFF, by: LEAD)
    assert_equal ["local_human_review", "a1a1a1a1a1+d4d4d4d4d4", "o/r PR #7: CI is still running"],
                 [row[:column], row[:gate_head], row[:gate_state]]
  end

  def test_a_handoff_in_place_is_refused_once_approved_flagged_blocked_or_in_a_gate_with_no_ci
    approval_ci.answer = GREEN
    @m.handoff(@id, **HANDOFF, by: LEAD)
    @m.ask(@id, question: "which one?", by: LEAD)
    assert_match(/waits for the operator's answer/,
                 assert_raises(AgentsKanban::Denied) { @m.handoff(@id, **HANDOFF, by: LEAD) }.message)
    @m.comment(@id, body: "this one", author: "operator@x", operator: true)
    @m.block(@id, reason: "upstream", url: "https://example.com/x", by: LEAD)
    assert_match(/is blocked \(external\): upstream/,
                 assert_raises(AgentsKanban::Denied) { @m.handoff(@id, **HANDOFF, by: LEAD) }.message)
    @m.unblock(@id, by: LEAD)
    approve!
    @m.move(@id, column: "local_human_review", by: "operator@x") # dragged back, then approved in place
    db[:"#{KanbanTest::PREFIX}cards"].where(id: @id).update(approved_at: Time.now.to_i)
    e = assert_raises(AgentsKanban::Denied) { @m.handoff(@id, **HANDOFF, by: LEAD) }
    assert_equal "card ##{@id} is in Local: Human review: a handoff in place is only into an unapproved gate whose " \
                 "approval waits for green CI", e.message
  end

  # naming the card's own column is a handoff in place too: never a way round the gate rules
  def test_naming_the_cards_own_column_outside_a_ci_gate_is_refused
    e = assert_raises(AgentsKanban::Denied) { @m.handoff(@id, **HANDOFF, column: "local_agent_review", by: LEAD) }
    assert_match(/a handoff in place is only into an unapproved gate whose approval waits for green CI/, e.message)
  end
end
