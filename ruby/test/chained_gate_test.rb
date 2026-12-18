# frozen_string_literal: true

require "test_helper"

# A chained gate: a column an approval step leads into AND the next approval step leaves. Approving the next
# step moves the card out of it, so an approval stored on a card sitting there is never the next step's: it must not
# read as "approved, its agent carries on" and Withdraw must not step the card back past work that already ran.
class ChainedGateTest < Minitest::Test
  include KanbanTest::Setup

  OP = "operator@x"
  AGENT = "claude-shop-lead"

  # local_v4 with Local: Merged turned into a gate the operator leaves: Human review →(Approve)→ Merged →(Open public
  # draft)→ Deploy check →(Open public PR)→ Public: Create PR
  def self.board
    h = KanbanTest.board_hash("local_v4")
    h["columns"].find { |c| c["key"] == "local_merged_pr" }["type"] = "gate"
    t = h["transitions"].find { |x| x["from"] == "local_merged_pr" }
    t["name"] = "Open public draft"
    t["by"] = "operator"
    h
  end

  def setup
    super
    @m = store(board: self.class.board)
    @id = @m.create(slug: "p", title: "ship", by: "me", column: "local_human_review")
    @m.set_owner(@id, session: "acme_shop", by: AGENT)
    @b = @m.board_of("p")
  end

  def card = @m.card(@id)
  def json = @m.card_json(card)
  def raw = @m.send(:cards).where(id: @id).first
  def ping_texts = @m.pending_pings.map { |p| p[:text] }

  def test_board_has_a_chained_gate_and_a_plain_into_gate
    assert @b.chained_gate?("local_merged_pr")
    refute @b.chained_gate?("local_human_review"), "only a step out of it"
    refute @b.chained_gate?("public_create_pr"), "only a step into it"
  end

  def test_approving_into_a_chained_gate_leaves_the_card_unapproved_and_pings_the_owner
    @m.approve(@id, by: OP)
    assert_equal "local_merged_pr", card[:column]
    assert_nil raw[:approved_at], "the stored row"
    assert_nil raw[:approved_by]
    assert_nil json[:approved]
    assert_nil json[:approved_by]
    assert_nil @m.carried_on_json(card, @b)
    line = @m.activity(@id).reverse.find { |a| a[:kind] == "approve" }
    assert_includes line[:body], "the approval ends here"
    assert_includes line[:body], "Open public draft"
    assert_equal 1, ping_texts.grep(/approve|Approve/i).size, "the agent still carries out the step that led in"
  end

  def test_a_stale_approval_in_a_chained_gate_reads_unapproved
    @m.approve(@id, by: OP)
    @m.send(:cards).where(id: @id).update(approved_at: 900, approved_by: OP) # a row stored before the fix
    row = raw
    assert_equal 900, row[:approved_at]
    assert_nil json[:approved], "the card JSON"
    assert_nil json[:approved_by]
    assert_nil @m.carried_on_json(row, @b)
    refute @m.agents_next_step?(row, @b)
    assert_equal "local_merged_pr", @m.approval_pending(row, @b).from
    assert_empty @m.approved_queues([row], { "p" => @b })
  end

  def test_withdraw_in_a_chained_gate_is_refused_and_the_card_stays
    @m.approve(@id, by: OP)
    err = assert_raises(AgentsKanban::Invalid) { @m.unapprove(@id, by: OP) }
    assert_includes err.message, "nothing to withdraw"
    assert_includes err.message, "Open public draft"
    assert_equal "local_merged_pr", card[:column]
  end

  def test_the_next_step_is_approved_from_the_chained_gate
    @m.approve(@id, by: OP)
    @m.approve(@id, by: OP)
    assert_equal "deploy_check", card[:column]
  end
end
