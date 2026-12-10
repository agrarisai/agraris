// ============================================
// Agraris — Collections (collections.html)
// ============================================
//
// Hand-written themes that fill themselves: a listing belongs to a
// collection when one of its category tags is in the collection's tag list
// (and, if the collection names a kind, the listing has that kind). Nothing
// here ranks or scores a listing; a collection is a way to browse, not an
// endorsement.
//
// Same file in the browser (window.AgrarisCollections) and in Node
// (require("../collections-lib.js")), like checklist-lib.js.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisCollections = api;
})(typeof self !== "undefined" ? self : this, function () {
  const COLLECTIONS = [
    {
      slug: "mcp-servers",
      title: "MCP servers",
      blurb: "Servers and clients that let an AI model talk to Robinhood Chain over the Model Context Protocol.",
      tags: ["mcp-server", "mcp-client"],
    },
    {
      slug: "payments",
      title: "Payments and pay-per-call",
      blurb: "Listings that deal with paying for work or calls, including x402.",
      tags: ["payments", "x402", "credit", "marketplace"],
    },
    {
      slug: "data-and-analytics",
      title: "Data and analytics",
      blurb: "Read chain data, explain what happened, and turn it into something you can use.",
      tags: ["data", "analytics", "data-analysis", "market-intelligence", "research", "explorer", "transactions"],
    },
    {
      slug: "security-and-risk",
      title: "Security and risk",
      blurb: "Listings about checking, monitoring and limiting what an agent can do.",
      tags: ["security", "risk-management", "monitoring"],
    },
    {
      slug: "build-with-it",
      title: "Build with it",
      blurb: "SDKs, CLIs, APIs and starter templates for people who are building their own agent.",
      tags: ["developer-tools", "sdk", "cli", "api", "starter-template"],
    },
    {
      slug: "infrastructure",
      title: "Infrastructure",
      blurb: "The plumbing: RPC, indexing, identity and the pieces other listings rely on.",
      tags: ["infrastructure", "rpc", "identity", "names", "protocol"],
    },
  ];

  function normalizeTags(raw) {
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (typeof raw === "string") list = raw.replace(/^{|}$/g, "").split(",");
    return list.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  }

  function findCollection(slug) {
    const key = String(slug || "").trim().toLowerCase();
    return COLLECTIONS.find((c) => c.slug === key) || null;
  }

  function inCollection(collection, listing) {
    if (!collection || !listing) return false;
    if (collection.kind && listing.kind !== collection.kind) return false;
    const tags = normalizeTags(listing.category);
    return collection.tags.some((t) => tags.includes(t));
  }

  function listingsFor(collection, listings) {
    return (listings || []).filter((l) => inCollection(collection, l));
  }

  // [{ collection, count }] for the index page, in the order above.
  function countAll(listings) {
    return COLLECTIONS.map((collection) => ({ collection, count: listingsFor(collection, listings).length }));
  }

  return { COLLECTIONS, normalizeTags, findCollection, inCollection, listingsFor, countAll };
});
