const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("transcription starts only after successful merge, filtering and replacement", () => {
  const source = fs.readFileSync(path.join(__dirname, "../unidenServer.js"), "utf8");
  const start = source.indexOf("function mergeRecordsForTranscription(");
  const end = source.indexOf("function handleLastCalls(", start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const jobs = [];
  const statuses = [];
  let renameCallback;
  const context = {
    __dirname: "/server", path, recExt: ".mp3", recDuration: 4000, recSaveDuration: 3000,
    lowPassFilter: "6000", highPassFilter: "100", denoise: false,
    isChannelSpecial: () => false, callToRecName: () => "call.mp3",
    console: { error() {} },
    transcription: {
      results: new Map([["call.mp3", {}]]),
      begin(name) { statuses.push([name, "merging"]); },
      set(name, status) { statuses.push([name, status]); },
      enqueue(name, audio) { jobs.push([name, audio]); }
    },
    execFile(command, args, callback) { calls.push({ command, args, callback }); },
    fs: { rename(from, to, callback) { renameCallback = callback; } }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  context.mergeRecordsForTranscription("ordinary", ["part1", "part2"], "101");
  assert.equal(calls.length, 1);
  assert.equal(jobs.length, 0);
  calls[0].callback(null);
  assert.equal(calls.length, 2);
  assert.equal(jobs.length, 0);
  calls[1].callback(null);
  assert.equal(jobs.length, 0);
  renameCallback(null);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0][0], "call.mp3");

  context.mergeRecordsForTranscription("ordinary", ["part1"], "101");
  calls[2].callback(new Error("merge failed"));
  assert.equal(jobs.length, 1);
  assert.equal(statuses.at(-1)[1], "error");
});
