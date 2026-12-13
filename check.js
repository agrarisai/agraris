// ============================================
// Agraris — agraris.json checker (check.html)
// ============================================
// Runs in the browser only. Reads nothing from Agraris and writes nothing:
// the rules come from scripts/listing-file-lib.js (the daily check's own
// file) and the optional repo mode reads GitHub's public API.

(function () {
  const rules = window.AgrarisListingFile;
  const lib = window.AgrarisCheck;
  const resultEl = document.getElementById("check-result");
  const fileEl = document.getElementById("file-input");
  const repoEl = document.getElementById("repo-input");
  const fileBtn = document.getElementById("check-file");
  const repoBtn = document.getElementById("check-repo");
  const exampleBtn = document.getElementById("use-example");
  if (!rules || !lib || !resultEl || !fileEl) return;

  const esc = (v) =>
    String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  function list(items, cls) {
    return items.length ? `<ul class="${cls}">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "";
  }

  function previewHtml(listing) {
    const tool = listing.kind === "tool" ? '<span class="kind-badge">Tool</span>' : "";
    const tags = listing.category.map((c) => `<span class="tag">${esc(c)}</span>`).join("");
    const demo = listing.demo_url
      ? `<span class="agent-version">Demo: ${esc(listing.demo_url)}</span>`
      : "";
    return `
      <div class="agent-row check-preview">
        <div class="agent-row-top"><span class="agent-name">${esc(listing.name)}</span>${tool}</div>
        <div class="agent-meta-row"><span class="agent-version">v${esc(listing.version)}</span>${demo}</div>
        <p class="agent-desc">${esc(listing.description)}</p>
        <div class="agent-meta">${tags}</div>
      </div>`;
  }

  function show(html) {
    resultEl.innerHTML = html;
    resultEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function showFailure(title, messages) {
    show(`<div class="check-card check-bad"><strong>${esc(title)}</strong>${list(messages, "check-list")}</div>`);
  }

  // text: the file. repoUrl: only for the preview (the real one comes from
  // where the file is found). extra: advice lines from repo mode.
  function evaluate(text, { repoProblems = [], repoNotes = [], repoUrl = "https://github.com/you/your-repo", topicKnown } = {}) {
    const parsed = rules.parseListingFile(text, repoUrl);
    if (!parsed.ok) {
      showFailure("Not accepted yet", [lib.explainFailure(parsed.reason, text), ...repoProblems]);
      return;
    }
    const notes = [...lib.notesFor(text, parsed.listing), ...repoNotes];
    const next = [];
    if (topicKnown === undefined) {
      next.push("Add the topic agraris to your repo (About, gear icon, Topics) so we can find it. We look once a day.");
    } else if (topicKnown) {
      next.push("The topic agraris is set. We look once a day.");
    }
    next.push("New listings are checked by hand before they appear.");
    if (repoProblems.length) {
      show(`<div class="check-card check-bad"><strong>The file is fine, but this repo would be skipped</strong>${list(repoProblems, "check-list")}</div>
        <p class="check-preview-label">The file itself would give this listing:</p>${previewHtml(parsed.listing)}`);
      return;
    }
    show(`
      <div class="check-card check-good"><strong>Valid. Agraris can read this file.</strong>
        <p class="check-sub">This is how the listing would look. It only means the format is right; every listing is still reviewed by hand.</p>
      </div>
      ${previewHtml(parsed.listing)}
      ${notes.length ? `<p class="check-preview-label">Good to know</p>${list(notes, "check-list")}` : ""}
      <p class="check-preview-label">Next</p>${list(next, "check-list")}
    `);
  }

  fileBtn.addEventListener("click", () => evaluate(fileEl.value));

  exampleBtn.addEventListener("click", () => {
    fileEl.value = lib.exampleText();
    evaluate(fileEl.value);
  });

  async function gh(path, accept) {
    const res = await fetch("https://api.github.com" + path, { headers: { Accept: accept || "application/vnd.github+json" } });
    return res;
  }

  repoBtn.addEventListener("click", async () => {
    const ref = lib.parseRepoInput(repoEl.value);
    if (!ref) {
      showFailure("That does not look like a GitHub repo", ["Use owner/repo or https://github.com/owner/repo."]);
      return;
    }
    repoBtn.disabled = true;
    const label = repoBtn.textContent;
    repoBtn.textContent = "Checking…";
    try {
      const repoRes = await gh(`/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`);
      if (repoRes.status === 404) {
        showFailure("Repo not found", ["GitHub says this repo does not exist, or it is private. Only public repos are read."]);
        return;
      }
      if (repoRes.status === 403 || repoRes.status === 429) {
        showFailure("GitHub is limiting requests for now", ["Wait a few minutes, or use Option 2 and paste the file instead."]);
        return;
      }
      if (!repoRes.ok) {
        showFailure("Could not reach GitHub", [`GitHub answered with status ${repoRes.status}. Try again, or paste the file instead.`]);
        return;
      }
      const meta = await repoRes.json();
      const fileRes = await gh(
        `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/contents/${rules.LISTING_FILE}`,
        "application/vnd.github.raw+json"
      );
      if (fileRes.status === 404) {
        showFailure("No agraris.json found", [
          `There is no ${rules.LISTING_FILE} in the root of the default branch${meta.default_branch ? ` (${meta.default_branch})` : ""}. Add it there, commit, then check again.`,
          ...lib.repoProblems(meta),
        ]);
        return;
      }
      if (!fileRes.ok) {
        showFailure("Could not read the file", [`GitHub answered with status ${fileRes.status}. Try again, or paste the file instead.`]);
        return;
      }
      const text = await fileRes.text();
      fileEl.value = text;
      const repoNotes = lib.hasTopic(meta)
        ? []
        : ["This repo does not have the topic agraris yet. Add it (About, gear icon, Topics) so we can find it."];
      evaluate(text, {
        repoProblems: lib.repoProblems(meta),
        repoNotes,
        topicKnown: lib.hasTopic(meta),
        repoUrl: typeof meta.html_url === "string" ? meta.html_url : `https://github.com/${ref.owner}/${ref.repo}`,
      });
    } catch (e) {
      showFailure("Could not reach GitHub", ["Check your connection and try again, or paste the file instead."]);
    } finally {
      repoBtn.disabled = false;
      repoBtn.textContent = label;
    }
  });
})();
