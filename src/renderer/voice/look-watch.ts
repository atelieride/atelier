/** What the blob's look depends on outside itself: the root's attributes (theme, window focus, Reduce motion) and the system's media queries. */
export interface LookSources {
  /** Calls `cb` whenever the root's theme, window, motion or inline-token attributes change; returns how to stop. */
  watchRoot(cb: () => void): () => void;
  /** The system's light/dark and reduced-motion queries. */
  media: Pick<MediaQueryList, 'addEventListener' | 'removeEventListener'>[];
}

/** The page's own sources. */
export function pageLookSources(root: HTMLElement): LookSources {
  return {
    watchRoot(cb) {
      const mo = new MutationObserver(cb);
      mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-window', 'data-motion', 'style'] });
      return () => mo.disconnect();
    },
    media: [matchMedia('(prefers-color-scheme: dark)'), matchMedia('(prefers-reduced-motion: reduce)')]
  };
}

/** Runs `refresh` on every change of the sources (the colours are read again there); returns how to stop. */
export function watchLook(src: LookSources, refresh: () => void): () => void {
  const stopRoot = src.watchRoot(refresh);
  for (const m of src.media) m.addEventListener('change', refresh);
  return () => {
    stopRoot();
    for (const m of src.media) m.removeEventListener('change', refresh);
  };
}
