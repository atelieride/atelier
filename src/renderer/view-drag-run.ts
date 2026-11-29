// A side view's drag, once pressed (view-drag.ts loads this with the first press): moved 4 px, it is dragged with
// pointer events. A chip with its icon and name follows the pointer; the store holds where it would land (the bar and
// the tab row draw the caret from it) and the container it would land in glows, rose where the arrangement refuses it.
// Nothing moves until the release. Esc, a blur, a cancelled pointer or a release outside the window leave everything
// as it was.
import type { Point } from '@shared/popout';
import { isViewId, type Dock, type ViewId } from '@shared/sidebar-views';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Icon } from './components/Icon';
import { pastThreshold } from './popout-actions';
import { drawnIn, layoutOf, VIEW_ICON, VIEW_LABEL } from './side-views';
import { useApp } from './store';
import { insideViewport } from './tab-drag';
import { dropTargetAt, refusedDrop, sameViewSpot, type DropZones, type ViewDropTarget } from './view-drop';

const views = (els: NodeListOf<HTMLElement>) =>
  [...els].flatMap((el) => { const v = el.dataset.act; return isViewId(v) ? [{ view: v, rect: el.getBoundingClientRect() }] : []; });

/** The drop zones as the page draws them now: the activity bar and its view icons, the Sidebar, the tab row, the Second sidebar. */
export function measureZones(doc: Document): DropZones {
  const bar = doc.querySelector('.activity-bar');
  const tabs = doc.querySelector('.second-sidebar .dock-tabs');
  return {
    bar: bar && { rect: bar.getBoundingClientRect(), items: views(bar.querySelectorAll<HTMLElement>('.act[data-act]')) },
    sidebar: doc.querySelector('.body > .sidebar')?.getBoundingClientRect() ?? null,
    tabs: tabs && { rect: tabs.getBoundingClientRect(), items: views(tabs.querySelectorAll<HTMLElement>('[data-act]')) },
    // The Second sidebar's body, or while it isn't on screen the strip that stands for it.
    second: doc.querySelector('.body > .second-sidebar, .body > .dock-drop-strip')?.getBoundingClientRect() ?? null
  };
}

/** The containers a target lights: the Sidebar is its activity bar and its body (whichever view's root is drawn there). */
const CONTAINERS: [string, Dock][] = [['.activity-bar', 'sidebar'], ['.body > .sidebar', 'sidebar'], ['.body > .second-sidebar', 'second'], ['.body > .dock-drop-strip', 'second']];

function mark(target: ViewDropTarget | null, refused: boolean): void {
  for (const [sel, dock] of CONTAINERS) {
    const el = document.querySelector(sel);
    el?.classList.toggle('is-drop-target', target?.dock === dock && !refused);
    el?.classList.toggle('is-drop-refused', target?.dock === dock && refused);
  }
}

interface Drag {
  view: ViewId;
  el: HTMLElement;
  /** The control's container: it holds the pointer from the drag's start, whatever happens to the control. */
  box: HTMLElement;
  id: number;
  press: Point;
  /** Shown once the drag started. */
  chip: HTMLElement | null;
  off: AbortController;
}

let drag: Drag | null = null;

/**
 * A primary-button press on view `v`'s icon or tab `el`: the start of a possible drag; under 4 px it stays a click.
 * `moved`: the pointer's last move since the press, if it moved before this ran.
 */
export function press(e: PointerEvent, v: ViewId, el: HTMLElement, moved: PointerEvent | null): void {
  if (drag) return;
  const d: Drag = drag = { view: v, el, box: el.parentElement ?? el, id: e.pointerId, press: { x: e.clientX, y: e.clientY }, chip: null, off: new AbortController() };
  const on = { capture: true, signal: d.off.signal };
  const end = () => finish(d);
  window.addEventListener('pointermove', (ev) => { if (ev.pointerId === d.id) onMove(d, ev); }, on);
  window.addEventListener('pointerup', (ev) => { if (ev.pointerId === d.id) onUp(d, ev); }, on);
  window.addEventListener('pointercancel', (ev) => { if (ev.pointerId === d.id) end(); }, on);
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !d.chip) return;
    ev.preventDefault();
    ev.stopPropagation();
    end();
  }, on);
  // The window's own blur only: a control losing the keyboard to the press (caught on the way down) is no reason.
  window.addEventListener('blur', (ev) => { if (ev.target === window) end(); }, on);
  // The container's own capture lost (the control's, handed to it at the start, bubbles up here and doesn't count).
  d.box.addEventListener('lostpointercapture', (ev) => { if (ev.target === d.box) end(); }, on);
  try { el.setPointerCapture(d.id); } catch { /* the pointer is gone: the release ends it */ }
  if (moved) onMove(d, moved);
}

/** Client point `p` when it is over the window, else null. */
const over = (p: Point): Point | null => (insideViewport(p, { width: innerWidth, height: innerHeight }) ? p : null);

function onMove(d: Drag, e: PointerEvent): void {
  const p = { x: e.clientX, y: e.clientY };
  const at = over(p);
  // The button is up over the window (a release that never came): nothing is being dragged.
  if (at && !(e.buttons & 1)) { finish(d, true); return; }
  if (!d.chip) {
    if (!pastThreshold(d.press, p)) return;
    begin(d);
  }
  track(d, at);
  const chip = d.chip!;
  // Beside the pointer, never over where it lands; flipped to its left near the window's right edge.
  const w = chip.offsetWidth + 14;
  chip.style.transform = `translate(${p.x + w > innerWidth ? p.x - w : p.x + 14}px, ${p.y + 10}px)`;
  chip.classList.toggle('is-out', !at);
}

/** A view's icon drawn off screen, for a handle that has none of its own (a lone view's head). */
function viewIcon(v: ViewId): SVGElement | null {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(createElement(Icon, { name: VIEW_ICON[v], size: 14 })));
  const svg = host.querySelector('svg');
  root.unmount();
  return svg;
}

/** Past the threshold: the container captures the pointer, the chip shows. */
function begin(d: Drag): void {
  try { d.box.setPointerCapture(d.id); } catch { /* the pointer is gone: the release ends it */ }
  document.documentElement.classList.add('is-view-dragging');
  const chip = d.chip = document.createElement('div');
  chip.className = 'view-drag-chip';
  chip.setAttribute('aria-hidden', 'true');
  const svg = d.el.matches('[data-act]') ? d.el.querySelector('svg') : viewIcon(d.view);
  if (svg) chip.append(svg.cloneNode(true));
  chip.append(VIEW_LABEL[d.view]);
  document.body.append(chip);
}

/** Where the view would land at `p` (null: outside the window): the store learns it, the containers show it. */
function track(d: Drag, p: Point | null): ViewDropTarget | null {
  const st = useApp.getState();
  const l = layoutOf(st);
  let target = p && dropTargetAt(p, measureZones(document));
  // Its own place: no target, no caret.
  if (target && sameViewSpot(l, d.view, target, (dock) => drawnIn(st, dock))) target = null;
  const refused = !!target && refusedDrop(l, d.view, target);
  const next = { view: d.view, target, refused };
  // The same target keeps its object: what draws the caret doesn't render on every move.
  if (JSON.stringify(next) !== JSON.stringify(st.viewDrag)) st.setViewDrag(next);
  mark(target, refused);
  return target;
}

/** The click a drag ends with never reaches the control under it: the next click goes nowhere, for one tick. */
function swallowClick(): void {
  const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', swallow, true);
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
}

function onUp(d: Drag, e: PointerEvent): void {
  if (d.chip) swallowClick();
  const target = d.chip && track(d, over({ x: e.clientX, y: e.clientY }));
  finish(d, true);
  // A refused target says why (dropView's toast); no target, nothing happens.
  if (target) useApp.getState().dropView(d.view, target);
}

/** The drag ends, dropped or cancelled (`released`: the button is up already): the chip, the caret and the glow go. */
function finish(d: Drag, released = false): void {
  if (drag !== d) return;
  drag = null;
  d.off.abort();
  try {
    d.box.releasePointerCapture(d.id);
    d.el.releasePointerCapture(d.id);
  } catch { /* gone */ }
  if (!d.chip) return;
  if (!released) {
    // Cancelled with the button still down (Esc, a blur): its release clicks nothing either. A new press means that
    // release never came here.
    const armed = new AbortController();
    const on = { capture: true, signal: armed.signal };
    window.addEventListener('pointerup', (ev) => { if (ev.pointerId === d.id) { armed.abort(); swallowClick(); } }, on);
    window.addEventListener('pointerdown', () => armed.abort(), on);
  }
  d.chip.remove();
  document.documentElement.classList.remove('is-view-dragging');
  mark(null, false);
  useApp.getState().setViewDrag(null);
}
