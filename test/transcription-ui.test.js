const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("transcripts follow the displayed recording and are rendered as text", () => {
  const nodes = [];
  function element(id) {
    const node = {
      id, dataset: {}, style: {}, textContent: "",
      setAttribute(name, value) { this[name] = value; },
      appendChild() {}, addEventListener() {}, load() {}
    };
    nodes.push(node);
    return node;
  }
  element("file-input");
  element("password");
  element("liveStream");
  element("lastCallsRecords");
  const events = {};
  const document = {
    createElement() { return element(""); },
    createTextNode(value) { return { textContent: value }; },
    getElementById(id) { return nodes.find(node => node.id === id); },
    body: { insertBefore() {} }
  };
  const context = {
    document, window: { location: { href: "https://localhost/", protocol: "https:" } },
    io() { return { on(name, handler) { events[name] = handler; }, emit() {} }; },
    $() { return { text() {} }; }, console
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/uniden.js"), "utf8"), context);
  context.checkIfRecordsSaved = () => {};
  const first = "CH101 TOWER 123MHz | 2024-01-01 10:00:00";
  const second = "CH102 GROUND 124MHz | 2024-01-01 10:00:01";
  const firstName = context.callToRecName(first, 999);
  const secondName = context.callToRecName(second, 999);
  context.updateLastCalls([first]);
  events.transcriptions({
    [firstName]: { status: "done", text: "<script>not html</script>" },
    [secondName]: { status: "queued", text: "" }
  });
  assert.equal(document.getElementById("transcriptLastCall0").textContent,
    "Transcript: <script>not html</script>");
  context.updateLastCalls([second]);
  assert.equal(document.getElementById("transcriptLastCall0").textContent, "Waiting for transcription");
  events.transcriptions({});
  assert.equal(document.getElementById("transcriptLastCall0").textContent, "");
});
