"use strict";

// Kotak "Answer a request, get a spotlight" di papan Wanted: tersembunyi
// sampai ada permintaan terbuka, dan tidak menjanjikan uang atau token.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "wanted.html"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "..", "wanted.js"), "utf8");

test("spotlight note is hidden by default and revealed by wanted.js", () => {
  assert.match(html, /id="wanted-spotlight" hidden/);
  assert.match(js, /spotlightEl\.hidden = false/);
});

test("spotlight note promises a feature only, no payment or verification claim", () => {
  const m = /id="wanted-spotlight"[\s\S]*?<\/div>/.exec(html);
  assert.ok(m);
  assert.match(m[0], /no payment, no token/);
  assert.doesNotMatch(m[0], /verified|reward|bounty|earn/i);
});
