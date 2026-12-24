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
import { drawLogo } from './logo';
import { GAME_VERSION } from './version';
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
  /** Which slot is being asked about, or null when nothing is being asked.
   *
   *  T17: erasing is the only irreversible key on this screen, so it opens a confirm
   *  instead of firing. It has to *hold the selection* — the note says the confirm
   *  cancels leaving the selection alone, and that is only true if canceling changes
   *  nothing. */
  private confirmErase: number | null = null;
  /**
   * The name gag (see `askName()`): the slot waiting on it, and how many letters of
   * `GAG_NAME` are showing. Null = the card is not up.
   */
  private nameSlot: number | null = null;
  private nameTyped = 0;
  /** Every keypress types the next letter of this, whatever the key was. */
  private static readonly GAG_NAME = 'JARED';
  private raf = 0;
  /** Same guard as the desk's `lastHtml`: 92% of frames here are byte-identical too, and the CRT
   *  blur is repainted for every one of them unless the write is skipped. */
  private lastHtml: string | null = null;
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

    // The confirm owns every key while it is up. Not a guard inside each branch: an
    // early return here is the whole of the rule, so no new key can accidentally reach
    // the list underneath it without also having to pass through the modal.
    if (this.nameSlot !== null) {
      this.nameKey(k);
      e.preventDefault();
      return;
    }

    if (this.confirmErase !== null) {
      // Only the two answers the card prints may act. The first version of this also took
      // ENTER and DELETE for "yes", which put an *unadvertised* yes on the one irreversible
      // key on the screen — worse than the unconfirmed door it replaced, because the card
      // says [Y]/[N] and a player who pressed ENTER was answering something else entirely.
      if (k === 'y' || k === 'Y') this.eraseConfirmed();
      else if (k === 'n' || k === 'N' || k === 'Escape') this.cancelErase();
      // A blocked keypress still answers, or it reads as a dead keyboard.
      else this.note = 'ANSWER Y OR N.';
      e.preventDefault();
      return;
    }

    const n = this.slots.length;
    if (k === 'ArrowDown') this.sel = (this.sel + 1) % n;
    else if (k === 'ArrowUp') this.sel = (this.sel - 1 + n) % n;
    else if (k.toLowerCase() === 'l') this.showLicenses = true;
    // ONE verb to start something, and it means whatever the slot is (T17). `Enter` on an
    // empty slot creates, on a full one it loads. `N` is gone rather than left as a second
    // key for the same thing: an unused binding that looks live is a lie in the legend.
    else if (k === 'Enter') this.start();
    // X and Delete are the same verb and go to the same place. Delete used to be a
    // second, unconfirmed door to the one irreversible key on the screen.
    else if (k === 'Delete' || k.toLowerCase() === 'x') this.askErase();
    else return;
    e.preventDefault();
  }

  /** The one verb: create what isn't there, load what is. */
  private start(): void {
    if (this.slots[this.sel]) this.load();
    else this.askName();
  }

  /**
   * The name-entry gag that stands in front of every new game. The field accepts anything
   * and writes the same five letters: the machine does not take an identity, it dictates one.
   * It is a gate, not a feature — the name is never stored and never read again, so there is
   * nothing here to keep in sync with the engine.
   */
  private askName(): void {
    this.nameSlot = this.sel;
    this.nameTyped = 0;
    this.note = '';
    this.refresh();
  }

  /** One keypress against the name card. The card owns every key while it is up. */
  private nameKey(k: string): void {
    const full = MenuDosComponent.GAG_NAME.length;
    if (k === 'Escape') {
      // A gag you cannot leave is a trap, and the erase card beside it has already taught
      // this screen that Escape means "never mind".
      this.nameSlot = null;
      this.note = 'NEVER MIND.';
      this.refresh();
      return;
    }
    if (k === 'Backspace') {
      if (this.nameTyped > 0) this.nameTyped--;
      this.refresh();
      return;
    }
    if (k === 'Enter') {
      if (this.nameTyped < full) {
        this.note = 'ENTER YOUR NAME.';
        this.refresh();
        return;
      }
      this.nameSlot = null;
      this.newGame(); // the name itself goes nowhere, by design
      return;
    }
    // Everything else — letters, digits, punctuation, Tab — types the next letter of the
    // same name. Once it is full there is nothing left to type, so the key is swallowed.
    if (this.nameTyped < full) this.nameTyped++;
    this.refresh();
  }

  private newGame(): void {
    const res = this.engine.dispatch({ type: 'newGame', slot: this.sel + 1 });
    this.note = res.ok ? `SLOT ${this.sel + 1} READY.` : (res.message ?? 'FAILED.');
    this.refresh();
  }

  private load(): void {
    if (!this.slots[this.sel]) {
      // Unreachable through `start()`, which only loads a filled slot. Kept because
      // `load()` is also the mouse row's action and should not create by accident.
      this.note = `SLOT ${this.sel + 1} IS EMPTY.`;
      return;
    }
    const res = this.engine.dispatch({ type: 'loadSlot', slot: this.sel + 1 });
    this.note = res.ok ? `SLOT ${this.sel + 1} LOADED.` : (res.message ?? 'LOAD FAILED.');
    this.refresh();
  }

  private askErase(): void {
    if (!this.slots[this.sel]) {
      this.note = `SLOT ${this.sel + 1} IS ALREADY EMPTY.`;
      return;
    }
    this.confirmErase = this.sel;
    this.note = '';
  }

  private cancelErase(): void {
    this.confirmErase = null;
    this.note = 'ERASE CANCELLED.';
  }

  private eraseConfirmed(): void {
    const slot = this.confirmErase ?? this.sel;
    this.confirmErase = null;
    this.engine.engine.save.remove(slot + 1);
    this.note = `SLOT ${slot + 1} ERASED.`;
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

    // The splash logo, two storeys smaller (2026-12-30). It replaces the double-ruled yellow
    // banner and the tagline it carried — the mark IS the title now, so "JARED SIMULATOR" as a
    // boxed caption under a picture of the word would be saying it twice. See `dos/logo.ts` for
    // why the letters live in their own module rather than here.
    drawLogo(t, 2, W);

    t.str(4, 8, 'SAVE SLOTS', { fg: C.cyan });
    t.hline(4, 9, W - 8, '─', { fg: C.dgrey });

    this.slots.forEach((meta, i) => {
      const y = 10 + i;
      const on = i === this.sel;
      // Clicking a slot **acts** on it, exactly as ENTER does — clicking a filled slot opens
      // it, clicking an empty one raises the name card. The row used to only *select*, which
      // meant the obvious gesture (click the thing you want) did half of what the keyboard's
      // did and the player had to find the small printed hint to finish. Acting is safe to
      // put on a single click: loading is non-destructive, and an empty slot opens a card
      // that Escape leaves.
      //
      // Both regions do the same thing now, so they both go through `start()` rather than
      // each re-deriving "load or new game" — one verb, one place. `start()` reads `this.sel`,
      // so the click has to set it first.
      const click = (): void => {
        this.sel = i;
        this.start();
      };
      t.hit(4, y, 46, 1, `slot-${i}`);
      this.mouse.on(`slot-${i}`, click);
      t.hit(52, y, W - 57, 1, `act-${i}`);
      this.mouse.on(`act-${i}`, click);
      const st = on ? { fg: C.black, bg: C.yellow } : { fg: C.grey, bg: C.black };
      // Full-width rows so the selection reads as inverse video across the screen, the
      // way a text-mode list cursor does — not a highlight box floating in whitespace.
      t.fill(4, y, W - 8, 1, ' ', st);
      const label = meta
        ? ` ${i + 1}  LV ${meta.level}  ${this.money(meta.netWorth)} net` +
          `  ${Math.round(meta.elapsedMs / 60000)} min played`
        : ` ${i + 1}  -- empty --`;
      t.strFit(5, y, label, 46, st);
      // The hint names what ENTER will do *to this row*, which is the whole point of
      // collapsing the two verbs into one (T17).
      const hint = meta ? '[ENTER] LOAD   [X] ERASE' : '[ENTER] NEW GAME';
      t.strRight(0, y, hint, W - 5, st);
    });

    // One row below the sixth slot row (y = 10 + 5 = 15): the separator used to sit
    // *on* slot 6, eating it — SLOT_COUNT = 6 and the rows start at y = 10.
    t.hline(4, 16, W - 8, '─', { fg: C.dgrey });
    t.str(4, 17, 'UP/DN SELECT   ENTER START/LOAD   X ERASE   ', { fg: C.dgrey });
    // The key legend doubles as the mouse legend: click the word, get the action.
    t.str(47, 17, 'L LICENSES', { fg: C.cyan });
    t.hit(47, 17, 11, 1, 'licenses');
    this.mouse.on('licenses', () => (this.showLicenses = true));

    // The machine answers. A silent menu is indistinguishable from a broken one.
    if (this.note) t.strFit(4, 19, `> ${this.note}`, W - 8, { fg: C.lgreen });

    t.strRight(0, 21, `v${GAME_VERSION}  `, W, { fg: C.dgrey });

    // The confirm covers the list it is asking about. It is drawn after everything else
    // on the screen and registers its own hit region last, so it claims the keys and the
    // clicks — the same rule the intro note follows.
    if (this.confirmErase !== null) this.drawConfirm(t);
    if (this.nameSlot !== null) this.drawName(t);

    if (this.showLicenses) this.drawLicenses(t);

    const html = t.toHTML();
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    this.host.nativeElement.innerHTML = html;
  }

  /** The erase confirm: grey card over the list it is asking about, black text.
   *
   *  Grey-on-black is the inverse of the rest of the terminal, which is the cheapest way
   *  to say "on top of something" in a mode with no compositing. It covers the slot rows,
   *  so it claims the click region too — otherwise a pointer would erase what it cannot see.
   */
  private drawConfirm(t: Term): void {
    // A local, because the field is mutable and the compiler cannot carry a narrowing
    // across the whole method body.
    const which = this.confirmErase;
    if (which === null) return;
    const W = MenuDosComponent.W;
    const cardW = 46;
    const cardH = 7;
    const x = Math.floor((W - cardW) / 2);
    const y = 9;
    t.fill(x, y, cardW, cardH, ' ', { fg: C.black, bg: C.grey });
    t.box(x, y, cardW, cardH, { fg: C.black, bg: C.white }, ' ERASE SAVE ');
    t.hit(x, y, cardW, cardH, 'confirm-card');
    this.mouse.on('confirm-card', () => this.cancelErase());

    // The slot number and what it holds, so the question is answerable without first
    // reading the row the card is covering.
    const meta = this.slots[which];
    const line1 = `ERASE SLOT ${which + 1}?`;
    const line2 = meta
      ? `LV ${meta.level} · ${this.money(meta.netWorth)} · ${Math.round(
          meta.elapsedMs / 60000,
        )} min played`
      : '(empty)';
    // strCenter, not strFit: a centred line is the question, and truncating the middle of
    // it would be worse than it not fitting.
    t.strCenter(x, y + 2, line1, cardW, { fg: C.black, bg: C.grey });
    t.strCenter(x, y + 3, line2, cardW, { fg: C.dgrey, bg: C.grey });
    t.strCenter(x, y + 5, '[Y] ERASE   [N] CANCEL', cardW, { fg: C.black, bg: C.white });
  }

  /**
   * The name card: the same grey-on-black geometry as the erase confirm, because on a screen
   * with no compositing that inversion is the only way to say "on top of something". It covers
   * the slot rows and registers its hit region last, so it claims the clicks too — otherwise a
   * pointer would start a game it cannot see the card for.
   */
  private drawName(t: Term): void {
    const W = MenuDosComponent.W;
    const cardW = 46;
    const cardH = 7;
    const x = Math.floor((W - cardW) / 2);
    const y = 9;
    t.fill(x, y, cardW, cardH, ' ', { fg: C.black, bg: C.grey });
    t.box(x, y, cardW, cardH, { fg: C.black, bg: C.white }, ' NEW PLAYER ');
    t.hit(x, y, cardW, cardH, 'name-card');
    // A click on the card is a keypress, and a keypress types a letter. Swallowing it would
    // make the mouse a dead keyboard, which is the one thing this screen refuses to be.
    this.mouse.on('name-card', () => this.nameKey('x'));

    t.strCenter(x, y + 2, 'WHO ARE YOU?', cardW, { fg: C.black, bg: C.grey });
    const typed = MenuDosComponent.GAG_NAME.slice(0, this.nameTyped);
    const caret = this.nameTyped < MenuDosComponent.GAG_NAME.length ? '_' : ' ';
    // White-on-grey rather than a brighter field colour: the card is grey, so the one thing
    // that must read as "the answer goes here" is the only line with white behind it.
    t.strCenter(x, y + 3, `NAME: ${typed}${caret}`, cardW, { fg: C.black, bg: C.white });
    t.strCenter(
      x,
      y + 5,
      this.nameTyped < MenuDosComponent.GAG_NAME.length
        ? 'TYPE YOUR NAME'
        : '[ENTER] START   [ESC] NEVER MIND',
      cardW,
      { fg: C.black, bg: C.white },
    );
  }

  /** The money pipe's convention in character-grid form — sign outside the dollar,
   *  grouped — so the two menus never disagree ($-2,000.00 vs -$2,000.00). */
  private money(v: number): string {
    const sign = v < 0 ? '-' : '';
    return `${sign}$${Math.abs(v).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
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
