// ============================================
// Agraris — claim a listing (claim.html)
// ============================================
//
// The owner shows control of the listing's GitHub repo by putting a claim
// code in agraris-claim.txt (supabase/migration-claim.sql). The secret
// token is created HERE in the browser (crypto.randomUUID) and only its
// hash reaches the database. When the "Claim check" workflow finds the
// code in the repo it makes that token the listing's status link
// (status.html#t=<token>), so nobody but this browser knows it.
//
//   claim.html            search for a listing
//   claim.html?id=<uuid>  claim that listing (also from "Are you the
//                         builder?" on a listing page)
//
// Everything from the database is shown with textContent / attributes
// set one by one, never innerHTML. The token is kept in this browser's
// localStorage (list "agraris_claims"), never logged and never sent
// anywhere except as the RPC argument.

(function () {
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const STORAGE_KEY = "agraris_claims";
  const SUBMISSIONS_KEY = "agraris_submissions"; // same list status.js falls back to
  const MAX_SAVED = 10;
  const POLL_MS = 60000;
  const VALIDATION_ERROR_CODE = "22023"; // messages written by us, safe to show

  const $ = (id) => document.getElementById(id);
  const pickEl = $("claim-pick");
  const startEl = $("claim-start");
  const flowEl = $("claim-flow");
  const searchEl = $("claim-search");
  const resultsEl = $("claim-results");
  const pickMsg = $("claim-pick-msg");
  const startName = $("claim-start-name");
  const startBtn = $("claim-start-btn");
  const startMsg = $("claim-start-msg");

  let listing = null; // { id, name, kind, repo_url }
  let current = null; // { id, token }
  let pollTimer = null;

  // ---------- small helpers ----------

  function newToken() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    const b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function readSaved() {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(list)
        ? list.filter((e) => e && UUID_PATTERN.test(String(e.id)) && UUID_PATTERN.test(String(e.token)))
        : [];
    } catch {
      return [];
    }
  }

  function save(entry) {
    try {
      const list = readSaved().filter((e) => e.id !== entry.id);
      list.unshift(entry);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_SAVED)));
    } catch {
      // storage blocked: the private link on the page is still shown
    }
  }

  function rememberAsStatusLink(token) {
    try {
      const list = JSON.parse(localStorage.getItem(SUBMISSIONS_KEY) || "[]");
      const next = [token, ...(Array.isArray(list) ? list.filter((t) => t !== token) : [])].slice(0, 20);
      localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(next));
    } catch {
      // optional convenience only
    }
  }

  function statusUrl(token) {
    return `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "")}status.html#t=${token}`;
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  function rpcErrorText(error) {
    if (error && error.code === VALIDATION_ERROR_CODE && typeof error.message === "string" && error.message) {
      return error.message;
    }
    return "Something went wrong. Please try again later.";
  }

  function copyButton(btn, getText) {
    const label = btn.textContent;
    btn.addEventListener("click", () => {
      if (!navigator.clipboard || !navigator.clipboard.writeText) return;
      navigator.clipboard.writeText(getText()).then(
        () => {
          btn.textContent = "Copied";
          setTimeout(() => { btn.textContent = label; }, 1800);
        },
        () => {}
      );
    });
  }

  const REASON_TEXT = {
    no_file: "We have not found agraris-claim.txt in the root of the default branch yet.",
    wrong_code: "agraris-claim.txt exists, but its text does not match your code. Check it and commit again.",
    repo_unavailable: "We could not read the repo (it may be private, renamed or removed).",
    replaced: "Another claim for this listing succeeded first.",
    expired: "This claim code expired. Start over to get a new one.",
    listing_unavailable: "The listing is not available any more.",
    not_github: "This listing's repo is not on GitHub, so it can't be claimed here. Message @agrarisai on X.",
    revoked: "This claim was revoked. Start over to claim again.",
  };

  // ---------- flow view ----------

  function ago(iso) {
    if (!iso) return "";
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (Number.isNaN(s)) return "";
    if (s < 90) return "just now";
    if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
    return `${Math.round(s / 3600)} hours ago`;
  }

  function renderFlow(row) {
    const status = row.claim_status;
    const repoUrl = typeof row.agent_repo === "string" ? row.agent_repo : listing && listing.repo_url;
    $("claim-flow-title").textContent = `Claim ${row.agent_name || (listing && listing.name) || "listing"}`;
    show(flowEl, true);
    show(pickEl, false);
    show(startEl, false);

    const pending = status === "pending";
    const claimed = status === "claimed";
    const statusEl = $("claim-status");
    statusEl.className = `claim-status claim-status--${status}`;

    if (pending) {
      const checked = ago(row.claim_checked);
      const why = REASON_TEXT[row.claim_reason] || "";
      statusEl.textContent = `Waiting for the file in your repo… ${checked ? `Last checked ${checked}. ` : ""}${why}`.trim();
    } else if (claimed) {
      statusEl.textContent = "Claimed. The file was found in your repo.";
    } else {
      statusEl.textContent = REASON_TEXT[row.claim_reason] || REASON_TEXT[status] || "This claim is no longer active.";
    }

    show($("claim-steps"), pending);
    $("claim-code").textContent = `agraris-claim: ${row.claim_code}`;
    const repoLink = $("claim-repo-link");
    if (typeof repoUrl === "string" && /^https:\/\/(www\.)?github\.com\//i.test(repoUrl)) {
      repoLink.href = repoUrl;
      repoLink.textContent = repoUrl.replace(/^https:\/\/(www\.)?/i, "");
    } else {
      repoLink.removeAttribute("href");
      repoLink.textContent = "the listing's repo";
    }
    if (row.claim_expires) {
      const d = new Date(row.claim_expires);
      $("claim-expiry").textContent = Number.isNaN(d.getTime())
        ? ""
        : `This code expires on ${d.toISOString().slice(0, 16).replace("T", " ")} UTC.`;
    }

    const showLink = pending || claimed;
    show($("claim-link-block"), showLink);
    if (showLink && current) {
      $("claim-link").textContent = statusUrl(current.token);
      $("claim-link-note").textContent = claimed
        ? "Anyone with this link can edit the listing. Keep it private. Your older link, if any, no longer works."
        : "It works after the claim is verified. Anyone with this link can edit the listing: keep it private.";
    }

    const open = $("claim-open");
    if (claimed && current) {
      open.href = `status.html#t=${current.token}`;
      rememberAsStatusLink(current.token);
    }
    show(open, claimed);
    show($("claim-restart"), !pending && !claimed);

    schedulePoll(pending);
  }

  function schedulePoll(active) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    if (!active) return;
    pollTimer = setInterval(() => {
      if (!document.hidden) refresh();
    }, POLL_MS);
  }

  async function refresh() {
    if (!current) return;
    try {
      const { data, error } = await supabaseClient.rpc("get_claim_status", { p_token: current.token });
      if (error || !Array.isArray(data) || !data[0]) return;
      renderFlow(data[0]);
    } catch {
      // keep the last view; the next poll tries again
    }
  }

  // ---------- start a claim ----------

  async function startClaim() {
    if (!listing) return;
    startBtn.disabled = true;
    startMsg.textContent = "";
    startMsg.className = "form-msg";
    const token = newToken();
    try {
      const { data, error } = await supabaseClient.rpc("request_claim", { p_agent_id: listing.id, p_token: token });
      if (error) {
        startMsg.textContent = rpcErrorText(error);
        startMsg.className = "form-msg error";
        return;
      }
      const row = Array.isArray(data) ? data[0] : null;
      if (!row || typeof row.claim_code !== "string") {
        startMsg.textContent = "Something went wrong. Please try again later.";
        startMsg.className = "form-msg error";
        return;
      }
      current = { id: listing.id, token };
      save(current);
      renderFlow({
        claim_status: "pending",
        claim_reason: null,
        claim_code: row.claim_code,
        claim_expires: row.claim_expires,
        claim_checked: null,
        agent_name: row.claim_name,
        agent_repo: row.claim_repo,
      });
    } catch {
      startMsg.textContent = "Could not start the claim right now. Please try again later.";
      startMsg.className = "form-msg error";
    } finally {
      startBtn.disabled = false;
    }
  }

  // ---------- pick a listing ----------

  let searchRun = 0;
  async function search(text) {
    const run = ++searchRun;
    // PostgREST/ilike metacharacters never reach the filter.
    const q = text.replace(/[%_,()\\*]/g, " ").trim().slice(0, 60);
    resultsEl.textContent = "";
    pickMsg.textContent = "";
    if (q.length < 2) return;
    try {
      const { data, error } = await supabaseClient
        .from("agents")
        .select("id, name, kind")
        .ilike("name", `%${q}%`)
        .order("name")
        .limit(8);
      if (run !== searchRun) return;
      if (error || !Array.isArray(data)) {
        pickMsg.textContent = "Search is not available right now.";
        return;
      }
      if (data.length === 0) {
        pickMsg.textContent = "No listing with that name.";
        return;
      }
      for (const row of data) {
        if (!UUID_PATTERN.test(String(row.id)) || typeof row.name !== "string") continue;
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = `claim.html?id=${encodeURIComponent(row.id)}`;
        a.textContent = row.name;
        const tag = document.createElement("span");
        tag.className = "kind-badge";
        tag.textContent = row.kind === "tool" ? "Tool" : "Agent";
        li.append(a, " ", tag);
        resultsEl.appendChild(li);
      }
    } catch {
      if (run === searchRun) pickMsg.textContent = "Search is not available right now.";
    }
  }

  // ---------- load ----------

  async function loadListing(id) {
    try {
      const { data, error } = await supabaseClient
        .from("agents")
        .select("id, name, kind, repo_url")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data && typeof data.name === "string" ? data : null;
    } catch {
      return null;
    }
  }

  async function init() {
    const id = (new URLSearchParams(window.location.search).get("id") || "").trim().toLowerCase();

    if (!UUID_PATTERN.test(id)) {
      show(pickEl, true);
      return;
    }

    show(pickEl, false);
    listing = await loadListing(id);
    if (!listing) {
      show(pickEl, true);
      pickMsg.textContent = "We could not find that listing. Search for it by name.";
      return;
    }

    const saved = readSaved().find((e) => e.id === id);
    if (saved) {
      current = saved;
      try {
        const { data, error } = await supabaseClient.rpc("get_claim_status", { p_token: saved.token });
        if (!error && Array.isArray(data) && data[0]) {
          renderFlow(data[0]);
          return;
        }
      } catch {
        // fall through to the start view
      }
      current = null;
    }

    startName.textContent = listing.name;
    show(startEl, true);
  }

  copyButton($("claim-copy-code"), () => $("claim-code").textContent);
  copyButton($("claim-copy-link"), () => $("claim-link").textContent);
  $("claim-restart").addEventListener("click", () => {
    current = null;
    show(flowEl, false);
    show(startEl, true);
    startName.textContent = listing ? listing.name : "";
  });

  let searchTimer = null;
  searchEl.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => search(searchEl.value), 250);
  });
  startBtn.addEventListener("click", startClaim);

  init();
})();
