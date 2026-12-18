#!/usr/bin/env ruby
# frozen_string_literal: true

# Record the tmux pane `demo` as timestamped ANSI frames, keeping only frames
# that changed. Stops when TAKE/STOP exists. record.sh runs it for you.
#
#   ruby rec.rb TAKE [--target demo] [--fps 10]
#
# Writes TAKE/NNNNN.ansi and TAKE/frames.tsv (epoch seconds <TAB> frame name).

require "fileutils"
require "optparse"

opts = { target: "demo", fps: 10 }
OptionParser.new do |o|
  o.on("--target T") { |v| opts[:target] = v }
  o.on("--fps N", Integer) { |v| opts[:fps] = v }
end.parse!
take = ARGV.fetch(0)
FileUtils.mkdir_p(take)
tm = File.join(__dir__, "tm")
stop = File.join(take, "STOP")
FileUtils.rm_f(stop)

n = Dir[File.join(take, "*.ansi")].size
last = nil
File.open(File.join(take, "frames.tsv"), "a") do |log|
  until File.exist?(stop)
    started = Time.now.to_f
    screen = IO.popen([tm, "capture-pane", "-t", opts[:target], "-p", "-e"], &:read)
    if screen != last
      name = format("%05d", n)
      File.write(File.join(take, "#{name}.ansi"), screen)
      log.puts(format("%.3f\t%s", started, name))
      log.flush
      last = screen
      n += 1
    end
    pause = 1.0 / opts[:fps] - (Time.now.to_f - started)
    sleep pause if pause.positive?
  end
end
