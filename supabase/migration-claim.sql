-- ============================================
-- Agraris — klaim listing lewat file di repo (claim.html)
-- ============================================
--
-- Tujuan: pemilik listing yang tidak punya tautan status (mis. listing
-- yang kami masukkan lewat SQL, atau tautan yang hilang) bisa mendapat
-- tautan status baru TANPA menghubungi kami, dengan membuktikan bahwa ia
-- mengendalikan repo di repo_url.
--
-- Alur:
--   1. claim.html membuat token rahasia DI PERAMBAN (uuid) dan memanggil
--      request_claim(listing_id, token). Database hanya menyimpan hash
--      token (agents_status_token_hash, sama seperti tautan status) dan
--      mengembalikan kode klaim acak.
--   2. Pemilik membuat file agraris-claim.txt di akar repo (branch
--      default) berisi "agraris-claim: <kode>".
--   3. Workflow "Claim check" (tiap 15 menit, service role) membaca file
--      itu lewat API GitHub dari repo_url listing, dan kalau kodenya
--      cocok memanggil finish_claim(): hash token klaim menjadi
--      agents.status_token. Tautan status lama (kalau ada) langsung tidak
--      berlaku. Token tidak pernah meninggalkan peramban pemilik.
--   4. claim.html membaca hasilnya lewat get_claim_status(token).
--
-- Perlindungan: hanya listing approved dengan repo GitHub; maks. 5 klaim
-- aktif per listing dan 100 klaim baru per jam; kode kedaluwarsa dalam 24
-- jam; beberapa klaim boleh berjalan bersamaan (penyerang tidak bisa
-- mengusir pemilik asli). Tabel klaim tidak bisa dibaca publik.
-- revoke_listing_claims(listing_id) (service role) mencabut akses.
--
-- Prasyarat: migration-edit-listing.sql (agents_status_token_hash) dan
-- migration-listing-kind.sql sudah dijalankan. Idempoten.
-- JALANKAN SEBELUM MERGE PR yang memakai halaman klaim.

begin;

do $$
begin
  if to_regprocedure('public.agents_status_token_hash(uuid)') is null then
    raise exception 'Fungsi public.agents_status_token_hash(uuid) belum ada. Jalankan migration-edit-listing.sql dulu.';
  end if;
end
$$;

-- ---------------------------------------------
-- 1. Tabel klaim (privat)
-- ---------------------------------------------
-- status:
--   pending — menunggu file di repo (reason = alasan cek terakhir)
--   claimed — file cocok; token_hash sekarang menjadi agents.status_token
--   expired — lewat 24 jam, atau diganti klaim lain yang berhasil
--   failed  — listing tidak tersedia atau repo bukan GitHub
--   revoked — dicabut oleh admin
create table if not exists public.listing_claims (
  id          bigint generated always as identity primary key,
  agent_id    uuid not null references public.agents (id) on delete cascade,
  code        text not null unique check (code ~ '^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$'),
  token_hash  uuid not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  status      text not null default 'pending'
              check (status in ('pending', 'claimed', 'expired', 'failed', 'revoked')),
  reason      text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  checked_at  timestamptz,
  claimed_at  timestamptz
);

create index if not exists listing_claims_agent_idx
  on public.listing_claims (agent_id, status);
create index if not exists listing_claims_pending_idx
  on public.listing_claims (created_at)
  where status = 'pending';
create index if not exists listing_claims_token_idx
  on public.listing_claims (token_hash);

alter table public.listing_claims enable row level security;
revoke all on table public.listing_claims from anon, authenticated;

-- ---------------------------------------------
-- 2. request_claim: dipanggil claim.html (anon)
-- ---------------------------------------------
-- Pesan error (SQLSTATE 22023) ditulis oleh kami dan aman ditampilkan.
drop function if exists public.request_claim(uuid, uuid);

create or replace function public.request_claim(p_agent_id uuid, p_token uuid)
returns table (claim_code text, claim_expires timestamptz, claim_repo text, claim_name text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_agent record;
  v_hex text;
  v_code text;
  v_expires timestamptz := now() + interval '24 hours';
begin
  if p_agent_id is null or p_token is null then
    raise exception 'Invalid request.' using errcode = '22023';
  end if;

  select a.id, a.name, a.repo_url
  into v_agent
  from public.agents a
  where a.id = p_agent_id and a.approved = true;

  if not found then
    raise exception 'Listing not found.' using errcode = '22023';
  end if;

  if v_agent.repo_url is null
     or v_agent.repo_url !~* '^https?://(www\.)?github\.com/[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}' then
    raise exception 'This listing''s repo is not on GitHub, so it can''t be claimed here. Message @agrarisai on X instead.'
      using errcode = '22023';
  end if;

  update public.listing_claims
  set status = 'expired', reason = 'expired'
  where status = 'pending' and expires_at < now();

  if (select count(*) from public.listing_claims c
      where c.agent_id = p_agent_id and c.status = 'pending') >= 5 then
    raise exception 'Too many open claims for this listing. Try again in a few hours.' using errcode = '22023';
  end if;

  if (select count(*) from public.listing_claims c
      where c.created_at > now() - interval '1 hour') >= 100 then
    raise exception 'Too many claim requests right now. Try again later.' using errcode = '22023';
  end if;

  -- 64 bits aleatori dari gen_random_uuid() (CSPRNG), format 4-4-4-4.
  v_hex := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  v_code := substr(v_hex, 1, 4) || '-' || substr(v_hex, 5, 4) || '-' || substr(v_hex, 9, 4) || '-' || substr(v_hex, 13, 4);

  insert into public.listing_claims (agent_id, code, token_hash, expires_at)
  values (p_agent_id, v_code, public.agents_status_token_hash(p_token), v_expires);

  return query select v_code, v_expires, v_agent.repo_url::text, v_agent.name::text;
end
$$;

-- ---------------------------------------------
-- 3. get_claim_status: dipanggil claim.html (anon), butuh token
-- ---------------------------------------------
drop function if exists public.get_claim_status(uuid);

create or replace function public.get_claim_status(p_token uuid)
returns table (
  claim_status text, claim_reason text, claim_code text, claim_expires timestamptz,
  claim_checked timestamptz, agent_id uuid, agent_name text, agent_repo text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    case when c.status = 'pending' and c.expires_at < now() then 'expired' else c.status end,
    c.reason,
    c.code,
    c.expires_at,
    c.checked_at,
    a.id,
    a.name::text,
    a.repo_url::text
  from public.listing_claims c
  join public.agents a on a.id = c.agent_id
  where p_token is not null
    and c.token_hash = public.agents_status_token_hash(p_token)
  order by c.created_at desc
  limit 1;
$$;

-- ---------------------------------------------
-- 4. finish_claim: hanya service role (workflow Claim check)
-- ---------------------------------------------
-- Dipanggil setelah file di repo cocok. Atomik: hash token klaim menjadi
-- agents.status_token (trigger hash hanya jalan saat INSERT, jadi nilai
-- ini dipakai apa adanya), klaim ini claimed, klaim pending lain dari
-- listing yang sama expired.
drop function if exists public.finish_claim(bigint);

create or replace function public.finish_claim(p_claim_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_claim record;
begin
  select c.id, c.agent_id, c.token_hash, c.status, c.expires_at
  into v_claim
  from public.listing_claims c
  where c.id = p_claim_id
  for update;

  if not found or v_claim.status <> 'pending' or v_claim.expires_at < now() then
    return false;
  end if;

  if not exists (select 1 from public.agents a where a.id = v_claim.agent_id and a.approved = true) then
    return false;
  end if;

  update public.agents set status_token = v_claim.token_hash where id = v_claim.agent_id;

  update public.listing_claims
  set status = 'claimed', reason = 'claimed', claimed_at = now(), checked_at = now()
  where id = v_claim.id;

  update public.listing_claims
  set status = 'expired', reason = 'replaced'
  where agent_id = v_claim.agent_id and status = 'pending' and id <> v_claim.id;

  return true;
end
$$;

-- ---------------------------------------------
-- 5. revoke_listing_claims: hanya service role / SQL Editor
-- ---------------------------------------------
-- Mencabut akses edit lewat tautan status listing ini (status_token
-- dikosongkan) dan menutup semua klaim yang masih jalan. Pemilik sah
-- bisa mengklaim lagi lewat claim.html.
drop function if exists public.revoke_listing_claims(uuid);

create or replace function public.revoke_listing_claims(p_agent_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.agents set status_token = null where id = p_agent_id;

  update public.listing_claims
  set status = 'revoked', reason = 'revoked'
  where agent_id = p_agent_id and status in ('pending', 'claimed');
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- ---------------------------------------------
-- 6. Hak akses
-- ---------------------------------------------
revoke all on function public.request_claim(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.request_claim(uuid, uuid) to anon, authenticated;

revoke all on function public.get_claim_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_claim_status(uuid) to anon, authenticated;

revoke all on function public.finish_claim(bigint) from public, anon, authenticated, service_role;
grant execute on function public.finish_claim(bigint) to service_role;

revoke all on function public.revoke_listing_claims(uuid) from public, anon, authenticated, service_role;
grant execute on function public.revoke_listing_claims(uuid) to service_role;

commit;

-- Cek setelah migrasi (opsional):
--   select to_regclass('public.listing_claims');
--   select * from public.get_claim_status('00000000-0000-4000-8000-000000000000');  -- 0 baris
-- Mencabut akses sebuah listing (SQL Editor berjalan sebagai postgres):
--   select public.revoke_listing_claims('<id listing>');
