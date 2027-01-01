/**
 * Make a phone photo small enough for the menu before it is sent: at most 800 px, JPEG,
 * under the bucket's 400 KB. Drawing it again also drops what the camera wrote into the
 * file (where and when it was taken).
 */
export const MAX_SIDE = 800;
export const MAX_BYTES = 400 * 1024;

/** The size to draw: never larger than the original. */
export function fitInside(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** As a data: address: the page's security policy allows those, not blob: ones. */
export function toDataUrl(file: Blob): Promise<string> {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => bad(new Error('unreadable'));
    r.readAsDataURL(file);
  });
}

async function load(file: Blob): Promise<HTMLImageElement> {
  const src = await toDataUrl(file);
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error('not a picture'));
    img.src = src;
  });
}

/** Throws when the file is not a picture this browser can read. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await load(file);
  const { w, h } = fitInside(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  g.fillStyle = '#fff'; // a see-through PNG would turn black
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    const out = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', q));
    if (out && out.size <= MAX_BYTES) return out;
  }
  throw new Error('too large');
}
