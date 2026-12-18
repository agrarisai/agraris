-- ============================================================
-- PERINGATAN: file ini MEMBUAT DATA TEST (listing "TEST ..."). Hanya untuk
-- database lokal yang dibuat oleh tests/sql/run-x-handle.sh.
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

insert into public.agents (id, name, description, version, repo_url, category, approved, x_handle, status_token)
values
  ('c1000000-0000-4000-8000-000000000001', 'TEST X set',   'd', '1', 'https://github.com/x/1', '{t}', true, 'agrarisai', 'd1000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000002', 'TEST X empty', 'd', '1', 'https://github.com/x/2', '{t}', true, null,        'd1000000-0000-4000-8000-000000000002');

select pg_temp.ok((select count(*) from pg_proc where proname = 'update_submission') = 1, 'only one update_submission overload');

-- ---------- the column format is guarded in the database ----------
select pg_temp.ok(
  (select count(*) from pg_constraint where conname = 'agents_x_handle_format') = 1, 'x_handle constraint exists');
do $$ begin
  begin
    update public.agents set x_handle = '@agrarisai' where id = 'c1000000-0000-4000-8000-000000000002';
    raise exception 'FAILED: @ accepted by the constraint';
  exception when check_violation then raise notice 'OK (rejected by constraint): leading @';
  end;
  begin
    update public.agents set x_handle = 'abcdefghijklmnop' where id = 'c1000000-0000-4000-8000-000000000002';
    raise exception 'FAILED: 16 characters accepted';
  exception when check_violation then raise notice 'OK (rejected by constraint): 16 characters';
  end;
  begin
    update public.agents set x_handle = 'bad handle' where id = 'c1000000-0000-4000-8000-000000000002';
    raise exception 'FAILED: space accepted';
  exception when check_violation then raise notice 'OK (rejected by constraint): space';
  end;
  begin
    update public.agents set x_handle = 'https://x.com/a' where id = 'c1000000-0000-4000-8000-000000000002';
    raise exception 'FAILED: URL accepted';
  exception when check_violation then raise notice 'OK (rejected by constraint): URL';
  end;
end $$;

-- ---------- public insert (anon) can set a valid handle, not an invalid one ----------
set role anon;
insert into public.agents (name, description, version, repo_url, category, x_handle)
values ('TEST X anon insert', 'd', '1', 'https://github.com/x/anon', '{t}', 'builder_1');
reset role;
select pg_temp.ok((select x_handle = 'builder_1' and approved = false from public.agents where name = 'TEST X anon insert'), 'anon insert keeps a valid handle, stays unapproved');
do $$ begin
  set local role anon;
  begin
    insert into public.agents (name, description, version, repo_url, category, x_handle)
    values ('TEST X anon bad', 'd', '1', 'https://github.com/x/bad', '{t}', 'no way!');
    raise exception 'FAILED: bad handle accepted from anon';
  exception when check_violation then raise notice 'OK (rejected): anon insert with a bad handle';
  end;
  reset role;
end $$;

-- ---------- the form data includes the handle ----------
set role anon;
select pg_temp.ok((select x_handle = 'agrarisai' from public.get_submission_editable('d1000000-0000-4000-8000-000000000001')), 'editable data returns the handle');
select pg_temp.ok((select count(*) from public.get_submission_editable('d1000000-0000-4000-8000-0000000000ee')) = 0, 'unknown token → no data');

-- ---------- old callers (6 and 7 arguments) leave the handle alone ----------
select 1 from public.update_submission('d1000000-0000-4000-8000-000000000001', 'new text', null, null, '1', array['t']);
select 1 from public.update_submission('d1000000-0000-4000-8000-000000000001', 'new text 2', null, null, '1', array['t'], null);
reset role;
select pg_temp.ok((select x_handle = 'agrarisai' and description = 'new text 2' from public.agents where id = 'c1000000-0000-4000-8000-000000000001'), '6- and 7-argument calls keep the handle');

-- ---------- same handle: nothing changes, nothing logged ----------
set role anon;
select 1 from public.update_submission('d1000000-0000-4000-8000-000000000001', 'new text 2', null, null, '1', array['t'], null, 'agrarisai');
reset role;
select pg_temp.ok((select count(*) from public.agent_edits where agent_id = 'c1000000-0000-4000-8000-000000000001' and 'x_handle' = any(changed_fields)) = 0, 'same handle is not logged as an edit');

-- ---------- a different handle: saved, logged with the previous value ----------
set role anon;
select pg_temp.ok((select x_handle = 'New_Name1' from public.update_submission('d1000000-0000-4000-8000-000000000001', 'new text 2', null, null, '1', array['t'], null, ' New_Name1 ')), 'new handle returned (spaces trimmed)');
reset role;
select pg_temp.ok((select x_handle = 'New_Name1' from public.agents where id = 'c1000000-0000-4000-8000-000000000001'), 'new handle saved');
select pg_temp.ok((select count(*) from public.agent_edits where agent_id = 'c1000000-0000-4000-8000-000000000001' and 'x_handle' = any(changed_fields) and previous->>'x_handle' = 'agrarisai') = 1, 'change logged with the previous handle');
select pg_temp.ok((select kind = 'agent' from public.agents where id = 'c1000000-0000-4000-8000-000000000001'), 'kind is untouched');

-- ---------- bad values are rejected with 22023 and change nothing ----------
select pg_temp.rejects($q$select * from public.update_submission('d1000000-0000-4000-8000-000000000001', 'x', null, null, '1', array['t'], null, '@name')$q$, 'leading @');
select pg_temp.rejects($q$select * from public.update_submission('d1000000-0000-4000-8000-000000000001', 'x', null, null, '1', array['t'], null, 'abcdefghijklmnop')$q$, '16 characters');
select pg_temp.rejects($q$select * from public.update_submission('d1000000-0000-4000-8000-000000000001', 'x', null, null, '1', array['t'], null, 'https://x.com/a')$q$, 'URL');
select pg_temp.ok((select x_handle = 'New_Name1' from public.agents where id = 'c1000000-0000-4000-8000-000000000001'), 'rejected values change nothing');

-- ---------- empty string removes it; setting it on a listing without one works ----------
set role anon;
select pg_temp.ok((select x_handle is null from public.update_submission('d1000000-0000-4000-8000-000000000001', 'new text 2', null, null, '1', array['t'], null, '')), 'empty string removes the handle');
select pg_temp.ok((select x_handle = 'fresh' from public.update_submission('d1000000-0000-4000-8000-000000000002', 'd', null, null, '1', array['t'], null, 'fresh')), 'handle set on a listing that had none');
reset role;
select pg_temp.ok((select count(*) from public.agent_edits where agent_id = 'c1000000-0000-4000-8000-000000000001' and 'x_handle' = any(changed_fields) and previous->>'x_handle' = 'New_Name1') = 1, 'removal logged with the previous handle');

-- ---------- grants: the new signature is callable by anon, the old ones are gone ----------
select pg_temp.ok(has_function_privilege('anon', 'public.update_submission(uuid, text, text, text, text, text[], text, text)', 'execute'), 'anon can execute the new signature');
select pg_temp.ok(not has_function_privilege('public', 'public.update_submission(uuid, text, text, text, text, text[], text, text)', 'execute'), 'public (everyone) is not granted by default');

-- cleanup
delete from public.agent_edits where agent_id::text like 'c1000000-%';
delete from public.agents where name like 'TEST X%';
select pg_temp.ok((select count(*) from public.agents where name like 'TEST X%') = 0, 'cleanup');
