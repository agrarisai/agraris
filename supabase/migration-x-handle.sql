-- ============================================
-- Agraris: akun X (@handle) per listing, opsional
-- ============================================
-- Builder boleh mengisi akun X-nya di form Publish, atau menambah/mengubah/
-- menghapusnya dari halaman status (link status pribadi, sama seperti
-- "Edit listing"). Halaman listing menampilkannya sebagai link ke
-- https://x.com/<handle> dengan catatan bahwa ini diisi builder dan TIDAK
-- diverifikasi Agraris. Tidak ada data yang diambil dari X.
--
-- Disimpan TANPA "@": 1-15 karakter huruf, angka atau garis bawah (aturan
-- handle X). Format juga dijaga di database karena insert publik bisa
-- memanggil API langsung. Tidak ada perubahan policy RLS: INSERT publik tidak
-- membatasi kolom ini (dibatasi constraint), tidak ada UPDATE publik.
--
--   - get_submission_editable() juga mengembalikan x_handle.
--   - update_submission() memakai parameter ke-8 p_x_handle (opsional):
--     NULL = tidak berubah, '' = hapus, selain itu = set. Perubahan dicatat
--     di agent_edits seperti field lain.
--
-- URUTAN: jalankan SQL ini SEBELUM merge PR-nya: workflow "Generate feeds"
-- membaca kolom ini. Butuh migration-erc8004-edit.sql sudah dijalankan.
-- Aman dijalankan berulang.
--
-- Hapus satu handle yang disalahgunakan (admin):
--   update public.agents set x_handle = null where id = '<id listing>';

alter table public.agents
  add column if not exists x_handle text;

alter table public.agents
  drop constraint if exists agents_x_handle_format;

alter table public.agents
  add constraint agents_x_handle_format
  check (
    x_handle is null
    or x_handle ~ '^[A-Za-z0-9_]{1,15}$'
  );

begin;

drop function if exists public.get_submission_editable(uuid);

create function public.get_submission_editable(p_token uuid)
returns table (
  description      text,
  demo_url         text,
  contract_address text,
  version          text,
  category         text[],
  name             text,
  status           text,
  kind             text,
  erc8004_agent_id text,
  x_handle         text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    a.description,
    a.demo_url,
    a.contract_address,
    a.version,
    a.category,
    a.name,
    case when a.approved then 'approved' else 'pending' end,
    a.kind,
    a.erc8004_agent_id,
    a.x_handle
  from public.agents a
  where p_token is not null
    and a.status_token = public.agents_status_token_hash(p_token)
  limit 1;
$$;

-- ---------------------------------------------
-- 2. RPC: simpan edit
-- ---------------------------------------------
-- Same function as migration-listing-kind.sql plus an optional 7th
-- parameter, p_erc8004_agent_id. NULL (or not sent) leaves the ID as it is,
-- so a status page still cached in someone's browser cannot wipe it.
-- The UPDATE below still touches only the columns a builder may edit
-- (kind is not one of them). When the ID changes, the stored owner check
-- for the old ID is removed; the next Live check fills it in again.
drop function if exists public.update_submission(uuid, text, text, text, text, text[]);
drop function if exists public.update_submission(uuid, text, text, text, text, text[], text);
drop function if exists public.update_submission(uuid, text, text, text, text, text[], text, text);

create function public.update_submission(
  p_token            uuid,
  p_description      text,
  p_demo_url         text,
  p_contract_address text,
  p_version          text,
  p_category         text[],
  p_erc8004_agent_id text default null,
  p_x_handle         text default null
)
returns table (
  description      text,
  demo_url         text,
  contract_address text,
  version          text,
  category         text[],
  name             text,
  status           text,
  updated_at       timestamptz,
  kind             text,
  erc8004_agent_id text,
  x_handle         text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_description text := btrim(coalesce(p_description, ''));
  v_version     text := btrim(coalesce(p_version, ''));
  v_demo        text := nullif(btrim(coalesce(p_demo_url, '')), '');
  v_contract    text := nullif(btrim(coalesce(p_contract_address, '')), '');
  v_erc_set     boolean := p_erc8004_agent_id is not null;
  v_erc         text := nullif(btrim(coalesce(p_erc8004_agent_id, '')), '');
  v_x_set       boolean := p_x_handle is not null;
  v_x           text := nullif(btrim(coalesce(p_x_handle, '')), '');
  v_category    text[];
  v_old         public.agents%rowtype;
  v_changed     text[] := '{}';
  v_previous    jsonb := '{}'::jsonb;
begin
  -- Validasi (sebelum token dicari).
  if char_length(v_description) = 0 or char_length(v_description) > 600 then
    raise exception 'Description is required and must be at most 600 characters.'
      using errcode = '22023';
  end if;

  if char_length(v_version) = 0 or char_length(v_version) > 40 then
    raise exception 'Version is required and must be at most 40 characters.'
      using errcode = '22023';
  end if;

  if v_demo is not null and (
       char_length(v_demo) > 500
       or v_demo !~* '^https://[^/?#[:space:]]+'
       or v_demo ~ '[[:space:][:cntrl:]]'
     ) then
    raise exception 'Demo link must start with https://, contain no spaces, and be at most 500 characters. Leave it empty to remove it.'
      using errcode = '22023';
  end if;

  if v_contract is not null and v_contract !~ '^0x[0-9a-fA-F]{40}$' then
    raise exception 'Contract address must be 0x followed by 40 hex characters (0-9, a-f). Leave it empty to remove it.'
      using errcode = '22023';
  end if;

  -- ERC-8004 agent ID: NULL = leave as it is (callers that do not know
  -- the parameter keep working), '' = remove, otherwise digits only.
  if v_erc_set and v_erc is not null and v_erc !~ '^[1-9][0-9]{0,19}$' then
    raise exception 'ERC-8004 agent ID must be digits only, without leading zeros, at most 20 digits. Leave it empty to remove it.'
      using errcode = '22023';
  end if;

  -- X handle: NULL = leave as it is, '' = remove, otherwise 1-15 letters,
  -- digits or underscores (no @, no URL).
  if v_x_set and v_x is not null and v_x !~ '^[A-Za-z0-9_]{1,15}$' then
    raise exception 'X account must be 1 to 15 letters, digits or underscores, without the @. Leave it empty to remove it.'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(t.tag order by t.first_pos), '{}')
  into v_category
  from (
    select btrim(u.raw) as tag, min(u.pos) as first_pos
    from unnest(coalesce(p_category, '{}'::text[])) with ordinality as u(raw, pos)
    where btrim(u.raw) <> ''
    group by btrim(u.raw)
  ) t;

  if cardinality(v_category) = 0 then
    raise exception 'Add at least one category.' using errcode = '22023';
  end if;

  if cardinality(v_category) > 10 then
    raise exception 'Use at most 10 categories.' using errcode = '22023';
  end if;

  if exists (select 1 from unnest(v_category) as c(tag) where char_length(c.tag) > 40) then
    raise exception 'Each category must be at most 40 characters.' using errcode = '22023';
  end if;

  -- Cari baris lewat hash token. Tidak ketemu → 0 baris.
  if p_token is null then
    return;
  end if;

  select a.*
  into v_old
  from public.agents a
  where a.status_token = public.agents_status_token_hash(p_token)
  for update;

  if not found then
    return;
  end if;

  if not v_erc_set then
    v_erc := v_old.erc8004_agent_id;
  end if;

  if not v_x_set then
    v_x := v_old.x_handle;
  end if;

  -- Field yang berubah + nilai lamanya.
  if v_old.description is distinct from v_description then
    v_changed := v_changed || 'description'::text;
    v_previous := v_previous || jsonb_build_object('description', v_old.description);
  end if;
  if v_old.demo_url is distinct from v_demo then
    v_changed := v_changed || 'demo_url'::text;
    v_previous := v_previous || jsonb_build_object('demo_url', v_old.demo_url);
  end if;
  if v_old.contract_address is distinct from v_contract then
    v_changed := v_changed || 'contract_address'::text;
    v_previous := v_previous || jsonb_build_object('contract_address', v_old.contract_address);
  end if;
  if v_old.version is distinct from v_version then
    v_changed := v_changed || 'version'::text;
    v_previous := v_previous || jsonb_build_object('version', v_old.version);
  end if;
  if v_old.category is distinct from v_category then
    v_changed := v_changed || 'category'::text;
    v_previous := v_previous || jsonb_build_object('category', to_jsonb(v_old.category));
  end if;

  if v_old.erc8004_agent_id is distinct from v_erc then
    v_changed := v_changed || 'erc8004_agent_id'::text;
    v_previous := v_previous || jsonb_build_object('erc8004_agent_id', v_old.erc8004_agent_id);
  end if;

  if v_old.x_handle is distinct from v_x then
    v_changed := v_changed || 'x_handle'::text;
    v_previous := v_previous || jsonb_build_object('x_handle', v_old.x_handle);
  end if;

  if cardinality(v_changed) > 0 then
    -- Rem sederhana terhadap spam edit (dan spam email ringkasan).
    if (
      select count(*)
      from public.agent_edits e
      where e.agent_id = v_old.id
        and e.edited_at > now() - interval '1 hour'
    ) >= 20 then
      raise exception 'Too many edits to this listing in the last hour. Please try again later.'
        using errcode = '22023';
    end if;

    -- Hanya kolom yang boleh diedit. kind TIDAK ada di daftar ini.
    -- updated_at diisi trigger.
    update public.agents a
    set description      = v_description,
        demo_url         = v_demo,
        contract_address = v_contract,
        version          = v_version,
        category         = v_category,
        erc8004_agent_id = v_erc,
        x_handle         = v_x
    where a.id = v_old.id;

    -- A result for the old ID must not stay next to a new (or removed) ID.
    if v_old.erc8004_agent_id is distinct from v_erc then
      delete from public.erc8004_checks c where c.agent_id = v_old.id;
    end if;

    insert into public.agent_edits (agent_id, changed_fields, previous)
    values (v_old.id, v_changed, v_previous);
  end if;

  return query
  select
    a.description,
    a.demo_url,
    a.contract_address,
    a.version,
    a.category,
    a.name,
    case when a.approved then 'approved' else 'pending' end,
    a.updated_at,
    a.kind,
    a.erc8004_agent_id,
    a.x_handle
  from public.agents a
  where a.id = v_old.id;
end
$$;

-- ---------------------------------------------
-- 3. Grant: sama seperti migration-listing-kind.sql
-- ---------------------------------------------
revoke all on function public.get_submission_editable(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_submission_editable(uuid)
  to anon, authenticated;

revoke all on function public.update_submission(uuid, text, text, text, text, text[], text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.update_submission(uuid, text, text, text, text, text[], text, text)
  to anon, authenticated;

commit;

-- Cek setelah migrasi (opsional):
--   select * from public.get_submission_editable('00000000-0000-4000-8000-000000000000');
--   -- -> 0 baris (token tidak dikenal)
