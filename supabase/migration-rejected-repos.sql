-- ============================================
-- Agraris — migration untuk tabel `rejected_repos`
-- Jalankan ini di Supabase Dashboard → SQL Editor
-- ============================================
--
-- Mengingat repo yang ditolak lewat Review queue (action reject), supaya
-- workflow "Listing file check" tidak membuat listing pending dari repo
-- yang sama lagi setiap hari. repo_url disimpan dalam bentuk normal
-- (huruf kecil, tanpa garis miring akhir dan tanpa .git).
--
-- Jalankan SQL ini SEBELUM merge perubahan skripnya.

create table if not exists public.rejected_repos (
  repo_url    text primary key,
  rejected_at timestamptz not null default now()
);

-- Hanya service_role (GitHub Actions) yang boleh akses: RLS aktif dan
-- SENGAJA tidak ada policy untuk anon/authenticated.
alter table public.rejected_repos enable row level security;
