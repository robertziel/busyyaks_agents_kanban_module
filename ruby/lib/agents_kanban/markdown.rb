# frozen_string_literal: true

require "cgi"
require "strscan"
require "erb"

module AgentsKanban
  # The MARKDOWN port's shipped implementation: card descriptions, comments and checklist items rendered server-side
  # with commonmarker (raw HTML dropped — `unsafe: false`), @name mentions marked, this host's own attachment pictures
  # kept and every other image turned into a plain link. A host may inject any object answering card(md) / inline(md)
  # instead; the engine never renders markdown in a browser.
  #
  # commonmarker is required lazily, so a host that injects its own renderer needs no gem.
  class Markdown
    DENSE_AT = 900
    DENSER_AT = 2200
    # Slack-style ```text``` typed or pasted inline: CommonMark reads "```Some words" as a fence whose info string
    # (the code language) is "Some", so the words vanish. When the text after ``` has a space and the span closes
    # with ``` somewhere later, rewrite it as a real fenced block with the closing text kept after it.
    # Only when it spans lines AND closes mid-line (a real fence closes on its own line, so "```js title=x" is untouched;
    # one-line ```x y``` is already inline code).
    # Scanned, not one regex: the text may come from outside the board, and a backtracking match was quadratic in it.
    SLACK_OPEN = /(`{3,})([^`\n]*)\n/
    SLACK_LINE_2 = /`{3,}[^`\n]*\n[^`\n]*\n/
    IMG = %r{<img\s[^>]*>}
    MENTION = %r{(?<![\w@/.&#-])@([A-Za-z0-9](?:[\w.-]*[A-Za-z0-9_])?)}
    SKIP_TAG = %r{\A<(/?)(code|pre|a)\b}i
    # The review loop's comment header (the worker prompt's mandatory first line):
    #   [Author Agent] · OPEN · round 1 · severity: major · category: correctness
    #   [Author Agent] · FIXED · abc1234 — one line      [Reviewer Agent] · SUMMARY · rounds: 2/3 · fixed: 4
    # becomes a strip of badges: the role, the status, then one tag per "·" segment; the text after " — " stays text.
    HEAD = /\A[ \t]*\\?\[([A-Za-z][\w -]{0,30}?) Agent\\?\][ \t]*·[ \t]*([^\n]*\S)[ \t]*(?:\n|\z)/
    STATUS = /\A[A-Z][A-Z0-9_ ]{1,30}\z/
    STATUS_TONE = {
      "ok" => %w[FIXED RESOLVED PASS APPROVE APPROVED DONE MERGED GREEN],
      "bad" => %w[FAIL FAILED CHANGES BLOCKER RED],
      "warn" => %w[OPEN DISAGREE PENDING],
      "human" => %w[NEEDS_HUMAN],
    }.flat_map { |tone, ws| ws.map { |w| [w, tone] } }.to_h.freeze
    SEVERITIES = %w[blocker major minor nit].freeze

    attr_reader :attachment_url_prefix

    def initialize(attachment_url_prefix:)
      require "commonmarker"
      @attachment_url_prefix = attachment_url_prefix
      @att_src = %r{\A#{Regexp.escape(attachment_url_prefix)}/(\d+)\z}
      @file_link = %r{<a href="#{Regexp.escape(attachment_url_prefix)}/(\d+)/download"(?:\s+title="[^"]*")?>}
      @pic = %r{<a class="kb-att-img" href="[^"]*" data-attachment="\d+"><img [^>]*></a>}
      gap = %r{(?:\s|<br\s*/?>)*}
      pic_para = %r{<p>#{gap}(?:#{@pic}#{gap})+</p>}
      @pic_paras = %r{#{pic_para}(?:\s*#{pic_para})+}
      @pic_run = %r{#{@pic}(?:#{gap}#{@pic})*}
    end

    # Kanban descriptions and comments: render + @name mentions wrapped in <span class="mention"> (not inside code/pre/a),
    # attachment pictures and file chips, wide tables zoomed out.
    def card(md)
      head, rest = comment_head(md.to_s)
      dense_tables(mentions(strips(attachments(head + render(slack_fences(rest))))))
    end

    # [header html, the markdown after it]: "" and md itself when md does not open with a review header.
    def comment_head(md)
      m = md.match(HEAD) or return ["", md]

      meta, note = m[2].strip.split(/[ \t]+—[ \t]+/, 2)
      return ["", md] if meta.nil? # strip also drops what \S lets through (NUL): nothing left, no strip

      segs = meta.split(/[ \t]*·[ \t]*/).reject(&:empty?)
      role = m[1].strip
      html = +%(<div class="ak-chead" data-role="#{h(role.downcase.tr(' ', '-'))}">)
      html << %(<span class="ak-chead-role">#{h(role)}</span>)
      st = segs.first
      if st&.match?(STATUS)
        segs.shift
        tone = STATUS_TONE.fetch(st.tr(" ", "_"), "info")
        html << %(<span class="ak-chead-status" data-tone="#{tone}">#{h(st.tr('_', ' '))}</span>)
      end
      segs.each { |seg| html << head_tag(seg) }
      html << %(<span class="ak-chead-note">#{inline_md(note)}</span>) if note && !note.strip.empty?
      html << "</div>\n"
      [html, m.post_match]
    end

    def head_tag(seg)
      k, v = seg.split(%r{:(?!//)[ \t]*}, 2) # a URL's scheme colon is not a key
      return %(<span class="ak-chead-tag">#{inline_md(seg)}</span>) unless v && k.match?(/\A[a-z][a-z_ -]{0,20}\z/i)

      key = k.strip.downcase
      sev = key == "severity" && SEVERITIES.include?(v.strip.downcase) ? %( data-severity="#{h(v.strip.downcase)}") : ""
      %(<span class="ak-chead-tag" data-key="#{h(key.tr(' ', '-'))}"#{sev}><span class="ak-chead-k">#{h(k.strip)}</span> ) +
        %(<b>#{inline_md(v)}</b></span>)
    end

    # one header segment as inline markdown (a `sha`, **bold**): its single paragraph unwrapped
    def inline_md(md)
      html = render(md.strip)
      m = html.match(%r{\A<p>(.*)</p>\n?\z}m)
      m ? m[1] : h(md.strip)
    end

    def h(s) = ERB::Util.h(s)

    # A checklist item: one paragraph unwrapped to inline HTML (a multi-block body stays as blocks).
    def inline(md)
      html = card(md)
      m = html.match(%r{\A<p>(.*)</p>\n?\z}m)
      m && !m[1].include?("<p>") ? m[1] : html
    end

    def render(md)
      extension = { table: true, strikethrough: true, autolink: true, tasklist: true, header_ids: "" }
      Commonmarker.to_html(md.to_s, options: { render: { unsafe: false, github_pre_lang: true }, extension: extension },
                                    plugins: { syntax_highlighter: nil })
    end

    # A table with a lot of text is zoomed out: md-dense (one step) or md-denser (two), by its visible characters.
    def dense_tables(html)
      html.gsub(%r{<table>(.*?)</table>}m) do
        inner = Regexp.last_match(1)
        n = CGI.unescapeHTML(inner.gsub(/<[^>]+>/, "")).gsub(/\s+/, " ").length
        cls = if n >= DENSER_AT then "md-denser" elsif n >= DENSE_AT then "md-dense" end
        cls ? %(<table class="#{cls}">#{inner}</table>) : "<table>#{inner}</table>"
      end
    end

    def slack_fences(md)
      scan = StringScanner.new(md.to_s)
      closers = slack_closers(md.to_s)
      out = +""
      until scan.eos?
        fence = slack_open(scan)
        block = fence && slack_block(scan, fence, closers)
        out << (block || scan.scan(/[^\n]*\n?/))
      end
      out
    end

    # Every place a fence may close mid-line, in one pass: [byte offset of the character before its backticks, the
    # longest such run from there to the end]. A fence with no run as long as itself ahead is never searched for; one
    # that has it consumes the text it searches — so the whole is linear, whatever lengths the fences have.
    def slack_closers(text)
      scan = StringScanner.new(text)
      found = []
      found << [scan.pos - scan.matched_size, scan[1].length] while scan.scan_until(/[^\n`](`{3,})/)
      longest = 0
      found.reverse_each { |c| c[1] = longest = [longest, c[1]].max }
      found
    end

    # the fence that opens on this line, when the text after it has a space or goes on for a whole second line
    def slack_open(scan)
      return nil unless scan.check(SLACK_OPEN)

      fence = scan[1]
      fence if scan[2].match?(/\s/) || scan.check(SLACK_LINE_2)
    end

    # the block rewritten, the scanner at the end of its last line; nil (the scanner where it was) when it never closes
    def slack_block(scan, fence, closers)
      text = scan.pos + scan.match?(SLACK_OPEN)
      closers.shift while closers.any? && closers.first[0] < text
      return nil unless closers.any? && closers.first[1] >= fence.length

      scan.scan(SLACK_OPEN)
      first = scan[2]
      rest = scan.scan_until(/[^\n`](?=#{fence})/)
      scan.pos += fence.bytesize
      after = scan.scan(/[^\n]*/).strip
      "#{fence}\n#{"#{first}\n#{rest}".strip}\n#{fence}" + (after.empty? ? "" : "\n\n#{after}")
    end

    # Only this host's own attachments are pictures: <img src="<prefix>/ID"> stays (wrapped in a link the card dialog
    # opens as a lightbox); any other image (a remote URL) becomes a plain link — no remote image is ever loaded.
    # [name](<prefix>/ID/download) becomes a file chip that downloads.
    def attachments(html)
      p = @attachment_url_prefix
      html.gsub(IMG) do |tag|
        src = CGI.unescapeHTML(tag[/\ssrc="([^"]*)"/, 1].to_s)
        alt = tag[/\salt="([^"]*)"/, 1].to_s
        m = src.match(@att_src)
        if m
          url = "#{p}/#{m[1]}"
          img = %(<img src="#{url}" alt="#{alt}" loading="lazy" />)
          %(<a class="kb-att-img" href="#{url}" data-attachment="#{m[1]}">#{img}</a>)
        elsif src.match?(%r{\Ahttps?://}i)
          text = alt.empty? ? ERB::Util.h(src) : alt
          %(<a class="ext-img" href="#{ERB::Util.h(src)}" target="_blank" rel="noopener nofollow">#{text}</a>)
        else
          alt
        end
      end.gsub(@file_link) do
        id = Regexp.last_match(1)
        %(<a class="kb-file-chip" href="#{p}/#{id}/download" data-attachment="#{id}" download>)
      end
    end

    # A run of attachment pictures (two or more, one per line or one per paragraph: an agent's screenshots) becomes ONE
    # row of miniatures, <span class="kb-att-strip">, which the dialog scrolls sideways; a lone picture stays a preview.
    # Image-only paragraphs next to each other are merged first, so a picture per paragraph is one run too.
    def strips(html)
      html.gsub(@pic_paras) { "<p>#{Regexp.last_match(0).scan(@pic).join("\n")}</p>" }
          .gsub(@pic_run) do |run|
            pics = run.scan(@pic)
            pics.size < 2 ? run : %(<span class="kb-att-strip">#{pics.join}</span>)
          end
    end

    def mentions(html)
      skip = 0
      html.split(/(<[^>]+>)/).map do |part|
        if part.start_with?("<")
          t = part.match(SKIP_TAG)
          skip += t[1].empty? ? 1 : -1 if t
          part
        elsif skip.zero?
          part.gsub(MENTION) { %(<span class="mention">@#{Regexp.last_match(1)}</span>) }
        else
          part
        end
      end.join
    end
  end
end
