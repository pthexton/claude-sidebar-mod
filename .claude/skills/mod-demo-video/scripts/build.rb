#!/usr/bin/env ruby
# frozen_string_literal: true

# Turn a recorded take into an MP4: render each changed frame to PNG, show each
# for as long as it stayed on screen (still stretches cut to --hold seconds),
# pad to 1920x1080 at 30 fps, and print where each marked scene starts in the cut.
#
#   ruby build.rb TAKE OUT.mp4 [--hold 4.5] [--rows 54] [--tail 3]

require "optparse"

opts = { hold: 4.5, rows: 54, tail: 3.0 }
OptionParser.new do |o|
  o.on("--hold S", Float) { |v| opts[:hold] = v }
  o.on("--rows N", Integer) { |v| opts[:rows] = v }
  o.on("--tail S", Float) { |v| opts[:tail] = v }
end.parse!
take, out = ARGV.fetch(0), ARGV.fetch(1)

system("ruby", File.join(__dir__, "render.rb"), "--rows", opts[:rows].to_s, "--batch", take, exception: true)

read_tsv = ->(path) { File.readlines(path).map { |l| t, n = l.split("\t"); [t.to_f, n.strip] } }
frames = read_tsv.(File.join(take, "frames.tsv"))
scenes_file = File.join(take, "scenes.tsv")
scenes = File.exist?(scenes_file) ? read_tsv.(scenes_file) : []

list = +""
cut_at = 0.0
starts = []
frames.each_with_index do |(t, name), i|
  real = i + 1 < frames.length ? frames[i + 1][0] - t : opts[:tail]
  shown = [real, opts[:hold]].min
  scenes.each do |st, sn|
    starts << [cut_at + [st - t, 0].max, sn] if st >= t && (i + 1 == frames.length || st < frames[i + 1][0])
  end
  list << "file '#{File.expand_path(File.join(take, "#{name}.png"))}'\nduration #{format('%.3f', shown)}\n"
  cut_at += shown
end
# The concat demuxer drops the last duration unless the file is listed again.
list << "file '#{File.expand_path(File.join(take, "#{frames.last[1]}.png"))}'\n"
concat = File.join(take, "concat.txt")
File.write(concat, list)

system("ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat,
       "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x1e1e2e,fps=30,format=yuv420p",
       "-c:v", "libx264", "-preset", "slow", "-crf", "18", out, exception: true)

puts format("cut length %.1f s, %d frames", cut_at, frames.length)
starts.each { |at, name| puts format("%6.1f s  %s", at, name) }
