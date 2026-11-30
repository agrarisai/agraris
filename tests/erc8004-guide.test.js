"use strict";
// Wording of the ERC-8004 help text: information only, never "Verified".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function snippet(html, start) {
  const i = html.indexOf(start);
  assert.notEqual(i, -1, `${start} not found`);
  return html.slice(i, html.indexOf("</", i + start.length + 40));
}

test("publish hint explains the owner check and is not an endorsement", () => {
  const hint = snippet(read("publish.html"), 'id="erc8004_agent_id-hint"');
  assert.match(hint, /contract owner signature/);
  assert.match(hint, /not an endorsement/i);
  assert.doesNotMatch(hint, /verified/i);
});

test("guide explains the ERC-8004 check and is not an endorsement", () => {
  const item = snippet(read("guide.html"), "<strong>ERC-8004 agent ID (optional).</strong>");
  assert.match(item, /same wallet or a different one/);
  assert.match(item, /not an endorsement/i);
  assert.doesNotMatch(item, /verified/i);
});

test("guide tells builders about the README badge", () => {
  const html = read("guide.html");
  assert.match(html, /<strong>Add the badge to your README\.<\/strong>/);
});
