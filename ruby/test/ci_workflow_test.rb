# frozen_string_literal: true

require "test_helper"
require "open3"
require "yaml"
require "tmpdir"
require "fileutils"

# .github/workflows/ci.yml, the one workflow GitHub Actions and Gitea Actions both run: parsed, and its shell steps run for
# real with the values the forge would hand them. The suite's container mounts the whole repo (scripts/ci/test.sh), so the
# file is reached from this test's own path, as ci_gates_test.rb reaches the scripts.
class CiWorkflowTest < Minitest::Test
  ROOT = File.expand_path("../..", __dir__)
  WORKFLOW_PATH = File.join(ROOT, ".github/workflows/ci.yml")
  TEXT = File.read(WORKFLOW_PATH)
  WORKFLOW = YAML.safe_load(TEXT)
  JOBS = WORKFLOW.fetch("jobs")
  GITHUB = "https://github.com"
  RESULTS = ["success", "failure", "cancelled", "skipped", ""].freeze

  def trigger_keys = WORKFLOW.fetch(true) { WORKFLOW.fetch("on") }.keys # YAML 1.1 reads a bare `on` as true

  def step(job, name_part) = JOBS.fetch(job).fetch("steps").find { _1["name"].to_s.include?(name_part) } || flunk(name_part)

  # the step's shell, run as the runner would (bash -e), with only the env the step declares plus the given values
  def run_step(step, env)
    declared = step.fetch("env", {}).keys
    assert_equal declared.sort, env.keys.sort, "the test gives the step exactly the env it declares"
    Open3.capture3(env, "bash", "-e", "-c", step.fetch("run"), unsetenv_others: true)
  end

  def test_no_gitea_workflow_directory_shadows_this_one
    refute File.exist?(File.join(ROOT, ".gitea/workflows"))
    assert_path_exists WORKFLOW_PATH
  end

  def test_triggers_are_pull_requests_every_push_and_a_manual_dispatch
    assert_equal %w[pull_request push workflow_dispatch], trigger_keys.sort
    on = WORKFLOW.fetch(true) { WORKFLOW.fetch("on") }
    refute on["push"]&.key?("branches"), "the push trigger names no branch"
  end

  def test_no_branch_name_and_no_deployment_value_in_the_file
    code = TEXT.lines.reject { _1.start_with?("#") }.join
    refute_match(/\bmain\b|\bmaster\b|\blocal\b/, code)
    refute_match(%r{https?://(?!github\.com"?'?)}, code)
  end

  PRIVACY = "(github.server_url != 'https://github.com' || !github.event.repository.private || " \
            "vars.CI_ON_PRIVATE == 'true')"

  def test_the_jobs_skip_a_private_repo_without_ci_on_private_on_github_only_and_run_a_push_on_the_default_branch_only
    condition = "#{PRIVACY} && (github.event_name != 'push' || github.ref_name == github.event.repository.default_branch)"
    assert_equal "${{ #{condition} }}", JOBS.dig("config", "if")
    assert_equal "${{ always() && #{condition} }}", JOBS.dig("gates", "if")
    assert_nil JOBS.dig("tests", "if"), "tests follows config: skipped with it"
  end

  # the privacy clause, evaluated as the forge would
  def runs?(server:, private:, ci_on_private:)
    server != GITHUB || !private || ci_on_private == "true"
  end

  def test_the_privacy_skip_is_a_rule_by_forge
    assert_includes JOBS.dig("config", "if"), PRIVACY
    refute runs?(server: GITHUB, private: true, ci_on_private: "")
    assert runs?(server: GITHUB, private: true, ci_on_private: "true")
    assert runs?(server: GITHUB, private: false, ci_on_private: "")
    assert runs?(server: "https://gitea.invalid", private: true, ci_on_private: ""), "never skipped off GitHub"
    assert runs?(server: "https://gitea.invalid", private: false, ci_on_private: ""), "config then refuses it"
  end

  def test_the_tests_runner_is_a_rule_by_forge
    runs_on = JOBS.dig("tests", "runs-on")
    assert_equal "${{ github.server_url == 'https://github.com' && 'ubuntu-latest' || vars.CI_GATES_RUNNER }}", runs_on
    assert_equal "ubuntu-latest", JOBS.dig("config", "runs-on")
    assert_equal "ubuntu-latest", JOBS.dig("gates", "runs-on")
    assert_equal "config", JOBS.dig("tests", "needs")
  end

  GITEA = "https://gitea.invalid"

  def config_env(server: GITEA, runner: "vm", private: "true", event: "pull_request", head: "o/r")
    { "SERVER_URL" => server, "CI_GATES_RUNNER" => runner, "REPO_PRIVATE" => private, "EVENT_NAME" => event,
      "REPOSITORY" => "o/r", "HEAD_REPOSITORY" => head, }
  end

  def test_config_fails_naming_the_variable_on_a_server_that_is_not_github_when_it_is_empty
    config = step("config", "runner")
    [GITEA, ""].each do |server|
      _o, err, status = run_step(config, config_env(server: server, runner: ""))
      assert_equal 1, status.exitstatus, server
      assert_match "CI_GATES_RUNNER", err
    end
  end

  def test_config_passes_on_github_without_the_variable_and_elsewhere_with_it
    config = step("config", "runner")
    _o, err, status = run_step(config, config_env(server: GITHUB, runner: ""))
    assert_predicate status, :success?, err
    _o, err, status = run_step(config, config_env)
    assert_predicate status, :success?, err
  end

  def test_config_off_github_refuses_a_public_repository_and_a_fork_or_unnamed_head
    config = step("config", "runner")
    { "public" => [config_env(private: "false"), "not private"],
      "unknown privacy" => [config_env(private: ""), "not private"],
      "fork head" => [config_env(head: "someone/r"), "head repository"],
      "no head name" => [config_env(head: ""), "head repository"], }.each do |what, (env, message)|
      _o, err, status = run_step(config, env)
      assert_equal 1, status.exitstatus, what
      assert_match message, err, what
    end
  end

  def test_config_off_github_passes_a_private_repository_for_its_own_pull_request_and_for_a_push
    config = step("config", "runner")
    _o, err, status = run_step(config, config_env)
    assert_predicate status, :success?, err
    _o, err, status = run_step(config, config_env(event: "push", head: ""))
    assert_predicate status, :success?, err
    _o, err, status = run_step(config, config_env(event: "workflow_dispatch", head: ""))
    assert_predicate status, :success?, err
  end

  def test_config_on_github_passes_a_fork_pull_request_and_a_public_repository
    config = step("config", "runner")
    _o, err, status = run_step(config, config_env(server: GITHUB, runner: "", private: "false", head: "someone/r"))
    assert_predicate status, :success?, err
    _o, err, status = run_step(config, config_env(server: GITHUB, runner: "", private: "true", head: ""))
    assert_predicate status, :success?, err
  end

  def test_tests_check_out_the_whole_history_with_the_pinned_action_and_keep_a_log_with_pipefail
    steps = JOBS.dig("tests", "steps")
    assert_equal 45, JOBS.dig("tests", "timeout-minutes")
    assert_equal({ "fetch-depth" => 0, "persist-credentials" => false }, steps.first["with"])
    run = step("tests", "test.sh all")
    assert_equal "bash", run["shell"]
    assert_match(/^set -euo pipefail$/, run["run"])
    assert_match(%r{^scripts/ci/test\.sh all 2>&1 \| tee "\$LOG_DIR/all\.log"$}, run["run"])
    assert_equal "${{ runner.temp }}/ci-logs", run.dig("env", "LOG_DIR"), "the log is outside the checkout"
  end

  def test_the_log_step_stays_red_when_the_gates_fail
    run = step("tests", "test.sh all")
    Dir.mktmpdir do |dir|
      bin = File.join(dir, "scripts/ci")
      FileUtils.mkdir_p(bin)
      File.write(File.join(bin, "test.sh"), "#!/bin/sh\necho gate output\nexit 3\n", perm: 0o755)
      env = { "LOG_DIR" => File.join(dir, "log"), "PATH" => ENV.fetch("PATH") }
      out, _e, status = Open3.capture3(env, "bash", "-e", "-c", run["run"], chdir: dir)
      refute_predicate status, :success?, "a red run stays red through the tee"
      assert_match "gate output", out
      assert_match "gate output", File.read(File.join(dir, "log/all.log"))
    end
  end

  def test_the_required_check_is_called_gates_and_is_green_only_for_success_and_success
    assert_includes JOBS.keys, "gates"
    assert_equal %w[config tests], JOBS.dig("gates", "needs")
    gates = step("gates", "succeeded")
    assert_equal({ "CONFIG_RESULT" => "${{ needs.config.result }}", "TESTS_RESULT" => "${{ needs.tests.result }}" },
                 gates["env"])
    RESULTS.product(RESULTS).each do |config, tests|
      _o, _e, status = run_step(gates, "CONFIG_RESULT" => config, "TESTS_RESULT" => tests)
      expected = config == "success" && tests == "success"
      assert_equal expected, status.success?, "config=#{config.inspect} tests=#{tests.inspect}"
    end
  end

  def test_the_gates_job_is_named_gates_only_where_it_runs
    name = "${{ github.event_name == 'push' && github.ref_name != github.event.repository.default_branch && " \
           "'gates-not-run-on-branch-push' || 'gates' }}"
    assert_equal name, JOBS.dig("gates", "name")
    assert_match(/\|\| 'gates' \}\}\z/, name, "off a branch push the name is gates")
    assert_nil JOBS.dig("config", "name"), "config is not a required check"
    assert_nil JOBS.dig("tests", "name"), "tests is not a required check"
  end

  def test_the_badge_secret_is_in_the_badge_step_only_and_never_in_its_condition
    refs = TEXT.lines.reject { _1.start_with?("#") }.grep(/secrets\./)
    assert_equal ["          GIST_TOKEN: ${{ secrets.BADGE_GIST_TOKEN }}\n"], refs
    badges = step("tests", "badges")
    assert_equal "${{ secrets.BADGE_GIST_TOKEN }}", badges.dig("env", "GIST_TOKEN")
    refute_match(/secrets\./, badges["if"])
    others = JOBS.values.flat_map { _1["steps"] }.reject { _1.equal?(badges) }
    others.each { refute_match(/GIST/, _1.fetch("env", {}).keys.join) }
  end

  def test_the_badge_step_runs_on_a_default_branch_push_with_the_gist_variable_only_and_passes_values_by_env
    badges = step("tests", "badges")
    assert_equal "${{ github.event_name == 'push' && github.ref_name == github.event.repository.default_branch && " \
                 "vars.BADGE_GIST_ID != '' }}", badges["if"]
    refute_match(/\$\{\{/, badges["run"], "values reach the shell through env, never interpolated into it")
    assert_includes badges["run"], 'scripts/ci/badges render "$LOG_DIR/badges" "$LOG_DIR/all.log"'
    assert_includes badges["run"], 'scripts/ci/badges publish "$BADGE_GIST_ID" "$LOG_DIR/badges"'
    assert_equal "tests", JOBS.each_key.find { |k| JOBS[k]["steps"].include?(badges) }
  end

  def test_the_badge_publish_fails_with_a_message_when_the_gist_is_set_and_the_token_is_missing
    Dir.mktmpdir do |dir|
      env = { "PATH" => ENV.fetch("PATH"), "GIST_TOKEN" => "" }
      _o, err, status = Open3.capture3(env, File.join(ROOT, "scripts/ci/badges"), "publish", "a" * 32, dir,
                                       unsetenv_others: true)
      assert_equal 1, status.exitstatus
      assert_match(/token/, err)
    end
  end

  def test_no_step_interpolates_a_context_into_its_shell
    JOBS.each_value { |job| job["steps"].each { refute_match(/\$\{\{/, _1["run"].to_s, _1["name"]) } }
  end

  def test_every_action_is_pinned_by_commit_sha
    uses = JOBS.values.flat_map { _1["steps"] }.filter_map { _1["uses"] }
    refute_empty uses
    uses.each { assert_match(/@[0-9a-f]{40}$/, _1) }
  end

  def test_permissions_are_read_only_and_nothing_skips_or_allows_a_failure
    assert_equal({ "contents" => "read" }, WORKFLOW["permissions"])
    refute_match(/continue-on-error|retry|\|\| true/, TEXT.lines.reject { _1.start_with?("#") }.join)
  end
end
