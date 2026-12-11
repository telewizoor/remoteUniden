"use strict";

const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs/promises");
const path = require("path");
const { randomBytes } = require("crypto");

const execFileAsync = promisify(execFile);

class RadioController {
  constructor(scannerUser, run = execFileAsync, options = {}) {
    if (typeof scannerUser !== "string" || !/^[a-z_][a-z0-9_-]*[$]?$/i.test(scannerUser)) {
      throw new Error("Invalid rfscan systemd user");
    }
    this.units = {
      scanner: `rfscan@${scannerUser}.service`,
      acars: "acars-decoder@acars.service",
      vdl2: "acars-decoder@vdl2.service"
    };
    this.run = run;
    this.busy = false;
    this.scannerUser = scannerUser;
    this.acarsConfigPath = options.acarsConfigPath || "";
    this.wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async systemctl(...args) {
    return this.run("sudo", ["-n", "systemctl", ...args], { timeout: 30000 });
  }

  async status() {
    const states = {};
    for (const [mode, unit] of Object.entries(this.units)) {
      const { stdout } = await this.systemctl("show", unit, "--property=LoadState,ActiveState");
      const properties = Object.fromEntries(stdout.trim().split("\n").map(line => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }));
      if (!properties.LoadState || !properties.ActiveState) {
        throw new Error(`Cannot read status of ${unit}`);
      }
      states[mode] = { loaded: properties.LoadState === "loaded", state: properties.ActiveState };
    }
    return states;
  }

  async configPath() {
    if (this.acarsConfigPath) {
      if (!path.isAbsolute(this.acarsConfigPath)) throw new Error("ACARS config path must be absolute");
      return this.acarsConfigPath;
    }
    const { stdout } = await this.run("getent", ["passwd", this.scannerUser], { timeout: 5000 });
    const fields = stdout.trim().split(":");
    if (fields[0] !== this.scannerUser || !path.isAbsolute(fields[5] || "")) {
      throw new Error(`Cannot determine home directory of ${this.scannerUser}`);
    }
    return path.join(fields[5], "ACARS", "config.json");
  }

  async prepareConfig() {
    const file = await this.configPath();
    const text = await fs.readFile(file, "utf8");
    const config = JSON.parse(text);
    for (const mode of ["acars", "vdl2"]) {
      const receiver = config.receivers && config.receivers[mode];
      if (!receiver || typeof receiver !== "object" || Array.isArray(receiver)) {
        throw new Error(`Missing receivers.${mode} in ${file}`);
      }
    }
    return { file, config };
  }

  async setModeConfig(prepared, mode) {
    const { file, config } = prepared;
    config.receivers.acars.enabled = mode === "acars";
    config.receivers.vdl2.enabled = mode === "vdl2";
    const stats = await fs.stat(file);
    const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(8).toString("hex")}.tmp`);
    const handle = await fs.open(temporary, "wx", stats.mode & 0o777);
    try {
      await handle.writeFile(JSON.stringify(config, null, 2) + "\n", "utf8");
      await handle.chmod(stats.mode & 0o777);
      if (process.getuid && process.getuid() === 0) await handle.chown(stats.uid, stats.gid);
      await handle.close();
      await fs.rename(temporary, file);
    } catch (error) {
      await handle.close().catch(() => {});
      await fs.unlink(temporary).catch(() => {});
      throw error;
    }
  }

  async switchMode(mode) {
    if (!["scanner", "acars", "vdl2", "stop"].includes(mode)) throw new Error("Invalid mode");
    if (this.busy) throw new Error("Another switch is in progress");
    this.busy = true;
    try {
      const states = await this.status();
      if (mode !== "stop" && !states[mode].loaded) {
        throw new Error(`Service ${this.units[mode]} is not installed`);
      }
      const hasDecoders = states.acars.loaded || states.vdl2.loaded;
      if (hasDecoders) await this.prepareConfig();
      for (const [name, state] of Object.entries(states)) {
        if (state.loaded) await this.systemctl("stop", this.units[name]);
      }
      const stopped = await this.status();
      for (const [name, state] of Object.entries(stopped)) {
        if (state.loaded && !["inactive", "failed"].includes(state.state)) {
          throw new Error(`Service ${this.units[name]} did not stop`);
        }
      }
      if (hasDecoders) await this.setModeConfig(await this.prepareConfig(), mode);
      if (mode !== "stop") {
        await this.systemctl("start", this.units[mode]);
        await this.wait(3000);
        const after = await this.status();
        if (after[mode].state !== "active") throw new Error(`Service ${this.units[mode]} did not start`);
        for (const [name, state] of Object.entries(after)) {
          if (name !== mode && state.loaded && !["inactive", "failed"].includes(state.state)) {
            throw new Error(`Service ${this.units[name]} started unexpectedly`);
          }
        }
        return after;
      }
      return this.status();
    } finally {
      this.busy = false;
    }
  }
}

module.exports = RadioController;
