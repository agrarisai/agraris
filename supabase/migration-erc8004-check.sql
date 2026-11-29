-- ============================================
-- Agraris — ERC-8004: hasil pengecekan pemilik ID
-- ============================================
-- Satu baris per listing yang punya ID ERC-8004 (agents.erc8004_agent_id,
-- supabase/migration-erc8004.sql). Diisi HANYA oleh scripts/erc8004-check.js
-- (service role, workflow Live check tiap 6 jam). Isinya hasil membandingkan:
--   - pemilik ID di registry ERC-8004 (ownerOf), dengan
--   - wallet owner proof listing (public.owner_proofs.signer).
--
-- status:
--   same_wallet       pemilik ID = wallet owner proof
--   different_wallets pemilik ID berbeda dengan wallet owner proof
--   not_found         registry tidak mengembalikan pemilik untuk ID itu
--
-- Tanpa owner proof dan ID ditemukan: tidak ada baris (halaman tetap seperti
-- sebelumnya). Ini informasi saja, bukan dukungan; kata "Verified" tidak dipakai.
-- Idempoten: aman dijalankan lebih dari sekali.

create table if not exists public.erc8004_checks (
  agent_id         uuid primary key references public.agents (id) on delete cascade,
  erc8004_agent_id text not null check (erc8004_agent_id ~ '^[1-9][0-9]{0,19}$'),
  status           text not null check (status in ('same_wallet', 'different_wallets', 'not_found')),
  id_owner         text check (id_owner is null or id_owner ~ '^0x[0-9a-f]{40}$'),
  signer           text check (signer is null or signer ~ '^0x[0-9a-f]{40}$'),
  checked_at       timestamptz not null default now(),
  constraint erc8004_checks_shape check (
    (status = 'not_found' and id_owner is null and signer is null)
    or (status = 'same_wallet' and id_owner is not null and signer is not null and id_owner = signer)
    or (status = 'different_wallets' and id_owner is not null and signer is not null and id_owner <> signer)
  )
);

alter table public.erc8004_checks enable row level security;

drop policy if exists "Public can read ERC-8004 checks of approved listings" on public.erc8004_checks;
create policy "Public can read ERC-8004 checks of approved listings"
  on public.erc8004_checks
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.agents a
      where a.id = erc8004_checks.agent_id
        and a.approved = true
    )
  );

-- Tidak ada INSERT/UPDATE/DELETE publik; service role (workflow) melewati RLS.
revoke all on table public.erc8004_checks from anon, authenticated;
grant select (agent_id, erc8004_agent_id, status, id_owner, signer, checked_at)
  on public.erc8004_checks to anon, authenticated;
