/**
 * First-visit tips ("Tap a drink to choose…"): shown once per phone, remembered in
 * localStorage. If storage is unavailable (private mode, blocked) the tip simply shows;
 * it is a one-line hint, so showing it again is harmless.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const PREFIX = 'kopi-hint-seen:';

function browserStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** True the first time a hint is asked for on this phone; marks it as seen. */
export function firstVisit(key: string, storage: Store | null = browserStorage()): boolean {
  if (!storage) return true;
  try {
    if (storage.getItem(PREFIX + key)) return false;
  } catch {
    return true;
  }
  try {
    storage.setItem(PREFIX + key, '1');
  } catch {
    /* could not remember: show it anyway */
  }
  return true;
}
