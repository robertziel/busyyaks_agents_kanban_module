# frozen_string_literal: true

require "test_helper"

class CardLinksTest < Minitest::Test
  CL = AgentsKanban::CardLinks
  REPO = "https://github.com/acme/shop"
  CARDS = { 4 => "acme/shop", 6 => "acme/shop", 10 => "acme/shop", 197 => "acme/shop", 77 => "o/other" }.freeze

  # The host's git port (CardLinks runs no git): branches, the default ref and which ref has a file, from a table.
  # files: {file => [refs that have it]}; asked records every files_at call.
  class FakeGit
    attr_reader :asked

    def initialize(branches: [], default: "master", files: {})
      @branches = branches.to_set
      @default = default
      @files = files
      @asked = []
    end

    def branches(_project) = @branches
    def default_ref(_project) = @default

    def files_at(project, refs, files)
      @asked << [project[:slug], refs, files]
      files.each_with_object({}) { |f, h| (r = refs.find { |x| @files.fetch(f, []).include?(x) }) && h[f] = r }
    end
  end

  NOGIT = FakeGit.new

  def refs(repo: REPO, pr_url: nil, activity: [148, 197, 200], cards: CARDS)
    CL::Refs.new(repo: repo, pr_url: pr_url, activity_ids: activity.to_set, slug: "acme/shop",
                 card_slugs: ->(ids) { cards.slice(*ids) },
                 card_path: ->(slug, id) { "/projects/#{slug}?tab=board&card=#{id}" })
  end

  def chips(html)
    html.scan(%r{<a class="gh-ref gh-(\w+)" href="([^"]+)"[^>]*>.*?<span>([^<]*)</span></a>})
        .map { |k, u, s| [k, CGI.unescapeHTML(u), s] }
  end

  def link(html, r = refs) = chips(CL.linkify(html, [], refs: r))

  def test_repo_existing_branches_sites_urls_and_commits
    project = { slug: "acme/site", path: "/checkouts/site", remote: "git@github.com:acme/shop.git" }
    card = { title: "main belongs to shop.example.com and production to kamal; make main + shop branch", notes: "see https://ci.example.com/job/1. and operator@example.com" }
    commits = ->(shas) { shas.include?("abcdef12") ? { "abcdef12" => { sha: "abcdef1234", subject: "fix radar" } } : {} }
    git = FakeGit.new(branches: %w[master production])
    by = CL.build(card, ["merged in abcdef12"], project, commits: commits, git: git).group_by { |l| l[:kind] }
    assert_equal "https://github.com/acme/shop", by["repo"].first[:url]
    assert_equal ["production"], by["branch"].map { |l| l[:label] }
    assert_equal ["https://shop.example.com"], by["site"].map { |l| l[:url] }
    assert_equal ["https://ci.example.com/job/1"], by["url"].map { |l| l[:url] }
    assert_equal "https://github.com/acme/shop/commit/abcdef1234", by["commit"].first[:url]
    assert_equal [["site", "https://example.com"]], CL.build({ title: "deploy example.com", notes: "" }, [], { slug: "x", path: "/nope", remote: nil }, commits: ->(_) { {} }, git: NOGIT).map { |l| [l[:kind], l[:url]] }
    assert_nil CL::Github.repo_url("https://gitlab.com/o/r.git")
    assert_equal "https://github.com/o/r/commit/abc", CL::Github.commit_url("ssh://git@github.com/o/r", "abc")
  end

  def test_files_on_named_branch_pr_lists_and_handoff_links
    project = { slug: "p", path: "/checkouts/p", remote: "https://github.com/o/r.git" }
    card = { title: "t", notes: "", pr_url: "https://github.com/o/r/pull/100", ci_url: "https://jenkins.example.com/job/shop/job/main/42/" }
    text = "on chore/cleanup: Runbook docs/runbook.md, pin config/x.rb:16. Open PRs: #93,84, and #7"
    git = FakeGit.new(branches: %w[master chore/cleanup], files: { "docs/runbook.md" => ["chore/cleanup"] })
    links = CL.build(card, [text], project, commits: ->(_) { {} }, git: git)
    by = links.group_by { |l| l[:kind] }
    # one port call for every path the text names, the branches it names first, HEAD last
    assert_equal [["p", %w[chore/cleanup HEAD], %w[docs/runbook.md config/x.rb]]], git.asked
    assert_equal [["repo", "p"], ["pr", "#100"], ["ci", "jenkins · shop / main #42"]],
                 links.first(3).map { |l| [l[:kind], l[:label]] }
    assert_equal ["https://github.com/o/r/blob/chore/cleanup/docs/runbook.md"], by["file"].map { |l| l[:url] }
    assert_equal %w[#100 #93 #84 #7], by["pr"].map { |l| l[:label] }
  end

  # a file on HEAD links to the checked-out branch's name; ".." paths are never asked of the port
  def test_file_on_head_uses_the_default_ref_and_dot_dot_is_never_asked
    project = { slug: "p", path: "/checkouts/p", remote: "https://github.com/o/r.git" }
    git = FakeGit.new(default: "trunk", files: { "lib/a.rb" => ["HEAD"] })
    links = CL.build({ title: "see lib/a.rb and ../etc/passwd.txt", notes: "" }, [], project, commits: ->(_) { {} }, git: git)
    assert_equal ["https://github.com/o/r/blob/trunk/lib/a.rb"], links.select { |l| l[:kind] == "file" }.map { |l| l[:url] }
    assert(git.asked.all? { |_, _, files| files.none? { |f| f.include?("..") } })
  end

  # the port is required: no host git means no build, never a silent reader of its own
  def test_build_without_a_git_port_is_refused
    assert_raises(ArgumentError) { CL.build({ title: "x", notes: "" }, [], nil, commits: ->(_) { {} }) }
    refute_respond_to CL, :branches
    refute_respond_to CL, :file_at?
    refute CL.const_defined?(:GIT_ENV)
  end

  # a port that cannot read the checkout raises; build passes the error on (the host shows it), never a guess
  def test_a_failing_port_raises_through_build
    bad = Object.new
    def bad.branches(_) = raise(IOError, "checkout unreadable")
    project = { slug: "p", path: "/checkouts/p", remote: "https://github.com/o/r.git" }
    e = assert_raises(IOError) { CL.build({ title: "main", notes: "" }, [], project, commits: ->(_) { {} }, git: bad) }
    assert_equal "checkout unreadable", e.message
  end

  def test_ci_label_unescapes_a_multibranch_job_name
    assert_equal "jenkins · busyyaks / card/166-approve-from-workflow #1",
                 CL.ci_label("https://jenkins.example.com/job/busyyaks/job/card%252F166-approve-from-workflow/1/")
    assert_equal "jenkins · shop / main #42", CL.ci_label("https://jenkins.example.com/job/shop/job/main/42/")
    assert_equal "jenkins.example.com", CL.ci_label("https://jenkins.example.com/view/x")
    assert_equal "jenkins · żó/ó #1", CL.ci_label("https://j/job/żó%252F%C3%B3/1/")   # raw UTF-8 beside escapes
    assert_equal "jenkins · a%41b #1", CL.ci_label("https://j/job/a%252541b/1/")       # never decoded a third time
  end

  def test_linkify_code_spans_paths_domains_prs_but_not_plain_branch_words_or_code_blocks
    links = [
      { kind: "branch", label: "production", url: "https://g/tree/production" },
      { kind: "branch", label: "chore/x", url: "https://g/tree/chore/x" },
      { kind: "file", label: "docs/run.md", url: "https://g/blob/chore/x/docs/run.md" },
      { kind: "site", label: "site.example", url: "https://site.example" },
      { kind: "pr", label: "#93", url: "https://g/pull/93" },
      { kind: "commit", label: "abc1234 fix", url: "https://g/commit/abc1234" },
    ]
    html = "<p>on <code>chore/x</code> see docs/run.md and site.example, PR #93, fix abc1234; production stays. " \
           "<code>production</code></p><pre><code>docs/run.md</code></pre>"
    out = CL.linkify(html, links, refs: refs(repo: "https://g"))
    anchor = '<a class="gh-ref gh-branch" href="https://g/tree/chore/x" target="_blank" rel="noopener">'
    assert_match %r{#{anchor}<svg[^>]*>.*?</svg><code>chore/x</code></a>}, out
    assert_includes out, %(href="https://site.example")
    assert_includes out, %(href="https://g/pull/93")
    assert_includes out, %(<code class="gh-sha">abc1234</code><span class="gh-subj">fix</span>)
    assert_includes out, "; production stays.", "a plain-text branch word stays a word"
    assert_includes out, "<pre><code>docs/run.md</code></pre>", "code blocks untouched"
  end

  def test_hash_references_resolve_against_this_card_and_board
    assert_equal [["comment", "#a-148", "#148"], ["comment", "#a-197", "#197"]], link("<p>table in #148. Waiting on #197.</p>")
    assert_equal [["pr", "#{REPO}/pull/12", "#12"], ["pr", "#{REPO}/pull/13", "13"], ["pr", "#{REPO}/pull/42", "42"]],
                 link("<p>PR #12, PR 13, pull/42</p>")
    assert_equal [], link("<p>PR #148 and PR-1 secrets</p>", refs(repo: nil)), "no repo → no PR URL to build"
    assert_equal [["card", "/projects/acme/shop?tab=board&card=6", "#6"]], link("<p>PR-1…PR-6; listed in (#6)</p>")
    r = refs(pr_url: "https://github.com/acme/shop/pull/100", activity: [98, 100])
    assert_equal [["pr", "https://github.com/acme/shop/pull/100", "#100"], ["comment", "#a-98", "#98"]],
                 link("<p>pre-#100 main; comment #98</p>", r)
    assert_equal [["card", "/projects/o/other?tab=board&card=77", "#77"]], link("<p>Card #77</p>")
    assert_equal [], link("<p>#77 is on another board, #555 is nothing</p>")
    html = %(<p><a href="https://x">PR #12</a> <code>#148</code> it&#39;s</p><pre><code>#148 PR #12</code></pre>)
    assert_equal html, CL.linkify(html, [], refs: refs)
  end

  # a card chip names its card for the React CardPeek (data-card-id); no other chip does
  def test_card_chips_carry_their_card_id
    out = CL.linkify("<p>card #77, #6, comment #148, PR #12</p>", [], refs: refs)
    assert_includes out, %(href="/projects/o/other?tab=board&amp;card=77" title="card #77" data-card-id="77">)
    assert_includes out, %(href="/projects/acme/shop?tab=board&amp;card=6" title="card #6" data-card-id="6">)
    assert_equal 2, out.scan("data-card-id").size
  end

  # outside a card (a report, a note: no board) only "card #N" names a card — a bare #N that is no card stays text, never
  # a link to a board that is not there
  def test_without_a_board_a_bare_number_is_no_card
    r = CL::Refs.new(repo: nil, activity_ids: Set.new, slug: nil, card_slugs: ->(ids) { CARDS.slice(*ids) },
                     card_path: ->(slug, id) { "/projects/#{slug}?tab=board&card=#{id}" })
    assert_equal [["card", "/projects/acme/shop?tab=board&card=6", "#6"]], link("<p>#12, #6 and card #6</p>", r)[0, 1]
    assert_equal 1, link("<p>#12, #6 and card #6</p>", r).size
  end

  # a question's option (plain text) split at the cards it mentions — the chips' rule: "card #N" on any board, a bare #N
  # on this board that is no activity here; PR / comment refs and unknown numbers stay text
  def test_card_mention_parts_split_plain_text_at_the_cards_it_names
    assert_equal [{ text: "Hold " }, { text: "#6", card: 6 }, { text: " until " }, { text: "#10", card: 10 },
                  { text: " is public" },],
                 CL.card_mention_parts("Hold #6 until #10 is public", refs)
    assert_equal [{ text: "Publish card " }, { text: "#77", card: 77 }, { text: " first, see comment #148 and PR #12" }],
                 CL.card_mention_parts("Publish card #77 first, see comment #148 and PR #12", refs)
    assert_equal [{ text: "#197 is an activity here; #77 is on another board; #555 is nothing" }],
                 CL.card_mention_parts("#197 is an activity here; #77 is on another board; #555 is nothing", refs)
    assert_equal [{ text: "no refs at all" }], CL.card_mention_parts("no refs at all", refs)
    assert_equal [], CL.card_mention_parts("", refs)
    assert_equal [{ text: "é " }, { text: "#4", card: 4 }], CL.card_mention_parts("é #4", refs), "char offsets, not bytes"
  end

  # the work's PRs live on the handoff pr_url's repo (a private *_local repo, not origin)
  def test_pr_references_follow_the_handoff_repo_and_full_urls_are_never_rewritten
    local = "https://github.com/o/widgets_local"
    r = refs(repo: "https://github.com/o/widgets", pr_url: "#{local}/pull/1", activity: [])
    assert_equal [["pr", "#{local}/pull/1", "#1"], ["pr", "#{local}/pull/2", "2"], ["pr", "#{local}/pull/3", "3"]],
                 link("<p>PR #1, PR 2, pull/3</p>", r)
    # a full PR URL keeps its own target: autolinked it becomes that repo's chip, bare text without a scheme stays text
    html = %(<p><a href="#{local}/pull/1">#{local}/pull/1</a> and github.com/o/other/pull/7</p>)
    out = CL.linkify(html, [], refs: r)
    title = "o/widgets_local · #{local}/pull/1"
    assert_includes out, %(<a class="gh-ref gh-pr" href="#{local}/pull/1" target="_blank" rel="noopener" title="#{title}">)
    assert_includes out, "<span>widgets_local#1</span></a> and github.com/o/other/pull/7</p>"
    # build: the PR chips of the text go to that repo too
    card = { title: "see PR #2", notes: "", pr_url: "#{local}/pull/1" }
    project = { slug: "o/widgets", path: "/checkouts/widgets", remote: "git@github.com:o/widgets.git" }
    links = CL.build(card, [], project, commits: ->(_) { {} }, git: NOGIT)
    assert_equal ["#{local}/pull/1", "#{local}/pull/2"], links.select { |l| l[:kind] == "pr" }.map { |l| l[:url] }
    assert_nil CL.pr_repo("https://jenkins.example/job/x/1/")
  end

  # a host with another git host passes its web port (`web:`): the repo, branch, file, commit and PR URLs are
  # its own, nothing of GitHub's is built for a repo on it
  class GiteaWeb
    BASE = "https://gitea.example.test"

    def repo_url(remote) = remote.to_s[%r{gitea\.example\.test[:/]([\w.-]+/[\w.-]+?)(?:\.git)?\z}, 1]&.then { "#{BASE}/#{_1}" }
    def commit_url(remote, sha) = repo_url(remote)&.then { "#{_1}/commit/#{sha}" }
    def branch_url(repo, branch) = "#{repo}/src/branch/#{branch}"

    def blob_url(repo, ref, path, project)
      return "#{repo}/src/branch/#{ref}/#{path}" unless ref == "HEAD"

      project[:detached_sha] && "#{repo}/src/commit/#{project[:detached_sha]}/#{path}"
    end

    def pr_segment(_repo) = "pulls"
    def pr_repo?(repo) = repo.start_with?("#{BASE}/", "https://github.com/")
  end

  def test_build_and_refs_use_the_hosts_web_port
    git = FakeGit.new(branches: %w[feat/x], default: "main", files: { "docs/a.md" => ["HEAD"] })
    project = { slug: "acme/w", path: "/checkouts/w", remote: "git@gitea.example.test:acme/w.git" }
    card = { title: "feat/x, docs/a.md, PR #4 and abc1234", notes: "" }
    commits = ->(_) { { "abc1234" => { sha: "abc1234" + "0" * 33, subject: "s" } } }
    links = CL.build(card, [], project, commits: commits, git: git, web: GiteaWeb.new)
    assert_equal ["#{GiteaWeb::BASE}/acme/w", "#{GiteaWeb::BASE}/acme/w/src/branch/feat/x",
                  "#{GiteaWeb::BASE}/acme/w/src/branch/main/docs/a.md", "#{GiteaWeb::BASE}/acme/w/pulls/4",
                  "#{GiteaWeb::BASE}/acme/w/commit/abc1234#{'0' * 33}",], links.map { |l| l[:url] }
    r = CL::Refs.new(repo: "#{GiteaWeb::BASE}/acme/w", activity_ids: Set.new, slug: nil, card_slugs: ->(_) { {} },
                     card_path: ->(*) { "/" }, web: GiteaWeb.new)
    assert_equal ["pr", "#{GiteaWeb::BASE}/acme/w/pulls/9"], r.pr_link(9), "no handoff URL: the host's own path word"
    # no web port = GitHub's, as before: a Gitea remote gets no links at all
    plain = CL.build({ title: "feat/x", notes: "" }, [], project, commits: ->(_) { {} }, git: git)
    assert_empty plain.select { |l| l[:kind] == "branch" }
  end

  # on a detached checkout the host links a file by commit; on an unborn one there is no file link
  def test_a_file_on_a_detached_or_unborn_checkout_goes_by_the_hosts_port
    git = FakeGit.new(default: "HEAD", files: { "docs/a.md" => ["HEAD"] })
    card = { title: "see docs/a.md", notes: "" }
    project = { slug: "acme/w", path: "/checkouts/w", remote: "git@gitea.example.test:acme/w.git" }
    files = lambda do |extra|
      CL.build(card, [], project.merge(extra), commits: ->(_) {
 {} }, git: git, web: GiteaWeb.new).select { _1[:kind] == "file" }
    end
    assert_equal ["#{GiteaWeb::BASE}/acme/w/src/commit/#{'e5' * 20}/docs/a.md"], files.call(detached_sha: "e5" * 20).map { _1[:url] }
    assert_empty files.call({}), "unborn: no file link"
    github = { slug: "o/w", path: "/checkouts/w", remote: "git@github.com:o/w.git" }
    assert_equal ["https://github.com/o/w/blob/HEAD/docs/a.md"],
                 CL.build(card, [], github, commits: ->(_) { {} }, git: git).select { _1[:kind] == "file" }.map { _1[:url] },
                 "GitHub takes HEAD as it did"
  end

  # a Gitea handoff pr_url (/pulls/N): the card's PR chip, and the "PR #N" references, follow its repo and path
  def test_pr_references_follow_a_gitea_handoff_url
    gitea = "https://gitea.example.test/acme/widgets_local"
    r = refs(repo: "https://github.com/o/widgets", pr_url: "#{gitea}/pulls/1", activity: [])
    r.web = GiteaWeb.new
    assert_equal [["pr", "#{gitea}/pulls/1", "#1"], ["pr", "#{gitea}/pulls/2", "2"]], link("<p>PR #1, PR 2</p>", r)
    card = { title: "see PR #2", notes: "", pr_url: "#{gitea}/pulls/1" }
    project = { slug: "o/widgets", path: "/checkouts/widgets", remote: "git@gitea.example.test:o/widgets.git" }
    links = CL.build(card, [], project, commits: ->(_) { {} }, git: NOGIT, web: GiteaWeb.new)
    assert_equal [["#1", "#{gitea}/pulls/1"], ["#2", "#{gitea}/pulls/2"]],
                 links.select { |l| l[:kind] == "pr" }.map { |l| l.values_at(:label, :url) }
    assert_equal gitea, CL.pr_repo("#{gitea}/pulls/1", GiteaWeb.new)
    assert_nil CL.pr_repo("#{gitea}/issues/1", GiteaWeb.new)
    assert_nil CL.pr_repo("#{gitea}/pulls/1"), "GitHub's port does not know that host"
    # chips for written-out URLs are GitHub's (SPEC § card links): a Gitea URL stays a plain link
    html = %(<p><a href="#{gitea}/pulls/1">#{gitea}/pulls/1</a></p>)
    refute_includes CL.linkify(html, [], refs: r), "gh-ref"
  end

  # a card's pr_url is an agent's; "PR #N" links only to hosts the web port knows, else the repo's own
  def test_a_pr_url_on_a_host_the_port_does_not_know_never_becomes_the_base_of_pr_references
    evil = "https://evil.example.test/o/r/pulls/1"
    repo = "https://github.com/o/widgets"
    [nil, GiteaWeb.new].each do |web|
      r = refs(repo: repo, pr_url: evil, activity: [])
      r.web = web if web
      assert_equal [["pr", "#{repo}/#{web ? 'pulls' : 'pull'}/2", "2"]], link("<p>PR 2</p>", r).reject { _1[1] == evil }
      assert_nil CL.pr_repo(evil, web || CL::Github)
    end
  end

  def test_github_urls_written_out_become_chips_and_links_with_text_stay
    base = "https://github.com/acme/engine"
    html = %(<p><a href="#{base}/pull/61">#{base}/pull/61</a> · <a href="#{base}/issues/5">#{base}/issues/5</a> · ) +
           %(<a href="#{base}/commit/d07256dabc">#{base}/commit/d07256dabc</a> · <a href="#{base}/pull/9">the fix</a> · ) +
           %(<a href="#{base}/pull/x">#{base}/pull/x</a> · <a href="#{base}/commit/abc">#{base}/commit/abc</a></p>)
    out = CL.linkify(html, [])
    assert_equal [["pr", "#{base}/pull/61", "engine#61"], ["issue", "#{base}/issues/5", "engine#5"],
                  ["commit", "#{base}/commit/d07256dabc", "engine@d07256d"],],
                 chips(out)
    assert_includes out, %(<a href="#{base}/pull/9">the fix</a>)
    assert_includes out, %(<a href="#{base}/pull/x">#{base}/pull/x</a>)
    assert_includes out, %(<a href="#{base}/commit/abc">#{base}/commit/abc</a>)
    # no links, no refs, no GitHub URL: the HTML comes back byte for byte
    same = %(<p>a <strong>b</strong> <code>c</code> <a href="https://x.y/pull/1">https://x.y/pull/1</a> #4</p>\n) +
           "<pre><code>d</code></pre>"
    assert_equal same, CL.linkify(same, [])
    # inside a code block nothing is chipped
    pre = %(<pre><code><a href="#{base}/pull/1">#{base}/pull/1</a></code></pre>)
    assert_equal pre, CL.linkify(pre, [])
  end
end

class MarkdownTest < Minitest::Test
  def md = KanbanTest.markdown(KanbanTest.config)

  def test_mentions_inline_raw_html_dropped
    html = md.card("hi @tl_g_r and @bob.\n\n`@nope` mail me@x.com [@link](https://x.y)\n\n<script>alert(1)</script>")
    assert_includes html, %(<span class="mention">@tl_g_r</span>)
    assert_includes html, %(<span class="mention">@bob</span>.)
    refute_includes html, %(<span class="mention">@nope</span>)
    refute_includes html, %(<span class="mention">@x.com)
    refute_includes html, "<script>"
    assert_equal "a <strong>b</strong>", md.inline("a **b**")
    assert_includes md.inline("- a\n- b"), "<ul>"
    assert_includes md.card("- [ ] task"), "checkbox"
  end

  # a Jenkins multibranch URL keeps its double-encoded %252F through rendering and linking
  def test_jenkins_url_with_double_encoded_slash_survives
    url = "https://ci.example.com/job/widgets_local/job/card%252F63-dev-workflow/1/"
    html = md.card("CI: #{url}")
    assert_includes html, %(href="#{url}")
    links = AgentsKanban::CardLinks.build({ title: "", notes: "", ci_url: url }, ["CI: #{url}"], nil, commits: ->(_) { {} },
                                                                                                 git: CardLinksTest::NOGIT)
    out = AgentsKanban::CardLinks.linkify(html, links)
    assert_includes out, %(href="#{url}")
    refute_includes out, "%2F63"
  end

  def test_slack_fences_and_dense_tables
    html = md.card("```Added to the board, waiting in\n#197\n.``` not such issue")
    assert_includes html, "Added to the board, waiting in"
    assert_includes html, "<p>not such issue</p>"
    refute_includes html, 'lang="Added"'
    assert_includes md.card("```ruby\nputs 1\n```"), '<pre lang="ruby"><code>puts 1'
    assert_includes md.card("```one line quote``` ok"), "<code>one line quote</code> ok"
    table = ->(cell) { "| a | b |\n|---|---|\n| x | #{cell} |\n" }
    assert_includes md.card(table.("short")), "<table>"
    assert_includes md.card(table.("word " * 200)), '<table class="md-dense">'
    assert_includes md.card(table.("word " * 500)), '<table class="md-denser">'
  end

  # what the one regex before the scanner did, line by line
  def test_slack_fences_are_what_they_were
    { "```a b\nc``` d" => "```\na b\nc\n```\n\nd", "```\na\nb```" => "```\na\nb\n```",
      "```a\nb``` c" => nil, "```js title=x\ncode\n```" => nil, "``a b\nc`` d" => nil,
      "````a b\nc``` d\ne````" => "````\na b\nc``` d\ne\n````", "x\n```a b\nż```ó\ny" => "x\n```\na b\nż\n```\n\nó\ny",
      "```a b\nopen\n\n````c d\ne```` f" => "```\na b\nopen\n\n````c d\ne\n```\n\n` f", }.each do |text, want|
      assert_equal want || text, md.send(:slack_fences, text), text.inspect
    end
  end

  # A text from outside the board (a PR's description): the work follows its length, whatever it holds. Counted, not
  # timed: the bytes the scanner is asked to look through, over a text 16 times as long, may grow 16 times, not 64
  # (n^1.5) or 256 (n^2).
  class CountingScanner < StringScanner
    attr_reader :looked

    def initialize(text)
      super
      @looked = 0
    end

    %i[scan check match?].each do |m|
      define_method(m) { |re| super(re).tap { @looked += matched_size || 1 } }
    end

    def scan_until(regexp)
      left = rest_size
      super.tap { |got| @looked += got ? left - rest_size : left }
    end
  end

  def slack_work(text)
    scanners = []
    counting = ->(s) { CountingScanner.allocate.tap { |c| scanners << c and c.send(:initialize, s) } }
    StringScanner.stub(:new, counting) { md.send(:slack_fences, text) }
    scanners.sum(&:looked)
  end

  def test_slack_fences_are_linear
    { "spaces" => ->(n) { "```#{' ' * n}\nx" }, "same openers" => ->(n) { "```a b\n" * (n / 8) },
      "multibyte openers" => ->(n) { "```\u017c b\n" * (n / 8) },
      "openers of distinct lengths" => ->(n) { (3..Math.sqrt(2 * n).to_i).map { |l| "#{'`' * l}a b\n" }.reverse.join },
      "growing openers" => ->(n) { (3..Math.sqrt(2 * n).to_i).map { |l| "#{'`' * l}a b\n" }.join },
      "closed blocks" => ->(n) { "```a b\nc``` d\n" * (n / 14) }, }.each do |name, text|
      small = text.(4_000)
      large = text.(64_000)
      grew = slack_work(large).fdiv(slack_work(small))
      assert_operator grew, :<, 1.5 * large.bytesize / small.bytesize, "#{name}: the work grew #{grew.round(1)} times"
    end
  end

  def test_review_header_becomes_a_badge_strip
    header = "[Author Agent] · PR OPEN · round 0 · severity: major · category: correctness"
    html = md.card("#{header}\n\n| a | b |\n|---|---|\n| x | y |\n")
    head = html[%r{\A<div class="ak-chead"[^\n]*</div>\n}]
    assert head, html
    assert_includes head, '<div class="ak-chead" data-role="author"><span class="ak-chead-role">Author</span>'
    assert_includes head, '<span class="ak-chead-status" data-tone="info">PR OPEN</span>'
    assert_includes head, '<span class="ak-chead-tag">round 0</span>'
    tag = lambda do |k, v, attrs = ""|
      %(<span class="ak-chead-tag" data-key="#{k}"#{attrs}><span class="ak-chead-k">#{k}</span> <b>#{v}</b></span>)
    end
    assert_includes head, tag.("severity", "major", ' data-severity="major"')
    assert_includes head, tag.("category", "correctness")
    assert_includes html, "<table>"
    refute_includes html, "[Author Agent]"
  end

  def test_review_header_replies_statuses_and_escaping
    fixed = md.card("[Author Agent] · FIXED · `abc1234` — moved the check **before** the write")
    assert_includes fixed, 'data-tone="ok">FIXED</span><span class="ak-chead-tag"><code>abc1234</code></span>'
    assert_includes fixed, '<span class="ak-chead-note">moved the check <strong>before</strong> the write</span></div>'
    assert_includes md.card("[Reviewer Agent] · NEEDS_HUMAN · round 3"), 'data-tone="human">NEEDS HUMAN</span>'
    assert_includes md.card("[Reviewer Agent] · DISAGREE — see SPEC"), 'data-tone="warn">DISAGREE</span>'
    qa = md.card("[QA Agent] · FAIL · tests red")
    assert_includes qa, 'data-role="qa"><span class="ak-chead-role">QA</span>'
    assert_includes qa, '<span class="ak-chead-status" data-tone="bad">FAIL</span>'
    summary = md.card("[Reviewer Agent] · SUMMARY · rounds: 2/3 · fixed: 4 · needs_human: 0")
    assert_includes summary, 'data-key="rounds"><span class="ak-chead-k">rounds</span> <b>2/3</b></span>'
    # no status word: the first segment is a tag; an unknown severity carries no colour
    plain = md.card("[Author Agent] · round 1 · severity: huge")
    refute_includes plain, "ak-chead-status"
    assert_includes plain, 'data-key="severity"><span class="ak-chead-k">severity</span> <b>huge</b>'
    # a URL in a segment is not split at its scheme colon: it stays a link (a chip once linkified)
    url = md.card("[Author Agent] · OPEN · see https://github.com/o/r/pull/3 · ci: https://ci.example/1")
    assert_includes url, '<span class="ak-chead-tag">see <a href="https://github.com/o/r/pull/3"'
    assert_includes url, '<span class="ak-chead-k">ci</span> <b><a href="https://ci.example/1"'
    refute_includes url, "//github.com/o/r/pull/3</b>"
    # escaped, raw HTML dropped
    evil = md.card("[Author <b> Agent] · OPEN")
    refute_includes evil, "ak-chead"
    x = md.card("[Author Agent] · OPEN · <script>x</script> — <img src=x onerror=1>")
    refute_includes x, "<script>"
    refute_includes x, "<img"
    # @mentions and attachment pictures in the header are processed like the body's
    note = md.card("[Author Agent] · OPEN — ask @bob")
    assert_includes note, '<span class="ak-chead-note">ask <span class="mention">@bob</span></span>'
    # only the first line, only at the start
    assert_equal md.card("hello\n[Author Agent] · OPEN"), md.render("hello\n[Author Agent] · OPEN")
    refute_includes md.card("see [Author Agent] · OPEN"), "ak-chead"
    # nothing after the dot: no strip, the line renders as written (it used to raise)
    blanks = ["[Author Agent] · ", "[Author Agent] ·   \nbody", "[Author Agent] ·\t\nbody"]
    blanks += ["[Author Agent] · \0", "[Author Agent] · \0\nbody"] # NUL is \S to the regex, but strip drops it
    blanks.each do |blank|
      assert_equal md.render(blank), md.card(blank)
    end
  end
end
