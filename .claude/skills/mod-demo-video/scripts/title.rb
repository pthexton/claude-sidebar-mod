#!/usr/bin/env ruby
# frozen_string_literal: true

# Make a title card video: a heading and a subheading over an image (usually a
# screenshot of the problem the feature solves), on the terminal's dark theme.
#
#   ruby title.rb IMAGE OUT.mp4 --heading "A busy PR on GitHub" \
#     --sub "the real review conversation, buried under ..." [--seconds 5] [--scale 160]
#
# Writes OUT.png beside OUT.mp4 so you can look at the card before using it.

require "optparse"
require "tmpdir"

opts = { seconds: 5, scale: 160 }
OptionParser.new do |o|
  o.on("--heading T") { |v| opts[:heading] = v }
  o.on("--sub T") { |v| opts[:sub] = v }
  o.on("--seconds S", Float) { |v| opts[:seconds] = v }
  o.on("--scale PCT", Integer) { |v| opts[:scale] = v }
end.parse!
image, out = ARGV.fetch(0), ARGV.fetch(1)
abort "--heading is required" unless opts[:heading]

png = out.sub(/\.mp4\z/, "") + ".png"
lines = [%(<span foreground="#cdd6f4" font="Menlo Bold 30">#{opts[:heading].encode(xml: :text)}</span>)]
lines << %(<span foreground="#a6adc8" font="Menlo 20">#{opts[:sub].encode(xml: :text)}</span>) if opts[:sub]

Dir.mktmpdir("title", File.dirname(File.expand_path(out))) do |dir|
  markup = File.join(dir, "caption.txt")
  caption = File.join(dir, "caption.png")
  File.write(markup, lines.join("\n"))
  system("pango-view", "--markup", "--no-display", "--align=center", "--background=#1e1e2e", "--margin=10",
         "--output=#{caption}", markup, exception: true)
  # The image, bordered and centred a little low; the caption across the top.
  system("magick", "-size", "1920x1080", "xc:#1e1e2e",
         "(", image, "-resize", "#{opts[:scale]}%", "-bordercolor", "#45475a", "-border", "2", ")",
         "-gravity", "center", "-geometry", "+0+70", "-composite",
         caption, "-gravity", "north", "-geometry", "+0+110", "-composite", png, exception: true)
end
system("ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", png, "-t", opts[:seconds].to_s,
       "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "18", out, exception: true)
puts "#{out} (#{opts[:seconds]} s), card image #{png}"
