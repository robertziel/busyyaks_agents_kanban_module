# frozen_string_literal: true

require "test_helper"

# ONE CARD PER WORKER. A worker filed 16 audit cards through kanban_create (each owned by its
# session), the operator prioritised them and the one worker started 8 of them: the lead never saw them as waiting for
# a worker. agent_types[].max_cards caps the OPEN cards one session owns: at its cap a session creates the next card
# ownerless (the lead dispatches it), is refused a claim / owner pick / spawn beyond it, and adoption skips it.
class MaxCardsTest < Minitest::Test
  include KanbanTest::Setup

  Denied = AgentsKanban::Denied

  def raw_config(cap: 1)
    raw = JSON.parse(File.read(File.join(KanbanTest::ROOT, "fixtures/boards/coding.json")))
    raw["table_prefix"] = KanbanTest::PREFIX
    raw["agent_types"] << {
      "key" => "worker", "label" => "Worker", "launchers" => %w[fullclaude localclaude],
      "model" => { "fullclaude" => "opus", "localclaude" => nil }, "under" => "lead",
      "prompt" => "Worker {session} for {slug}: you own {cards}.",
      "agent_name" => "worker-{session}", "session_name" => "{slug}_worker",
      "takes" => [], "max" => nil, "max_per_project" => nil, "max_cards" => cap,
    }
    raw["agent_types"] << raw["agent_types"].last.merge("key" => "free", "max_cards" => nil, "agent_name" => "free-{session}",
                                                        "session_name" => "{slug}_free")
    raw["agent_types"] << raw["agent_types"].last.merge("key" => "taker", "max_cards" => cap, "takes" => ["queued"],
                                                        "agent_name" => "taker-{session}", "session_name" => "{slug}_taker")
    raw
  end

  def config = (@mc_config ||= AgentsKanban::HostConfig.new(raw_config))

  def lead!(session = "lead1")
    kb.register_session(session: session, project: "g/r", type: "lead", by: "op", launcher: "localclaude")
  end

  def reg(session, type, lead)
    kb.register_session(session: session, project: "g/r", type: type, by: "op", launcher: "localclaude",
                        lead_id: lead[:id])
  end

  def mine(session, title = "c", column: "doing")
    kb.create(slug: "g/r", title: title, by: "worker-#{session}", column: column, owner_session: session, agent: false)
  end

  def setup
    super
    @lead = lead!
    @w = reg("w1", "worker", @lead)
  end

  # ── config ────────────────────────────────────────────────────────────────────────────────────

  def test_config_validates_max_cards
    bad = lambda do |v, type = "worker"|
      r = raw_config
      r["agent_types"].find { |t| t["key"] == type }["max_cards"] = v
      assert_raises(AgentsKanban::ConfigError) { AgentsKanban::HostConfig.new(r) }.message
    end
    [0, -1, "1", 1.5, true].each do |v|
      assert_match(/agent_types\[worker\].max_cards must be null \(no cap\) or an integer >= 1/, bad.(v), v.inspect)
    end
    assert_match(/agent_types\[lead\].max_cards: a lead type owns many cards by design/, bad.(1, "lead"))
    assert_equal [1, nil], [config.agent_type("worker").max_cards, config.agent_type("free").max_cards]
    absent = raw_config.tap { |r| r["agent_types"].find { |t| t["key"] == "free" }.delete("max_cards") }
    assert_nil AgentsKanban::HostConfig.new(absent).agent_type("free").max_cards
    assert_equal 3, AgentsKanban::HostConfig.new(raw_config(cap: 3)).agent_type("worker").max_cards
  end

  # ── create ────────────────────────────────────────────────────────────────────────────────────

  def test_a_session_below_its_cap_owns_what_it_creates
    id = mine("w1")
    assert_equal %w[w1 worker-w1], kb.card(id).values_at(:owner_session, :assignee)
  end

  def test_a_session_at_its_cap_creates_the_next_card_ownerless_and_the_log_says_why
    first = mine("w1")
    id = mine("w1", "audit finding", column: "backlog")
    c = kb.card(id)
    assert_equal [nil, nil, "worker-w1"], [c[:owner_session], c[:assignee], c[:created_by]]
    assert_equal "worker-w1", c[:created_by]
    why = "session w1 already works card ##{first} \\(agent_types\\[worker\\].max_cards 1\\)"
    assert_match(/created in Backlog · not owned: #{why} — the lead dispatches it/, kb.activity(id).first[:body])
    assert_equal [first], kb.open_cards_of("w1", "default").map { |x| x[:id] }
  end

  def test_a_finished_card_frees_the_slot_and_an_uncapped_type_is_unchanged
    done = mine("w1")
    kb.cards.where(id: done).update(column: "merged")
    assert_equal "w1", kb.card(mine("w1", "next"))[:owner_session], "a card in a terminal column is not open"
    reg("f1", "free", @lead)
    3.times { |i| assert_equal "f1", kb.card(mine("f1", "f#{i}"))[:owner_session] }
    u1 = kb.create(slug: "g/r", title: "u1", by: "u", owner_session: "unreg1", column: "doing")
    u2 = kb.create(slug: "g/r", title: "u2", by: "u", owner_session: "unreg1", column: "doing")
    assert_equal %w[unreg1 unreg1], [u1, u2].map { |i| kb.card(i)[:owner_session] }, "an unregistered session has no type"
  end

  # ── claim / set_owner ─────────────────────────────────────────────────────────────────────────

  def test_claim_is_refused_at_the_cap_and_writes_nothing
    first = mine("w1")
    other = kb.create(slug: "g/r", title: "o", by: "op", column: "todo")
    before = [kb.card(other), kb.activity(other).size]
    e = assert_raises(Denied) { kb.claim(other, assignee: "worker-w1", session: "w1") }
    assert_equal "session w1 already owns card ##{first}: one worker per card (agent_types[worker].max_cards 1) — the lead " \
                 "dispatches the rest", e.message.sub(/\A.*?(session w1)/, '\1')
    assert_equal before, [kb.card(other), kb.activity(other).size]
    assert_equal "w1", kb.claim(first, assignee: "worker-w1", session: "w1")[:owner_session], "its own card is no extra"
  end

  def test_set_owner_is_refused_at_the_cap_and_a_cleared_owner_is_not
    first = mine("w1")
    other = kb.create(slug: "g/r", title: "o", by: "op", column: "todo")
    assert_raises(Denied) { kb.set_owner(other, session: "w1", by: "op") }
    assert_nil kb.card(other)[:owner_session]
    kb.set_owner(first, session: "", by: "op")
    assert_equal "w1", kb.set_owner(other, session: "w1", by: "op")[:owner_session]
  end

  # ── spawn / adoption ──────────────────────────────────────────────────────────────────────────

  def test_a_spawn_for_more_cards_than_the_cap_is_refused_before_the_insert
    a = kb.create(slug: "g/r", title: "a", by: "op", column: "todo")
    b = kb.create(slug: "g/r", title: "b", by: "op", column: "todo")
    kb.set_owner(a, session: "", by: "op")
    n = kb.sessions_t.count
    e = assert_raises(Denied) do
      kb.register_session(session: "w2", project: "g/r", type: "worker", by: "x", launcher: "localclaude",
                          lead_id: @lead[:id], for_cards: [a, b], from_owner: nil)
    end
    assert_match(/worker session works at most 1 card.*agent_types\[worker\].max_cards/, e.message)
    assert_equal n, kb.sessions_t.count
    kb.register_session(session: "w2", project: "g/r", type: "worker", by: "x", launcher: "localclaude",
                        lead_id: @lead[:id], for_cards: [a], from_owner: nil)
    assert_equal "w2", kb.card(a)[:owner_session]
  end

  def test_registration_adopts_no_more_than_the_cap_and_adoption_skips_a_full_session
    ids = Array.new(3) { |i| kb.create(slug: "g/r", title: "q#{i}", by: "op", column: "todo") }
    kb.cards.where(id: ids).update(owner_session: nil, owner_socket: nil, assignee: nil)
    t = reg("t1", "taker", @lead)
    assert_equal 1, t[:adopted].size, "a taker with max_cards 1 adopts one card"
    t2 = reg("t2", "taker", @lead)
    assert_equal 1, t2[:adopted].size
    kb.cards.where(id: ids).update(owner_session: nil, owner_socket: nil, assignee: nil)
    kb.cards.where(id: ids[0]).update(owner_session: "t1", owner_socket: "default", assignee: "taker-t1")
    kb.adopt_ownerless
    owners = ids.map { |i| kb.card(i)[:owner_session] }
    assert_equal 1, owners.count("t1"), owners.inspect
    assert_equal 1, owners.count("t2"), owners.inspect
    assert_includes owners, "lead1", "the card nobody may take stays with the lead"
  end

  def test_a_session_that_registers_with_an_open_card_adopts_only_up_to_its_cap
    held = kb.create(slug: "g/r", title: "held", by: "u", owner_session: "t1", column: "doing") # owned before it registers
    free = kb.create(slug: "g/r", title: "q", by: "op", column: "todo")
    kb.cards.where(id: free).update(owner_session: nil, owner_socket: nil, assignee: nil)
    assert_empty reg("t1", "taker", @lead)[:adopted], "its one slot is taken by card ##{held}"
    assert_nil kb.card(free)[:owner_session]
  end

  # the full session is the LEAST loaded taker for the second card: only its cap keeps the card from it
  def test_the_hand_over_passes_a_full_session_even_when_it_has_the_least_cards
    %w[t1 t2].each { |s| reg(s, "taker", @lead) }
    Array.new(3) { |i| kb.create(slug: "g/r", title: "l#{i}", by: "op", column: "doing", owner_session: "lead1") }
    kb.create(slug: "g/r", title: "held", by: "op", column: "doing", owner_session: "t1")
    ids = Array.new(2) { |i| kb.create(slug: "g/r", title: "q#{i}", by: "op", column: "todo") }
    kb.cards.where(id: ids).update(owner_session: nil, owner_socket: nil, assignee: nil)
    kb.adopt_ownerless
    assert_equal %w[lead1 t2], ids.map { |i| kb.card(i)[:owner_session] }.sort
    assert_equal [1, 1], %w[t1 t2].map { |s| kb.open_cards_of(s, "default").size }
  end

  def test_idle_workers_still_means_no_open_card
    assert_equal ["w1"], kb.idle_workers(kb.open_session("lead1"), live: %w[w1]).map { |r| r[:session] }
    id = mine("w1")
    assert_empty kb.idle_workers(kb.open_session("lead1"), live: %w[w1])
    kb.cards.where(id: id).update(column: "merged")
    assert_equal ["w1"], kb.idle_workers(kb.open_session("lead1"), live: %w[w1]).map { |r| r[:session] }
  end

  # ── through the tools ─────────────────────────────────────────────────────────────────────────

  def test_kanban_create_and_kanban_claim_through_tools_obey_the_cap
    tools = AgentsKanban::Tools.new(store: kb, attachments: nil, projects: ->(s) { { slug: s, path: "/x", remote: nil } },
                                    sessions: -> { %w[w1 lead1] }, card_url: CARD_URL)
    call = ->(name, args) { tools.call(name, JSON.parse(JSON.generate(args))) }
    mine("w1")
    made = JSON.parse(call.("kanban_create", project: "g/r", title: "finding", author: "worker-w1", tmux_session: "w1",
                                             column: "backlog"))
    assert_nil kb.card(made["id"])[:owner_session]
    todo = kb.create(slug: "g/r", title: "t", by: "op", column: "todo")
    e = assert_raises(AgentsKanban::Invalid) do
      call.("kanban_claim", id: todo, assignee: "worker-w1", tmux_session: "w1")
    end
    assert_match(/session w1 already owns card #\d+: one worker per card \(agent_types\[worker\].max_cards 1\)/, e.message)
    descs = tools.definitions.to_h { |d| [d[:name], d[:description]] }
    assert_match(/max_cards/, descs.fetch("kanban_create"))
    assert_match(/max_cards/, descs.fetch("kanban_claim"))
  end

  # ── the whole path ────────────────────────────────────────────────────────────────────────────

  def test_a_capped_workers_audit_cards_reach_the_lead_and_wait_for_a_worker
    mine("w1")
    ids = Array.new(3) { |i| mine("w1", "finding #{i}", column: "backlog") }
    assert_equal [nil], ids.map { |i| kb.card(i)[:owner_session] }.uniq
    assert_empty kb.adopt_ownerless, "parked: stays ownerless until the operator prioritises"
    ids.each { |i| assert_nil kb.card(i)[:owner_session] }
    id = ids.first
    kb.move(id, column: "todo", by: "op")
    c = kb.card(id)
    assert_equal ["lead1", nil], c.values_at(:owner_session, :assignee), "the lead adopted it"
    assert kb.waiting_for_worker?(c, kb.board_of("g/r")), "and it waits for a worker"
    assert_nil kb.card(ids[1])[:owner_session], "the others stay parked"
  end

  # ── sub-boards: the cap counts a session's cards on every board of its project ────────

  # w1's card in In progress, split into a sub-board → [epic id, sub-board slug]
  def split_epic!
    b = JSON.parse(JSON.generate(kb.board_of("g/r").to_h))
    b["columns"].insert(3, { "key" => "subtickets", "label" => "Subtickets", "type" => "split" })
    b["transitions"] << { "name" => "Move out", "from" => "subtickets", "to" => "*", "by" => "operator" }
    kb.board_save("g/r", b, by: "op")
    epic = mine("w1", "epic")
    [epic, kb.split!(epic, by: "worker-w1", branch: "card/epic", agent: true)[:slug]]
  end

  def test_a_worker_whose_card_is_split_still_holds_it_and_files_the_sub_cards_ownerless
    epic, sub = split_epic!
    id = kb.create(slug: sub, title: "part", by: "worker-w1", column: "backlog", owner_session: "w1", agent: true)
    assert_equal [nil, nil], kb.card(id).values_at(:owner_session, :assignee)
    assert_match(/session w1 already works card ##{epic}\b/, kb.activity(id).find { |a| a[:kind] == "create" }[:body])
    assert_raises(Denied) { kb.claim(id, assignee: "worker-w1", session: "w1") }
  end

  def test_a_sub_card_fills_a_session_like_a_card_of_the_project
    _, sub = split_epic!
    reg("w2", "worker", @lead)
    part = kb.create(slug: sub, title: "part", by: "op", column: "todo")
    kb.claim(part, assignee: "worker-w2", session: "w2")
    other = kb.create(slug: "g/r", title: "other", by: "op", column: "todo")
    e = assert_raises(Denied) { kb.claim(other, assignee: "worker-w2", session: "w2") }
    assert_match(/already owns card ##{part}\b/, e.message)
    kb.move(part, column: "done", by: "op")
    kb.claim(other, assignee: "worker-w2", session: "w2")
    assert_equal "w2", kb.card(other)[:owner_session]
  end
end
