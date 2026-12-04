// Tests for checklist-lib.js ("Complete your listing" on status.html).
// Run from the repo root: node --test tests/checklist-lib.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../checklist-lib.js");

const full = {
  description: "Open-source OSINT engine for people and AI agents with sources.",
  category: ["security", "research"],
  demo_url: "https://oculon.live",
  contract_address: "0x4471000000000000000000000000000000008497",
  erc8004_agent_id: "20805",
};
const states = (r) => Object.fromEntries(r.items.map((i) => [i.key, i.state]));

test("a complete listing has every item done", () => {
  const r = c.buildChecklist(full, { hasLogo: true, ownerSigned: true, readme: "yes" });
  assert.equal(r.done, 6);
  assert.equal(r.total, 6);
});

test("an empty listing has nothing done and README unknown by default", () => {
  const r = c.buildChecklist({}, {});
  assert.equal(r.done, 0);
  assert.equal(states(r).badge, "unknown");
  assert.equal(states(r).description, "todo");
});

test("short description or no category is not done", () => {
  assert.equal(states(c.buildChecklist({ ...full, description: "Too short" }, {})).description, "todo");
  assert.equal(states(c.buildChecklist({ ...full, category: [] }, {})).description, "todo");
  assert.equal(states(c.buildChecklist({ ...full, category: "a, b" }, {})).description, "done");
});

test("owner proof hint depends on a valid contract address", () => {
  const noContract = c.buildChecklist({ ...full, contract_address: null }, {});
  assert.match(noContract.items.find((i) => i.key === "owner").hint, /contract address/);
  const bad = c.buildChecklist({ ...full, contract_address: "0x123" }, {});
  assert.match(bad.items.find((i) => i.key === "owner").hint, /contract address/);
});

test("unknown README check is never counted as done", () => {
  const r = c.buildChecklist(full, { hasLogo: true, ownerSigned: true, readme: "unknown" });
  assert.equal(r.done, 5);
  assert.equal(states(r).badge, "unknown");
});

test("ERC-8004 is optional and blank ids are not done", () => {
  const r = c.buildChecklist({ ...full, erc8004_agent_id: " " }, {});
  const item = r.items.find((i) => i.key === "erc8004");
  assert.equal(item.optional, true);
  assert.equal(item.state, "todo");
});

test("githubRepoFromUrl accepts plain GitHub repo URLs only", () => {
  assert.deepEqual(c.githubRepoFromUrl("https://github.com/oculonlive/oculon"), { owner: "oculonlive", repo: "oculon" });
  assert.deepEqual(c.githubRepoFromUrl("https://github.com/a/b.git"), { owner: "a", repo: "b" });
  assert.deepEqual(c.githubRepoFromUrl("https://github.com/a/b/tree/main"), { owner: "a", repo: "b" });
  for (const bad of ["", null, "https://github.com/a", "https://github.com.evil.com/a/b", "https://gitlab.com/a/b",
    "https://u:p@github.com/a/b", "https://github.com:444/a/b", "ftp://github.com/a/b", "https://github.com/a_b/c"]) {
    assert.equal(c.githubRepoFromUrl(bad), null, String(bad));
  }
});

test("readmeHasBadge finds the generic and per-listing badge", () => {
  assert.equal(c.readmeHasBadge("[![x](https://agraris.xyz/badge.svg)](https://agraris.xyz/)"), true);
  assert.equal(c.readmeHasBadge("![x](https://agraris.xyz/badges/a0000000-0000-4000-8000-000000000001.svg)"), true);
  assert.equal(c.readmeHasBadge("Listed at agraris.xyz"), false);
  assert.equal(c.readmeHasBadge(undefined), false);
});
