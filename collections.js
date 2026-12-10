// ============================================
// Agraris — collections page logic
// ============================================
// collections.html            -> index of collections with counts
// collections.html?c=<slug>   -> the listings in one collection

function escapeCollectionText(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

function setCollectionsMeta(title, description) {
  document.title = title;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute("content", description);
  document.querySelectorAll('meta[property="og:title"]').forEach((m) => m.setAttribute("content", title));
  document.querySelectorAll('meta[property="og:description"]').forEach((m) => m.setAttribute("content", description));
}

(async function () {
  const lib = window.AgrarisCollections;
  const headingEl = document.getElementById("collection-heading");
  const countEl = document.getElementById("collection-count");
  const introEl = document.getElementById("collection-intro");
  const gridEl = document.getElementById("collection-grid");
  const listEl = document.getElementById("agent-list");
  if (!lib || !gridEl) return;

  const slug = (new URLSearchParams(window.location.search).get("c") || "").trim();
  const collection = slug ? lib.findCollection(slug) : null;

  if (typeof enableCompareSelection === "function") enableCompareSelection();

  try {
    const listings = await fetchAgents();

    if (slug && !collection) {
      headingEl.textContent = "Collection not found";
      introEl.textContent = "";
      gridEl.hidden = true;
      listEl.hidden = false;
      listEl.innerHTML = renderEmptyState("No such collection", "Pick one from the list of collections.", {
        href: "collections.html",
        label: "All collections",
        variant: "outline",
      });
      return;
    }

    if (collection) {
      const items = lib.listingsFor(collection, listings);
      const description = `${collection.title}: ${items.length} listing${items.length === 1 ? "" : "s"} in the Agraris registry for Robinhood Chain.`;
      setCollectionsMeta(`${collection.title} — Agraris`, description);
      headingEl.textContent = collection.title;
      countEl.textContent = `${items.length} listing${items.length === 1 ? "" : "s"}`;
      introEl.innerHTML = `${escapeCollectionText(collection.blurb)} <a href="collections.html">All collections</a>`;
      gridEl.hidden = true;
      listEl.hidden = false;
      if (items.length === 0) {
        listEl.innerHTML = renderEmptyState("Nothing here yet", "No listing matches this collection yet.", {
          href: "search.html",
          label: "Browse all listings",
          variant: "outline",
        });
        return;
      }
      listEl.innerHTML = items.map(renderAgentRow).join("");
      if (typeof observeReveal === "function") observeReveal(listEl);
      return;
    }

    const rows = lib.countAll(listings).filter((r) => r.count > 0);
    countEl.textContent = `${rows.length} collections`;
    gridEl.innerHTML = rows
      .map(
        ({ collection: c, count }) => `
        <a class="collection-card" href="collections.html?c=${encodeURIComponent(c.slug)}">
          <span class="collection-card-title">${escapeCollectionText(c.title)}</span>
          <span class="collection-card-blurb">${escapeCollectionText(c.blurb)}</span>
          <span class="collection-card-count">${count} listing${count === 1 ? "" : "s"}</span>
        </a>`
      )
      .join("");
  } catch (err) {
    gridEl.hidden = true;
    listEl.hidden = false;
    listEl.innerHTML = renderEmptyState("Couldn't load collections", "Try again in a moment.");
  } finally {
    gridEl.removeAttribute("aria-busy");
  }
})();
