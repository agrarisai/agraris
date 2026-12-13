// ============================================
// Agraris — pemeriksa agraris.json (check.html)
// ============================================
//
// Plain-language messages around scripts/listing-file-lib.js, which holds
// the real rules (the same file the daily check uses). Nothing here decides
// whether a file is valid; it only explains the answer.
//
// Same file in the browser (window.AgrarisCheck) and in Node
// (require("../check-lib.js")), like collections-lib.js.

(function (root, factory) {
  const api = factory(root.AgrarisListingFile || (typeof require === "function" ? require("./scripts/listing-file-lib.js") : null));
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisCheck = api;
})(typeof self !== "undefined" ? self : this, function (rules) {
  const EXAMPLE = {
    name: "Your Agent",
    description: "What it does, in one or two plain sentences.",
    version: "1.0.0",
    kind: "agent",
    category: ["analytics", "data"],
    demo_url: "https://your-site.example",
  };

  function exampleText() {
    return JSON.stringify(EXAMPLE, null, 2) + "\n";
  }

  // "owner/repo", "github.com/owner/repo", "https://github.com/owner/repo(.git)(/...)".
  function parseRepoInput(input) {
    let s = String(input == null ? "" : input).trim();
    if (!s) return null;
    s = s.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/^github\.com\//i, "");
    s = s.replace(/[?#].*$/, "").replace(/\/+$/, "");
    const parts = s.split("/");
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return null;
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === "." || repo === "..") return null;
    return { owner, repo };
  }

  function asObject(text) {
    try {
      const data = JSON.parse(text);
      return data && typeof data === "object" && !Array.isArray(data) ? data : null;
    } catch {
      return null;
    }
  }

  function jsonErrorDetail(text) {
    try {
      JSON.parse(text);
      return "";
    } catch (e) {
      const m = String((e && e.message) || "");
      return m ? ` (${m})` : "";
    }
  }

  // One sentence for each failure reason from parseListingFile.
  function explainFailure(reason, text) {
    const data = asObject(text);
    switch (reason) {
      case "empty":
        return "The file is empty. Paste the contents of your agraris.json.";
      case "too_large":
        return `The file is longer than ${rules.MAX_FILE_CHARS} characters. Keep agraris.json short: it only needs a few fields.`;
      case "invalid_json":
        return `This is not valid JSON${jsonErrorDetail(text)}. Check for a missing comma or quote, a comma after the last item, or single quotes (JSON needs double quotes).`;
      case "not_object":
        return "The file must be one JSON object in curly braces { }, not a list or a plain value.";
      case "bad_name":
        return `"name" is required, and must be at most ${rules.MAX_NAME} characters.`;
      case "bad_description": {
        const len = data && typeof data.description === "string" ? data.description.trim().length : 0;
        return len > rules.MAX_DESCRIPTION
          ? `"description" is ${len} characters; the limit is ${rules.MAX_DESCRIPTION}. Shorten it to one or two plain sentences.`
          : `"description" is required: one or two plain sentences, at most ${rules.MAX_DESCRIPTION} characters.`;
      }
      case "bad_version":
        return `"version" is required (for example "1.0.0"), at most ${rules.MAX_VERSION} characters.`;
      case "bad_kind":
        return `"kind" must be "agent" or "tool". You can leave it out, and it counts as "agent".`;
      case "bad_category":
        return `"category" must be a list of 1 to ${rules.MAX_CATEGORIES} tags, for example ["analytics", "data"]. Each tag uses lowercase letters, numbers and hyphens, starts with a letter or number, and is at most 30 characters.`;
      case "bad_demo_url":
        return `"demo_url" must start with https:// and be at most ${rules.MAX_URL} characters. You can leave it out.`;
      default:
        return "The file could not be read.";
    }
  }

  // Things that do not block a listing but are worth knowing.
  function notesFor(text, listing) {
    const notes = [];
    const data = asObject(text);
    if (data) {
      if (data.repo_url !== undefined) {
        notes.push('"repo_url" in the file is ignored. The repo link always comes from the repo where the file is found.');
      }
      if (Array.isArray(data.category) && data.category.some((t) => typeof t === "string" && t !== t.trim().toLowerCase())) {
        notes.push("Category tags are lowercased: " + listing.category.join(", ") + ".");
      }
      if (data.kind === undefined) notes.push('No "kind" given, so it is listed as an agent. Use "kind": "tool" for a tool or MCP server.');
      if (data.demo_url === undefined || data.demo_url === null || data.demo_url === "") {
        notes.push('No "demo_url". That is fine, the listing just has no demo button.');
      }
    }
    return notes;
  }

  // Reasons a repo is skipped by the daily check (from GitHub's repo data).
  function repoProblems(meta) {
    const problems = [];
    if (!meta) return problems;
    if (meta.private) problems.push("The repo is private. Only public repos are read.");
    if (meta.fork) problems.push("The repo is a fork. Forks are skipped.");
    if (meta.archived) problems.push("The repo is archived. Archived repos are skipped.");
    if (meta.disabled) problems.push("The repo is disabled on GitHub.");
    return problems;
  }

  function hasTopic(meta) {
    return !!(meta && Array.isArray(meta.topics) && meta.topics.some((t) => String(t).toLowerCase() === "agraris"));
  }

  return { EXAMPLE, exampleText, parseRepoInput, explainFailure, notesFor, repoProblems, hasTopic };
});
