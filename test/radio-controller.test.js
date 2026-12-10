"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const RadioController = require("../lib/radio-controller");
const radioSocket = require("../lib/radio-socket");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture(initial = {}) {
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
  return { controller: new RadioController("pi", run), calls, states };
}

test("switch releases the old receiver before starting another", async () => {
  const { controller, calls, states } = fixture();
  await controller.switchMode("scanner");
  assert.ok(calls.findIndex(call => call[0] === "stop" && call[1].includes("vdl2")) <
    calls.findIndex(call => call[0] === "start" && call[1].includes("rfscan")));
  assert.equal(states["rfscan@pi.service"], "active");
  assert.equal(states["acars-decoder@vdl2.service"], "inactive");
});

test("missing target and invalid mode do not stop the current receiver", async () => {
  const { controller, calls, states } = fixture({ "rfscan@pi.service": undefined });
  await assert.rejects(controller.switchMode("scanner"), /not installed/);
  await assert.rejects(controller.switchMode("anything"), /Invalid mode/);
  assert.equal(states["acars-decoder@vdl2.service"], "active");
  assert.ok(!calls.some(call => call[0] === "stop"));
  assert.throws(() => new RadioController("pi; reboot"), /Invalid/);
});

test("switching is serialized and stop does not start another receiver", async () => {
  const { controller, calls } = fixture();
  const first = controller.switchMode("stop");
  await assert.rejects(controller.switchMode("acars"), /in progress/);
  await first;
  assert.ok(calls.some(call => call[0] === "stop" && call[1].includes("vdl2")));
  assert.ok(!calls.some(call => call[0] === "start"));
});

test("a failed stop prevents another receiver starting", async () => {
  const { controller, calls } = fixture();
  const run = controller.run;
  controller.run = async (command, args, options) => {
    if (args[2] === "stop") throw new Error("stop failed");
    return run(command, args, options);
  };
  await assert.rejects(controller.switchMode("acars"), /stop failed/);
  assert.ok(!calls.some(call => call[0] === "start"));
});

test("password is checked before status, switching, and link disclosure", async () => {
  const { controller, calls } = fixture();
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
