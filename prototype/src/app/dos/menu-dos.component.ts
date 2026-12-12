import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewEncapsulation,
} from '@angular/core';
import { EngineService } from '../engine.service';
import { SaveMeta } from '../../engine/SaveSystem';
import { C, Term } from './term';
import { DosMouse } from './dos-mouse';

/** Bundled runtime libraries + their licenses (prototype: links stand in for the real
 *  license texts, which the proper build ships inline). Shared with the modern menu —
 *  one list, two renderings, so they cannot disagree about what is bundled. */
export const LICENSES = [
  {
    name: 'lightweight-charts',
    license: 'Apache License 2.0',
    copyright: '© TradingView Team',
    url: 'https://github.com/tradingview/lightweight-charts/blob/master/LICENSE',
  },
  {
    name: '@dimforge/rapier3d-compat',
    license: 'Apache License 2.0',
    copyright: '© Dimforge',
    url: 'https://github.com/dimforge/rapier.rs',
  },
  {
    name: 'three',
    license: 'MIT License',
    copyright: '© 2010–2026 three.js authors',
    url: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE',
  },
  {
    name: 'Angular',
    license: 'MIT License',
    copyright: '© Google',
    url: 'https://github.com/angular/angular/blob/main/LICENSE',
  },
  {
    name: 'rxjs',
    license: 'MIT License',
    copyright: '© Google',
    url: 'https://github.com/reactivex/rxjs/blob/master/LICENSE.md',
  },
  {
    name: 'tslib',
    license: '0BSD',
    copyright: '© Microsoft',
    url: 'https://github.com/tslib/tslib/blob/main/LICENSE.txt',
  },
];

/**
 * MS-DOS main menu (T13). The baseline presentation opens here, so the first screen a
 * player sees is the terminal — which is also the reason this is keyboard-only: the
 * warehouse desk ships without a mouse, and a mouse-driven menu would contradict that.
 *
 * Same contract as the desk screen: the host element *is* the 80×25 grid, and the whole
 * UI is written into it each frame rather than bound through Angular templates.
 */
@Component({
  selector: 'app-menu-dos',
  standalone: true,
  imports: [],
  template: ``,
  host: { class: 'dos-screen' },
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuDosComponent implements AfterViewInit, OnDestroy {
  private static readonly W = 80;
  private static readonly H = 25;

  private slots: (SaveMeta | null)[] = [];
  private sel = 0;
  private showLicenses = false;
  private licSel = 0;
  /** status line, DOS-style: the machine answers rather than staying silent */
  private note = '';
  private raf = 0;
  private mouse!: DosMouse;

  constructor(
    private readonly engine: EngineService,
    private readonly host: ElementRef<HTMLElement>,
  ) {}

  ngAfterViewInit(): void {
    this.mouse = new DosMouse(this.host.nativeElement);
    this.refresh();
    this.loop();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.raf);
    this.mouse.destroy();
  }

  private refresh(): void {
    this.slots = this.engine.engine.save.list();
    this.sel = Math.min(this.sel, Math.max(0, this.slots.length - 1));
  }

  private loop = (): void => {
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    const k = e.key;
    if (this.showLicenses) {
      if (k === 'Escape' || k === 'Enter' || k.toLowerCase() === 'q') {
        this.showLicenses = false;
      } else if (k === 'ArrowDown' || k === 'Tab') {
        this.licSel = (this.licSel + 1) % LICENSES.length;
      } else if (k === 'ArrowUp') {
        this.licSel = (this.licSel - 1 + LICENSES.length) % LICENSES.length;
      }
      e.preventDefault();
      return;
    }

    const n = this.slots.length;
    if (k === 'ArrowDown') this.sel = (this.sel + 1) % n;
    else if (k === 'ArrowUp') this.sel = (this.sel - 1 + n) % n;
    else if (k.toLowerCase() === 'l') this.showLicenses = true;
    else if (k.toLowerCase() === 'n') this.newGame();
    else if (k === 'Enter') this.load();
    else if (k === 'Delete' || k.toLowerCase() === 'x') this.remove();
    else return;
    e.preventDefault();
  }

  private newGame(): void {
    const res = this.engine.dispatch({ type: 'newGame', slot: this.sel + 1 });
    this.note = res.ok ? `SLOT ${this.sel + 1} READY.` : (res.message ?? 'FAILED.');
    this.refresh();
  }

  private load(): void {
    if (!this.slots[this.sel]) {
      this.note = `SLOT ${this.sel + 1} IS EMPTY — PRESS N.`;
      return;
    }
    const res = this.engine.dispatch({ type: 'loadSlot', slot: this.sel + 1 });
    this.note = res.ok ? `SLOT ${this.sel + 1} LOADED.` : (res.message ?? 'LOAD FAILED.');
    this.refresh();
  }

  private remove(): void {
    if (!this.slots[this.sel]) {
      this.note = `SLOT ${this.sel + 1} IS ALREADY EMPTY.`;
      return;
    }
    this.engine.engine.save.remove(this.sel + 1);
    this.note = `SLOT ${this.sel + 1} ERASED.`;
    this.refresh();
  }

  private draw(): void {
    const W = MenuDosComponent.W;
    const H = MenuDosComponent.H;
    const t = new Term(W, H);
    t.clear();
    // Rebuilt every frame alongside the picture: a region and its handler always
    // describe the same screen state, and nothing stale survives a frame.
    this.mouse.beginFrame();

    // Double-ruled banner — the double line is the period tell for a title screen.
    t.boxDouble(2, 2, W - 4, 5, { fg: C.yellow }, ' JARED SIMULATOR ');
    t.strCenter(0, 3, 'TWO JOBS. ONE JARED.', W, { fg: C.white });
    t.strCenter(0, 4, 'day trader  ·  gun broker', W, { fg: C.dgrey });

    t.str(4, 8, 'SAVE SLOTS', { fg: C.cyan });
    t.hline(4, 9, W - 8, '─', { fg: C.dgrey });

    this.slots.forEach((meta, i) => {
      const y = 10 + i;
      const on = i === this.sel;
      // Two regions per row, not one: clicking the row *selects* it and clicking the
      // printed hint *acts*. One region would make "load" and "new game" the same
      // gesture, and the row's own text says which key does what.
      t.hit(4, y, 46, 1, `slot-${i}`);
      this.mouse.on(`slot-${i}`, () => (this.sel = i));
      t.hit(52, y, W - 57, 1, `act-${i}`);
      this.mouse.on(`act-${i}`, () => {
        this.sel = i;
        if (meta) this.load();
        else this.newGame();
      });
      const st = on ? { fg: C.black, bg: C.yellow } : { fg: C.grey, bg: C.black };
      // Full-width rows so the selection reads as inverse video across the screen, the
      // way a text-mode list cursor does — not a highlight box floating in whitespace.
      t.fill(4, y, W - 8, 1, ' ', st);
      const label = meta
        ? ` ${i + 1}  $${meta.netWorth.toFixed(2)} net` +
          `  ${Math.round(meta.elapsedMs / 60000)} min played`
        : ` ${i + 1}  -- empty --`;
      t.strFit(5, y, label, 46, st);
      const hint = meta ? '[ENTER] LOAD   [X] ERASE' : '[N] NEW GAME';
      t.strRight(0, y, hint, W - 5, st);
    });

    t.hline(4, 15, W - 8, '─', { fg: C.dgrey });
    t.str(4, 16, 'UP/DN SELECT   ENTER LOAD   N NEW GAME   X ERASE   ', {
      fg: C.dgrey,
    });
    // The key legend doubles as the mouse legend: click the word, get the action.
    t.str(47, 16, 'L LICENSES', { fg: C.cyan });
    t.hit(47, 16, 11, 1, 'licenses');
    this.mouse.on('licenses', () => (this.showLicenses = true));

    // The machine answers. A silent menu is indistinguishable from a broken one.
    if (this.note) t.strFit(4, 18, `> ${this.note}`, W - 8, { fg: C.lgreen });

    t.strRight(0, 21, 'v2.1  ', W, { fg: C.dgrey });

    if (this.showLicenses) this.drawLicenses(t);

    this.host.nativeElement.innerHTML = t.toHTML();
  }

  private drawLicenses(t: Term): void {
    const W = MenuDosComponent.W;
    t.fill(6, 3, W - 12, 19, ' ', { fg: C.grey, bg: C.black });
    t.box(6, 3, W - 12, 19, { fg: C.cyan }, ' THIRD-PARTY LICENSES ');
    t.strFit(8, 4, 'Bundled libraries. URLs are printed, not linked —', W - 16, { fg: C.dgrey });
    t.strFit(8, 5, 'there is no pointer device in this mode.', W - 16, { fg: C.dgrey });
    LICENSES.forEach((l, i) => {
      const y = 7 + i * 2;
      const on = i === this.licSel;
      const st = on ? { fg: C.black, bg: C.cyan } : { fg: C.white, bg: C.black };
      t.strFit(8, y, l.name, W - 16, st);
      t.strRight(0, y, l.license, W - 8, st);
      t.hit(8, y, W - 16, 2, `lic-${i}`);
      this.mouse.on(`lic-${i}`, () => (this.licSel = i));
      t.strFit(10, y + 1, l.copyright, W - 20, { fg: C.dgrey });
    });
    t.strCenter(0, 20, 'ESC CLOSE', W - 12, { fg: C.yellow });
  }
}
