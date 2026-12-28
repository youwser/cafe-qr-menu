/**
 * Its own database (so it can run beside `test:db`), built exactly like the DB tests:
 * Supabase shim + every migration + seed.
 */
export default async function setup(): Promise<void> {
  const name = contractDbName();
  process.env.CONTRACT_PG_DB = name;
  process.env.TEST_PG_DB = name;
  const { default: createDb } = await import('../../../supabase/tests/helpers/global-setup.ts');
  await createDb();
}

export function contractDbName(): string {
  return process.env.CONTRACT_PG_DB ?? `${process.env.TEST_PG_DB ?? 'cafe_qr_test'}_contract`;
}
