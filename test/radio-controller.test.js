"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const RadioController = require("../lib/radio-controller");
const radioSocket = require("../lib/radio-socket");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const os = require("node:os");

function fixture(t, initial = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "radio-controller-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(configPath, JSON.stringify({
    receivers: {
      acars: { enabled: false, frequencies: [131.825], device: "0" },
      vdl2: { enabled: true, frequencies: [136.975], device: "0" }
    },
    home: { name: "test" }
  }));
  const states = {
    "rfscan@pi.service": "inactive",
    "acars-decoder@acars.service": "inactive",
    "acars-decoder@vdl2.service": "active",
    ...initial
  };
  const calls = [];
  const run = async (command, args) => {
    assert.equal(command, "sudo");
    const [option, systemctl, operation, unit] = args;
    assert.equal(option, "-n");
    assert.equal(systemctl, "systemctl");
    calls.push([operation, unit]);
    if (operation === "show") {
      return { stdout: `LoadState=${states[unit] === undefined ? "not-found" : "loaded"}\nActiveState=${states[unit] || "inactive"}\n` };
    }
    if (operation === "stop") states[unit] = "inactive";
    if (operation === "start") states[unit] = "active";
    return { stdout: "" };
  };
  return {
    controller: new RadioController("pi", run, { acarsConfigPath: configPath, wait: async () => {} }),
    calls, states, configPath
  };
}

test("switch releases the old receiver before starting another", async t => {
  const { controller, calls, states, configPath } = fixture(t);
  await controller.switchMode("scanner");
  assert.ok(calls.findIndex(call => call[0] === "stop" && call[1].includes("vdl2")) <
    calls.findIndex(call => call[0] === "start" && call[1].includes("rfscan")));
  assert.equal(states["rfscan@pi.service"], "active");
  assert.equal(states["acars-decoder@vdl2.service"], "inactive");
  const config = JSON.parse(fs.readFileSync(configPath));
  assert.equal(config.receivers.acars.enabled, false);
  assert.equal(config.receivers.vdl2.enabled, false);
  assert.deepEqual(config.receivers.vdl2.frequencies, [136.975]);
});

test("missing target and invalid mode do not stop the current receiver", async t => {
  const { controller, calls, states } = fixture(t, { "rfscan@pi.service": undefined });
  await assert.rejects(controller.switchMode("scanner"), /not installed/);
  await assert.rejects(controller.switchMode("anything"), /Invalid mode/);
  assert.equal(states["acars-decoder@vdl2.service"], "active");
  assert.ok(!calls.some(call => call[0] === "stop"));
  assert.throws(() => new RadioController("pi; reboot"), /Invalid/);
});

test("switching is serialized and stop does not start another receiver", async t => {
  const { controller, calls } = fixture(t);
  const first = controller.switchMode("stop");
  await assert.rejects(controller.switchMode("acars"), /in progress/);
  await first;
  assert.ok(calls.some(call => call[0] === "stop" && call[1].includes("vdl2")));
  assert.ok(!calls.some(call => call[0] === "start"));
});

test("a failed stop prevents another receiver starting", async t => {
  const { controller, calls } = fixture(t);
  const run = controller.run;
  controller.run = async (command, args, options) => {
    if (args[2] === "stop") throw new Error("stop failed");
    return run(command, args, options);
  };
  await assert.rejects(controller.switchMode("acars"), /stop failed/);
  assert.ok(!calls.some(call => call[0] === "start"));
});

test("password is checked before status, switching, and link disclosure", async t => {
  const { controller, calls } = fixture(t);
  const handler = radioSocket(controller, { scannerUrl: "http://example.test/?t=secret", messagesUrl: "http://example.test/" },
    "correct", password => password === "correct");
  let response;
  await handler("wrong", "scanner", value => { response = value; });
  assert.ok(response.error);
  assert.equal(response.scannerUrl, undefined);
  assert.deepEqual(calls, []);
  await handler("correct", "status", value => { response = value; });
  assert.equal(response.scannerUrl, "http://example.test/?t=secret");
  assert.equal(response.states.vdl2.state, "active");
  const disabledPassword = radioSocket(controller, {}, "", () => true);
  calls.length = 0;
  await disabledPassword("", "stop", value => { response = value; });
  assert.ok(response.error);
  assert.deepEqual(calls, []);
});

test("switching between decoders enables only the selected mode and preserves settings", async t => {
  const { controller, configPath, states } = fixture(t);
  const run = controller.run;
  controller.run = async (command, args, options) => {
    if (args[2] === "start") {
      const selected = args[3].includes("@acars.") ? "acars" : "vdl2";
      const config = JSON.parse(fs.readFileSync(configPath));
      assert.equal(config.receivers[selected].enabled, true);
      assert.equal(config.receivers[selected === "acars" ? "vdl2" : "acars"].enabled, false);
    }
    return run(command, args, options);
  };
  for (const mode of ["acars", "vdl2", "acars"]) {
    await controller.switchMode(mode);
    const config = JSON.parse(fs.readFileSync(configPath));
    assert.equal(config.receivers.acars.enabled, mode === "acars");
    assert.equal(config.receivers.vdl2.enabled, mode === "vdl2");
    assert.deepEqual(config.receivers.acars.frequencies, [131.825]);
    assert.deepEqual(config.receivers.vdl2.frequencies, [136.975]);
    assert.equal(config.home.name, "test");
    assert.equal(states[`acars-decoder@${mode}.service`], "active");
  }
});

test("the ACARS configuration defaults to the scanner user's home", async () => {
  const controller = new RadioController("telewizoor", async (command, args) => {
    assert.equal(command, "getent");
    assert.deepEqual(args, ["passwd", "telewizoor"]);
    return { stdout: "telewizoor:x:1000:1000::/home/telewizoor:/bin/bash\n" };
  });
  assert.equal(await controller.configPath(), "/home/telewizoor/ACARS/config.json");
});

test("missing decoder configuration leaves the existing receiver running", async t => {
  const { controller, calls, states, configPath } = fixture(t);
  fs.writeFileSync(configPath, "{}");
  await assert.rejects(controller.switchMode("scanner"), /Missing receivers/);
  assert.equal(states["acars-decoder@vdl2.service"], "active");
  assert.ok(!calls.some(call => call[0] === "stop"));
});

test("a decoder that exits immediately is not reported as running", async t => {
  const { controller, states } = fixture(t);
  controller.wait = async () => { states["acars-decoder@acars.service"] = "activating"; };
  await assert.rejects(controller.switchMode("acars"), /did not start/);
});

test("a service that remains active after stop prevents starting another", async t => {
  const { controller, calls, states } = fixture(t);
  const run = controller.run;
  controller.run = async (command, args, options) => {
    const result = await run(command, args, options);
    if (args[2] === "stop" && args[3] === "acars-decoder@vdl2.service") states[args[3]] = "active";
    return result;
  };
  await assert.rejects(controller.switchMode("scanner"), /did not stop/);
  assert.ok(!calls.some(call => call[0] === "start"));
});

test("the public file handler does not expose radio configuration or password hashes", () => {
  const source = fs.readFileSync(path.join(__dirname, "../unidenServer.js"), "utf8");
  const handler = source.slice(source.indexOf("function handler(req, res)"), source.indexOf("function checkPassword(hash)"));
  const context = { subpage: "", returnHttpObject(req, res, name) { res.file = name; } };
  vm.runInNewContext(handler, context);
  for (const url of ["/config/local.json", "/../config/default.json", "/unidenServer.js", "/rec/../config/local.json"]) {
    const res = { writeHead(status) { this.status = status; }, end() {} };
    context.handler({ url }, res);
    assert.equal(res.status, 404, url);
    assert.equal(res.file, undefined);
  }
  const res = { writeHead() {}, end() {} };
  context.handler({ url: "/rec/call.mp3" }, res);
  assert.equal(res.file, "/rec/call.mp3");
});
