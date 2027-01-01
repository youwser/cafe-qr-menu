/**
 * Runs EVERY exported function of api/public.ts and EVERY StaffApi method of api/staff.ts
 * against a fake `fetch`, and records the requests they really send.
 *
 * Nothing is listed by hand: the arguments are made up from each function's TypeScript
 * parameter types, so a new call is covered as soon as it exists.
 */
import { resolve } from 'node:path';
import ts from 'typescript';
import { vi } from 'vitest';

export const WEB = resolve(import.meta.dirname, '../..');
export const PUBLIC_API = resolve(WEB, 'src/lib/api/public.ts');
export const STAFF_API = resolve(WEB, 'src/lib/api/staff.ts');
const STAFF_TYPES = resolve(WEB, 'src/lib/staff/types.ts');

export interface Recorded {
  /** which api file sent it: decides the database role it is checked as */
  from: 'public' | 'staff';
  caller: string;
  method: string;
  url: URL;
  body: unknown;
}

/** Sign-in and live-updates plumbing: no table or RPC request to check. */
const NO_REQUEST_EXPECTED = new Set([
  'getSession',
  'signIn',
  'signOut',
  'onAuthChange',
  'subscribe',
  'onRecovery', // only listens for the password email's link
  'updatePassword' // needs a signed-in session; sends only an auth request
]);

type Sample = (name: string, type: ts.Type, full: boolean, depth: number) => unknown;

/** A plausible value for a parameter type. full = include optional properties. */
function sampler(checker: ts.TypeChecker): Sample {
  const sample: Sample = (name, type, full, depth) => {
    if (depth > 5) return null;
    if (type.isUnion()) {
      const parts = type.types.filter(
        (t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null))
      );
      return parts.length ? sample(name, parts[0]!, full, depth) : null;
    }
    if (type.isStringLiteral() || type.isNumberLiteral()) return type.value;
    if (type.flags & ts.TypeFlags.BooleanLike) return true;
    if (type.flags & ts.TypeFlags.NumberLike) return 1;
    if (type.flags & ts.TypeFlags.StringLike) {
      if (/date|today/i.test(name)) return '2026-01-15';
      if (name === 'photoUrl') return 'https://x.test/storage/v1/object/public/menu-photos/a.jpg';
      if (/token/i.test(name)) return 'a'.repeat(48);
      if (/ref/i.test(name)) return 'b'.repeat(32);
      if (/id$/i.test(name)) return '00000000-0000-4000-8000-000000000009';
      return 'latte';
    }
    if (checker.isArrayType(type)) {
      const [element] = checker.getTypeArguments(type as ts.TypeReference);
      return [sample(name, element!, full, depth + 1)];
    }
    if (type.getCallSignatures().length) return () => {};
    const props = checker.getPropertiesOfType(type);
    if (props.length) {
      const out: Record<string, unknown> = {};
      for (const p of props) {
        if (!full && p.flags & ts.SymbolFlags.Optional) continue;
        out[p.name] = sample(p.name, checker.getTypeOfSymbol(p), full, depth + 1);
      }
      return out;
    }
    return 'latte';
  };
  return sample;
}

/** Parameter lists for every function in public.ts and every method of StaffApi. */
function signatures() {
  const program = ts.createProgram([PUBLIC_API, STAFF_TYPES], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    baseUrl: WEB
  });
  const checker = program.getTypeChecker();
  const sample = sampler(checker);
  const moduleOf = (file: string) =>
    checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)!)!);

  const argsFor = (type: ts.Type) => {
    const sig = type.getCallSignatures()[0];
    if (!sig) return null;
    return (full: boolean) =>
      sig.getParameters().flatMap((p) => {
        const decl = p.valueDeclaration as ts.ParameterDeclaration;
        const optional = !!(decl.questionToken || decl.initializer);
        if (optional && !full) return [];
        return [sample(p.name, checker.getTypeOfSymbol(p), full, 0)];
      });
  };

  const publicArgs = new Map(
    moduleOf(PUBLIC_API).map((s) => [s.name, argsFor(checker.getTypeOfSymbol(s))])
  );
  const api = moduleOf(STAFF_TYPES).find((s) => s.name === 'StaffApi')!;
  const staffArgs = new Map(
    checker
      .getDeclaredTypeOfSymbol(api)
      .getProperties()
      .map((s) => [s.name, argsFor(checker.getTypeOfSymbol(s))])
  );
  return { publicArgs, staffArgs };
}

export async function captureRequests(): Promise<{ requests: Recorded[]; problems: string[] }> {
  const requests: Recorded[] = [];
  const problems: string[] = [];
  let current: { from: Recorded['from']; caller: string } = { from: 'public', caller: '' };

  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    requests.push({ ...current, method, url, body });
    // "nothing found" for reads, an empty object for everything else
    const reply = url.pathname.startsWith('/rest/v1/') && method === 'GET' ? [] : {};
    return new Response(JSON.stringify(reply), {
      headers: { 'content-type': 'application/json' }
    });
  });

  const { publicArgs, staffArgs } = signatures();

  const run = async (
    from: Recorded['from'],
    caller: string,
    fn: (...a: unknown[]) => unknown,
    args: ((full: boolean) => unknown[]) | null | undefined
  ) => {
    if (!args) {
      problems.push(`${from}.${caller}: no TypeScript signature found, cannot call it`);
      return;
    }
    current = { from, caller };
    const before = requests.length;
    let error: unknown;
    // twice: with and without the optional arguments (both shapes are sent for real)
    for (const full of [true, false]) {
      try {
        await fn(...args(full));
      } catch (e) {
        // expected: the fake answers are empty. The request was recorded before this.
        error = e;
      }
    }
    if (requests.length === before && !NO_REQUEST_EXPECTED.has(caller)) {
      problems.push(`${from}.${caller}: sent no request, so it was not checked (${String(error)})`);
    }
  };

  // variable paths: keeps the root `tsc` from type-checking web sources a second time
  const publicModule: Record<string, unknown> = await import(/* @vite-ignore */ PUBLIC_API);
  for (const [name, fn] of Object.entries(publicModule)) {
    if (typeof fn !== 'function' || String(fn).startsWith('class')) continue;
    await run('public', name, fn as (...a: unknown[]) => unknown, publicArgs.get(name));
  }

  const staffModule: { createSupabaseStaffApi(): object } = await import(
    /* @vite-ignore */ STAFF_API
  );
  const api = staffModule.createSupabaseStaffApi() as Record<string, unknown>;
  for (const [name, fn] of Object.entries(api)) {
    // subscribe opens a websocket; its table is checked from the source instead
    if (typeof fn !== 'function' || name === 'subscribe' || name === 'onAuthChange') continue;
    await run('staff', name, (fn as (...a: unknown[]) => unknown).bind(api), staffArgs.get(name));
  }

  vi.unstubAllGlobals();
  return { requests, problems };
}
