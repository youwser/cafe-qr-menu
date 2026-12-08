/**
 * Creates a fresh test database and applies, in order:
 *   1. tests/shim/supabase_shim.sql  (fake Supabase roles/auth schema — test only)
 *   2. migrations/*.sql              (sorted by filename, exactly as `supabase db push`)
 *   3. seed.sql
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { ADMIN_URL, TEST_DB_NAME, testDbUrl } from './env.ts';

const SUPABASE_DIR = resolve(import.meta.dirname, '../..');

export function sqlFiles(): string[] {
  const migrationsDir = join(SUPABASE_DIR, 'migrations');
  return [
    join(SUPABASE_DIR, 'tests/shim/supabase_shim.sql'),
    ...readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => join(migrationsDir, f)),
    join(SUPABASE_DIR, 'seed.sql')
  ];
}

export default async function setup(): Promise<void> {
  if (!/^[a-z_][a-z0-9_]*$/.test(TEST_DB_NAME)) throw new Error('bad TEST_PG_DB');
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await admin.connect();
  } catch (e) {
    throw new Error(
      `Cannot connect to Postgres at ${ADMIN_URL.replace(/:[^:@/]*@/, ':***@')}. ` +
        'Start Postgres (see README "Running the DB tests") or set TEST_PG_ADMIN_URL.\n' +
        String(e),
      { cause: e }
    );
  }
  await admin.query(`drop database if exists ${TEST_DB_NAME} with (force)`);
  await admin.query(`create database ${TEST_DB_NAME}`);
  await admin.end();

  const db = new pg.Client({ connectionString: testDbUrl() });
  await db.connect();
  // Quiet expected NOTICEs (pg_cron unavailable, wal_level) during setup.
  await db.query(`set client_min_messages = warning`);
  for (const file of sqlFiles()) {
    try {
      await db.query(readFileSync(file, 'utf8'));
    } catch (e) {
      await db.end();
      throw new Error(`Failed applying ${file}: ${String(e)}`, { cause: e });
    }
  }
  await db.end();
}
