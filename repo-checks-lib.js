// ============================================
// Agraris: "Checks" panel on a listing page
// ============================================
//
// Facts from public sources, shown with their evidence. There is no score and
// no "verified" wording: a check is Found, Not found, Not provided or Unknown,
// and a listing is not an endorsement.
//
// Used by scripts/update-github-stats.js (turns GitHub answers into the stored
// repo_checks value), by agent.js (draws the rows) and by the tests. Same file
// in the browser (window.AgrarisRepoChecks) and in Node, like x-handle-lib.js.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgrarisRepoChecks = api;
})(typeof self !== "undefined" ? self : this, function () {
  const DAY_MS = 86400000;
  const CI_STATES = ["passing", "failing", "none"];

  // GitHub gives a license id such as "Apache-2.0", or "NOASSERTION" when a
  // license file exists but is not one it recognises.
  function cleanLicense(value) {
    if (typeof value !== "string") return null;
    const id = value.trim();
    if (!id || id.length > 40) return null;
    return /^[A-Za-z0-9.+\-]+$/.test(id) ? id : "NOASSERTION";
  }

  // CI from "GET /repos/{o}/{r}/actions/runs?status=completed&per_page=1".
  // none = the repo has no finished run on its default branch; null = a result
  // that says nothing (cancelled, skipped) so the row is left out.
  function ciFromRuns(payload) {
    if (!payload || typeof payload !== "object") return null;
    const runs = Array.isArray(payload.workflow_runs) ? payload.workflow_runs : [];
    if (runs.length === 0) return Number(payload.total_count) === 0 ? "none" : null;
    const conclusion = runs[0] && runs[0].conclusion;
    if (conclusion === "success") return "passing";
    if (conclusion === "failure" || conclusion === "timed_out" || conclusion === "startup_failure") return "failing";
    return null;
  }

  // What update-github-stats.js stores in agents.repo_checks.
  // readme: true / false / null (null = could not be read, never guessed).
  function buildStored({ license, readme, ci, branch }, now = Date.now()) {
    return {
      at: new Date(now).toISOString(),
      branch: typeof branch === "string" && branch.length <= 100 ? branch : null,
      license: cleanLicense(license),
      readme: readme === true ? true : readme === false ? false : null,
      ci: CI_STATES.includes(ci) ? ci : null,
    };
  }

  // Checks a value from the database or the browser before it is used.
  function normalizeStored(value) {
    if (!value || typeof value !== "object") return null;
    const at = typeof value.at === "string" && !Number.isNaN(new Date(value.at).getTime()) ? value.at : null;
    if (!at) return null;
    return {
      at,
      branch: typeof value.branch === "string" ? value.branch : null,
      license: cleanLicense(value.license),
      readme: value.readme === true ? true : value.readme === false ? false : null,
      ci: CI_STATES.includes(value.ci) ? value.ci : null,
    };
  }

  function daysAgo(iso, now) {
    const t = new Date(iso).getTime();
    if (Number.isNaN(t)) return null;
    return Math.max(0, Math.floor((now - t) / DAY_MS));
  }

  function agoText(days) {
    if (days === 0) return "today";
    if (days === 1) return "1 day ago";
    return `${days} days ago`;
  }

  function dateText(iso) {
    const d = new Date(iso);
    return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
  }

  // Rows for the panel, in a fixed order. state is "ok" (found / recent /
  // responding / passing) or "na" (anything else); both are plain facts, and
  // nothing is drawn in red. Returns [] when the repo has not been checked yet.
  // listing: { repo_url, demo_url, live_status, live_checked_at, github_updated_at }
  // activity: { c7 } or null (github_activity, already normalised)
  function buildRows(listing, stored, activity, now = Date.now()) {
    const checks = normalizeStored(stored);
    if (!checks || !listing) return [];
    const rows = [];

    rows.push({ key: "repository", label: "Repository", state: "ok", chip: "Found", evidence: "Opened through the GitHub API", href: listing.repo_url || null });

    if (checks.license === null) {
      rows.push({ key: "license", label: "License", state: "na", chip: "Not found", evidence: "No license file recognised by GitHub" });
    } else if (checks.license === "NOASSERTION") {
      rows.push({ key: "license", label: "License", state: "ok", chip: "Found", evidence: "A license file exists, but its type is not recognised" });
    } else {
      rows.push({ key: "license", label: "License", state: "ok", chip: "Found", evidence: `${checks.license}, from the repository` });
    }

    if (checks.readme !== null) {
      rows.push(
        checks.readme
          ? { key: "readme", label: "README", state: "ok", chip: "Found", evidence: "A README in the default branch" }
          : { key: "readme", label: "README", state: "na", chip: "Not found", evidence: "No README in the default branch" }
      );
    }

    const days = listing.github_updated_at ? daysAgo(listing.github_updated_at, now) : null;
    if (days !== null) {
      const c7 = activity && Number.isFinite(activity.c7) ? activity.c7 : null;
      const extra = c7 === null ? "" : ` · ${c7} ${c7 === 1 ? "commit" : "commits"} in the last 7 days`;
      rows.push({
        key: "last_commit",
        label: "Last push",
        state: days <= 30 ? "ok" : "na",
        chip: agoText(days),
        evidence: `${dateText(listing.github_updated_at)}${extra}`,
      });
    }

    const demo = typeof listing.demo_url === "string" ? listing.demo_url.trim() : "";
    if (!demo) {
      rows.push({ key: "demo", label: "Demo", state: "na", chip: "Not provided", evidence: "The builder has not added a demo link" });
    } else if (listing.live_status === "up" || listing.live_status === "down") {
      rows.push({
        key: "demo",
        label: "Demo",
        state: listing.live_status === "up" ? "ok" : "na",
        chip: listing.live_status === "up" ? "Responding" : "Not responding",
        evidence: "The demo link answered the last check. It says nothing about quality.",
        href: demo,
      });
    } else {
      rows.push({ key: "demo", label: "Demo", state: "na", chip: "Not checked yet", evidence: "The demo link has not been checked", href: demo });
    }

    if (checks.ci === "passing") {
      rows.push({ key: "ci", label: "CI", state: "ok", chip: "Passing", evidence: "Latest finished run on the default branch, from the repo's own workflows" });
    } else if (checks.ci === "failing") {
      rows.push({ key: "ci", label: "CI", state: "na", chip: "Failing", evidence: "Latest finished run on the default branch did not pass" });
    } else if (checks.ci === "none") {
      rows.push({ key: "ci", label: "CI", state: "na", chip: "Not found", evidence: "No finished workflow run on the default branch" });
    }

    return rows;
  }

  return { cleanLicense, ciFromRuns, buildStored, normalizeStored, buildRows, daysAgo, agoText };
});
