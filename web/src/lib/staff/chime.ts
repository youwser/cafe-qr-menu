/**
 * "Start shift" helpers: a short chime for new paid orders (Web Audio, generated, no
 * audio file) and a Screen Wake Lock so the iPad does not sleep. Browsers only allow
 * audio after a user gesture, which is why the owner taps "Start shift" once.
 */
type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

/**
 * Orders that arrive together (a lunch rush) share one chime: it plays at most once in
 * this many ms. The count on the New tab says how many came; the sound only says "look".
 */
export const CHIME_GAP_MS = 4_000;
let lastChimeAt = -Infinity;

/** Test hook: forget the audio context and the last chime. */
export function resetChimeForTests(): void {
  ctx = null;
  lastChimeAt = -Infinity;
}

function audioCtor(): AudioCtor | null {
  const w = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Must be called from a tap handler. Returns true if sound is ready. */
export async function unlockAudio(): Promise<boolean> {
  const Ctor = audioCtor();
  if (!Ctor) return false;
  try {
    ctx ??= new Ctor();
    if (ctx.state !== 'running') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function audioReady(): boolean {
  return ctx?.state === 'running';
}

/** After the iPad wakes or a call ends: try to get the sound back (may need a tap). */
export async function resumeAudio(): Promise<boolean> {
  return ctx ? unlockAudio() : false;
}

/**
 * Two soft notes (E5 -> A5), at most once per CHIME_GAP_MS. `offline` is a lower, falling
 * pair, so "no internet" never sounds like a new order. Returns false if audio is not unlocked.
 */
export function chime(opts: { check?: boolean; offline?: boolean } = {}): boolean {
  if (!ctx || ctx.state !== 'running') return false;
  if (!opts.check && !opts.offline) {
    // `check` = the sound check when a shift starts: always plays, uses up no gap
    const at = Date.now();
    if (at - lastChimeAt < CHIME_GAP_MS) return true; // part of the same burst: stay quiet
    lastChimeAt = at;
  }
  const t0 = ctx.currentTime;
  for (const [i, freq] of (opts.offline ? [440, 329.63] : [659.25, 880]).entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const start = t0 + i * 0.18;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.55);
  }
  return true;
}

export type WakeState = 'off' | 'on' | 'unsupported' | 'denied';

let sentinel: WakeLockSentinel | null = null;

/** Request (or re-request after the tab was hidden) a screen wake lock. */
export async function requestWakeLock(): Promise<WakeState> {
  const wl = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock;
  if (!wl) return 'unsupported';
  if (sentinel && !sentinel.released) return 'on';
  try {
    sentinel = await wl.request('screen');
    return 'on';
  } catch {
    return 'denied';
  }
}

export async function releaseWakeLock(): Promise<void> {
  try {
    await sentinel?.release();
  } catch {
    /* already released */
  }
  sentinel = null;
}
