// What costs something to show (colors, pictures) waits until it is about to be on screen.
import { useEffect, useState, type RefObject } from 'react';

/** Whether the element has come near the view; once it has, it stays so. */
export function useNear(el: RefObject<Element | null>, margin = 600): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !el.current) return;
    const io = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); }, { root: el.current.closest('.chat-scroll'), rootMargin: `${margin}px 0px` });
    io.observe(el.current);
    return () => io.disconnect();
  }, [el, near, margin]);
  return near;
}
