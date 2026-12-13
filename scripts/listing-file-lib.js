// ============================================
// Agraris — daftar lewat satu file: aturan baca agraris.json
// ============================================
// Dipakai scripts/listing-file-check.js. Murni (tanpa I/O) supaya mudah
// diuji. Builder menaruh agraris.json di root repo; kami membaca file itu
// dan membuat listing PENDING (approved = false) yang tetap direview
// manual. repo_url TIDAK diambil dari file: selalu diturunkan dari repo
// tempat file ditemukan, jadi file tidak bisa mendaftarkan repo orang lain.

// Same file in Node (require) and in the browser (window.AgrarisListingFile,
// used by check.html), so the page and the daily check never disagree.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisListingFile = api;
})(typeof self !== "undefined" ? self : this, function () {
  const LISTING_FILE = "agraris.json";
  const MAX_FILE_CHARS = 8192;
  const MAX_NAME = 120;
  const MAX_DESCRIPTION = 600;
  const MAX_VERSION = 40;
  const MAX_URL = 500;
  const MAX_CATEGORIES = 5;
  const KINDS = ["agent", "tool"];
  const CATEGORY_PATTERN = /^[a-z0-9][a-z0-9-]{0,29}$/;
  const HTTPS_URL = /^https:\/\/[^/?#\s]+[^\s]*$/i;
  // Karakter kontrol dan karakter tak terlihat (zero-width, bidi) dibuang.
  const STRIP = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g;

  function clean(value) {
    return typeof value === "string" ? value.replace(STRIP, " ").replace(/\s+/g, " ").trim() : "";
  }

  // → { ok: true, listing } | { ok: false, reason }. `repoUrl` datang dari
  // pemanggil (repo tempat file ditemukan), bukan dari isi file.
  function parseListingFile(text, repoUrl) {
    if (typeof text !== "string" || text.length === 0) return { ok: false, reason: "empty" };
    if (text.length > MAX_FILE_CHARS) return { ok: false, reason: "too_large" };
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, reason: "invalid_json" };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, reason: "not_object" };

    const name = clean(data.name);
    if (!name || name.length > MAX_NAME) return { ok: false, reason: "bad_name" };
    const description = clean(data.description);
    if (!description || description.length > MAX_DESCRIPTION) return { ok: false, reason: "bad_description" };
    const version = clean(typeof data.version === "number" ? String(data.version) : data.version);
    if (!version || version.length > MAX_VERSION) return { ok: false, reason: "bad_version" };

    const kind = data.kind === undefined ? "agent" : String(data.kind).toLowerCase();
    if (!KINDS.includes(kind)) return { ok: false, reason: "bad_kind" };

    if (!Array.isArray(data.category) || data.category.length === 0 || data.category.length > MAX_CATEGORIES) {
      return { ok: false, reason: "bad_category" };
    }
    const category = [];
    for (const raw of data.category) {
      const tag = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (!CATEGORY_PATTERN.test(tag)) return { ok: false, reason: "bad_category" };
      if (!category.includes(tag)) category.push(tag);
    }

    let demo_url = null;
    if (data.demo_url !== undefined && data.demo_url !== null && data.demo_url !== "") {
      const url = typeof data.demo_url === "string" ? data.demo_url.trim() : "";
      if (!HTTPS_URL.test(url) || url.length > MAX_URL) return { ok: false, reason: "bad_demo_url" };
      demo_url = url;
    }

    return { ok: true, listing: { name, description, version, kind, category, demo_url, repo_url: repoUrl } };
  }

  // Bandingkan repo_url tanpa memedulikan huruf besar, garis miring akhir
  // dan akhiran .git.
  function normalizeRepoUrl(url) {
    return String(url || "").trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
  }

  return { LISTING_FILE, MAX_FILE_CHARS, MAX_DESCRIPTION, MAX_NAME, MAX_VERSION, MAX_URL, MAX_CATEGORIES, KINDS, parseListingFile, normalizeRepoUrl };
});
