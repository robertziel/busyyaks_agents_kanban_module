# frozen_string_literal: true

require "test_helper"

# Card 928: a card's links (waits_for / blocks) and holding it with the cards of its chain.
class CardChainTest < Minitest::Test
  include KanbanTest::Setup

  Invalid = AgentsKanban::Invalid

  def content = (@content ||= store(KanbanTest.config("content")))

  def mk(title, **kw) = kb.create(slug: "g/r", title: title, by: "op", column: "todo", **kw)
  def waits(id, s = kb) = s.card_json(s.card(id))[:waits_for].map { |e| [e[:id], e[:via]] }
  def blocks(id, s = kb) = s.card_json(s.card(id))[:blocks].map { |e| [e[:id], e[:via]] }

  def flag(id, reason) = kb.block(id, reason: reason, url: "https://ci.example/x", by: "agent-a")

  def test_the_parent_is_listed_whatever_dependencies_says_and_blocked_by_keeps_its_meaning
    [[kb, "g/r", "todo", "To do", []], [content, "p", "queued", "Queued", nil]].each do |s, slug, col, label, enforced|
      pa = s.create(slug: slug, title: "parent", by: "op", column: col)
      ch = s.create(slug: slug, title: "child", by: "op", parent: pa)
      j = s.card_json(s.card(ch))
      assert_equal [{ id: pa, title: "parent", column: col, column_label: label, done: false, on_hold: false,
                      via: "parent", }], j[:waits_for]
      assert_equal [[ch, "parent"]], s.card_json(s.card(pa))[:blocks].map { |e| [e[:id], e[:via]] }
      assert_equal enforced || [pa], j[:blocked_by], "blocked_by is the ENFORCED unfinished parents"
    end
  end

  def test_a_finished_parent_stays_in_waits_for_done_and_leaves_blocks
    parent = mk("parent")
    child = mk("child", parent: parent)
    kb.move(parent, column: "merged", by: "op")
    assert_equal [true], kb.card_json(kb.card(child))[:waits_for].map { |e| e[:done] }
    assert_equal [child], kb.card_json(kb.card(parent))[:blocks].map { |e| e[:id] }, "an unfinished child still waits"
    kb.move(child, column: "merged", by: "op")
    assert_empty kb.card_json(kb.card(parent))[:blocks], "a finished child waits for nothing"
  end

  def test_an_archived_parent_stays_flagged_archived
    parent = mk("parent")
    child = mk("child", parent: parent)
    kb.archive(parent, by: "op")
    e = kb.card_json(kb.card(child))[:waits_for].first
    assert_equal [parent, true], [e[:id], e[:archived]]
    refute kb.card_json(kb.card(mk("plain")))[:waits_for].any? { |x| x[:archived] }
  end

  def test_a_block_names_the_cards_its_reason_mentions_and_only_those
    a = mk("a")
    b = mk("b")
    c = mk("c")
    flag(a, "Waits for card ##{b} (PR #35) and ##{c} merge; see PR ##{c}, ##{a} and card #999")
    assert_equal [[b, "blocked"], [c, "blocked"]], waits(a), "bare #N is a card here; PR #N never; self and unknown ignored"
    assert_equal [[a, "blocked"]], blocks(b)
    pr = kb.create(slug: "g/r", title: "pr", by: "op")
    d = mk("d")
    flag(d, "needs PR ##{pr}")
    assert_empty waits(d), "PR #N is not a card"
    kb.unblock(a, by: "op")
    assert_empty waits(a), "only while it is blocked"
    assert_empty blocks(b)
  end

  def test_a_bare_number_of_the_handoff_pr_is_not_a_card
    a = mk("a")
    other = mk("other")
    flag(a, "waits for ##{other}")
    assert_equal [[other, "blocked"]], waits(a)
    kb.cards.where(id: a).update(pr_url: "https://github.com/o/r_local/pull/#{other}")
    assert_empty waits(a)
  end

  def test_a_block_that_names_the_parent_wins_over_the_parent_link_and_another_board_is_never_listed
    parent = mk("parent")
    child = mk("child", parent: parent)
    flag(child, "waits for card ##{parent}")
    assert_equal [[parent, "blocked"]], waits(child), "one entry per card, the block wins"
    assert_equal [[child, "blocked"]], blocks(parent)
    kb.unblock(child, by: "op")
    assert_equal [[parent, "parent"]], waits(child), "once unblocked it is the plain parent link again"
    flag(child, "waits for card ##{parent}")
    kb.move(parent, column: "merged", by: "op")
    assert_equal [[parent, "blocked", true]], kb.card_json(kb.card(child))[:waits_for].map { |e| e.values_at(:id, :via, :done) }
    foreign = kb.create(slug: "p", title: "foreign", by: "op")
    kb.cards.where(id: child).update(blocked_reason: "waits for card ##{foreign}")
    assert_equal [[parent, "parent"]], waits(child)
    assert_empty blocks(foreign)
  end

  def test_blocks_leaves_out_every_card_in_a_terminal_column_a_cancelled_parent_stays_in_waits_for
    parent = mk("parent")
    kid = mk("kid", parent: parent)
    named = mk("named")
    flag(named, "waits for card ##{parent}")
    assert_equal [kid, named], blocks(parent).map(&:first)
    kb.move(kid, column: "merged", by: "op")
    assert_equal [named], blocks(parent).map(&:first)
    shape = JSON.parse(JSON.generate(kb.board_of("g/r").to_h))
    shape["columns"] << { "key" => "cancelled", "label" => "Cancelled", "type" => "cancelled" }
    shape["transitions"] << { "name" => "Cancel", "from" => "*", "to" => "cancelled", "by" => "operator" }
    kb.board_save("g/r", shape, by: "op")
    dead = mk("dead", parent: parent)
    flag(mk("dead2"), "waits for card ##{parent}")
    kb.move(dead, column: "cancelled", by: "op")
    assert_equal [named, dead + 1], blocks(parent).map(&:first)
    assert_empty kb.chain(kb.card(parent))[:dependents].select { |e| e[:id] == dead }
    kb.move(parent, column: "cancelled", by: "op")
    held = kb.card_json(kb.card(kid))[:waits_for]
    assert_equal [[parent, "cancelled", false]], held.map { |e| e.values_at(:id, :column, :done) }
  end

  def test_blocks_is_ordered_by_id_and_skips_archived_and_finished_cards
    base = mk("base")
    ids = [mk("x", parent: base), mk("y"), mk("z"), mk("w", parent: base)]
    flag(ids[1], "card ##{base}")
    flag(ids[2], "card ##{base}")
    kb.archive(ids[2], by: "op")
    kb.move(ids[3], column: "merged", by: "op")
    assert_equal [[ids[0], "parent"], [ids[1], "blocked"]], blocks(base)
  end

  def test_the_links_cost_a_fixed_number_of_queries
    count = lambda do
      n = 0
      log = Object.new
      log.define_singleton_method(:info) { |m| n += 1 if m.include?("SELECT") }
      %i[debug warn error].each { |l| log.define_singleton_method(l) { |*| nil } }
      kb.db.loggers << log
      kb.board("g/r")
      kb.db.loggers.delete(log)
      n
    end
    root = mk("root")
    2.times { |i| flag(mk("n#{i}", parent: root), "card ##{root}") }
    few = count.call
    assert_operator few, :>, 3
    20.times { |i| flag(mk("m#{i}", parent: root), "card ##{root}") }
    assert_equal few, count.call
  end

  # ── chain ─────────────────────────────────────────────────────────────────────────────────────

  def test_the_chain_is_transitive_cycle_safe_and_walks_through_a_held_card
    a = mk("a")
    b = mk("b", parent: a)
    c = mk("c", parent: b)
    d = mk("d")
    flag(a, "waits for card ##{d}")
    flag(d, "waits for card ##{c}") # a → d → c → b → a: a cycle through blocked reasons
    kb.hold(b, by: "op")
    ch = kb.chain(kb.card(a))
    assert_equal %i[dependents blockers], ch.keys, "dependents first, then blockers"
    assert_equal [b, c, d], ch[:dependents].map { |e| e[:id] }, "each side is ordered by id"
    assert_equal [b, c, d], ch[:blockers].map { |e| e[:id] }
    assert_equal [false, true, true], ch[:dependents].map { |e| e[:holdable] }
    refute_includes ch[:dependents].flat_map(&:keys), :via
  end

  def test_the_chain_of_a_card_with_no_links_is_empty
    assert_equal({ dependents: [], blockers: [] }, kb.chain(kb.card(mk("lonely"))))
  end

  # ── hold one card or the chain ─────────────────────────────────────────────────────────────────

  def test_holding_a_parent_alone_works_and_its_child_stays_on_the_board
    parent = mk("parent")
    child = mk("child", parent: parent)
    kb.hold(parent, by: "op")
    assert kb.card(parent)[:on_hold_at]
    assert_nil kb.card(child)[:on_hold_at]
    assert_includes kb.board("g/r")["todo"].map { |c| c[:id] }, child
    assert_equal [[parent, true]], kb.card_json(kb.card(child))[:waits_for].map { |e| [e[:id], e[:on_hold]] }
    kb.hold(parent, by: "op", on_hold: false)
    assert_nil kb.card(parent)[:on_hold_at]
  end

  def test_hold_with_also_holds_them_all_in_one_go_with_the_single_hold_effects
    a = mk("a")
    b = mk("b", parent: a)
    c = mk("c", parent: b)
    kb.claim(b, assignee: "agent-a", session: "tl_g_r")
    kb.hold(a, by: "op", also: [b, c])
    assert_equal [true] * 3, [a, b, c].map { |i| !kb.card(i)[:on_hold_at].nil? }
    assert_nil kb.card(b)[:owner_session]
    assert_match(/put on hold in To do — owner session tl_g_r and assignee agent-a released/, kb.activity(b).last[:body])
    assert_equal [a, b, c].sort, kb.board("g/r", on_hold: true)["todo"].map { |x| x[:id] }.sort
  end

  def test_hold_with_also_is_atomic_and_refuses_a_card_outside_the_chain
    a = mk("a")
    b = mk("b", parent: a)
    stray = mk("stray")
    e = assert_raises(Invalid) { kb.hold(a, by: "op", also: [b, stray]) }
    assert_equal "card ##{stray} is not in the chain of card ##{a}", e.message
    assert_equal [nil, nil, nil], [a, b, stray].map { |i| kb.card(i)[:on_hold_at] }
    kb.hold(b, by: "op")
    e = assert_raises(Invalid) { kb.hold(a, by: "op", also: [b]) }
    assert_equal "card ##{b} is already on hold", e.message
    assert_nil kb.card(a)[:on_hold_at]
    merged = mk("merged", parent: a)
    kb.move(merged, column: "merged", by: "op")
    kb.update(merged, { "parent" => a }, by: "op")
    assert_raises(Invalid) { kb.hold(a, by: "op", also: [merged]) }
    assert_match(/itself/, assert_raises(Invalid) { kb.hold(a, by: "op", also: [a]) }.message)
    assert_match(/list of card ids/, assert_raises(Invalid) { kb.hold(a, by: "op", also: "1") }.message)
  end

  def test_a_finished_or_archived_card_of_the_chain_is_not_holdable_and_hold_also_refuses_it
    done = mk("done parent")
    gone = mk("gone parent")
    child = mk("child", parent: done)
    other = mk("other", parent: gone)
    kb.move(done, column: "merged", by: "op")
    kb.archive(gone, by: "op")
    held = kb.chain(kb.card(child))[:blockers].map { |e| e.values_at(:id, :holdable) }
    assert_equal [[done, false]], held, "a finished card stays in the chain but is not holdable"
    assert_equal [[gone, false]], kb.chain(kb.card(other))[:blockers].map { |e| e.values_at(:id, :holdable) }
    e = assert_raises(Invalid) { kb.hold(child, by: "op", also: [done]) }
    assert_equal "card ##{done} is in Merged — its work is over", e.message
    e = assert_raises(Invalid) { kb.hold(other, by: "op", also: [gone]) }
    assert_equal "card ##{gone} is archived", e.message
    assert_nil kb.card(child)[:on_hold_at], "nothing is held when an extra is refused"
    assert_nil kb.card(other)[:on_hold_at]
  end

  def test_a_card_already_on_hold_takes_its_chain_with_also
    a = mk("a")
    b = mk("b", parent: a)
    kb.hold(a, by: "op")
    kb.hold(a, by: "op", also: [b])
    assert_equal [true, true], [a, b].map { |i| !kb.card(i)[:on_hold_at].nil? }
    held = kb.activity(a).count { |x| x[:kind] == "hold" }
    assert_equal 1, held, "the card itself is not held twice"
  end

  def test_release_with_also_releases_the_held_cards_of_the_chain
    a = mk("a")
    b = mk("b", parent: a)
    kb.register_session(session: "tl_g_r", project: "g/r", type: "lead", launcher: "fullclaude", by: "op")
    kb.hold(a, by: "op", also: [b])
    kb.hold(a, by: "op", on_hold: false, also: [b])
    assert_equal [nil, nil], [a, b].map { |i| kb.card(i)[:on_hold_at] }
    assert_equal "tl_g_r", kb.card(b)[:owner_session], "adopted after a release, as a single release is"
    lines = kb.activity(b).select { |x| x[:kind] == "hold" }.map { |x| x[:body] }
    assert_equal "released from hold in To do", lines.last
    e = assert_raises(Invalid) { kb.hold(a, by: "op", on_hold: false, also: [b]) }
    assert_equal "card ##{b} is not on hold", e.message
  end

  def test_the_api_takes_also_strictly_and_the_card_body_carries_the_chain
    root = Dir.mktmpdir("chain-att")
    policy = AgentsKanban::AttachmentPolicy.new(max_bytes: 10, types: "text/plain")
    att = AgentsKanban::Attachments.new(kb, root: root, policy: policy, clock: -> { @now })
    api = AgentsKanban::Api.new(store: kb, attachments: att, markdown: md, projects: ->(_) { nil })
    a = mk("a")
    b = mk("b", parent: a)
    st, body = api.hold(a, { "on_hold" => true, "also" => [b] }, by: "op")
    assert_equal 200, st
    assert_equal [{ id: b, title: "b", column: "todo", column_label: "To do", done: false, on_hold: true, holdable: false }],
                 body[:chain][:dependents]
    assert_empty body[:chain][:blockers]
    bad = [{ "on_hold" => true, "also" => "1" }, { "on_hold" => true, "also" => [1.5] },
           { "on_hold" => true, "extra" => 1 },]
    bad.each do |body|
      assert_equal 422, api.hold(a, body, by: "op").first
    end
  end
end
