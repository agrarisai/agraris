// ============================================
// Agraris: akun X (@handle) per listing
// ============================================
//
// One place for the rules, used by publish.js, status.js and agent.js, and
// by the tests. Same format as the agents_x_handle_format constraint in
// supabase/migration-x-handle.sql: 1 to 15 letters, digits or underscores,
// stored without the "@".
//
// Same file in the browser (window.AgrarisXHandle) and in Node
// (require("./x-handle-lib.js")), like check-lib.js.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisXHandle = api;
})(typeof self !== "undefined" ? self : this, function () {
  const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

  // Words that look like a profile URL path but are not accounts.
  const RESERVED = new Set(["home", "i", "intent", "search", "share", "hashtag", "explore", "settings", "login", "signup"]);

  function isHandle(value) {
    return typeof value === "string" && HANDLE.test(value);
  }

  // Accepts "name", "@name", "x.com/name", "https://x.com/name",
  // "https://twitter.com/name/" (and with ?query or #fragment).
  // Returns { ok: true, handle: "" } for empty input (nothing to store),
  // { ok: true, handle: "name" }, or { ok: false }.
  function normalize(input) {
    if (input === undefined || input === null) return { ok: true, handle: "" };
    let text = String(input).trim();
    if (!text) return { ok: true, handle: "" };

    const url = text.match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([^/?#\s]+)\/?(?:[?#].*)?$/i);
    if (url) text = url[1];
    if (text.startsWith("@")) text = text.slice(1);

    if (!isHandle(text) || RESERVED.has(text.toLowerCase())) return { ok: false };
    return { ok: true, handle: text };
  }

  // Link to the profile, or "" when the handle is not valid.
  function profileUrl(handle) {
    return isHandle(handle) ? `https://x.com/${handle}` : "";
  }

  const HELP = "X account must be 1 to 15 letters, digits or underscores, like agrarisai. You can paste @agrarisai or the profile link. Leave it empty if you don't have one.";

  return { HANDLE, isHandle, normalize, profileUrl, HELP };
});
