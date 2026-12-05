const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Transcription = require("../lib/transcription");

test("transcription queue, duration, timeout and removal", { skip: process.platform === "win32" }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uniden-test-"));
  const oldPath = process.env.PATH;
  const commands = {
    "systemd-run": `#!/bin/bash
printf '%s\\n' "$@" > "$TEST_SCOPE_ARGS"
shift 5
exec "$@"
`,
    cat: `#!/bin/bash
case "$1" in
  /proc/self/cgroup) echo '0::/mock' ;;
  /sys/fs/cgroup/mock/cpu.max) /usr/bin/cat "$TEST_QUOTA" ;;
  *) /usr/bin/cat "$@" ;;
esac
`,
    soxi: `#!/bin/bash
case "$2" in
  *real*) exec /usr/bin/soxi "$@" ;;
  *slow*) sleep 5; echo 1 ;;
  *long*) echo 60.01 ;;
  *) echo 60 ;;
esac
`,
    sox: `#!/bin/bash
case "$1" in
  *real*) exec /usr/bin/sox "$@" ;;
  *) cp "$1" "$8" ;;
esac
`,
    whisper: `#!/bin/bash
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-of" ]; then shift; output=$1; fi
  shift
done
echo "cleared for takeoff" > "$output.txt"
`
  };
  for (const [name, content] of Object.entries(commands)) {
    fs.writeFileSync(path.join(dir, name), content, { mode: 0o755 });
  }
  process.env.PATH = dir + path.delimiter + oldPath;
  process.env.TEST_SCOPE_ARGS = path.join(dir, "args");
  process.env.TEST_QUOTA = path.join(dir, "quota");
  fs.writeFileSync(process.env.TEST_QUOTA, "60000 100000\n");
  const options = {
    cpuPercent: 60, timeoutSeconds: 1, maxQueue: 1,
    whisperPath: path.join(dir, "whisper"), modelPath: "model",
    language: "auto", prompt: ""
  };
  const manager = new Transcription(options, () => {});
  const audio = name => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, "audio");
    return file;
  };
  const wait = async (name, status) => {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (manager.snapshot()[name]?.status === status) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`${name}: expected ${status}, got ${JSON.stringify(manager.snapshot()[name])}`);
  };

  t.after(() => {
    manager.shutdown();
    process.env.PATH = oldPath;
    delete process.env.TEST_SCOPE_ARGS;
    delete process.env.TEST_QUOTA;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  manager.begin("slow");
  manager.enqueue("slow", audio("slow"));
  manager.begin("next");
  manager.enqueue("next", audio("next"));
  manager.begin("overflow");
  manager.enqueue("overflow", audio("overflow"));
  assert.equal(manager.snapshot().next.status, "queued");
  assert.equal(manager.snapshot().overflow.status, "queue_full");
  manager.remove("slow");
  await wait("next", "done");
  assert.equal(manager.snapshot().next.text, "cleared for takeoff");
  assert.equal(manager.snapshot().slow, undefined);
  const args = fs.readFileSync(process.env.TEST_SCOPE_ARGS, "utf8");
  assert.match(args, /--property=CPUQuota=60%/);
  assert.match(args, /--no-ask-password/);

  manager.begin("long");
  manager.enqueue("long", audio("long"));
  await wait("long", "too_long");

  if (fs.existsSync("/usr/bin/sox") && fs.existsSync("/usr/bin/soxi")) {
    for (const [name, seconds, expected] of [["real-boundary.wav", "60", "done"], ["real-long.wav", "60.01", "too_long"]]) {
      const file = path.join(dir, name);
      execFileSync("/usr/bin/sox", ["-n", "-r", "16000", "-c", "1", file, "trim", "0", seconds]);
      manager.begin(name);
      manager.enqueue(name, file);
      await wait(name, expected);
    }
  }

  manager.begin("timeout");
  manager.enqueue("timeout", audio("slow-timeout"));
  await wait("timeout", "timeout");

  fs.writeFileSync(process.env.TEST_QUOTA, "max 100000\n");
  manager.begin("unlimited");
  manager.enqueue("unlimited", audio("unlimited"));
  await wait("unlimited", "error");
});
