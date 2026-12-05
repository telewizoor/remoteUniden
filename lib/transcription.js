const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

class Transcription {
  constructor(options, notify) {
    this.options = options;
    this.notify = notify;
    this.results = new Map();
    this.queue = [];
    this.active = null;
    this.configurationError =
      !Number.isFinite(options.cpuPercent) || options.cpuPercent <= 0 || options.cpuPercent > 100 ||
      !Number.isFinite(options.timeoutSeconds) || options.timeoutSeconds <= 0 ||
      !Number.isInteger(options.maxQueue) || options.maxQueue < 0 ||
      !options.whisperPath || !options.modelPath || !options.language || typeof options.prompt !== "string";
    if (this.configurationError) console.error("Transcription: invalid configuration; jobs will not run.");
  }

  snapshot() {
    return Object.fromEntries(this.results);
  }

  set(name, status, text = "") {
    if (!this.results.has(name)) return;
    this.results.set(name, { status, text });
    this.notify(this.snapshot());
  }

  begin(name) {
    this.results.set(name, { status: "merging", text: "" });
    this.notify(this.snapshot());
  }

  enqueue(name, audio) {
    if (!this.results.has(name)) return;
    if (this.configurationError) {
      this.set(name, "error");
      return;
    }
    if (this.active && this.queue.length >= this.options.maxQueue) {
      this.set(name, "queue_full");
      return;
    }
    this.queue.push({ name, audio });
    this.set(name, "queued");
    this.runNext();
  }

  remove(name) {
    this.results.delete(name);
    this.queue = this.queue.filter(job => job.name !== name);
    if (this.active && this.active.name === name) this.stopActive();
    this.notify(this.snapshot());
  }

  stopActive() {
    if (!this.active || !this.active.child.pid) return;
    try {
      process.kill(-this.active.child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") console.error("Transcription: failed to stop process:", error);
    }
  }

  shutdown() {
    if (!this.active) return;
    this.stopActive();
    try {
      fs.rmSync(this.active.temp, { recursive: true, force: true });
    } catch (error) {
      console.error("Transcription: cannot remove temporary directory:", error);
    }
  }

  runNext() {
    if (this.active || !this.queue.length) return;
    const job = this.queue.shift();
    this.set(job.name, "processing");
    let temp;
    try {
      temp = fs.mkdtempSync(path.join(os.tmpdir(), "uniden-transcription-"));
    } catch (error) {
      console.error("Transcription: cannot create temporary directory:", error);
      this.set(job.name, "error");
      this.runNext();
      return;
    }
    const script = path.join(__dirname, "transcribe.sh");
    const args = [
      "--scope", "--quiet", "--no-ask-password", "--expand-environment=no",
      "--property=CPUQuota=" + this.options.cpuPercent + "%",
      "nice", "-n", "19", "bash", script, job.audio,
      this.options.whisperPath, this.options.modelPath, this.options.language,
      this.options.prompt, temp, String(this.options.cpuPercent)
    ];
    const child = spawn("systemd-run", args, { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const active = { ...job, child, temp, timedOut: false };
    this.active = active;
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", data => { stdout += data; });
    child.stderr.on("data", data => { stderr = (stderr + data).slice(-8192); });
    const timer = setTimeout(() => {
      active.timedOut = true;
      this.stopActive();
    }, this.options.timeoutSeconds * 1000);
    let spawnError;
    child.on("error", error => { spawnError = error; });
    child.on("close", code => {
      clearTimeout(timer);
      fs.rm(temp, { recursive: true, force: true }, error => {
        if (error) console.error("Transcription: cannot remove temporary directory:", error);
      });
      this.active = null;
      if (this.results.has(job.name)) {
        if (active.timedOut) {
          this.set(job.name, "timeout");
        } else if (code === 10) {
          this.set(job.name, "too_long");
        } else if (spawnError || code !== 0) {
          console.error("Transcription failed for", job.name, spawnError || stderr || ("exit " + code));
          this.set(job.name, "error");
        } else {
          this.set(job.name, "done", stdout.trim());
        }
      }
      this.runNext();
    });
  }
}

module.exports = Transcription;
