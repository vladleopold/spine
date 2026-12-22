begin;

create schema if not exists owner_private;

comment on schema owner_private is
  'Server-only owner registry. Do not add this schema to Supabase exposed schemas.';

revoke all on schema owner_private from public, anon, authenticated, service_role;

create table if not exists owner_private.owner_accounts (
  owner_id uuid primary key default pg_catalog.gen_random_uuid(),
  account_status text not null default 'active'
    check (account_status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists owner_private.owner_identities (
  identity_id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references owner_private.owner_accounts(owner_id) on delete restrict,
  provider text not null check (provider = 'google'),
  subject_hmac text not null
    check (subject_hmac ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.now(),
  revoked_at timestamptz,
  unique (provider, subject_hmac)
);

create table if not exists owner_private.owner_groups (
  group_id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references owner_private.owner_accounts(owner_id) on delete restrict,
  group_status text not null default 'active'
    check (group_status in ('active', 'archived')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists owner_groups_owner_status_idx
  on owner_private.owner_groups(owner_id, group_status);

create table if not exists owner_private.anonymous_credentials (
  credential_id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references owner_private.owner_accounts(owner_id) on delete restrict,
  credential_hash text not null unique
    check (credential_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);

create index if not exists anonymous_credentials_owner_idx
  on owner_private.anonymous_credentials(owner_id);

create table if not exists owner_private.entry_bindings (
  entry_id text primary key
    check (length(entry_id) between 1 and 220),
  owner_id uuid references owner_private.owner_accounts(owner_id) on delete restrict,
  group_id uuid references owner_private.owner_groups(group_id) on delete restrict,
  binding_status text not null
    check (binding_status in ('active', 'recovery_required', 'conflict', 'revoked')),
  binding_source text
    check (binding_source is null or binding_source in ('new_upload', 'manual_review')),
  recovery_reason_code text
    check (recovery_reason_code is null or recovery_reason_code ~ '^[a-z0-9_-]{1,64}$'),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (
    binding_status <> 'active'
    or (owner_id is not null and group_id is not null and binding_source is not null)
  )
);

create index if not exists entry_bindings_owner_idx
  on owner_private.entry_bindings(owner_id, binding_status);

create table if not exists owner_private.recovery_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  entry_id text not null references owner_private.entry_bindings(entry_id) on delete restrict,
  candidate_owner_id uuid references owner_private.owner_accounts(owner_id) on delete restrict,
  recovery_method text not null
    check (recovery_method in ('google_legacy', 'anonymous_reenrollment', 'manual_review')),
  evidence_hmac text
    check (evidence_hmac is null or evidence_hmac ~ '^[0-9a-f]{64}$'),
  case_status text not null default 'pending'
    check (case_status in ('pending', 'conflict', 'resolved', 'rejected')),
  created_at timestamptz not null default pg_catalog.now(),
  resolved_at timestamptz
);

create unique index if not exists recovery_cases_one_open_case_per_entry_idx
  on owner_private.recovery_cases(entry_id)
  where case_status in ('pending', 'conflict');

create table if not exists owner_private.audit_events (
  event_id bigint generated always as identity primary key,
  actor_owner_id uuid references owner_private.owner_accounts(owner_id) on delete restrict,
  entry_id text,
  action text not null check (action ~ '^[a-z0-9_-]{1,64}$'),
  outcome text not null check (outcome in ('allowed', 'denied', 'recovery', 'system')),
  request_hmac text check (request_hmac is null or request_hmac ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists audit_events_created_at_idx
  on owner_private.audit_events(created_at desc);

create or replace function owner_private.prevent_audit_event_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'audit_events_append_only';
end;
$function$;

drop trigger if exists owner_audit_events_append_only on owner_private.audit_events;
create trigger owner_audit_events_append_only
before update or delete on owner_private.audit_events
for each row execute function owner_private.prevent_audit_event_mutation();

alter table owner_private.owner_accounts enable row level security;
alter table owner_private.owner_identities enable row level security;
alter table owner_private.owner_groups enable row level security;
alter table owner_private.anonymous_credentials enable row level security;
alter table owner_private.entry_bindings enable row level security;
alter table owner_private.recovery_cases enable row level security;
alter table owner_private.audit_events enable row level security;

revoke all on all tables in schema owner_private from public, anon, authenticated, service_role;
revoke all on all sequences in schema owner_private from public, anon, authenticated, service_role;
alter default privileges in schema owner_private
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema owner_private
  revoke all on sequences from public, anon, authenticated, service_role;

create or replace function public.owner_registry_create_google_account(p_subject_hmac text)
returns table(owner_id uuid, account_status text)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_owner_id uuid;
  v_status text;
begin
  if p_subject_hmac is null or p_subject_hmac !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_subject_hmac' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('google:' || p_subject_hmac, 0)
  );

  select i.owner_id, a.account_status
    into v_owner_id, v_status
  from owner_private.owner_identities as i
  join owner_private.owner_accounts as a on a.owner_id = i.owner_id
  where i.provider = 'google'
    and i.subject_hmac = p_subject_hmac
    and i.revoked_at is null;

  if v_owner_id is null then
    insert into owner_private.owner_accounts default values
      returning owner_private.owner_accounts.owner_id into v_owner_id;

    insert into owner_private.owner_identities(provider, subject_hmac, owner_id)
      values ('google', p_subject_hmac, v_owner_id);

    v_status := 'active';
  end if;

  return query select v_owner_id, v_status;
end;
$function$;

create or replace function public.owner_registry_create_anonymous_owner(
  p_credential_hash text,
  p_expires_at timestamptz default null
)
returns table(owner_id uuid, credential_id uuid)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_owner_id uuid;
  v_credential_id uuid;
begin
  if p_credential_hash is null or p_credential_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_credential_hash' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= pg_catalog.now() then
    raise exception 'credential_expiry_must_be_future' using errcode = '22023';
  end if;

  insert into owner_private.owner_accounts default values
    returning owner_private.owner_accounts.owner_id into v_owner_id;

  insert into owner_private.anonymous_credentials(owner_id, credential_hash, expires_at)
    values (v_owner_id, p_credential_hash, p_expires_at)
    returning owner_private.anonymous_credentials.credential_id into v_credential_id;

  return query select v_owner_id, v_credential_id;
end;
$function$;

create or replace function public.owner_registry_create_group(p_owner_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_group_id uuid;
begin
  if not exists (
    select 1 from owner_private.owner_accounts as a
    where a.owner_id = p_owner_id and a.account_status = 'active'
  ) then
    raise exception 'owner_not_active' using errcode = '42501';
  end if;

  insert into owner_private.owner_groups(owner_id)
    values (p_owner_id)
    returning owner_private.owner_groups.group_id into v_group_id;

  return v_group_id;
end;
$function$;

create or replace function public.owner_registry_resolve_anonymous_credential(p_credential_hash text)
returns table(owner_id uuid, account_status text)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_owner_id uuid;
  v_status text;
begin
  if p_credential_hash is null or p_credential_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  select c.owner_id into v_owner_id
  from owner_private.anonymous_credentials as c
  where c.credential_hash = p_credential_hash
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.now())
  for update;

  if v_owner_id is null then
    return;
  end if;

  select a.account_status into v_status
  from owner_private.owner_accounts as a
  where a.owner_id = v_owner_id;

  update owner_private.anonymous_credentials as c
    set last_used_at = pg_catalog.now()
  where c.credential_hash = p_credential_hash;

  return query select v_owner_id, v_status;
end;
$function$;

create or replace function public.owner_registry_bind_entry(
  p_entry_id text,
  p_owner_id uuid,
  p_group_id uuid,
  p_binding_source text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_group_owner_id uuid;
  v_group_status text;
  v_bound_owner_id uuid;
  v_bound_group_id uuid;
  v_binding_status text;
begin
  if p_entry_id is null or length(p_entry_id) not between 1 and 220 then
    raise exception 'invalid_entry_id' using errcode = '22023';
  end if;
  if p_binding_source not in ('new_upload', 'manual_review') then
    raise exception 'invalid_binding_source' using errcode = '22023';
  end if;

  select g.owner_id, g.group_status
    into v_group_owner_id, v_group_status
  from owner_private.owner_groups as g
  where g.group_id = p_group_id;

  if v_group_owner_id is null
     or v_group_owner_id <> p_owner_id
     or v_group_status <> 'active' then
    raise exception 'owner_group_mismatch' using errcode = '42501';
  end if;

  if not exists (
    select 1 from owner_private.owner_accounts as a
    where a.owner_id = p_owner_id and a.account_status = 'active'
  ) then
    raise exception 'owner_not_active' using errcode = '42501';
  end if;

  insert into owner_private.entry_bindings(
    entry_id, owner_id, group_id, binding_status, binding_source
  )
  values (p_entry_id, p_owner_id, p_group_id, 'active', p_binding_source)
  on conflict (entry_id) do nothing;

  select b.owner_id, b.group_id, b.binding_status
    into v_bound_owner_id, v_bound_group_id, v_binding_status
  from owner_private.entry_bindings as b
  where b.entry_id = p_entry_id;

  if v_bound_owner_id is distinct from p_owner_id
     or v_bound_group_id is distinct from p_group_id then
    raise exception 'entry_binding_conflict' using errcode = '23505';
  end if;
  if v_binding_status <> 'active' then
    raise exception 'entry_requires_recovery' using errcode = '42501';
  end if;

  return 'active';
end;
$function$;

create or replace function public.owner_registry_authorize_entry(p_entry_id text, p_owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select exists (
    select 1
    from owner_private.entry_bindings as b
    join owner_private.owner_accounts as a on a.owner_id = b.owner_id
    join owner_private.owner_groups as g on g.group_id = b.group_id
    where b.entry_id = p_entry_id
      and b.owner_id = p_owner_id
      and b.binding_status = 'active'
      and a.account_status = 'active'
      and g.group_status = 'active'
  );
$function$;

create or replace function public.owner_registry_mark_recovery_required(
  p_entry_id text,
  p_reason_code text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_status text;
begin
  if p_entry_id is null or length(p_entry_id) not between 1 and 220 then
    raise exception 'invalid_entry_id' using errcode = '22023';
  end if;
  if p_reason_code is null or p_reason_code !~ '^[a-z0-9_-]{1,64}$' then
    raise exception 'invalid_recovery_reason' using errcode = '22023';
  end if;

  insert into owner_private.entry_bindings(entry_id, binding_status, recovery_reason_code)
    values (p_entry_id, 'recovery_required', p_reason_code)
  on conflict (entry_id) do update
    set binding_status = 'recovery_required',
        recovery_reason_code = excluded.recovery_reason_code,
        updated_at = pg_catalog.now()
    where owner_private.entry_bindings.binding_status <> 'active';

  select b.binding_status into v_status
  from owner_private.entry_bindings as b
  where b.entry_id = p_entry_id;

  return v_status;
end;
$function$;

create or replace function public.owner_registry_open_recovery_case(
  p_entry_id text,
  p_recovery_method text,
  p_candidate_owner_id uuid,
  p_evidence_hmac text,
  p_is_conflict boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_binding_status text;
  v_case_id uuid;
begin
  if p_entry_id is null or length(p_entry_id) not between 1 and 220 then
    raise exception 'invalid_entry_id' using errcode = '22023';
  end if;
  if p_recovery_method not in ('google_legacy', 'anonymous_reenrollment', 'manual_review') then
    raise exception 'invalid_recovery_method' using errcode = '22023';
  end if;
  if p_evidence_hmac is not null and p_evidence_hmac !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_evidence_hmac' using errcode = '22023';
  end if;

  perform public.owner_registry_mark_recovery_required(
    p_entry_id,
    case when p_is_conflict then 'legacy_mapping_conflict' else 'owner_recovery' end
  );

  select b.binding_status into v_binding_status
  from owner_private.entry_bindings as b
  where b.entry_id = p_entry_id
  for update;

  if v_binding_status = 'active' then
    raise exception 'active_entry_requires_reviewed_transfer' using errcode = '42501';
  end if;

  if p_is_conflict then
    update owner_private.entry_bindings as b
      set binding_status = 'conflict', updated_at = pg_catalog.now()
    where b.entry_id = p_entry_id;
  end if;

  insert into owner_private.recovery_cases(
    entry_id, candidate_owner_id, recovery_method, evidence_hmac, case_status
  )
  values (
    p_entry_id, p_candidate_owner_id, p_recovery_method, p_evidence_hmac,
    case when p_is_conflict then 'conflict' else 'pending' end
  )
  returning owner_private.recovery_cases.case_id into v_case_id;

  return v_case_id;
end;
$function$;

create or replace function public.owner_registry_record_audit_event(
  p_actor_owner_id uuid,
  p_entry_id text,
  p_action text,
  p_outcome text,
  p_request_hmac text
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_event_id bigint;
begin
  if p_action is null or p_action !~ '^[a-z0-9_-]{1,64}$' then
    raise exception 'invalid_audit_action' using errcode = '22023';
  end if;
  if p_outcome not in ('allowed', 'denied', 'recovery', 'system') then
    raise exception 'invalid_audit_outcome' using errcode = '22023';
  end if;
  if p_request_hmac is not null and p_request_hmac !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_request_hmac' using errcode = '22023';
  end if;

  insert into owner_private.audit_events(
    actor_owner_id, entry_id, action, outcome, request_hmac
  )
  values (p_actor_owner_id, p_entry_id, p_action, p_outcome, p_request_hmac)
  returning owner_private.audit_events.event_id into v_event_id;

  return v_event_id;
end;
$function$;

revoke all on function public.owner_registry_create_google_account(text) from public, anon, authenticated;
revoke all on function public.owner_registry_create_anonymous_owner(text, timestamptz) from public, anon, authenticated;
revoke all on function public.owner_registry_create_group(uuid) from public, anon, authenticated;
revoke all on function public.owner_registry_resolve_anonymous_credential(text) from public, anon, authenticated;
revoke all on function public.owner_registry_bind_entry(text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.owner_registry_authorize_entry(text, uuid) from public, anon, authenticated;
revoke all on function public.owner_registry_mark_recovery_required(text, text) from public, anon, authenticated;
revoke all on function public.owner_registry_open_recovery_case(text, text, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.owner_registry_record_audit_event(uuid, text, text, text, text) from public, anon, authenticated;

grant execute on function public.owner_registry_create_google_account(text) to service_role;
grant execute on function public.owner_registry_create_anonymous_owner(text, timestamptz) to service_role;
grant execute on function public.owner_registry_create_group(uuid) to service_role;
grant execute on function public.owner_registry_resolve_anonymous_credential(text) to service_role;
grant execute on function public.owner_registry_bind_entry(text, uuid, uuid, text) to service_role;
grant execute on function public.owner_registry_authorize_entry(text, uuid) to service_role;
grant execute on function public.owner_registry_mark_recovery_required(text, text) to service_role;
grant execute on function public.owner_registry_open_recovery_case(text, text, uuid, text, boolean) to service_role;
grant execute on function public.owner_registry_record_audit_event(uuid, text, text, text, text) to service_role;

comment on function public.owner_registry_create_google_account(text) is
  'Creates or resolves an owner using only a server-computed HMAC of verified Google sub.';
comment on function public.owner_registry_create_anonymous_owner(text, timestamptz) is
  'Creates a new anonymous owner using a server-computed hash of a random capability; never accepts legacy IDs.';
comment on function public.owner_registry_bind_entry(text, uuid, uuid, text) is
  'Binds a new or manually reviewed entry once; refuses reassignment and recovery-required rows.';
comment on function public.owner_registry_authorize_entry(text, uuid) is
  'Authorizes only active owner/group bindings; public legacy identifiers are never consulted.';
comment on function public.owner_registry_open_recovery_case(text, text, uuid, text, boolean) is
  'Opens a recovery case using only opaque entry IDs, candidate owner IDs, and evidence HMACs.';

commit;
