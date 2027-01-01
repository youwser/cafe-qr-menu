/**
 * Is this request from the shop owner? For Edge Functions that use the service role and so
 * cannot lean on RLS. The token is checked by Supabase Auth (getUser), and the role is read
 * from the user record it returns, never from the token's own claims: a signed-out, deleted
 * or demoted user is refused at once. Only app_metadata counts (users cannot write it).
 */
export interface AuthUser {
  app_metadata?: Record<string, unknown> | null;
}
/** Resolves the user of an access token; null when Auth does not accept the token. */
export type GetUser = (accessToken: string) => Promise<AuthUser | null>;

export type OwnerCheck = 'owner' | 'not_owner' | 'no_session';

export async function checkOwner(req: Request, getUser: GetUser): Promise<OwnerCheck> {
  const token = /^Bearer ([^\s]{1,8192})$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return 'no_session';
  const user = await getUser(token);
  if (!user) return 'no_session';
  return user.app_metadata?.role === 'owner' ? 'owner' : 'not_owner';
}
