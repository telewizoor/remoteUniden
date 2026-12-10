"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("radio links are shown only after a successful response and cleared when password changes", () => {
  const nodes = {};
  function node(id = "") {
    return {
      id, hidden: false, textContent: "", children: [], events: {}, style: {}, dataset: {},
      addEventListener(name, fn) { this.events[name] = fn; },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      setAttribute() {}, load() {}
    };
  }
  for (const id of ["password", "radioStatus", "radioLinks", "file-input", "liveStream", "lastCallsRecords"]) {
    nodes[id] = node(id);
  }
  let reply;
  const socket = {
    on() {},
    timeout() { return this; },
    emit(event, password, action, callback) {
      assert.equal(event, "radioControl");
      assert.equal(password, "digest");
      reply = callback;
    }
  };
  const context = {
    document: {
      body: { insertBefore() {} },
      getElementById(id) { return nodes[id] || (nodes[id] = node(id)); },
      createElement() { return node(); },
      createTextNode(value) { return { textContent: value }; }
    },
    window: { location: { href: "http://localhost/", protocol: "http:" } },
    io() { return socket; },
    $() { return { val() { return "password"; } }; },
    CryptoJS: { SHA256() { return { toString() { return "digest"; } }; }, enc: { Hex: {} } },
    URL, console
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/uniden.js"), "utf8"), context);
  context.radioControl("status");
  reply(null, { states: { vdl2: { loaded: true, state: "active" } }, scannerUrl: "http://192.168.1.29:17373/", messagesUrl: "javascript:alert(1)" });
  assert.equal(nodes.radioLinks.hidden, false);
  assert.equal(nodes.radioLinks.children.length, 2);
  assert.equal(nodes.radioLinks.children[0].textContent, "Scanner");
  context.radioControl("status");
  nodes.password.events.input();
  reply(null, { states: {}, scannerUrl: "http://192.168.1.29:17373/" });
  assert.equal(nodes.radioLinks.hidden, true);
  assert.equal(nodes.radioLinks.children.length, 0);
});
