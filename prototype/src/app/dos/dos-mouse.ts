/**
 * Mouse support for the text-mode screens.
 *
 * The DOS screens draw a whole grid every frame and overwrite their own `innerHTML`,
 * so per-element listeners are not an option — anything attached to a span is gone by
 * the next frame. Instead each screen declares hit regions on the buffer
 * (`term.hit(x, y, w, h, id)`), `toHTML()` stamps the id onto the spans covering that
 * rectangle, and **one** delegated listener on the host element resolves the click
 * through the browser.
 *
 * Deliberately not coordinate arithmetic: converting a mouse position to a cell needs
 * the font's advance width, and that measurement was wrong — and wrong silently — when
 * the chart was first probed. Letting the browser say which span is under the cursor
 * removes the whole class of bug.
 *
 * **The action fires on pointerup, not on click.** The screens rewrite `innerHTML` every
 * animation frame, so a human-paced press (100–200 ms) spans a redraw: the span that
 * received mousedown is gone by mouseup, and the browser either retargets the click or
 * drops it — verified: with a 200 ms hold, no click event reaches the host at all, while
 * a same-frame synthetic click works fine. So the id is captured on pointerdown (the
 * span is still intact there), and on pointerup the region under the cursor is resolved
 * through `document.elementFromPoint` — the browser's own hit test, still no coordinate
 * math — and only fired when it matches the pressed region. Release outside the region
 * cancels, which is the click semantics players expect.
 *
 * Hover is left to CSS (`[data-hit] { cursor: pointer }`) rather than tracked here.
 * Highlighting the hovered region would mean touching a span that the next frame
 * discards, so the highlight would flicker; the cursor is enough of an affordance and
 * costs nothing.
 */
export class DosMouse {
  /** id -> action, rebuilt by the screen on every frame it draws. */
  private readonly actions = new Map<string, () => void>();
  private readonly el: HTMLElement;
  /** data-hit id captured at pointerdown; null when the press started off a region. */
  private downId: string | null = null;
  private readonly onDown: (e: PointerEvent) => void;
  private readonly onUp: (e: PointerEvent) => void;
  private readonly onClick: (e: MouseEvent) => void;

  constructor(el: HTMLElement) {
    this.el = el;
    this.onDown = (e: PointerEvent) => {
      this.downId =
        e.button === 0
          ? ((e.target as HTMLElement | null)?.closest<HTMLElement>('[data-hit]')?.getAttribute(
              'data-hit',
            ) ?? null)
          : null;
    };
    this.onUp = (e: PointerEvent) => {
      const id = this.downId;
      this.downId = null;
      if (!id || e.button !== 0) return;
      // The frame may have redrawn since the press, so the pressed span is likely gone.
      // Resolve what is under the cursor now, through the browser, and require it to be
      // the same region: press-and-release on one control, nothing else.
      const under = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-hit]')
        ?.getAttribute('data-hit');
      if (under !== id) return;
      // Stop the gesture reaching anything under the screen — in the warehouse that is
      // the click-to-play overlay, which would otherwise grab pointer lock on a menu
      // click.
      e.preventDefault();
      e.stopPropagation();
      this.actions.get(id)?.();
    };
    this.onClick = (e: MouseEvent) => {
      // The action already fired on pointerup. This listener remains only so a press on
      // a hit region cannot produce a click that travels on to anything under the
      // screen (the warehouse's click-to-play overlay requests pointer lock on click).
      if ((e.target as HTMLElement | null)?.closest('[data-hit]')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('click', this.onClick);
  }

  /** Start a frame: drop last frame's actions, so a region that stopped being drawn
   *  cannot keep firing a stale handler. */
  beginFrame(): void {
    this.actions.clear();
  }

  on(id: string, fn: () => void): void {
    this.actions.set(id, fn);
  }

  /** Not `ngOnDestroy`: Angular's compiler treats a class with a lifecycle-named method
   *  as a component and fails the build with NG2007 when it has no decorator. */
  destroy(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('click', this.onClick);
  }
}
