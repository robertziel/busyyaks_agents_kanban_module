# frozen_string_literal: true

require "test_helper"

# A board's REQUIRED CI CHECKS (SPEC § 2): `ci_required` {repo => [check names]} — the one parser
# (CiRequired), the Board value, its row (boards.ci_required, schema v23), every path that rebuilds a board from rows,
# the reset that keeps it, and the save that refuses a green-CI gate with none (never a load).
class CiRequiredTest < Minitest::Test
  include KanbanTest::Setup
  Invalid = AgentsKanban::Invalid
  CR = AgentsKanban::CiRequired
  WIDGET = { "gitea.example.test/acme/widget_mirror" => ["ci / ci"],
             "Acme/Widget" => ["ci", "CI / Tests (linux, arm64)"], }.freeze

  def t(name) = db[:"#{KanbanTest::PREFIX}#{name}"]
  def repo = AgentsKanban::BoardRepo.new(db, tables: kb.tables, host: config, clock: -> { @now }, known: ->(_) { true })
  def none = ->(*) { {} }
  def coding(ci = nil) = KanbanTest.board_hash("coding").tap { |h| h["ci_required"] = ci if ci }
  def gated(ci = nil)
    KanbanTest.board_hash("coding", green_ci: true).tap { |h| h["ci_required"] = ci if ci }
  end

  # ── the parser ────────────────────────────────────────────────────────────────────────────────

  def test_the_parser_keeps_the_spelling_and_looks_up_case_insensitively
    m = CR.parse!(WIDGET)
    assert_equal WIDGET.keys, m.keys
    assert_equal ["ci", "CI / Tests (linux, arm64)"], CR.lookup(m, "acme/widget"), "a comma inside a name is one name"
    assert_equal ["ci / ci"], CR.lookup(m, "GITEA.example.test/Acme/Widget_Mirror")
    assert_nil CR.lookup(m, "acme/other")
    assert_predicate m, :frozen?
  end

  def test_none_is_empty
    assert_equal({}, CR.parse!(nil))
    assert_equal({}, CR.parse!({}))
  end

  def test_the_parser_refuses_what_is_not_a_repo_or_a_list_of_one_line_names
    bad = lambda do |value, message|
      e = assert_raises(Invalid) { CR.parse!(value) }
      assert_includes e.message, message
    end
    bad.("ci", "ci_required must be a mapping")
    bad.({ "widget" => ["ci"] }, '"widget" is not owner/name or host/owner/name')
    bad.({ "a/b/c/d" => ["ci"] }, "is not owner/name or host/owner/name")
    bad.({ "github.com/acme/widget" => ["ci"] }, "a github.com repo is owner/name, with no host")
    bad.({ "acme/widget" => [] }, "ci_required.acme/widget must be a non-empty list")
    bad.({ "acme/widget" => "ci" }, "must be a non-empty list")
    bad.({ "acme/widget" => [" ci"] }, "no leading or trailing space")
    bad.({ "acme/widget" => ["a\nb"] }, "each one line")
    bad.({ "acme/widget" => [""] }, "must be a non-empty list")
    bad.({ "acme/widget" => %w[ci ci] }, "ci_required.acme/widget lists a check twice")
    bad.({ "acme/widget" => ["ci"], "ACME/Widget" => ["ci"] }, "ci_required lists ACME/Widget twice")
  end

  # ── the board ─────────────────────────────────────────────────────────────────────────────────

  def test_a_board_carries_ci_required_only_when_it_names_some
    plain = AgentsKanban::Board.new(coding, host: config)
    assert_equal({}, plain.ci_required)
    refute_includes plain.to_h.keys, "ci_required", "a board without it stays byte-identical"
    assert_equal KanbanTest.board_hash("coding"), plain.to_h
    assert_equal plain.to_h, AgentsKanban::Board.new(coding({}), host: config).to_h

    b = AgentsKanban::Board.new(coding(WIDGET), host: config)
    assert_equal WIDGET, b.to_h["ci_required"]
    assert_equal ["ci / ci"], b.ci_required_for("gitea.example.test/acme/widget_mirror")
    assert_equal b, AgentsKanban::Board.new(b.to_h, host: config)
    refute_equal plain, b
  end

  def test_a_board_refuses_a_bad_ci_required_and_still_an_unknown_key
    e = assert_raises(Invalid) { AgentsKanban::Board.new(coding("nope" => ["ci"]), host: config) }
    assert_includes e.message, '"nope" is not owner/name or host/owner/name'
    e = assert_raises(Invalid) { AgentsKanban::Board.new(coding.merge("ci" => {}), host: config) }
    assert_equal "board: unknown keys ci", e.message
  end

  # ── the rows (schema v23) ─────────────────────────────────────────────────────────────────────

  def test_v23_adds_the_column_and_a_rollback_to_v22_lacks_it
    s = AgentsKanban::Schema
    assert_operator s::VERSION, :>=, 23
    assert_includes t(:boards).columns, :ci_required
    p = "v23_#{Process.pid}_"
    tables = s.migrate!(db, prefix: p, to: 22)
    refute_includes db.schema(tables[:boards]).map(&:first), :ci_required, "v22 has no boards.ci_required"
    s.migrate!(db, prefix: p, to: 23)
    assert_includes db.schema(tables[:boards]).map(&:first), :ci_required
    db[tables[:boards]].insert(project_slug: "x", updated_by: "a", updated_at: 1, created_at: 1)
    assert_nil db[tables[:boards]].get(:ci_required), "no data step: null = none"
  ensure
    s&.then { |x| x::TABLES.reverse_each { |n| db.drop_table?(:"#{p}#{n}") } }
    db.drop_table?(:"#{p}workflows")
  end

  def test_a_board_round_trips_through_its_row
    r = repo
    r.save("p", coding(WIDGET), by: "op", cards_in: none)
    assert_equal JSON.generate(WIDGET), t(:boards).where(project_slug: "p").get(:ci_required)
    assert_equal WIDGET, r.fetch("p", by: "x").ci_required
    assert_equal WIDGET, r.json("p", by: "x")[:ci_required]
    assert_equal WIDGET, r.fetch_many(%w[p], by: "x").fetch("p").to_h["ci_required"]
    r.save("p", coding, by: "op", cards_in: none)
    assert_nil t(:boards).where(project_slug: "p").get(:ci_required), "a save without it clears it (null = none)"
    assert_equal({}, r.json("p", by: "x")[:ci_required])
  end

  def test_a_table_before_v23_stores_the_board_without_it
    s = AgentsKanban::Schema
    p = "v22_#{Process.pid}_"
    tables = s.migrate!(db, prefix: p, to: 22)
    r = AgentsKanban::BoardRepo.new(db, tables: tables, host: config, clock: -> { @now }, known: ->(_) { true })
    r.save("p", coding(WIDGET), by: "op", cards_in: none)
    assert_equal({}, r.fetch("p", by: "x").ci_required)
  ensure
    s::TABLES.reverse_each { |n| db.drop_table?(:"#{p}#{n}") }
    db.drop_table?(:"#{p}workflows")
  end

  def test_a_stored_value_that_is_not_json_names_the_board
    r = repo
    r.save("p", coding, by: "op", cards_in: none)
    t(:boards).where(project_slug: "p").update(ci_required: "{nope")
    e = assert_raises(Invalid) { r.fetch("p", by: "x") }
    boards = t(:boards).first_source
    assert_equal "the stored ci_required of p is not JSON: set #{boards}.ci_required to NULL for it in the database, " \
                 "then name the checks again", e.message
    # a save and a reset read the stored board first: neither repairs the row, what the message names does
    assert_raises(Invalid) { r.save("p", coding(WIDGET), by: "op", cards_in: none) }
    assert_raises(Invalid) { r.reset("p", by: "op", cards_in: none) }
    t(:boards).where(project_slug: "p").update(ci_required: nil)
    assert_equal WIDGET, r.save("p", coding(WIDGET), by: "op", cards_in: none).ci_required
  end

  def test_the_template_never_carries_one
    e = assert_raises(Invalid) { repo.save(AgentsKanban::Board::TEMPLATE, coding(WIDGET), by: "op", cards_in: none) }
    assert_includes e.message, "the board template names no ci_required"
    %i[boards board_columns board_transitions].each { |n| t(n).delete } # a fresh host: seed! writes the template
    e = assert_raises(Invalid) { repo.seed!(template: coding(WIDGET), projects: [], by: "m") }
    assert_includes e.message, "the board template names no ci_required"
    assert_empty t(:boards).all, "nothing of the refused seed was written"
  end

  def test_reset_keeps_the_projects_own_ci_required
    r = repo
    r.save("p", coding(WIDGET), by: "op", cards_in: none)
    b = r.reset("p", by: "op", cards_in: none)
    assert_equal WIDGET, b.ci_required
    assert_equal WIDGET, r.fetch("p", by: "x").ci_required
    assert_equal r.template.columns.map(&:key), b.keys
    assert_equal({}, r.template.ci_required)
  end

  # the paths that rebuild a board from rows must not lose it
  def test_a_column_rename_keeps_it
    r = repo
    r.save("p", KanbanTest.board_hash("mirror_v3").merge("ci_required" => WIDGET), by: "op", cards_in: none)
    r.rename_columns!(columns: { "mirror_merged" => { "label" => "Merged here" } }, cards_t: t(:cards),
                      activity_t: t(:card_activity), by: "migration")
    b = r.fetch("p", by: "x")
    assert_equal "Merged here", b.label("mirror_merged")
    assert_equal WIDGET, b.ci_required
  end

  def test_the_v3_migration_keeps_it_with_and_without_a_reshape
    r = repo
    r.save("p", KanbanTest.board_hash("coding").merge("ci_required" => WIDGET), by: "op", cards_in: none)
    r.migrate_v3!(cards_t: t(:cards), activity_t: t(:card_activity), by: "migration")
    assert_equal WIDGET, r.fetch("p", by: "x").ci_required
    r.migrate_v3!(cards_t: t(:cards), activity_t: t(:card_activity), by: "migration",
                  reshape: { "p" => { "board" => KanbanTest.board_hash("mirror_v3"), "cards" => {} } })
    b = r.fetch("p", by: "x")
    assert_equal WIDGET, b.ci_required
    assert_includes b.keys, "mirror_merged", "the reshape replaced the columns"
  end

  def test_parked_exits_leaves_the_row_alone
    r = repo
    r.save("p", coding(WIDGET), by: "op", cards_in: none)
    AgentsKanban::Schema.parked_exits!(db, prefix: KanbanTest::PREFIX)
    assert_equal WIDGET, r.fetch("p", by: "x").ci_required
  end

  # ── the save ──────────────────────────────────────────────────────────────────────────────────

  def test_a_save_with_a_green_ci_gate_and_no_ci_required_is_refused_naming_the_column_and_the_key
    m = store
    e = assert_raises(Invalid) { m.board_save("p", gated, by: "operator@x") }
    assert_equal "column human_check, ready: requires_green_ci needs ci_required — the checks that gate each repo's PR " \
                 "({repo => [check names]}); the board names none", e.message
    e = assert_raises(Invalid) { m.board_save("p", gated({}), by: "operator@x") }
    assert_includes e.message, "needs ci_required"
    saved = m.board_save("p", gated("acme/widget" => ["ci"]), by: "operator@x")
    assert_equal({ "acme/widget" => ["ci"] }, saved[:ci_required])
    assert_equal %w[human_check ready], saved[:rules][:green_ci]
  end

  def test_a_stored_board_with_a_green_ci_gate_and_no_ci_required_still_loads
    m = store
    repo.save("p", gated, by: "op", cards_in: none) # the repo is the upgrade: rows written before the key existed
    b = m.board_of("p")
    assert_equal %w[human_check ready], b.green_ci_columns
    assert_equal({}, b.ci_required)
    # and it can be saved again once it names its checks, or without the gate
    m.board_save("p", gated("acme/widget" => ["ci"]), by: "operator@x")
    assert_equal ["ci"], m.board_of("p").ci_required_for("acme/widget")
  end
end
