-- ============================================================
-- PERINGATAN: file ini MEMBUAT DATA TEST (listing "TEST ..."). Hanya untuk
-- database lokal yang dibuat oleh tests/sql/run-erc8004-edit.sh.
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
  exception when sqlstate '22023' then
    raise notice 'OK (rejected): % — %', label, sqlerrm;
    return;
  end;
  raise exception 'EXPECTED 22023 BUT SUCCEEDED OR OTHER ERROR: %', label;
end $$;

insert into public.agents (id, name, description, version, repo_url, category, approved, erc8004_agent_id, status_token)
values
  ('c0000000-0000-4000-8000-000000000001', 'TEST Edit ID', 'd', '1', 'https://github.com/x/1', '{t}', true, '20805', 'd0000000-0000-4000-8000-000000000001'),
  ('c0000000-0000-4000-8000-000000000002', 'TEST No ID',   'd', '1', 'https://github.com/x/2', '{t}', true, null,    'd0000000-0000-4000-8000-000000000002');
insert into public.erc8004_checks (agent_id, erc8004_agent_id, status, id_owner, signer)
values ('c0000000-0000-4000-8000-000000000001', '20805', 'same_wallet', '0x' || repeat('ab', 20), '0x' || repeat('ab', 20));

select pg_temp.ok((select count(*) from pg_proc where proname = 'update_submission') = 1, 'only one update_submission overload');

-- ---------- the form data includes the ID ----------
set role anon;
select pg_temp.ok((select erc8004_agent_id = '20805' from public.get_submission_editable('d0000000-0000-4000-8000-000000000001')), 'editable data returns the ID');
select pg_temp.ok((select count(*) from public.get_submission_editable('d0000000-0000-4000-8000-0000000000ee')) = 0, 'unknown token → no data');

-- ---------- old callers (6 arguments) leave the ID alone ----------
select 1 from public.update_submission('d0000000-0000-4000-8000-000000000001', 'new text', null, null, '1', array['t']);
reset role;
select pg_temp.ok((select erc8004_agent_id = '20805' and description = 'new text' from public.agents where id = 'c0000000-0000-4000-8000-000000000001'), '6-argument call keeps the ID');
select pg_temp.ok((select count(*) from public.erc8004_checks) = 1, '6-argument call keeps the check result');

-- ---------- same ID: nothing changes ----------
set role anon;
select 1 from public.update_submission('d0000000-0000-4000-8000-000000000001', 'new text', null, null, '1', array['t'], '20805');
reset role;
select pg_temp.ok((select count(*) from public.erc8004_checks) = 1, 'same ID keeps the check result');
select pg_temp.ok((select count(*) from public.agent_edits where agent_id = 'c0000000-0000-4000-8000-000000000001' and 'erc8004_agent_id' = any(changed_fields)) = 0, 'same ID is not logged as an edit');

-- ---------- a different ID: saved, logged, old result removed ----------
set role anon;
select pg_temp.ok((select erc8004_agent_id = '777' from public.update_submission('d0000000-0000-4000-8000-000000000001', 'new text', null, null, '1', array['t'], ' 777 ')), 'new ID returned (spaces trimmed)');
reset role;
select pg_temp.ok((select erc8004_agent_id = '777' from public.agents where id = 'c0000000-0000-4000-8000-000000000001'), 'new ID saved');
select pg_temp.ok((select count(*) from public.erc8004_checks) = 0, 'old check result removed when the ID changes');
select pg_temp.ok((select count(*) from public.agent_edits where agent_id = 'c0000000-0000-4000-8000-000000000001' and 'erc8004_agent_id' = any(changed_fields) and previous->>'erc8004_agent_id' = '20805') = 1, 'change logged with the previous ID');
select pg_temp.ok((select kind = 'agent' from public.agents where id = 'c0000000-0000-4000-8000-000000000001'), 'kind is untouched');

-- ---------- remove ----------
set role anon;
select 1 from public.update_submission('d0000000-0000-4000-8000-000000000001', 'new text', null, null, '1', array['t'], '');
reset role;
select pg_temp.ok((select erc8004_agent_id is null from public.agents where id = 'c0000000-0000-4000-8000-000000000001'), 'empty string removes the ID');

-- ---------- add to a listing without one ----------
set role anon;
select 1 from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], '42');
reset role;
select pg_temp.ok((select erc8004_agent_id = '42' from public.agents where id = 'c0000000-0000-4000-8000-000000000002'), 'ID added to a listing without one');

-- ---------- bad values are rejected with the validation code ----------
set role anon;
select pg_temp.rejects($q$select * from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], '0123')$q$, 'leading zero');
select pg_temp.rejects($q$select * from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], 'abc')$q$, 'letters');
select pg_temp.rejects($q$select * from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], '0')$q$, 'zero');
select pg_temp.rejects($q$select * from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], '123456789012345678901')$q$, '21 digits');
select pg_temp.rejects($q$select * from public.update_submission('d0000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], '1 2')$q$, 'inner space');
reset role;
select pg_temp.ok((select erc8004_agent_id = '42' from public.agents where id = 'c0000000-0000-4000-8000-000000000002'), 'rejected values change nothing');

-- ---------- unknown token changes nothing ----------
set role anon;
select pg_temp.ok((select count(*) from public.update_submission('d0000000-0000-4000-8000-0000000000ee', 'd', null, null, '1', array['t'], '99')) = 0, 'unknown token → no rows');
reset role;
select pg_temp.ok((select count(*) from public.agents where erc8004_agent_id = '99') = 0, 'unknown token saves nothing');

-- ---------- grants ----------
select pg_temp.ok(has_function_privilege('anon', 'public.update_submission(uuid, text, text, text, text, text[], text)', 'execute'), 'anon can run the edit function');
select pg_temp.ok(not has_function_privilege('public', 'public.update_submission(uuid, text, text, text, text, text[], text)', 'execute'), 'public cannot (revoked)');

\echo ALL erc8004-edit ASSERTIONS PASSED
