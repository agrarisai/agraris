-- ============================================================
-- PERINGATAN: file ini MEMBUAT DATA TEST (listing "TEST ...", klaim).
-- Hanya untuk database lokal yang dibuat oleh tests/sql/run-claim.sh.
-- JANGAN jalankan di Supabase asli.
-- ============================================================
\set ON_ERROR_STOP 1

create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', label; end if;
  raise notice 'OK: %', label;
end $$;

create or replace function pg_temp.rejects(sql text, expect text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if expect is not null and position(lower(expect) in lower(sqlerrm)) = 0 then
      raise exception 'FAILED: % — wrong error: %', label, sqlerrm;
    end if;
    raise notice 'OK (rejected): % — %', label, sqlerrm;
    return;
  end;
  raise exception 'EXPECTED FAILURE BUT SUCCEEDED: %', label;
end $$;

-- Listing TEST: 1 approved GitHub (tanpa status_token = listing hasil SQL),
-- 2 approved dengan token lama, 3 pending, 4 approved bukan GitHub.
insert into public.agents (id, name, description, version, repo_url, category, approved, status_token)
values
  ('c0000000-0000-4000-8000-000000000001', 'TEST Claim A', 'd', '1', 'https://github.com/someone/claim-a', '{t}', true,  null),
  ('c0000000-0000-4000-8000-000000000002', 'TEST Claim B', 'd', '1', 'https://github.com/someone/claim-b.git', '{t}', true,  'f0000000-0000-4000-8000-0000000000b1'),
  ('c0000000-0000-4000-8000-000000000003', 'TEST Claim C', 'd', '1', 'https://github.com/someone/claim-c', '{t}', false, null),
  ('c0000000-0000-4000-8000-000000000004', 'TEST Claim D', 'd', '1', 'https://gitlab.com/someone/claim-d', '{t}', true,  null);

-- ---------- hak akses ----------
set role anon;
select pg_temp.rejects($q$select * from public.listing_claims$q$, 'permission denied', 'anon cannot read the claims table');
select pg_temp.rejects($q$select public.finish_claim(1)$q$, 'permission denied', 'anon cannot call finish_claim');
select pg_temp.rejects($q$select public.revoke_listing_claims('c0000000-0000-4000-8000-000000000001')$q$, 'permission denied', 'anon cannot call revoke_listing_claims');

-- ---------- request_claim ----------
select pg_temp.rejects($q$select * from public.request_claim(null, '11111111-1111-4111-8111-111111111111')$q$, 'Invalid request', 'null listing');
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-000000000001', null)$q$, 'Invalid request', 'null token');
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111')$q$, 'Listing not found', 'pending listing cannot be claimed');
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-0000000000ee', '11111111-1111-4111-8111-111111111111')$q$, 'Listing not found', 'unknown listing');
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111')$q$, 'not on GitHub', 'non-GitHub repo');

create temp table got as
  select * from public.request_claim('c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111');
grant select on got to public;
select pg_temp.ok((select claim_code ~ '^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$' from got), 'code has the 4-4-4-4 format');
select pg_temp.ok((select claim_repo from got) = 'https://github.com/someone/claim-a', 'returns the repo to put the file in');
select pg_temp.ok((select claim_expires > now() + interval '23 hours' and claim_expires <= now() + interval '24 hours' + interval '1 minute' from got), 'expires in about 24 hours');

-- get_claim_status: needs the right token, raw token is never stored
select pg_temp.ok((select count(*) from public.get_claim_status('11111111-1111-4111-8111-111111111111')) = 1, 'status found with the token');
select pg_temp.ok((select claim_status from public.get_claim_status('11111111-1111-4111-8111-111111111111')) = 'pending', 'status is pending');
select pg_temp.ok((select count(*) from public.get_claim_status('22222222-2222-4222-8222-222222222222')) = 0, 'wrong token → nothing');
select pg_temp.ok((select count(*) from public.get_claim_status(null)) = 0, 'null token → nothing');

-- the pending claim is not a status link yet
select pg_temp.ok((select count(*) from public.get_submission_status('11111111-1111-4111-8111-111111111111')) = 0, 'no status link before the file is verified');

-- cap: 5 open claims per listing
select count(*) from (
  select public.request_claim('c0000000-0000-4000-8000-000000000001', ('33333333-3333-4333-8333-33333333333' || i)::uuid) from generate_series(1, 4) i
) s;
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444')$q$, 'Too many open claims', 'sixth open claim is refused');
-- another listing is unaffected
select pg_temp.ok((select count(*) from public.request_claim('c0000000-0000-4000-8000-000000000002', '55555555-5555-4555-8555-555555555555')) = 1, 'other listing can still be claimed');

-- ---------- finish_claim (service role) ----------
reset role;
set role service_role;
select pg_temp.ok((select public.finish_claim(0)) = false, 'unknown claim id → false');
select pg_temp.ok((select public.finish_claim((select id from public.listing_claims where token_hash = public.agents_status_token_hash('33333333-3333-4333-8333-333333333331')))) = true, 'file matched → claimed');
select pg_temp.ok((select public.finish_claim((select id from public.listing_claims where token_hash = public.agents_status_token_hash('33333333-3333-4333-8333-333333333331')))) = false, 'a claim is decided only once');
reset role;

set role anon;
-- the winner's raw token now works as a normal status link
select pg_temp.ok((select count(*) from public.get_submission_status('33333333-3333-4333-8333-333333333331')) = 1, 'claimed token works as a status link');
select pg_temp.ok((select status from public.get_submission_status('33333333-3333-4333-8333-333333333331')) = 'approved', 'status link shows approved');
select pg_temp.ok((select claim_status from public.get_claim_status('33333333-3333-4333-8333-333333333331')) = 'claimed', 'claim status is claimed');
-- the other pending claims for that listing were replaced
select pg_temp.ok((select claim_status from public.get_claim_status('11111111-1111-4111-8111-111111111111')) = 'expired', 'other open claims are expired');
select pg_temp.ok((select claim_reason from public.get_claim_status('11111111-1111-4111-8111-111111111111')) = 'replaced', 'reason is replaced');
select pg_temp.ok((select count(*) from public.get_submission_status('11111111-1111-4111-8111-111111111111')) = 0, 'losing token is not a status link');

-- claiming a listing that had an old link replaces the old link
reset role;
set role service_role;
select pg_temp.ok((select public.finish_claim((select id from public.listing_claims where token_hash = public.agents_status_token_hash('55555555-5555-4555-8555-555555555555')))) = true, 'claim on a listing with an old link');
reset role;
set role anon;
select pg_temp.ok((select count(*) from public.get_submission_status('f0000000-0000-4000-8000-0000000000b1')) = 0, 'old status link stops working');
select pg_temp.ok((select count(*) from public.get_submission_status('55555555-5555-4555-8555-555555555555')) = 1, 'new status link works');

-- ---------- expiry ----------
reset role;
insert into public.listing_claims (agent_id, code, token_hash, expires_at)
values ('c0000000-0000-4000-8000-000000000004', 'aaaa-bbbb-cccc-dddd', public.agents_status_token_hash('66666666-6666-4666-8666-666666666666'), now() - interval '1 minute');
select pg_temp.ok((select claim_status from public.get_claim_status('66666666-6666-4666-8666-666666666666')) = 'expired', 'past expiry shows as expired');
set role service_role;
select pg_temp.ok((select public.finish_claim((select id from public.listing_claims where code = 'aaaa-bbbb-cccc-dddd'))) = false, 'expired claim cannot be finished');
reset role;

-- ---------- revoke ----------
set role service_role;
select pg_temp.ok((select public.revoke_listing_claims('c0000000-0000-4000-8000-000000000001')) >= 1, 'revoke closes the claims');
reset role;
set role anon;
select pg_temp.ok((select count(*) from public.get_submission_status('33333333-3333-4333-8333-333333333331')) = 0, 'revoked token no longer works');
select pg_temp.ok((select claim_status from public.get_claim_status('33333333-3333-4333-8333-333333333331')) = 'revoked', 'claim shows revoked');
-- the rightful owner can claim again
select pg_temp.ok((select count(*) from public.request_claim('c0000000-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777')) = 1, 'a new claim is possible after revoking');
reset role;

-- ---------- hourly cap ----------
insert into public.listing_claims (agent_id, code, token_hash, expires_at, status)
select 'c0000000-0000-4000-8000-000000000002',
       substr(md5(i::text), 1, 4) || '-' || substr(md5(i::text), 5, 4) || '-' || substr(md5(i::text), 9, 4) || '-' || substr(md5(i::text), 13, 4),
       public.agents_status_token_hash(('88888888-8888-4888-8888-88888888' || lpad(i::text, 4, '0'))::uuid), now() + interval '1 day', 'expired'
from generate_series(1, 100) i;
set role anon;
select pg_temp.rejects($q$select * from public.request_claim('c0000000-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999999')$q$, 'Too many claim requests', 'hourly cap');
reset role;

-- ---------- cascade ----------
delete from public.agents where id = 'c0000000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*) from public.listing_claims where agent_id = 'c0000000-0000-4000-8000-000000000001') = 0, 'claims go away with the listing');
