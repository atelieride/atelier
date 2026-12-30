// A picture drawn small: light enough to stay with a message until that is in the conversation.
import { MAX_THUMB } from '@shared/chat/pending';

/** Its longest side; less, where it would weigh too much. */
const SIDES = [400, 200, 100];

/** What an image shows it by. */
export const asData = (file: Blob): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result as string);
  r.onerror = () => no(r.error);
  r.readAsDataURL(file);
});

/** Null: it can't be drawn. */
export async function small(file: Blob): Promise<string | null> {
  try {
    const { width, height } = await createImageBitmap(file);
    for (const side of SIDES) {
      const by = Math.min(1, side / Math.max(width, height)), [w, h] = [width, height].map((n) => Math.max(1, Math.round(n * by))) as [number, number];
      // It is made small as it is read, away from the page's own work: drawn whole first, a large one would hold that up.
      const its = await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }), canvas = new OffscreenCanvas(w, h);
      canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(its);
      const data = await asData(await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 }));
      if (data.length <= MAX_THUMB) return data;
    }
  } catch { /* it isn't one, or it is broken */ }
  return null;
}
