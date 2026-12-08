/**
 * "Start shift" helpers: a short chime for new paid orders (Web Audio, generated, no
 * audio file) and a Screen Wake Lock so the iPad does not sleep. Browsers only allow
 * audio after a user gesture, which is why the owner taps "Start shift" once.
 */
type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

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

/** Two soft notes (E5 -> A5). Returns false if audio is not unlocked. */
export function chime(): boolean {
  if (!ctx || ctx.state !== 'running') return false;
  const t0 = ctx.currentTime;
  for (const [i, freq] of [659.25, 880].entries()) {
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
