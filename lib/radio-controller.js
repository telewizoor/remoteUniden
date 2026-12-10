"use strict";

const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

class RadioController {
  constructor(scannerUser, run = execFileAsync) {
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

  async switchMode(mode) {
    if (!["scanner", "acars", "vdl2", "stop"].includes(mode)) throw new Error("Invalid mode");
    if (this.busy) throw new Error("Another switch is in progress");
    this.busy = true;
    try {
      const states = await this.status();
      if (mode !== "stop" && !states[mode].loaded) {
        throw new Error(`Service ${this.units[mode]} is not installed`);
      }
      for (const [name, state] of Object.entries(states)) {
        if (state.loaded && state.state !== "inactive") await this.systemctl("stop", this.units[name]);
      }
      if (mode !== "stop") {
        await this.systemctl("start", this.units[mode]);
        const after = await this.status();
        if (after[mode].state !== "active") throw new Error(`Service ${this.units[mode]} did not start`);
        return after;
      }
      return this.status();
    } finally {
      this.busy = false;
    }
  }
}

module.exports = RadioController;
