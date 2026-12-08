/**
 * Test database connection settings.
 * Defaults match a local Postgres with user/password postgres/postgres; CI sets the same.
 * Override with TEST_PG_ADMIN_URL (any DB on the server, used to create the test DB).
 */
export const ADMIN_URL =
  process.env.TEST_PG_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
export const TEST_DB_NAME = process.env.TEST_PG_DB ?? 'cafe_qr_test';

export function testDbUrl(): string {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${TEST_DB_NAME}`;
  return u.toString();
}
