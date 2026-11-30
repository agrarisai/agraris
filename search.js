// ============================================
// Agraris — search page logic
// ============================================

(async function () {
  const listEl = document.getElementById("agent-list");
  const countEl = document.getElementById("agent-count");
  const searchInput = document.getElementById("search-input");
  const sortInput = document.getElementById("sort-input");
  const verifiedFilterInput = document.getElementById("verified-filter-input");
  const liveFilterInput = document.getElementById("live-filter-input");
  const ownerFilterInput = document.getElementById("owner-filter-input");
  const activeFilterInput = document.getElementById("active-filter-input");
  const categoryChipsEl = document.getElementById("category-chips");
  const kindTabsEl = document.getElementById("kind-tabs");

  let allAgents = [];
  // Listing id → time of the builder's latest edit (ms), for the "Recently
  // updated" sort. Loaded the first time that sort is picked; a failed
  // load leaves it empty, so every listing counts as "no edit".
  let editTimes = null;

  async function loadEditTimes() {
    if (editTimes) return;
    const rows = await fetchRecentlyUpdated(20);
    editTimes = new Map(rows.map((r) => [String(r.id), new Date(r.last_edited_at).getTime()]));
  }
  let debounceTimer = null;
  const activeCategories = new Set();

  // "" = All, otherwise "agent" or "tool". Comes from ?kind= so a filtered
  // view can be shared; anything else in the URL means All.
  const KINDS = ["agent", "tool"];
  function readKindFromUrl() {
    const value = new URLSearchParams(window.location.search).get("kind");
    return KINDS.includes(value) ? value : "";
  }
  let activeKind = readKindFromUrl();

  enableCompareSelection();

  // Everything that follows works on the listings of the active kind. An
  // "agent" is anything that is not a tool, same rule as isTool() in app.js.
  function listingsForKind() {
    if (!activeKind) return allAgents;
    return allAgents.filter((a) => isTool(a) === (activeKind === "tool"));
  }

  function syncKindTabs() {
    kindTabsEl.querySelectorAll(".kind-tab").forEach((btn) => {
      const on = btn.dataset.kind === activeKind;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  // Keep the address bar in step with the tab (without piling up history
  // entries), so copying the URL shares the filtered view.
  function writeKindToUrl() {
    const url = new URL(window.location.href);
    if (activeKind) url.searchParams.set("kind", activeKind);
    else url.searchParams.delete("kind");
    history.replaceState(history.state, "", url);
    syncNavActive();
  }

  function populateCategoryChips(agents) {
    const seen = new Set();
    agents.forEach((a) => {
      normalizeCategories(a.category).forEach((c) => seen.add(c));
    });
    const sorted = Array.from(seen).sort((a, b) => a.localeCompare(b));

    categoryChipsEl.innerHTML = sorted
      .map(
        (c) =>
          `<button type="button" class="category-chip" data-category="${escapeHtml(c)}" aria-pressed="false">${escapeHtml(c)}</button>`
      )
      .join("");
  }

  function sortAgents(agents) {
    const sorted = agents.slice();

    switch (sortInput.value) {
      case "oldest":
        sorted.sort(
          (a, b) => new Date(a.created_at) - new Date(b.created_at)
        );
        break;
      case "name-asc":
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "name-desc":
        sorted.sort((a, b) => b.name.localeCompare(a.name));
        break;
      case "stars":
        // Agents whose star count is known sort by stars (descending);
        // agents the daily GitHub Actions job hasn't processed yet
        // (github_stars is null) stay below them, in their existing
        // order.
        sorted.sort((a, b) => {
          const av = typeof a.github_stars === "number" ? a.github_stars : null;
          const bv = typeof b.github_stars === "number" ? b.github_stars : null;
          if (av === null && bv === null) return 0;
          if (av === null) return 1;
          if (bv === null) return -1;
          return bv - av;
        });
        break;
      case "updated":
        // Listings edited by their builder in the last 30 days first, latest
        // edit on top. Everything else stays below, newest first.
        sorted.sort((a, b) => {
          const av = editTimes?.get(String(a.id)) ?? null;
          const bv = editTimes?.get(String(b.id)) ?? null;
          if (av !== null && bv !== null) return bv - av;
          if (av !== null) return -1;
          if (bv !== null) return 1;
          return new Date(b.created_at) - new Date(a.created_at);
        });
        break;
      case "newest":
      default:
        sorted.sort(
          (a, b) => new Date(b.created_at) - new Date(a.created_at)
        );
        break;
    }

    return sorted;
  }

  function applyFilters() {
    const search = searchInput.value.trim().toLowerCase();

    const tokens = needTokens(search);
    const whyById = new Map();
    const filtered = listingsForKind().filter((a) => {
      let matchesSearch =
        !search ||
        a.name.toLowerCase().includes(search) ||
        a.description.toLowerCase().includes(search);
      // Not an exact phrase? Try matching the words of the query ("what do
      // you need"), and remember which words matched to show them.
      if (!matchesSearch) {
        const hit = matchNeed(a, tokens);
        if (hit) {
          matchesSearch = true;
          whyById.set(String(a.id), hit.matched);
        }
      }

      const matchesCategory =
        activeCategories.size === 0 ||
        normalizeCategories(a.category).some((c) => activeCategories.has(c));

      const matchesVerified = !verifiedFilterInput.checked || a.verified === true;

      // Same rule as the badge: a demo_url whose last live check said 'up'.
      const matchesLive = !liveFilterInput.checked || liveCheckInfo(a)?.state === "up";

      // Listings with a current contract owner signature (owner_proofs).
      const matchesOwner = !ownerFilterInput.checked || Boolean(a.owner_signed_at);

      // Same rule as the "Active this week" label on the cards: at least one
      // commit in the last 7 days (github_activity, see app.js).
      const matchesActive = !activeFilterInput.checked || (getActivity(a)?.c7 ?? 0) > 0;

      return matchesSearch && matchesCategory && matchesVerified && matchesLive && matchesOwner && matchesActive;
    });

    renderResults(sortAgents(filtered), whyById, search);
    scheduleMissLog(search, filtered.length === 0);
  }

  // ---------- unmet needs ----------

  const VISITOR_KEY = "agraris-visitor";
  const loggedTerms = new Set();
  let missTimer = null;

  function visitorId() {
    try {
      let id = localStorage.getItem(VISITOR_KEY);
      if (!id || !/^[a-z0-9]{8,64}$/.test(id)) {
        id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(VISITOR_KEY, id);
      }
      return id;
    } catch {
      return null;
    }
  }

  // Only a plain search with nothing found is a "need": no category or
  // checkbox filter that could be hiding a match. Waits until typing stops.
  function scheduleMissLog(search, noResults) {
    clearTimeout(missTimer);
    const plain =
      activeKind === "" &&
      activeCategories.size === 0 &&
      !verifiedFilterInput.checked &&
      !liveFilterInput.checked &&
      !ownerFilterInput.checked &&
      !activeFilterInput.checked;
    if (!noResults || !plain || !isLoggableTerm(search)) return;
    const term = search.toLowerCase().replace(/\s+/g, " ").trim();
    if (loggedTerms.has(term)) return;
    missTimer = setTimeout(async () => {
      const visitor = visitorId();
      if (!visitor) return;
      loggedTerms.add(term);
      try {
        await supabaseClient.rpc("log_search_miss", { p_term: term, p_visitor: visitor });
      } catch {
        // Logging is best effort and never shown to the visitor.
      }
    }, 2000);
  }

  function renderResults(agents, whyById = new Map(), search = "") {
    // With nothing found for a plain search, the category chips only push
    // the "Nothing listed" card off screen (long list on phones).
    const plainNoResult = agents.length === 0 && search && activeKind === "" && activeCategories.size === 0;
    categoryChipsEl.hidden = Boolean(plainNoResult);

    countEl.textContent = agents.length
      ? `${agents.length} result${agents.length === 1 ? "" : "s"}`
      : "";

    if (agents.length === 0 && search && activeKind === "" && activeCategories.size === 0) {
      const title = search.slice(0, 100);
      listEl.innerHTML = `
        <div class="agent-row">
          <div class="agent-row-top"><span class="agent-name">Nothing listed for “${escapeHtml(search)}”</span></div>
          <p class="agent-desc">No agent or tool matches yet. Add it to the Wanted board so builders can see it.</p>
          <div class="agent-meta"><a class="btn btn-solid" style="padding:8px 14px" href="wanted.html?title=${encodeURIComponent(title)}#wanted-form-section">Add to Wanted board</a></div>
        </div>`;
      return;
    }

    if (agents.length === 0) {
      listEl.innerHTML = renderEmptyState(
        activeKind === "tool" ? "No tools match your search" : "No agents match your search",
        "Try a different keyword, or clear a category filter to see more results."
      );
      return;
    }

    listEl.innerHTML = agents.map(renderAgentRow).join("");
    if (whyById.size) {
      listEl.querySelectorAll(".agent-row").forEach((row) => {
        const href = row.querySelector(".agent-row-link")?.getAttribute("href") || "";
        const id = decodeURIComponent(href.split("id=")[1] || "");
        const words = whyById.get(id);
        const desc = row.querySelector(".agent-desc");
        if (words && desc) {
          const p = document.createElement("p");
          p.className = "why";
          p.textContent = `Matches: ${words.map((w) => `“${w}”`).join(", ")}`;
          desc.after(p);
        }
      });
    }
    observeReveal(listEl);
  }

  try {
    // Owner signatures load alongside; a failure only means no badges.
    const [agents, ownerProofs] = await Promise.all([fetchAgents(), fetchOwnerProofs()]);
    allAgents = agents.map((a) => {
      const proof = ownerProofs.get(String(a.id));
      return proof ? { ...a, owner_signed_at: proof.signed_at } : a;
    });
    syncKindTabs();
    populateCategoryChips(listingsForKind());

    const initialQuery = new URLSearchParams(window.location.search).get("q");
    if (initialQuery) searchInput.value = initialQuery;
    // search.html?sort=stars (the Trending "View all" link on the home page).
    if (new URLSearchParams(window.location.search).get("sort") === "stars") {
      sortInput.value = "stars";
    }
    applyFilters();
  } catch (err) {
    listEl.innerHTML = renderEmptyState(
      "Couldn't load agents",
      "Check your Supabase connection and try again."
    );
  } finally {
    listEl.removeAttribute("aria-busy");
  }

  searchInput.addEventListener("input", () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(applyFilters, 200);
  });

  sortInput.addEventListener("change", async () => {
    if (sortInput.value === "updated") await loadEditTimes();
    applyFilters();
  });

  verifiedFilterInput.addEventListener("change", applyFilters);

  liveFilterInput.addEventListener("change", applyFilters);

  ownerFilterInput.addEventListener("change", applyFilters);

  activeFilterInput.addEventListener("change", applyFilters);

  kindTabsEl.addEventListener("click", (e) => {
    const tab = e.target.closest(".kind-tab");
    if (!tab || tab.dataset.kind === activeKind) return;

    activeKind = tab.dataset.kind;
    syncKindTabs();
    writeKindToUrl();

    // The category chips follow the tab: tags that no listing of this
    // kind uses disappear, and a selected tag that vanished is dropped so
    // it can't silently filter everything out.
    populateCategoryChips(listingsForKind());
    const stillThere = new Set(
      Array.from(categoryChipsEl.querySelectorAll(".category-chip")).map((c) => c.dataset.category)
    );
    [...activeCategories].forEach((c) => {
      if (!stillThere.has(c)) activeCategories.delete(c);
    });
    categoryChipsEl.querySelectorAll(".category-chip").forEach((chip) => {
      if (activeCategories.has(chip.dataset.category)) {
        chip.classList.add("is-active");
        chip.setAttribute("aria-pressed", "true");
      }
    });

    applyFilters();
  });

  categoryChipsEl.addEventListener("click", (e) => {
    const chip = e.target.closest(".category-chip");
    if (!chip) return;

    const category = chip.dataset.category;
    if (activeCategories.has(category)) {
      activeCategories.delete(category);
      chip.classList.remove("is-active");
      chip.setAttribute("aria-pressed", "false");
    } else {
      activeCategories.add(category);
      chip.classList.add("is-active");
      chip.setAttribute("aria-pressed", "true");
    }

    applyFilters();
  });
})();
