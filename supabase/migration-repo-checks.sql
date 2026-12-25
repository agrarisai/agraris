-- ============================================
-- Agraris — hasil pemeriksaan repo per listing (panel "Checks")
-- Jalankan ini di Supabase Dashboard → SQL Editor SEBELUM merge PR.
-- ============================================
--
-- repo_checks diisi oleh workflow harian "Generate feeds"
-- (scripts/update-github-stats.js), bukan oleh browser. Bentuk isinya:
--   { "at": "2026-12-25T00:10:00Z", "branch": "main", "license": "Apache-2.0",
--     "readme": true, "ci": "passing" }
--   license = id lisensi GitHub, "NOASSERTION" (ada file tapi tidak dikenali) atau null
--   readme  = true / false / null (null = tidak bisa dibaca)
--   ci      = "passing" / "failing" / "none" / null (run terakhir di branch default)
-- null = belum diperiksa; frontend menyembunyikan panel, bukan menampilkan "tidak ada".
--
-- Tabel agents tidak punya policy UPDATE untuk anon, jadi kolom ini hanya bisa
-- diubah lewat service role di GitHub Actions. Fakta dari sumber publik, bukan
-- skor dan bukan endorsement.

alter table public.agents
  add column if not exists repo_checks jsonb default null;
