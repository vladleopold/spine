import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../supabase/migrations/20261222060000_owner_registry_private.sql', import.meta.url),
  'utf8',
);
const sql = migration.replace(/\r\n/g, '\n');

test('owner registry uses a non-exposed private schema with client access revoked', () => {
  assert.match(sql, /create schema if not exists owner_private/i);
  assert.match(
    sql,
    /revoke all on schema owner_private from public, anon, authenticated, service_role/i,
  );
  assert.match(
    sql,
    /revoke all on all tables in schema owner_private from public, anon, authenticated, service_role/i,
  );
  assert.match(sql, /alter default privileges in schema owner_private\s+revoke all on tables/i);
  assert.doesNotMatch(sql, /create\s+policy\b/i);
  assert.doesNotMatch(sql, /grant\s+[^;]*\bto\s+(?:public|anon|authenticated)\b/i);
});

test('every private owner table has RLS enabled and no direct Data API grants', () => {
  const tables = [
    'owner_accounts',
    'owner_identities',
    'owner_groups',
    'anonymous_credentials',
    'entry_bindings',
    'recovery_cases',
    'audit_events',
  ];

  for (const table of tables) {
    assert.match(
      sql,
      new RegExp('alter table owner_private\\.' + table + ' enable row level security', 'i'),
      table + ' must have RLS enabled',
    );
  }

  assert.match(sql, /credential_hash\s+text\s+not null/i);
  assert.match(sql, /subject_hmac\s+text\s+not null/i);
  assert.doesNotMatch(sql, /ownerEmail|ownerAnonId|ownerAnonFingerprint|raw_token|google_email/i);
});

test('all exposed RPC functions are SECURITY DEFINER with a fixed search path and service_role-only execute', () => {
  const functions = [
    'owner_registry_create_google_account',
    'owner_registry_create_anonymous_owner',
    'owner_registry_create_group',
    'owner_registry_resolve_anonymous_credential',
    'owner_registry_bind_entry',
    'owner_registry_authorize_entry',
    'owner_registry_mark_recovery_required',
    'owner_registry_open_recovery_case',
    'owner_registry_record_audit_event',
  ];

  for (const name of functions) {
    const start = sql.search(new RegExp('create or replace function public\\.' + name + '\\s*\\(', 'i'));
    assert.notEqual(start, -1, name + ' RPC must exist');
    const next = sql.indexOf('create or replace function public.', start + 1);
    const definition = sql.slice(start, next === -1 ? sql.length : next);
    assert.match(definition, /security definer/i, name + ' must be SECURITY DEFINER');
    assert.match(definition, /set search_path\s*=\s*pg_catalog/i, name + ' must pin search_path');
    assert.match(
      sql,
      new RegExp('revoke all on function public\\.' + name + '\\s*\\([^;]*?\\) from public, anon, authenticated', 'i'),
      name + ' must revoke client execution',
    );
    assert.match(
      sql,
      new RegExp('grant execute on function public\\.' + name + '\\s*\\([^;]*?\\) to service_role', 'i'),
      name + ' must grant execution to service_role only',
    );
  }
});

test('legacy anonymous credentials cannot be stored or rebound as owner identities', () => {
  assert.match(sql, /unique\s*\(\s*provider\s*,\s*subject_hmac\s*\)/i);
  assert.match(sql, /credential_hash\s+text\s+not null unique/i);
  assert.match(sql, /on conflict\s*\(\s*entry_id\s*\)\s+do nothing/i);
  assert.match(sql, /entry_binding_conflict/i);
  assert.match(sql, /recovery_required/i);
  assert.match(sql, /conflict/i);
});

test('audit events are append-only and store only request digests', () => {
  assert.match(sql, /request_hmac\s+text/i);
  assert.match(sql, /before update or delete on owner_private\.audit_events/i);
  assert.match(sql, /raise exception .*append.only/i);
  assert.match(sql, /revoke all on all tables in schema owner_private/i);
});
