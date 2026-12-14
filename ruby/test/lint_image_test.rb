# frozen_string_literal: true

require "test_helper"
require "open3"
require "tmpdir"
require "fileutils"
require "securerandom"

# scripts/lint/image, copied into a throwaway tree and run with a stub `docker` that behaves like the real one here:
# `image inspect` succeeds only once an image has been built, and a build of a tag that exists fails with "already
# exists". CI's lint and audit stages run the script at once; the stub holds the first build open (a FIFO the test
# releases) until the second run has looked the image up, so the overlap needs no sleep. The test holds the `events` FIFO
# open read+write for its whole life: a read then blocks until a line arrives and never sees the EOF of a stub that has
# written and closed, and a stub's write never waits for a reader to open. A stub `id` gives each test its
# own uid, so its lock file cannot collide with a real run on this host.
class LintImageTest < Minitest::Test
  SCRIPT = File.expand_path("../../scripts/lint/image", __dir__)

  STUB_DOCKER = <<~SH
    #!/bin/sh
    # STATE: the dir the test shares with the stub (builds, built, events + release FIFOs, first / b_seen markers)
    case "$*" in
      "image inspect "*)
        if [ -e "$STATE/built" ]; then r=hit; else r=miss; fi
        # the first lookup made after the first build has started is the second run's: tell the test, once
        if [ -n "$HOLD" ] && [ -e "$STATE/first" ] && mkdir "$STATE/b_seen" 2>/dev/null; then echo b-inspected > "$STATE/events"; fi
        [ "$r" = hit ] ;;
      "build "*)
        cat > /dev/null
        echo build >> "$STATE/builds"
        if [ -n "$HOLD" ] && mkdir "$STATE/first" 2>/dev/null; then
          echo build-started > "$STATE/events"
          read -r _ < "$STATE/release"
        fi
        if [ -e "$STATE/built" ]; then echo 'failed to solve: image "docker.io/library/x": already exists' >&2; exit 1; fi
        [ -z "$BUILD_FAIL" ] || { echo 'build broke' >&2; exit 1; }
        touch "$STATE/built" ;;
      *) exit 2 ;;
    esac
  SH

  def setup
    @dir = File.realpath(Dir.mktmpdir("lint-image"))
    @state = File.join(@dir, "state")
    FileUtils.mkdir_p([@state, File.join(@dir, "stubs"), File.join(@dir, "tree/ruby"), File.join(@dir, "tree/scripts/lint")])
    @uid = "test-#{SecureRandom.hex(6)}"
    stub("docker", STUB_DOCKER)
    stub("id", "#!/bin/sh\necho #{@uid}\n")
    File.write(File.join(@dir, "tree/ruby/Gemfile"), "source 'x'\n")
    File.write(File.join(@dir, "tree/ruby/Gemfile.lock"), "lock\n")
    File.write(File.join(@dir, "tree/scripts/lint/Dockerfile"), "FROM scratch\n")
    FileUtils.cp(SCRIPT, File.join(@dir, "tree/scripts/lint/image"))
    %w[events release].each { system("mkfifo", File.join(@state, _1), exception: true) }
    @events = File.open(File.join(@state, "events"), "r+")
  end

  def teardown
    @events.close
    FileUtils.rm_f("/tmp/agents-kanban-lint-image.#{@uid}.lock")
    FileUtils.remove_entry(@dir)
  end

  def stub(name, body)
    path = File.join(@dir, "stubs", name)
    File.write(path, body, perm: 0o755)
  end

  def env(extra = {})
    { "PATH" => "#{File.join(@dir, "stubs")}:#{ENV.fetch("PATH")}", "STATE" => @state }.merge(extra)
  end

  def run_image(extra = {}) = Open3.capture3(env(extra), File.join(@dir, "tree/scripts/lint/image"))

  def builds = File.exist?(File.join(@state, "builds")) ? File.readlines(File.join(@state, "builds")).size : 0

  def event(name) = assert_equal(name, @events.gets.chomp)

  def test_two_runs_at_once_build_the_image_once_and_print_the_same_tag
    first = Thread.new { run_image("HOLD" => "1") }
    event("build-started")
    second = Thread.new { run_image("HOLD" => "1") }
    event("b-inspected") # the second run has looked the image up (missing) while the first build is still open
    File.open(File.join(@state, "release"), "w") { _1.puts "go" }
    results = [first.value, second.value]
    results.each { |_o, err, status| assert_predicate status, :success?, err }
    assert_equal 1, builds
    tags = results.map { _1[0].strip }
    assert_equal 1, tags.uniq.size
    assert_match(/\Aagents-kanban-lint:[0-9a-f]{12}\z/, tags.first)
  end

  def test_a_run_with_the_image_present_builds_nothing_and_prints_the_tag
    run_image
    out, _e, status = run_image
    assert_predicate status, :success?
    assert_equal 1, builds
    assert_match(/\Aagents-kanban-lint:[0-9a-f]{12}\n\z/, out)
  end

  def test_the_lock_is_opened_without_truncating_what_the_path_points_at
    target = File.join(@dir, "precious")
    File.write(target, "keep me\n")
    File.symlink(target, "/tmp/agents-kanban-lint-image.#{@uid}.lock")
    _o, err, status = run_image
    assert_predicate status, :success?, err
    assert_equal "keep me\n", File.read(target)
  end

  def test_a_failing_build_fails_the_script
    out, err, status = run_image("BUILD_FAIL" => "1")
    refute_predicate status, :success?
    assert_empty out
    assert_match "build broke", err
  end
end
