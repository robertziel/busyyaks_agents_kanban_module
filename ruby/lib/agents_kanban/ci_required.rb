# frozen_string_literal: true

require_relative "errors"

module AgentsKanban
  # A board's REQUIRED CI CHECKS: per repo, the names of the status contexts / check runs that gate a card's
  # PR — `{"gitea.example.test/acme/widget_mirror" => ["ci / ci"], "acme/widget" => ["ci"]}`. The ONE parser and
  # validator: a board saves it (Board), a host CLI reads it from a workflow file (stdlib only: this file needs no gem).
  # A repo is `owner/name` (github.com) or `host/owner/name` (any other host, the host as connected, with its :port when
  # it has one); a github.com host is refused (owner/name is its form). The spelling the operator wrote is kept;
  # lookup is case-insensitive, so two spellings of one repo are refused as duplicates. A check name is one line with no
  # surrounding space (it is matched exactly, and a CLI prints one per line) — it may hold commas, slashes, brackets and
  # spaces: `CI / Tests (linux, arm64)`.
  module CiRequired
    GITHUB = "github.com"
    # one path segment: word characters, dots and dashes, but never only dots ("." and ".." walk out of the repo)
    SEGMENT = /(?!\.+(?![\w.-]))[\w.-]+/
    PATH = %r{#{SEGMENT}/#{SEGMENT}}
    HOSTNAME = /[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*/i
    HOST = /#{HOSTNAME}(?::\d{1,5})?/
    REPO = %r{\A(?:(?<host>#{HOST})/)?(?<path>#{PATH})\z}

    module_function

    # one check name: a non-empty single line with no surrounding whitespace
    def check?(name) = name.is_a?(String) && !name.empty? && name == name.strip && !name.match?(/[\r\n]/)

    # nil / {} = none → {}; else {repo as written => [checks]} frozen. Raises Invalid with the reason.
    def parse!(value, at: "ci_required")
      return {}.freeze if value.nil? || value == {}
      raise Invalid, "#{at} must be a mapping of owner/name (or host/owner/name) → [checks that gate]" unless value.is_a?(Hash)

      seen = {}
      out = value.each_with_object({}) do |(repo, checks), h|
        repo!(repo, at)
        checks!(repo, checks, at)
        key = repo.downcase
        raise Invalid, "#{at} lists #{repo} twice (repo names are case-insensitive: #{seen[key]} and #{repo})" if seen.key?(key)

        seen[key] = repo
        h[repo.dup.freeze] = checks.map { |c| c.dup.freeze }.freeze
      end
      out.freeze
    end

    # → the checks of `repo` in a parsed map (case-insensitive) | nil when it is not listed
    def lookup(map, repo)
      want = repo.to_s.downcase
      map.each { |r, checks| return checks if r.downcase == want }
      nil
    end

    def repo!(repo, at)
      m = repo.is_a?(String) ? repo.match(REPO) : nil
      raise Invalid, "#{at}: #{repo.inspect} is not owner/name or host/owner/name" unless m
      return unless m[:host]&.downcase == GITHUB

      raise Invalid, "#{at}: #{repo.inspect} — a github.com repo is owner/name, with no host"
    end

    def checks!(repo, checks, at)
      unless checks.is_a?(Array) && checks.any? && checks.all? { |c| check?(c) }
        raise Invalid, "#{at}.#{repo} must be a non-empty list of status contexts / check-run names " \
                       "(each one line, no leading or trailing space: the host matches the name exactly)"
      end
      raise Invalid, "#{at}.#{repo} lists a check twice" if checks.uniq.size != checks.size
    end
    private_class_method :repo!, :checks!
  end
end
