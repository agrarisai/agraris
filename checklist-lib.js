// ============================================
// Agraris — "Complete your listing" checklist (status.html)
// ============================================
//
// A checklist, not a score: it only tells a builder which optional parts of
// their approved listing are still empty. Nothing here ranks, sorts or
// labels a listing, and nothing is shown to anyone but the owner (the page
// needs the private status link).
//
// Same file in the browser (window.AgrarisChecklist) and in Node
// (require("../checklist-lib.js")), like builder-lib.js.
//
// buildChecklist(listing, ctx) returns { items, done, total }:
//   listing: the public row (description, category, demo_url,
//            contract_address, erc8004_agent_id)
//   ctx.hasLogo      true when the listing has its own logo
//   ctx.ownerSigned  true when a contract owner signature is on record
//   ctx.readme       "yes" | "no" | "unknown" (README badge check)
// Each item: { key, label, state: "done" | "todo" | "unknown", hint, optional }.
// "unknown" (README could not be checked) is never counted as done.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisChecklist = api;
})(typeof self !== "undefined" ? self : this, function () {
  const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
  const MIN_DESCRIPTION = 40;
  const BADGE_MARKER = /agraris\.xyz\/badges?[/.]/i;

  // https://github.com/<owner>/<repo> only; anything else gives null.
  function githubRepoFromUrl(url) {
    let u;
    try {
      u = new URL(String(url || "").trim());
    } catch {
      return null;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password || u.port) return null;
    if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    if (!/^[A-Za-z0-9-]{1,39}$/.test(owner)) return null;
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return null;
    return { owner, repo };
  }

  function readmeHasBadge(text) {
    return typeof text === "string" && BADGE_MARKER.test(text);
  }

  function categories(listing) {
    const c = listing && listing.category;
    if (Array.isArray(c)) return c.filter((x) => typeof x === "string" && x.trim() !== "");
    if (typeof c === "string") return c.split(",").map((x) => x.trim()).filter(Boolean);
    return [];
  }

  function buildChecklist(listing, ctx) {
    const l = listing || {};
    const c = ctx || {};
    const description = typeof l.description === "string" ? l.description.trim() : "";
    const demo = typeof l.demo_url === "string" ? l.demo_url.trim() : "";
    const contract = typeof l.contract_address === "string" ? l.contract_address.trim() : "";
    const hasContract = ADDRESS.test(contract);
    const erc = l.erc8004_agent_id;
    const hasErc = erc !== null && erc !== undefined && String(erc).trim() !== "";
    const readme = c.readme === "yes" || c.readme === "no" ? c.readme : "unknown";

    const items = [
      {
        key: "description",
        label: "Description and categories",
        state: description.length >= MIN_DESCRIPTION && categories(l).length > 0 ? "done" : "todo",
        hint: "Edit listing: a clear description and at least one category.",
      },
      {
        key: "demo",
        label: "Demo link",
        state: demo ? "done" : "todo",
        hint: "Edit listing: add a link people can open.",
      },
      {
        key: "logo",
        label: "Logo",
        state: c.hasLogo ? "done" : "todo",
        hint: "Send your logo to @agrarisai on X and we add it.",
      },
      {
        key: "badge",
        label: "README badge",
        state: readme === "yes" ? "done" : readme === "no" ? "todo" : "unknown",
        hint:
          readme === "unknown"
            ? "Could not check your README right now."
            : "Copy the snippet below into your README.",
      },
      {
        key: "owner",
        label: "Owner proof",
        state: c.ownerSigned ? "done" : "todo",
        hint: hasContract
          ? "Sign with the contract owner wallet (below)."
          : "Needs a contract address on your listing.",
      },
      {
        key: "erc8004",
        label: "ERC-8004 ID",
        state: hasErc ? "done" : "todo",
        hint: "Optional. Informational only.",
        optional: true,
      },
    ];
    const done = items.filter((i) => i.state === "done").length;
    return { items, done, total: items.length };
  }

  return { buildChecklist, githubRepoFromUrl, readmeHasBadge, MIN_DESCRIPTION };
});
