#!/usr/bin/env ruby
# frozen_string_literal: true

# Render `tmux capture-pane -e -p` output (text with SGR colour codes) to a
# 1880x1080 PNG with pango-view, so a TUI screen can be looked at and filmed.
#
#   ruby render.rb IN.ansi OUT.png [--rows 54] [--font-px 15]
#   ruby render.rb --batch DIR [--rows 54]   # every DIR/*.ansi without a .png beside it
#
# Handles bold, dim, italic, underline, inverse and 16 / 256 / 24-bit colours.
# pango-view, not a headless browser: Chrome hung for minutes on profile and
# keychain locks; pango-view renders a 100-frame take in seconds.

require "optparse"
require "tmpdir"

PANGO_VIEW = "/opt/homebrew/bin/pango-view"
CANVAS = "1880x1080"
BG = "#1e1e2e"
FG = "#cdd6f4"
# The 16 ANSI colours, Catppuccin Mocha-ish to match a dark terminal theme.
BASE16 = %w[#45475a #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #bac2de
            #585b70 #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #a6adc8].freeze

def color256(n)
  return BASE16[n] if n < 16
  if n < 232
    n -= 16
    steps = [0, 95, 135, 175, 215, 255]
    format("#%02x%02x%02x", steps[n / 36], steps[(n / 6) % 6], steps[n % 6])
  else
    v = 8 + (n - 232) * 10
    format("#%02x%02x%02x", v, v, v)
  end
end

Style = Struct.new(:fg, :bg, :bold, :dim, :italic, :under, :inverse) do
  # The style as Pango markup attributes.
  def pango
    f = fg || FG
    b = bg
    f, b = (b || BG), f if inverse
    attrs = [%(foreground="#{f}")]
    attrs << %(background="#{b}") if b
    attrs << %(weight="bold") if bold
    attrs << %(alpha="55%") if dim
    attrs << %(style="italic") if italic
    attrs << %(underline="single") if under
    attrs.join(" ")
  end
end

def apply_sgr(style, params)
  nums = params.empty? ? [0] : params.split(/[;:]/).map(&:to_i)
  s = style.dup
  i = 0
  while i < nums.length
    n = nums[i]
    case n
    when 0 then s = Style.new
    when 1 then s.bold = true
    when 2 then s.dim = true
    when 3 then s.italic = true
    when 4 then s.under = true
    when 7 then s.inverse = true
    when 22 then s.bold = s.dim = false
    when 23 then s.italic = false
    when 24 then s.under = false
    when 27 then s.inverse = false
    when 30..37 then s.fg = BASE16[n - 30]
    when 90..97 then s.fg = BASE16[n - 90 + 8]
    when 40..47 then s.bg = BASE16[n - 40]
    when 100..107 then s.bg = BASE16[n - 100 + 8]
    when 39 then s.fg = nil
    when 49 then s.bg = nil
    when 38, 48
      key = n == 38 ? :fg= : :bg=
      if nums[i + 1] == 5
        s.public_send(key, color256(nums[i + 2].to_i))
        i += 2
      elsif nums[i + 1] == 2
        s.public_send(key, format("#%02x%02x%02x", *nums[(i + 2)..(i + 4)].map(&:to_i)))
        i += 4
      end
    end
    i += 1
  end
  s
end

def to_pango(ansi, rows)
  style = Style.new
  # OSC strings (hyperlinks: ESC ] 8 ; params ; url ST) are invisible in a
  # terminal; drop them, keeping the link text between them.
  ansi = ansi.gsub(/\e\][^\a\e]*(?:\a|\e\\)/, "")
  ansi.split("\n", -1).first(rows).map do |line|
    out = +""
    line.scan(/\e\[([0-9;:]*)m|([^\e]+)|\e/) do |sgr, text|
      if sgr
        style = apply_sgr(style, sgr)
      elsif text
        out << %(<span #{style.pango}>#{text.encode(xml: :text)}</span>)
      end
    end
    out
  end.join("\n")
end

def render(src, dst, opts)
  markup = to_pango(File.read(src, encoding: "UTF-8").scrub("?"), opts[:rows])
  Dir.mktmpdir("render", File.dirname(File.expand_path(dst))) do |dir|
    text = File.join(dir, "screen.txt")
    File.write(text, markup)
    args = ["timeout", "20", PANGO_VIEW, "--markup", "--no-display", "--font=Menlo #{opts[:font_px] * 0.75}",
            "--background=#{BG}", "--foreground=#{FG}", "--margin=14", "--hinting=full",
            "--output=#{File.expand_path(dst)}", text]
    system(*args, exception: true)
  end
  # pango-view sizes the image to the text (trailing blank lines dropped), so
  # frames differ in size, and ffmpeg's concat demuxer freezes on a size
  # change. Pad every frame onto one canvas.
  system("magick", dst, "-background", BG, "-gravity", "northwest", "-extent", CANVAS, dst, exception: true)
end

opts = { rows: 54, font_px: 15 }
batch = nil
OptionParser.new do |o|
  o.on("--rows N", Integer) { |v| opts[:rows] = v }
  o.on("--font-px N", Integer) { |v| opts[:font_px] = v }
  o.on("--batch DIR") { |v| batch = v }
end.parse!

if batch
  # pango-view spends most of its time starting up: run several at once.
  queue = Queue.new
  Dir[File.join(batch, "*.ansi")].sort.each { |src| queue << src unless File.exist?(src.sub(/\.ansi\z/, ".png")) }
  queue.close
  Array.new(6) do
    Thread.new do
      while (src = queue.pop)
        render(src, src.sub(/\.ansi\z/, ".png"), opts)
      end
    end
  end.each(&:join)
else
  abort "usage: render.rb IN.ansi OUT.png" unless ARGV.length == 2
  render(ARGV[0], ARGV[1], opts)
end
