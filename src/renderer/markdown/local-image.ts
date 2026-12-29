// An image of the project, read through main and shown as a data URL.
import { useEffect, useState } from 'react';
import { imageCache } from './image-cache';

export type LocalImage = { kind: 'loading' } | { kind: 'ok'; src: string } | { kind: 'missing' | 'unreadable' };

/** `path`: absolute, null for none. `nonce`: bumped when it is to be read again. */
export function useLocalImage(path: string | null, nonce = 0): LocalImage {
  // A cached image shows at once and is read again quietly (it may have changed on disk): no flicker, no jump.
  const [img, setImg] = useState<LocalImage>(() => { const hit = path ? imageCache.get(path) : undefined; return hit ? { kind: 'ok', src: hit } : { kind: 'loading' }; });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    const hit = imageCache.get(path);
    setImg(hit ? { kind: 'ok', src: hit } : { kind: 'loading' });
    void read(path).catch((): LocalImage => ({ kind: 'unreadable' })).then((r) => {
      if (r.kind === 'ok') imageCache.set(path, r.src);
      if (alive) setImg((cur) => (cur.kind === 'ok' && r.kind === 'ok' && cur.src === r.src ? cur : r));
    });
    return () => { alive = false; };
  }, [path, nonce]);
  return img;
}

async function read(path: string): Promise<LocalImage> {
  // SVG is text for the file API; as an <img> data URL it can't run scripts.
  if (/\.svg$/i.test(path)) {
    const c = await window.atelier.files.read(path);
    return c.kind === 'text' ? { kind: 'ok', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.text)}` } : { kind: c.kind === 'missing' ? 'missing' : 'unreadable' };
  }
  const c = await window.atelier.files.readImage(path);
  return c.kind === 'image' ? { kind: 'ok', src: `data:${c.mime};base64,${c.data}` } : { kind: c.kind === 'missing' ? 'missing' : 'unreadable' };
}
