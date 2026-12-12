# Agraris — the registry for AI agents

Static site: HTML + CSS + vanilla JS, no build step. Database: Supabase.

## File structure

```
index.html          → home (hero + recent agents)
search.html          → search + category filter
publish.html         → open publish form (no login)
agent.html           → agent detail (?id=<uuid>)
style.css            → all styles
supabase-client.js   → Supabase project URL + anon key (fill this in)
app.js               → shared helpers (fetch, render, format)
home.js              → home page logic
search.js            → search page logic
publish.js           → publish form logic
agent.js             → detail page logic
logo.svg, logo.png   → Agraris logo
migration.sql        → run this in Supabase SQL Editor first
supabase/migration-*.sql → later migrations, run after migration.sql
```

## Setup steps

1. **Supabase project**
   - Create a project at supabase.com (if you haven't).
   - Go to **SQL Editor** → paste the contents of `migration.sql` → Run.
   - Go to **Settings → API** → copy the **Project URL** and **anon public** key.

2. **Connect the site to Supabase**
   - Open `supabase-client.js`.
   - Replace `SUPABASE_URL` and `SUPABASE_ANON_KEY` with the values from step 1.

3. **Push to GitHub**
   - Push this whole folder to the `agraris` repo (root of the repo, so `index.html` sits at the repo root).

4. **Enable GitHub Pages**
   - Repo → **Settings → Pages** → Source: deploy from branch → pick `main` / root.
   - Your site will be live at `https://<username>.github.io/agraris/`.

5. **Custom domain (later)**
   - Once `agraris.xyz` is purchased: Settings → Pages → add custom domain, then point DNS (A records / CNAME per GitHub's instructions).

6. **Virtuals Protocol verification (later)**
   - There's a commented placeholder `<meta>` tag in `index.html`'s `<head>` — uncomment and fill in when you launch the token.

## Notes

- The publish form has **no auth** by design — Row Level Security policies in `migration.sql` allow public insert + select, but block update/delete from the client, so published entries can't be edited or removed except from the Supabase dashboard.
- Out of scope for this MVP (per the brief): agent runtime, tool marketplace. Don't add these yet.

## Agent suggestion system (semi-automatic discovery)

To help find new agents to list without opening up public submissions to
spam, there's a semi-automatic pipeline that searches GitHub on a schedule
and drops candidates into a **private** staging table for manual review —
nothing here ever reaches the public site automatically.

**How it works**

1. `.github/workflows/find-agents.yml` runs every Monday at 09:00 UTC (and
   can be triggered manually from the Actions tab).
2. It runs `scripts/fetch-agent-suggestions.js`, which searches the GitHub
   Search API for public repos that carry the `robinhood-chain` topic, or
   mention "Robinhood Chain" in their name, description or README, together
   with `agent` or `mcp`.
3. Repos matching an obvious blacklist (sniper bots, bundlers,
   volume/pump bots, honeypots, etc.) are skipped, as are repos whose
   `repo_url` already exists in either the public `agents` table or the
   `agent_suggestions` table (no duplicates).
4. Everything else is inserted into `agent_suggestions` using the
   Supabase **service_role** key (from the `SUPABASE_SERVICE_ROLE_KEY`
   GitHub Actions secret) — this table has RLS enabled with **no**
   anon/public policies at all, so it cannot be read or written from the
   public site, only from the Actions workflow or the Supabase dashboard.

**The weekly shortlist**

Every run also writes a ranked table to the run's **Summary** page (Actions
→ *Find agent suggestions* → the run). It lists every repo that is not on
Agraris yet, best first, including repos stored by earlier runs that nobody
acted on (marked `seen`). The score favours recent pushes, a license, a
website and a real description. Flags tell the reviewer what to check:
`token` (mentions a token launch or similar), `trading`, `no-site`, `stale`
(no push for 45+ days). A flag never removes a repo, and the score is a hint
for a human review, not a verdict.

**How to review candidates**

1. Read the shortlist on the run's Summary page. For the full list, open the
   Supabase Dashboard → **Table Editor** → `agent_suggestions`.
2. Go through the candidates one by one (`status = 'pending'`):
   - **Looks legit and worth listing** → copy its `name`, `description`
     and `repo_url` into the normal Publish form on the site (or insert a
     row into `agents` directly via the SQL Editor), then mark the
     suggestion row `status = 'approved'` (or just delete it).
   - **Not worth listing / spam / irrelevant** → delete the row, or set
     `status = 'rejected'` to keep a record.
3. Nothing in `agent_suggestions` ever shows up on the public site —
   moving a candidate to `agents` is always a manual, deliberate step.

**Setup**

- Run `supabase/migration-suggestions.sql` in the Supabase SQL Editor once
  (in addition to `migration.sql`) to create the `agent_suggestions` table.
- Add two repo secrets under **Settings → Secrets and variables →
  Actions**: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (found under
  Supabase **Settings → API** — the service_role key, *not* the anon key).
  Never put the service_role key in client-side code.
