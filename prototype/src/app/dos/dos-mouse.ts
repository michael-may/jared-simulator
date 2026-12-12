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
 * Hover is left to CSS (`[data-hit] { cursor: pointer }`) rather than tracked here.
 * Highlighting the hovered region would mean touching a span that the next frame
 * discards, so the highlight would flicker; the cursor is enough of an affordance and
 * costs nothing.
 */
export class DosMouse {
  /** id -> action, rebuilt by the screen on every frame it draws. */
  private readonly actions = new Map<string, () => void>();
  private readonly el: HTMLElement;
  private readonly onClick: (e: MouseEvent) => void;

  constructor(el: HTMLElement) {
    this.el = el;
    this.onClick = (e: MouseEvent) => {
      const span = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-hit]');
      const id = span?.getAttribute('data-hit');
      if (!id) return;
      // Stop the click reaching anything under the screen — in the warehouse that is
      // the canvas, which would otherwise grab pointer lock on a menu click.
      e.preventDefault();
      e.stopPropagation();
      this.actions.get(id)?.();
    };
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
    this.el.removeEventListener('click', this.onClick);
  }
}
