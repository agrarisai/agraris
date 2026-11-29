-- ============================================================
-- PERINGATAN: file ini MEMBUAT DATA TEST (listing "TEST ..."). Hanya untuk
-- database lokal yang dibuat oleh tests/sql/run-erc8004-check.sh.
-- JANGAN jalankan di Supabase asli.
-- ============================================================
\set ON_ERROR_STOP 1

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', label; end if;
  raise notice 'OK: %', label;
end $$;

create or replace function pg_temp.rejects(sql text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'OK (rejected): % — %', label, sqlerrm;
    return;
  end;
  raise exception 'EXPECTED FAILURE BUT SUCCEEDED: %', label;
end $$;

insert into public.agents (id, name, description, version, repo_url, category, approved, erc8004_agent_id, status_token)
values
  ('b0000000-0000-4000-8000-000000000001', 'TEST Approved with ID', 'd', '1', 'https://github.com/x/1', '{t}', true,  '20805', 'e0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002', 'TEST Pending with ID',  'd', '1', 'https://github.com/x/2', '{t}', false, '20806', 'e0000000-0000-4000-8000-000000000002'),
  ('b0000000-0000-4000-8000-000000000003', 'TEST Approved ID 3',    'd', '1', 'https://github.com/x/3', '{t}', true,  '7',     'e0000000-0000-4000-8000-000000000003');

-- ---------- service role: tulis hasil yang sah ----------
insert into public.erc8004_checks (agent_id, erc8004_agent_id, status, id_owner, signer)
values
  ('b0000000-0000-4000-8000-000000000001', '20805', 'same_wallet', '0x' || repeat('ab', 20), '0x' || repeat('ab', 20)),
  ('b0000000-0000-4000-8000-000000000002', '20806', 'not_found', null, null),
  ('b0000000-0000-4000-8000-000000000003', '7', 'different_wallets', '0x' || repeat('ab', 20), '0x' || repeat('cd', 20));
select pg_temp.ok((select count(*) from public.erc8004_checks) = 3, 'valid rows accepted');

-- ---------- bentuk baris dijaga oleh constraint ----------
select pg_temp.rejects($q$update public.erc8004_checks set signer = '0x' || repeat('cd', 20) where agent_id = 'b0000000-0000-4000-8000-000000000001'$q$, 'same_wallet with different addresses');
select pg_temp.rejects($q$update public.erc8004_checks set id_owner = '0x' || repeat('ab', 20) where agent_id = 'b0000000-0000-4000-8000-000000000002'$q$, 'not_found with an owner');
select pg_temp.rejects($q$update public.erc8004_checks set signer = '0x' || repeat('ab', 20) where agent_id = 'b0000000-0000-4000-8000-000000000003'$q$, 'different_wallets with equal addresses');
select pg_temp.rejects($q$update public.erc8004_checks set status = 'verified' where agent_id = 'b0000000-0000-4000-8000-000000000001'$q$, 'unknown status');
select pg_temp.rejects($q$update public.erc8004_checks set id_owner = '0x' || repeat('AB', 20), signer = '0x' || repeat('AB', 20) where agent_id = 'b0000000-0000-4000-8000-000000000001'$q$, 'upper-case address');
select pg_temp.rejects($q$update public.erc8004_checks set erc8004_agent_id = '0123' where agent_id = 'b0000000-0000-4000-8000-000000000001'$q$, 'ID with leading zero');
select pg_temp.rejects($q$insert into public.erc8004_checks (agent_id, erc8004_agent_id, status) values ('b0000000-0000-4000-8000-0000000000ff', '1', 'not_found')$q$, 'unknown listing');

-- ---------- anon: hanya membaca, hanya listing approved ----------
set role anon;
select pg_temp.ok((select count(*) from public.erc8004_checks) = 2, 'anon reads rows of approved listings only');
select pg_temp.ok((select count(*) from public.erc8004_checks where agent_id = 'b0000000-0000-4000-8000-000000000002') = 0, 'pending listing hidden from anon');
select pg_temp.ok((select status from public.erc8004_checks where agent_id = 'b0000000-0000-4000-8000-000000000001') = 'same_wallet', 'anon reads status');
select pg_temp.rejects($q$insert into public.erc8004_checks (agent_id, erc8004_agent_id, status) values ('b0000000-0000-4000-8000-000000000001', '20805', 'not_found')$q$, 'anon cannot insert');
select pg_temp.rejects($q$update public.erc8004_checks set status = 'not_found', id_owner = null, signer = null$q$, 'anon cannot update');
select pg_temp.rejects($q$delete from public.erc8004_checks$q$, 'anon cannot delete');
reset role;

set role authenticated;
select pg_temp.ok((select count(*) from public.erc8004_checks) = 2, 'authenticated reads approved only');
select pg_temp.rejects($q$delete from public.erc8004_checks$q$, 'authenticated cannot delete');
reset role;

-- ---------- hapus listing → baris ikut terhapus ----------
delete from public.agents where id = 'b0000000-0000-4000-8000-000000000003';
select pg_temp.ok((select count(*) from public.erc8004_checks where agent_id = 'b0000000-0000-4000-8000-000000000003') = 0, 'row removed with its listing');

-- Bersihkan data TEST.
delete from public.agents where name like 'TEST %';
select pg_temp.ok((select count(*) from public.erc8004_checks) = 0, 'cleanup');
