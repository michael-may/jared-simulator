import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  Output,
  ViewEncapsulation,
  output,
} from '@angular/core';
import { EngineService } from '../engine.service';
import { modalDef, ModalDef } from '../../engine/modal-content';
import { AccountId, AccountName, EmailItem, GameState } from '../../engine/types';
import { EmailAction, EmailSegment, parseEmailBody } from '../../engine/Rules';
import { emailText } from '../../engine/mail-content';
import { DosMouse } from './dos-mouse';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from '../../engine/Env';
import { C, Style, Term } from './term';
import {
  AFTER_HOURS_MAX_NOTIONAL,
  MULT_STEPS,
  multLevel,
} from '../../engine/GameEngine';
import { levelFor, levelOf } from '../../engine/ladder';
import { isPnl } from '../ledger';
import {
  APP_KEYS,
  HELP_KEY,
  HELP_TOPICS,
  helpSections,
  switchRows,
  topicTitle,
  type DosAppId,
  type HelpFlags,
  type DosScreen,
} from './dos-help';

/** Length of the CRT power-off collapse, in ms. Keep in sync with `crt-off` in app.scss. */
const CRT_OFF_MS = 620;

/**
 * The DOS machine runs *applications*, not tabs. `app.ts` hides the modern top bar in
 * this view, so switching apps has to live inside the screen or the player is locked
 * out of mail and finances entirely — F1/F2/F3 do that, the way a text-mode suite did.
 */
/**
 * The key map and the help text live in dos-help.ts, not here — the menu bar, the
 * footer hints and the help screen are three renderers of one table, and a help
 * screen written against a second copy is how a locked tab gets advertised.
 */
type DosApp = DosScreen;

/**
 * One colour per TIER, coldest first: grey -> light blue -> yellow -> red. A status row draws
 * TWO of them: entry `n` is the track (the tier you are ON) and entry `n+1` is the fill (the
 * tier you are climbing toward). So 1x is a grey bar filling blue, 2x is blue filling yellow,
 * 3x is yellow filling red.
 *
 * Clamped at the top rung, not wrapped: there is nothing above 4x, so the last tier fills with
 * its own colour and the row stays red end to end. A wrap would paint grey into a red track
 * and read as a fifth tier that does not exist.
 *
 * The array is meant to track MULT_LEVELS, so a ladder change and a colour change are one edit.
 * Two earlier forms of this were wrong in the same way: a five-colour ramp banded across the
 * BAR by cell position (a half-full bar came out grey-then-blue-then-yellow, reading as three
 * meters), and then one uniform colour per row (which threw away the "next" half).
 */
const TIER_RAMP = [C.grey, C.lblue, C.yellow, C.lred];

/**
 * The temporary cell — earned progress that has not banked and is draining. '░' (LIGHT SHADE)
 * reads as an empty compartment of a gauge; '·' read as punctuation floating beside the bar
 * once the brackets went away. Screenshotted rather than assumed — the terminal font is not
 * guaranteed to carry a shade glyph.
 *
 * Named for what it IS, not for where it sits: these used to be the unearned cells at the right
 * of a growing bar, and are now the earned cells of a bar that starts full.
 */
const MULT_SPENT = '░';

/**
 * One row of the STATUS box. A bar is a label, a fill fraction and the level to print beside
 * it — deliberately not a `GameState` field, because the box shows several unrelated stats and
 * each one's fill means something different. `level` is pre-rendered text rather than a number
 * so a bar whose level has no unit can still fill the same 2-column field.
 */
interface StatusRow {
  label: string;
  level: string;
  frac: number;
  /**
   * Which colour this row's fill is: an index into TIER_RAMP. For MUL that is the level, so
   * the colour says which tier you are AT. Omitted for a bar with no tiers, which draws in a
   * single neutral colour rather than borrowing a tier it does not have.
   */
  tone?: number;
}

/**
 * What the three persistent bottom rows say (T27). One job per row, and nothing else:
 *   22 — identity + state (accent), accounts right-aligned. **Never keys.**
 *   23 — keys left, ambient system flags right-aligned.
 *   24 — the message line.
 *
 * `keys` is a list rather than a string on purpose. T24 established that a footer must never
 * advertise a key the engine will refuse (the picker replaces the desk's, a closed market drops
 * B and S, locked after-hours drops B). Modelling hints as a filtered list makes that rule
 * structural — each app lists what is live — instead of a convention every new branch has to
 * remember to honour.
 */
interface BarModel {
  /** App identity, e.g. `' DESK  ORDER '` — padded so the label reads as a chip. */
  label: string;
  /** Contextual noun-phrase about the screen, never a key. Empty is allowed. */
  state: string;
  /** Live `KEY VERB` pairs, in descending order of importance. */
  keys: string[];
  /** Ambient system state (`· MARKET CLOSED`), right-aligned so it cannot crowd the keys. */
  flags?: string[];
  /** Row 22 right end. DESK only — the inbox does not need a balance to read it. */
  accounts?: string;
  /** Row 24 background; undefined leaves it transparent. HELP paints it black. */
  msgBarBg?: number;
  /**
   * A live broker warning, drawn at the right end of row 23 in red. Red rather than a flag
   * because it is the one ambient state that costs money every second it is ignored, and
   * because a dim `·`-prefixed line is the same colour as `· MARKET CLOSED`.
   */
  alert?: string;
}

/**
 * MS-DOS text-mode approximation of the trading interface (T13).
 *
 * This is an *alternate* view, not a replacement — `app.html` swaps between it and
 * the real Three.js/DOM desk. Everything here renders into an 80×25 character grid
 * (see `term.ts`), which is the actual constraint that makes it read as DOS: no
 * sub-cell positioning, 16 colours, block characters for graphics.
 *
 * Two deliberate compromises worth knowing about:
 *  - **Chart.** A text grid can't draw candle bodies convincingly, so the chart is a
 *    block-ramp sparkline of closes with the OHLC readout moved to a line of text.
 *    This is a real design difference, not just a style choice.
 *  - **Price history.** Candles live in `TradingComponent`, not the engine, so this
 *    view keeps its own close-price series seeded the same way. Switching views
 *    therefore resets the visible history. Prototype-acceptable; if both views ever
 *    need to be live, the series belongs in a shared service or the engine.
 */
/**
 * Money, sign OUTSIDE the dollar: `$-2,000.00` reads as a typo, `-$2,000.00` reads as
 * money owed. Savings starts negative (the back rent), so this is not an edge case.
 *
 * At module scope rather than inside a draw method because two panels render money and
 * a second copy would be free to drift from the first (ARCHITECTURE.md §4.4).
 */
function money(n: number): string {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

@Component({
  selector: 'app-trading-dos',
  standalone: true,
  imports: [],
  // Empty template on purpose: the host element *is* the screen. The whole UI is one
  // blob of run-length-encoded spans written straight into it (see Term.toHTML).
  template: ``,
  // CRT chrome lives in the global dos-crt.scss so every text-mode screen shares it.
  host: { class: 'dos-screen' },
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TradingDosComponent implements AfterViewInit, OnDestroy {
  /** 80×25 is IBM PC mode 3 — the classic "full colour text" resolution. */
  private static readonly W = 80;
  private static readonly H = 25;
  /**
   * Row 22's state column (T27). Fixed rather than derived from the label so every screen
   * lines up with every other screen, and wide enough for the longest label (` DESK  ORDER `,
   * 13 cols) plus a gap — at col 11 that label ran straight into the order quote.
   */
  private static readonly BAR_STATE_COL = 15;

  /** close-price history per symbol, newest last (see the note above) */
  private readonly closes = new Map<string, number[]>();
  private readonly lastSeen = new Map<string, number>();

  /**
   * Mail is the entry app, not the desk. The game opens with an unread letter from
   * Uncle Ray whose link action is the whole onboarding arc — a player who lands on
   * an empty desk has to go hunting for the one thing that moves the game forward.
   */
  private app: DosApp = 'mail';

  /**
   * Where help was opened from, so ESC returns to it rather than dumping the player
   * in the inbox. Help is an overlay over a screen, not a destination you arrive at.
   */
  private helpFrom: DosAppId = 'mail';

  /**
   * Which app is currently carrying an onboarding note, null when none is. Distinct from
   * help: help is a screen the player asks for and can leave, while a note is something
   * the game pushes at you once, over a screen you were already taken to.
   *
   * Holds a **modal key** (`modals.json`), not an app name. It used to be `'finance' | 'desk'`
   * and the note's prose lived in a drawing function per app; every note is content now, so
   * this is the id of the card to draw and the view supplies only the chrome.
   */
  private introFor: string | null = null;
  /** Latch for the "you just traded, here is where money lives" note. Never re-arms. */
  private tradeNoteSeen = false;
  /** Positions the last time the note latch looked, so "first trade" is a transition. */
  private hadPosition = false;
  /** Guards the clock-in animation: a second keypress must not re-enter it. */
  private leaving = false;
  private unsubBus: (() => void) | null = null;

  /**
   * Has the seed been claimed, as *this component* last saw it. `null` means "not yet
   * sampled": the first frame adopts whatever the state says and acts on nothing, so a
   * save loaded already-claimed does not replay the note at a player who has seen it.
   */
  private claimSeen: boolean | null = null;

  /**
   * Has the first-regular-close note been pushed, as *this component* last saw it —
   * same adopt-first-frame contract as `claimSeen`, so a save loaded past the close
   * does not replay the note.
   */
  private closeNoteSeen: boolean | null = null;

  /** Finance: which transfer route is selected, and the amount to send. */
  private xferSel = 0;
  private xferAmount = 100;

  private readonly sel = { desk: 0 };
  /**
   * The asset picker: `null` when it is shut, otherwise the desk row being filled and the
   * picker's own cursor. It replaced the MARKET list in the left panel (T18) — you slot
   * from the desk, so browsing happens from the slot you are filling rather than from a
   * catalog parked under it.
   */
  private picker: { slot: number; sel: number } | null = null;
  private qty = 10;
  private message = 'READY.';

  // mail client state
  private mailSel = 0;
  // Which letter is open is `state.openEmailId`, not a field here. It used to be local,
  // and a reload (or a warehouse round-trip) tore the view down before `closeEmail` could
  // be dispatched — stranding the intro on Larry's letter, since Uncle Ray's rule is
  // `once: true` and waits on that close. Engine state comes back with the save.
  private mailScroll = 0;
  private actionSel = 0;

  private raf = 0;
  private mouse!: DosMouse;

  /**
   * Leaving the DOS view. The component owns Escape rather than `app.ts` doing it with
   * a global listener: Escape has to mean "back" inside mail (message -> inbox -> desk)
   * and only "exit" from the desk app, which a window-level listener cannot tell apart.
   */
  readonly exitView = output<void>();
  /**
   * Emitted when the power-off collapse starts. The bright scanline that sells the gesture
   * cannot live inside the collapsing element — the parent's scaleY would crush it along
   * with everything else — so the shell draws it over the top for the length of the
   * animation. See `crt-flash` in app.scss.
   */
  readonly crtOff = output<void>();

  // Constructor ElementRef is the host element, which is exactly what we want here:
  // <app-trading-dos> is styled as the CRT screen and receives the grid directly.
  constructor(
    private readonly engine: EngineService,
    private readonly host: ElementRef<HTMLElement>,
  ) {}

  ngAfterViewInit(): void {
    this.mouse = new DosMouse(this.host.nativeElement);
    this.seedHistory();
    this.unsubBus = this.engine.engine.bus.on((e) => {
      if (e.type !== 'toast' || e.tag) return;
      // The terminal's own status line carries engine news. There is no floating notice in
      // this view at all: row 24 is where a text-mode program reports what it just did, and
      // a box drawn over the screen is a different program's idea of the same job.
      //
      // Tagged messages are skipped because a screen already says them somewhere better —
      // `margin` is the broker notice in the POSITIONS panel and the red call on the bar,
      // `close` is the end-of-day note. A tag means "handled in context", and printing it
      // on the status line too would truncate it anyway.
      this.message = e.message;
    });
    this.loop();
  }

  @HostListener('window:keydown', ['$event'])
  handleKey(e: KeyboardEvent): void {
    this.onKey(e);
  }

  ngOnDestroy(): void {
    this.mouse.destroy();
    this.unsubBus?.();
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  // ---- price history ----

  private seedHistory(): void {
    for (const a of this.engine.state.assets) {
      const bars: number[] = [];
      let p = a.price * (0.9 + Math.random() * 0.2);
      for (let i = 0; i < 40; i++) {
        p = Math.max(0.01, p * (1 + (Math.random() - 0.5) * a.volatility));
        bars.push(p);
      }
      bars.push(a.price);
      this.closes.set(a.symbol, bars);
      this.lastSeen.set(a.symbol, a.price);
    }
  }

  private syncCloses(s: GameState): void {
    this.syncClaim(s);
    this.syncTradeNote(s);
    this.syncCloseNote(s);
    for (const a of s.assets) {
      if (this.lastSeen.get(a.symbol) === a.price) continue;
      const bars = this.closes.get(a.symbol);
      if (!bars) continue;
      bars.push(a.price);
      if (bars.length > 240) bars.shift();
      this.lastSeen.set(a.symbol, a.price);
    }
  }

  /**
   * The claim is the moment the terminal opens, so it is also the moment to stop making
   * the player hunt for what to do next: take them to the DESK and say what they now have.
   *
   * It used to take them to FINANCE, which taught the accounts before the player had
   * anything to move — the seed money arrives and the first thing they can actually DO is
   * trade. Finance is introduced after a trade instead (see syncTradeNote), when the
   * accounts are a place they might want to go rather than a wall of labels.
   *
   * Detected as a *transition* rather than by watching for the `claimSeed` command, so
   * any future route to the same money lands the player here too.
   */
  private syncClaim(_s: GameState): void {
    const claimed = this.engine.engine.seedClaimed;
    if (this.claimSeen === null) {
      this.claimSeen = claimed;
      return;
    }
    if (!claimed || this.claimSeen) return;
    this.claimSeen = true;
    this.setApp('desk');
    this.introFor = 'desk-seed';
  }

  /**
   * The first transaction introduces FINANCE. Deliberately after the trade, not with the
   * seed money: the accounts only become interesting once there is money moving between
   * them, and a note explaining a screen is worth less on a screen you have not used.
   *
   * Latched on holding a position, which is the observable fact that a trade happened —
   * the desk has one slot to start, so buying IS the first transaction. Never re-arms:
   * a player who sells back down to nothing has still had their first trade.
   */
  private syncTradeNote(s: GameState): void {
    // deskTrades rather than positions.length: the counter is the fact that a trade
    // happened, and it stays true after the player sells back down to flat. A short sold
    // into existence is a trade too, and one that closes again leaves no position at all.
    const holding = s.deskTrades > 0;
    if (this.tradeNoteSeen || this.hadPosition) {
      this.hadPosition = holding;
      return;
    }
    if (!holding) {
      this.hadPosition = false;
      return;
    }
    this.tradeNoteSeen = true;
    this.hadPosition = true;
    this.setApp('finance');
    this.introFor = 'finance-accounts';
  }

  /**
   * The first-regular-close note: a soft suggestion of the second job that lands
   * *before* the broke-kick ever would (design decision — the modal is an addition to
   * the kick requirements, not a replacement). The warehouse is unlocked by the same
   * flag (rules.json `onboarding-warehouse-open`), so ENTER is an honest trip rather
   * than a suggestion to walk into a locked door.
   *
   * Known gap, accepted for the prototype: if the player is in the warehouse phase
   * when 16:00 lands, this component is unmounted (app.html @switch on phase) and the
   * note is missed — the unlock toast carries the news instead.
   */
  private syncCloseNote(_s: GameState): void {
    if (this.closeNoteSeen) return;
    const closed = this.engine.state.flags['firstRegularClose'] === true;
    if (!closed) return;
    // Never announce a trip the engine would refuse (T24). Onboarding unlocks the
    // warehouse well before the first close, so this is belt-and-braces — but a skipped
    // or half-finished onboarding would otherwise hand the player a card whose only
    // action answers "Warehouse not unlocked". Latching on "shown" rather than on "flag
    // seen" is what lets it wait here instead of burning its one appearance.
    if (!this.engine.state.warehouseUnlocked) return;
    this.closeNoteSeen = true;
    // Pulled to the desk the way the finance note pulls to finance: the note is about
    // leaving, and it should land where the leaving happens.
    this.setApp('desk');
    this.introFor = 'trading-day-done';
  }

  // ---- keyboard ----

  /** Keyboard handling for every app. Keys remain the primary input even though the
   *  screens also accept mouse clicks on their hit regions (see dos-mouse.ts). */
  onKey(e: KeyboardEvent): void {
    const k = e.key;

    // Application switch — the F-keys work from any app, which is the whole point of
    // the menu bar: without it the modern top bar is gone and mail/finance are
    // unreachable. F1 is help and is never gated; finance and the desk stay shut
    // until the seed money has been claimed (see appOpen()).
    if (k === HELP_KEY) {
      this.toggleHelp();
      e.preventDefault();
      return;
    }
    // An onboarding note is modal, but narrowly so. It is placed *after* the F1 check so
    // help still opens over it — help is never gated, and a note is not a reason to
    // break that. Everything else dismisses it, because a note that swallows keys looks
    // like a frozen screen; ENTER is the one key that also acts, and only because the
    // card says so in as many words.
    if (this.introFor) {
      const note = this.introFor;
      // The close note is a one-way door: it reports the day ending and clocks you in.
      // Escape does NOT mean "stay" here — the card offers no staying, and a key that
      // quietly declined the trip would be the note lying about itself. Nothing is
      // swallowed either: every key, including Escape, takes the one exit.
      if (note === 'trading-day-done') {
        this.clockIn();
        e.preventDefault();
        return;
      }
      if (k === 'Enter') {
        this.introFor = null;
        if (note === 'finance-accounts') this.setApp('desk');
        e.preventDefault();
        return;
      }
      if (k === 'Escape') {
        this.introFor = null;
        this.message = 'STAYING ON FINANCE.';
        e.preventDefault();
        return;
      }
      // Any other key retires the note and then *acts*, rather than being eaten: a note
      // that swallows F4 would leave the player pressing the key the card just told them
      // to press and getting nothing back.
      this.introFor = null;
    }

    const fn: Record<string, DosAppId> = Object.fromEntries(
      APP_KEYS.map((a) => [a.key, a.id]),
    ) as Record<string, DosAppId>;
    if (fn[k]) {
      const target = fn[k];
      // Help remembers where it came from, so switching apps out of it does not
      // strand the player: closing help returns to the app they were reading about.
      if (this.app === 'help') this.helpFrom = target;
      if (!this.appOpen(target)) {
        // Not silent: the key is unreachable by mouse (the tab isn't drawn) but a stray
        // F2 still deserves an answer rather than looking like a dead keyboard.
        //
        // The wording has to survive the whole shut period, which is now two beats long: the
        // letter may not have landed yet, or may be read and unclaimed. "Read your mail
        // first" was true of the first beat only and became a lie in the second — the
        // player had read it. Point at the thing that actually opens the tabs.
        this.message =
          target === 'finance'
            ? 'NOT YET. Make your first trade on the desk.'
            : 'NOT YET. Claim the seed money in your mail.';
        e.preventDefault();
        return;
      }
      this.setApp(target);
      e.preventDefault();
      return;
    }

    if (this.app === 'help') {
      // Escape and F1 both close it; nothing else is live on this screen.
      if (k === 'Escape' || k === 'Backspace') {
        this.closeHelp();
        e.preventDefault();
      }
      return;
    }
    if (this.app === 'mail') {
      this.onMailKey(e);
      return;
    }
    if (this.app === 'finance') {
      this.onFinanceKey(e);
      return;
    }

    // The picker owns every key while it is up, including Escape — a modal that lets
    // Escape fall through to "leave the terminal" throws the player out of a half-chosen
    // listing. Only the keys it prints act; anything else answers.
    if (this.picker) {
      this.onPickerKey(e);
      return;
    }

    // Desk app: Escape leaves the DOS view. Inside mail it means "back" instead —
    // see onMailKey — so the nesting is message -> inbox -> desk -> exit.
    //
    // Not while the warehouse is still unmet: the exit is the half-the-game trap, so the
    // lock is on the exit rather than on the app. Answered in words on row 24 — a key that
    // silently does nothing reads as a dead keyboard, which is the same complaint the F-key
    // refusals above already answer.
    if (k === 'Escape') {
      if (!this.canLeaveTerminal()) {
        this.message = 'NOT YET. There is more to this operation than the desk.';
        e.preventDefault();
        return;
      }
      this.exitView.emit();
      e.preventDefault();
      return;
    }

    if (k === 'ArrowDown' || k === 'ArrowUp') {
      const dir = k === 'ArrowDown' ? 1 : -1;
      const list = this.deskRows();
      if (list.length) {
        this.sel.desk = (this.sel.desk + dir + list.length) % list.length;
      }
      e.preventDefault();
      return;
    }
    if (k === 'Enter') {
      this.openPicker();
      e.preventDefault();
      return;
    }
    switch (k.toLowerCase()) {
      case 'b':
        this.trade('buy');
        break;
      case 's':
        this.trade('sell');
        break;
      case 'w':
        this.toggleWatch();
        break;
      case ',':
        this.qty = Math.max(1, this.qty - 1);
        break;
      case '.':
        this.qty += 1;
        break;
      case '[':
        this.qty = Math.max(1, Math.floor(this.qty / 2));
        break;
      case ']':
        this.qty = this.qty * 2 + 1;
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  /**
   * Is this app reachable right now? Mail always is — it's where the onboarding happens.
   * Finance and the desk open once the seed money has been **claimed**, so the player
   * can't wander into an empty terminal, and can't buy anything they have no money for.
   *
   * Gating on the claim rather than the offer (the letter arriving) is deliberate: the
   * offer is a letter in the mail, and a letter can be read and left. Until the money is
   * actually in the account the only honest thing to show is the mail that says so.
   *
   * Derived from the engine rather than a copied flag.
   */
  private appOpen(app: DosApp): boolean {
    const s = this.engine.engine.state;
    if (app === 'mail') return true;
    // FINANCE opens on the player's first trade, not with the seed money: the seed note
    // takes them to the DESK, and accounts are worth a screen once money is actually
    // moving between them. See syncTradeNote — the same beat that unlocks the tab is the
    // one that explains it.
    if (app === 'finance') return s.deskTrades > 0;
    return this.engine.engine.seedClaimed;
  }

  /**
   * Has the player met the warehouse yet? Until they have, the terminal does not let them
   * out: the game is two jobs and a player who can leave the desk at any moment can play
   * half of it and never see the other half. The kick (or the first regular-session close,
   * which unlocks the warehouse on the same flag) is the beat that makes leaving safe.
   */
  private canLeaveTerminal(): boolean {
    return this.engine.engine.state.warehouseUnlocked;
  }

  private setApp(app: DosApp): void {
    if (this.app === app) return;
    if (app !== 'help') this.helpFrom = app;
    // A note is a one-time thing on the screen it was pushed over. Leaving that screen
    // retires it, so coming back does not get told the same news twice.
    this.introFor = null;
    this.app = app;
    this.mailScroll = 0;
    this.actionSel = 0;
    this.message =
      app === 'mail'
        ? 'INBOX. ENTER OPEN, ESC BACK.'
        : app === 'finance'
          ? 'ACCOUNTS & LEDGER.'
          : app === 'help'
            ? ''
            : 'READY.';
  }

  /** F1 opens help over whatever is on screen and closes it again. */
  private toggleHelp(): void {
    if (this.app === 'help') {
      this.closeHelp();
      return;
    }
    this.helpFrom = this.app;
    this.app = 'help';
  }

  private closeHelp(): void {
    this.app = this.helpFrom;
    this.message = '';
  }

  private onMailKey(e: KeyboardEvent): void {
    const mail = this.inbox(this.state);
    if (this.state.openEmailId === null) {
      switch (e.key) {
        case 'ArrowDown':
          this.mailSel = Math.min(this.mailSel + 1, Math.max(0, mail.length - 1));
          break;
        case 'ArrowUp':
          this.mailSel = Math.max(this.mailSel - 1, 0);
          break;
        // TAB cycles, where the arrows stop at the ends. Same direction as DOWN, which is
        // the next-most-recent letter: the list is newest-first (`inbox()` reverses it),
        // so index 0 is the newest and stepping forward walks back through time.
        // Shift+TAB runs it backwards, back up toward the newest.
        case 'Tab': {
          const n = mail.length;
          if (n === 0) break;
          this.mailSel = e.shiftKey ? (this.mailSel - 1 + n) % n : (this.mailSel + 1) % n;
          break;
        }
        case 'Enter':
          this.openSelectedMail();
          break;
        case 'Escape':
          // No message open: leave the app rather than swallowing the key. The back
          // chain ends at the desk — but only if the desk exists. Before the seed is
          // claimed the menu bar hides the DESK tab, and setApp('desk') would walk the
          // player into an app the UI says isn't there (the same lie the F keys refuse
          // with NOT YET). With nowhere back to, Escape means what it means everywhere
          // else in the terminal: leave it.
          if (this.appOpen('desk')) {
            this.setApp('desk');
          } else if (this.canLeaveTerminal()) {
            this.exitView.emit();
          } else {
            // The same lock as the desk's Escape. This is the last ESC in the chain, so
            // gating only the desk would leave the back door open for a player who reads
            // their mail and then presses Escape instead of going to the desk.
            this.message = 'NOT YET. There is more to this operation than the desk.';
          }
          break;
        default:
          return;
      }
    } else {
      const open = this.state.emails.find((m) => m.id === this.state.openEmailId);
      const actions = open ? this.segments(open).filter((g) => g.kind === 'action').length : 0;
      switch (e.key) {
        case 'ArrowDown':
          this.mailScroll += 1;
          break;
        case 'ArrowUp':
          this.mailScroll = Math.max(0, this.mailScroll - 1);
          break;
        case 'ArrowRight':
          this.actionSel = Math.min(this.actionSel + 1, Math.max(0, actions - 1));
          break;
        case 'ArrowLeft':
          this.actionSel = Math.max(this.actionSel - 1, 0);
          break;
        case 'Enter':
          this.activateAction();
          break;
        case 'Escape':
        case 'Backspace':
          this.closeOpenMail();
          break;
        default:
          return;
      }
    }
    e.preventDefault();
  }

  private onFinanceKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      this.setApp('desk');
      e.preventDefault();
      return;
    }
    const routes = this.xferRoutes();
    // Keep the selection inside the route list as it changes: locking or unlocking the
    // warehouse adds or removes rows, and a stale index would otherwise select nothing.
    if (this.xferSel >= routes.length) this.xferSel = 0;

    switch (e.key) {
      case 'ArrowUp':
        this.xferSel = (this.xferSel - 1 + routes.length) % routes.length;
        e.preventDefault();
        return;
      case 'ArrowDown':
        this.xferSel = (this.xferSel + 1) % routes.length;
        e.preventDefault();
        return;
      case 'Enter':
        this.runTransfer();
        e.preventDefault();
        return;
      // Same amount keys as the desk's quantity, so one pair of keys means one thing
      // wherever it is pressed.
      case ',':
        // Floored at one step, not at $1: the control only ever produces multiples of
        // 100, so a floor below that is reachable by no key and would make the smallest
        // reachable transfer $1 after a step down from $200 — a 99-unit step.
        this.xferAmount = Math.max(100, this.xferAmount - 100);
        e.preventDefault();
        return;
      case '.':
        this.xferAmount += 100;
        e.preventDefault();
        return;
    }

    if (e.key.toLowerCase() === 'd') {
      if (!this.engine.engine.canDeferBill()) {
        this.message = 'BILL CANNOT BE DEFERRED.';
      } else {
        this.engine.dispatch({ type: 'deferBill' });
        this.message = 'BILL DEFERRED — FEE CHARGED.';
      }
      e.preventDefault();
    }
  }

  // ---- symbols ----

  private get state(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  private listedSymbols(s: GameState): string[] {
    return s.slots.filter((x): x is string => x !== null);
  }

  /** What the desk panel cycles over: owned slots plus the "buy another" row. */
  private deskRows(): (string | null)[] {
    return this.state.slots;
  }

  /**
   * The symbol the chart, the order line and B/S/W all act on: whatever is in the desk
   * row the cursor is on. With the MARKET list gone (T18) there is no unlisted symbol on
   * this screen — you browse in the picker, and what you trade is what you listed.
   */
  private selectedSymbol(_s: GameState): string | null {
    return this.state.slots[this.sel.desk] ?? null;
  }

  // ---- actions (always through dispatch — commands are the only write path) ----

  private note(res: { ok: boolean; message?: string } | null, fallback: string): void {
    this.message = res ? (res.ok ? fallback : (res.message ?? 'REFUSED.')) : fallback;
  }

  private trade(side: 'buy' | 'sell'): void {
    const sym = this.selectedSymbol(this.state);
    if (!sym) {
      this.message = 'NO SYMBOL SELECTED.';
      return;
    }
    if (!this.engine.engine.isListed(sym)) {
      this.message = `${sym} IS NOT LISTED ON THE DESK.`;
      return;
    }
    const res = this.engine.dispatch(
      side === 'buy'
        ? { type: 'buy', symbol: sym, qty: this.qty }
        : { type: 'sell', symbol: sym, qty: this.qty },
    );
    this.note(
      res,
      `${side === 'buy' ? 'BOUGHT' : 'SOLD'} ${this.qty} ${sym} @ ${this.priceOf(sym).toFixed(2)}`,
    );
  }

  private toggleWatch(): void {
    const sym = this.selectedSymbol(this.state);
    if (!sym) {
      this.message = 'NO SYMBOL SELECTED.';
      return;
    }
    const watching = this.state.watchlist.includes(sym);
    this.note(
      this.engine.dispatch({ type: watching ? 'unwatchAsset' : 'watchAsset', symbol: sym }),
      watching ? `${sym} REMOVED FROM WATCHLIST.` : `${sym} ADDED TO WATCHLIST.`,
    );
  }

  /**
   * OPEN on the desk row: the picker for that row, or a true answer if the row is taken.
   * The catalog is browsed here rather than in a list under the desk, because the row you
   * opened is the row that gets filled — a client guessing which empty slot the engine
   * will use is how the wrong row gets filled.
   */
  private openPicker(): void {
    const slot = this.sel.desk;
    const taken = this.state.slots[slot];
    if (taken !== undefined && taken !== null) {
      this.message = `SLOT ${slot + 1} IS ${taken} — LISTINGS ARE PERMANENT.`;
      return;
    }
    this.picker = { slot, sel: 0 };
    this.message = 'CHOOSE WHAT TO LIST. ENTER LIST, ESC CANCEL.';
  }

  private onPickerKey(e: KeyboardEvent): void {
    const p = this.picker!;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      const dir = k === 'ArrowDown' ? 1 : -1;
      const n = this.state.assets.length;
      if (n) p.sel = (p.sel + dir + n) % n;
      e.preventDefault();
      return;
    }
    if (k === 'Escape' || k === 'Backspace') {
      this.picker = null;
      this.message = 'SLOT LEFT EMPTY.';
      e.preventDefault();
      return;
    }
    if (k === 'Enter') {
      const a = this.state.assets[p.sel];
      if (!a) {
        this.message = 'NOTHING TO LIST.';
        e.preventDefault();
        return;
      }
      // The slot travels with the command: the engine owns the slot list, so the client
      // names the row it opened instead of trusting an indexOf().
      this.note(
        this.engine.dispatch({ type: 'listAsset', symbol: a.symbol, slot: p.slot }),
        `${a.symbol} LISTED IN SLOT ${p.slot + 1}. LISTINGS ARE PERMANENT.`,
      );
      this.picker = null;
      this.sel.desk = p.slot;
      e.preventDefault();
      return;
    }
    // A blocked keypress under a modal still answers (the main-menu rule).
    this.message = 'UP/DN CHOOSE  ENTER LIST  ESC CANCEL.';
    e.preventDefault();
  }

  private priceOf(symbol: string): number {
    return this.state.assets.find((a) => a.symbol === symbol)?.price ?? 0;
  }

  // ---- rendering ----

  private loop = (): void => {
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(): void {
    const s = this.state;
    this.syncCloses(s);
    const t = new Term(TradingDosComponent.W, TradingDosComponent.H);
    t.clear();
    // Regions and handlers are rebuilt with the picture each frame, so a control and
    // its action can never describe different screen states.
    this.mouse.beginFrame();

    this.drawMenuBar(t, s);
    switch (this.app) {
      case 'mail':
        this.drawMail(t, s);
        break;
      case 'finance':
        this.drawFinance(t, s);
        break;
      case 'help':
        this.drawHelp(t);
        break;
      default:
        this.drawDesk(t, s);
        // Over the desk, not instead of it: the ladder rows and the slot being filled stay
        // visible behind the picker, which is the thing the picker is about.
        if (this.picker) this.drawPicker(t, s);
        break;
    }
    // One note path for every card. The note is raised alongside the setApp() that puts it
    // over the right screen, so it draws over whatever is up rather than being re-listed
    // per case — a per-case list is how a new note ends up drawn nowhere.
    if (this.introFor) {
      const def = modalDef(this.introFor);
      if (def) this.drawNote(t, def);
      else this.introFor = null; // a key that names no card must not stick the screen
    }
    this.drawStatusBar(t, s);

    this.host.nativeElement.innerHTML = t.toHTML();
  }

  /**
   * An onboarding note: a solid grey card pushed over the screen, not a screen of its
   * own. Deliberately *not* help — help is reference the player summons and leaves; this
   * is the game talking once, and it disappears the moment the player does anything.
   *
   * The card is filled rather than outlined so it reads as being *over* the view: the
   * finance panel stays visible around it, which is the point — the note is about this
   * screen, not instead of it.
   */
  /**
   * Draw ANY card from the catalog over the live screen. One renderer for every DOS note:
   * the finance walkthrough, the seed-money welcome and the end-of-day card all used to be
   * separate functions with their own hand-counted cardH, their own body arrays and their own
   * prompt string. Height is derived from the prose, so a card cannot be authored too short
   * for what it says — which is what a hand-written cardH does the moment someone adds a line.
   *
   * Grey card, black text: the inverse of the rest of the terminal, which is the cheapest way
   * to say "this is on top of something" in a mode with no compositing. Filled rather than
   * outlined so the screen stays visible around it — the note is about this screen, not
   * instead of it.
   */
  private drawNote(t: Term, def: ModalDef): void {
    const W = TradingDosComponent.W;
    const cardW = def.width ?? 58;
    // title row + body + prompt row + bottom border
    const cardH = def.lines.length + 3;
    const x = Math.floor((W - cardW) / 2);
    const y = Math.max(2, Math.floor((t.h - cardH) / 2));
    t.fill(x, y, cardW, cardH, ' ', { fg: C.black, bg: C.grey });
    t.box(x, y, cardW, cardH, { fg: C.black, bg: C.white }, def.title);
    // The card covers the screen's own hit regions, so it has to claim the click too —
    // otherwise a pointer click lands on a control the player cannot see.
    t.hit(x, y, cardW, cardH, 'intro-note');
    this.mouse.on('intro-note', () => this.dismissNote());

    const ink: Style = { fg: C.black, bg: C.grey };
    let by = y + 1;
    for (const line of def.lines) {
      const text = line.redacted
        ? (line.indent ?? '') + '█'.repeat(line.blocks ?? 0)
        : (line.text ?? '');
      t.strFit(x + 2, by, text, cardW - 4, ink);
      by++;
    }
    t.strFit(x + 2, by, def.prompt, cardW - 4, { fg: C.black, bg: C.yellow });
  }

  /**
   * Take a note down without acting on it. The end-of-day card does NOT use this: it is a
   * one-way door and every exit through it clocks the player in (see clockIn).
   */
  private dismissNote(): void {
    this.introFor = null;
  }

  /**
   * Retire the close note and clock the player in. Every exit routes here — keys, the
   * click, and the card's only prompt — so there is no path that dismisses the news
   * without acting on it.
   */
  private clockIn(): void {
    this.introFor = null;
    if (this.leaving) return;
    this.leaving = true;
    // Switch the monitor off, THEN hand over. The dispatch has to come after the
    // animation, not before: Angular swaps the terminal out the moment the phase changes,
    // so an effect that watches for trading→warehouse would be collapsing the WAREHOUSE
    // instead of the desk that just ended — and `forwards` would leave it invisible.
    this.host.nativeElement.classList.add('crt-collapse');
    this.crtOff.emit();
    setTimeout(() => {
      this.note(this.engine.dispatch({ type: 'goToWarehouse' }), 'CLOCKING IN.');
    }, CRT_OFF_MS);
  }

  /**
   * The help screen: the topic for whatever app you opened it from, then the app
   * list. Only unlocked apps are listed — help is the one screen where advertising a
   * locked tab would be worse than elsewhere, because it is the screen a player
   * reads precisely to find out why something is missing.
   */
  private drawHelp(t: Term): void {
    const W = TradingDosComponent.W;
    // The topic is the app you opened help *from*, not help about help. A help screen
    // that explains itself is a dead end: the player pressed F1 because they were
    // trying to use the desk, so the desk is what has to be explained.
    const topic = HELP_TOPICS[this.helpFrom];
    t.box(0, 1, W, 21, { fg: C.grey }, ` ${topic.title} — HELP `);
    t.strFit(3, 2, topic.blurb, W - 6, { fg: C.cyan });

    // Only the apps that are actually open get named, and only the keys that will
    // actually work. Both judgements come from the engine, never from a copy kept
    // here -- a help screen is the last place a stale claim should live.
    const open = APP_KEYS.filter((a) => this.appOpen(a.id)).map((a) => a.id);
    const sw = switchRows(open);
    const flags: HelpFlags = {
      canDeferBill: this.engine.engine.canDeferBill(),
      deskReachable: this.appOpen('desk'),
      // Same list the screen draws, so help cannot promise a route the view has not got.
      xferRoutes: this.xferRoutes().length > 0,
    };

    // Blank lines between sections were the waste: the yellow headings already
    // separate, and paying a row per section cost the desk its switching keys. The
    // bottom bound is 20, not 21 -- box(0, 1, W, 21) puts its border *on* row 21, so
    // laying out to 21 drew content over the frame.
    const BOTTOM = 20;
    const sections = [
      ...helpSections(topic, flags).map((x) => [x.heading, x.rows] as const),
      [sw.heading, sw.rows] as const,
    ];
    let y = 4;
    let dropped = false;
    for (const [heading, rows] of sections) {
      if (y + 1 + rows.length > BOTTOM) {
        dropped = true;
        continue;
      }
      t.str(3, y, heading, { fg: C.yellow });
      y += 1;
      for (const [keys, what] of rows) {
        t.strFit(5, y, keys, 14, { fg: C.white });
        t.strFit(20, y, what, W - 23, { fg: C.grey });
        y += 1;
      }
    }

    // Never fail quietly. Truncation used to just stop drawing, which meant a topic
    // that grew by one row silently lost the switching keys -- the exact keys a help
    // screen exists to surface. Better to be visibly wrong than invisibly incomplete.
    if (dropped) {
      t.strFit(3, 20, 'HELP IS TOO LONG FOR THIS SCREEN.', W - 6, { fg: C.red });
    }

    t.strFit(
      0,
      23,
      ['ESC BACK', `${HELP_KEY} CLOSE`, ...this.navKeys()].join('  '),
      W,
      { fg: C.dgrey },
    );
  }

  private drawDesk(t: Term, s: GameState): void {
    this.drawFrame(t);
    this.drawLeftPanel(t, s);
    this.drawChart(t, s);
    this.drawRight(t, s);
  }

  /**
   * Row 0 is a classic text-mode menu bar: the active application is inverse video.
   * MAIL carries an unread count because this game is email-driven — the uncle letter
   * and its claim link are the entry point to the whole arc, so an unread badge here
   * is load-bearing, not decoration.
   */
  private drawMenuBar(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;
    // The top bar reads GAME time, not the real-ms `elapsedMs`. The engine runs the world
    // at INGAME_SPEED (60x), so `elapsedMs` and the in-game clock sit 60x apart — a raw
    // readout crawls at 09:3x while the market opens, closes and bills fire around it. That
    // divergence is only visible once the clock starts (first listing/buy), which is exactly
    // when it reads as "the clock isn't running." `inGameNow()` is the engine's single
    // source of truth for "what time is it" — the same call the modern view's clock makes.
    const now = this.engine.engine.inGameNow();
    // DAY rolls at in-game MIDNIGHT (calendar day), not 09:30→09:30. The engine's own
    // daily keys (settlement, delivery) are calendar dates via isoDate, so a display day
    // that flipped at the trading-open hour would disagree with them for half a day.
    // Round, not floor, so a 23/25-hour DST day between the two dates can't drift it.
    const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const day = Math.round((sod(now) - sod(new Date(BASE_GAME_EPOCH_MS))) / 86_400_000) + 1;
    const clock = this.clockString(now);
    const unread = s.emails.filter((m) => !m.read).length;

    t.bar(0, C.grey, C.black);
    t.str(0, 0, ' JARED SIM 2.1 ', { fg: C.black, bg: C.grey });

    let x = 14;
    // HELP comes first and is never hidden: unlike the apps it is always reachable,
    // so it is the one menu entry that cannot violate the locked-tab rule — and it is
    // what tells a player why the tabs next to it are missing.
    const helpText = ` ${HELP_KEY} HELP `;
    t.str(
      x,
      0,
      helpText,
      this.app === 'help' ? { fg: C.white, bg: C.blue } : { fg: C.grey, bg: C.black },
    );
    t.hit(x, 0, helpText.length, 1, 'app-help');
    this.mouse.on('app-help', () => this.toggleHelp());
    x += helpText.length + 1;
    // Order mirrors the modern view's tabs (email, finance, trade) so the two
    // presentations agree on what comes first.
    for (const { key, id, label } of APP_KEYS) {
      // Locked tabs are INVISIBLE, not greyed — a dimmed tab promises a click that does
      // nothing, and the menu bar is also the mouse hit-region source, so an invisible
      // tab is the only way to remove both the affordance and the click target at once.
      if (!this.appOpen(id)) continue;
      const text = ` ${key} ${label === 'MAIL' && unread > 0 ? `MAIL (${unread})` : label} `;
      const on = this.app === id;
      t.str(x, 0, text, on ? { fg: C.white, bg: C.blue } : { fg: C.grey, bg: C.black });
      // The menu bar is a menu, so it should behave like one under a pointer.
      t.hit(x, 0, text.length, 1, `app-${id}`);
      this.mouse.on(`app-${id}`, () => this.setApp(id));
      x += text.length + 1;
    }

    // Top-right carries the player's ladder level, not the debug time-scale: the time-scale
    // is a playtest knob (and lives in the debug panel), while the level is the run's
    // headline progression and belongs on the always-visible bar.
    t.strRight(0, 0, ` DAY ${day}  ${clock}  LV. ${levelOf(s.accounts.savings)} `, W, {
      fg: C.black,
      bg: C.grey,
    });
  }

  private clockString(now: Date): string {
    // In-game wall time straight from the engine's clock (inGameNow), NOT from the real-ms
    // `elapsedMs` the sim accumulates — the two run at INGAME_SPEED (60x) apart. Formatting
    // `elapsedMs` here used to show a clock 60x slower than the world it was reporting on.
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  private drawFrame(t: Term): void {
    const st = { fg: C.grey };
    t.hline(1, 1, TradingDosComponent.W - 2, '─', st);
    t.hline(1, 21, TradingDosComponent.W - 2, '─', st);
    t.vline(0, 1, 21, '│', st);
    t.vline(TradingDosComponent.W - 1, 1, 21, '│', st);
    // panel dividers
    t.vline(21, 1, 21, '│', st);
    t.vline(57, 1, 21, '│', st);
    t.px(21, 1, '┬', st);
    t.px(57, 1, '┬', st);
    t.px(21, 21, '┴', st);
    t.px(57, 21, '┴', st);
    // The left chip says INVENTORY because that is what the panel under it holds, and the
    // panel used to say the same word again on its first row.
    t.str(2, 1, ' INVENTORY ', { fg: C.yellow, bg: C.black });
    t.str(23, 1, ' CHART ', { fg: C.yellow, bg: C.black });
    t.str(59, 1, ' POSITIONS ', { fg: C.yellow, bg: C.black });
    // The right column is two boxes, not one: positions on top, status below. Fixed row
    // rather than "after the last position", because status is always there — a box that
    // moves as the book fills is a box the player has to find twice. Row 16 clears everything
    // positions can reach (drawRight stops at row 12 and a position is two rows) even with the
    // broker notice pushing the list down.
    t.hline(58, 16, 21, '─', st);
    t.px(57, 16, '├', st);
    // The box is STATUS, not PERFORMANCE, and that is a load-bearing choice rather than a
    // better name: the multiplier is one of several bars this box will hold (delirium and a
    // DEX read are both planned, neither mechanic built yet). A title that named the one
    // mechanic inside it would have to be renamed the day the second arrived. Rows 18–21 are
    // already free below the multiplier, so the others slot in without moving anything.
    t.str(59, 16, ' STATUS ', { fg: C.yellow, bg: C.black });
  }

  /**
   * Left panel holds one list: DESK — the assets you have slotted, which is everything you
   * can trade from. The MARKET list that used to sit under it moved into the picker (T18):
   * a catalog parked below the desk was a second way to reach `listAsset` that did not say
   * which slot it would fill, and the picker says.
   *
   * WATCH used to be a third list here and was dropped as redundant: it repeated
   * symbols the market already showed, and the market row carries a `W` tag for the
   * same fact. The ledger moved to finance, which is where a running account belongs.
   *
   * Columns are absolute — every right-aligned field is `strRight(LEFT_X, y, text, w)`
   * so both lists share one alignment. (An earlier version passed `x + w - 1` as the
   * origin *and* `w` as the width, which pushed prices off the right edge.)
   */
  private drawLeftPanel(t: Term, s: GameState): void {
    const X = 1; // first inner column of the left panel
    const W = 20; // inner width (divider sits at x=21)
    const PRICE_W = 13; // price right edge
    const CHG_W = 20; // change right edge
    // Marker or slot number at offset 0, symbol from offset 2, tag at offset 6, price
    // right-aligned to 13, change right-aligned to 20. Both lists share the geometry,
    // so a symbol reads at the same column in DESK as in MARKET.
    //
    // The tag at offset 6 is reachable by a four-digit price ("1234.56"). The price is
    // drawn after it, so the worst case at extreme prices is the tag being covered —
    // the number survives, and the number is the one that must not lose.

    /** One asset row. Shared by both lists so their columns cannot drift apart. */
    const assetRow = (
      y: number,
      left: string,
      sym: string,
      on: boolean,
      listed: boolean,
      watched: boolean,
    ): void => {
      const st = on ? { fg: C.black, bg: C.lcyan } : { fg: listed ? C.white : C.grey };
      t.str(X, y, left, st);
      // One character, because two do not fit. The `L` this used to carry was a third
      // way of saying "listed" (the `▸` marker, the `*` marker, and this) once the DESK
      // list started showing slotted assets on its own. A wider tag also lost: the
      // price is right-aligned into column 8, so a two-char tag had its second glyph
      // painted over by the number.
      const tag = watched ? 'W' : '';
      if (tag) t.str(X + 6, y, tag, on ? st : { fg: C.lgreen });
      t.strRight(X, y, this.priceOf(sym).toFixed(2), PRICE_W, st);
      const chg = this.changePct(sym);
      t.strRight(X, y, `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%`, CHG_W, st);
    };

    // The column titles lead the panel. This row used to read `INVENTORY  1/5 SLOTS` under a
    // chip that said the same word, and the count is redundant twice over now: the chip says
    // INVENTORY, and the empty slot cells drawn below say how many are left far more clearly
    // than `1/5` does — the cells show WHICH ones, the count only says how many.
    let y = 2;
    const ladder = this.engine.engine.slotLadder;
    t.str(X, y, 'SYM', { fg: C.dgrey });
    t.strRight(X, y, 'PRICE', PRICE_W, { fg: C.dgrey });
    t.strRight(X, y, 'CHG%', CHG_W, { fg: C.dgrey });
    y++;
    // A rule between every cell. The ladder is short — two rungs — so the rows alone used to
    // read as a log that had not been written yet; drawing the *cells* is what makes it read
    // as slots, and the empty ones are the point rather than an omission.
    const rule = (): void => {
      if (y > 20) return;
      t.str(X, y, '─'.repeat(W), { fg: C.dgrey });
      y++;
    };
    if (s.slots.length === 0) {
      // Cannot happen on a live ladder — slot 1's rung is the balance a new run starts
      // on, so the desk always has one. Kept because content could empty the rung list,
      // and it says something true without advertising a key that no longer exists.
      t.strFit(X, y, 'NO SLOTS — BANK MORE', W, { fg: C.dgrey });
      y++;
    }
    // The first rung the player has not earned is the one that gets a countdown; the rest
    // of the locked cells name a level instead.
    const firstLocked = ladder.findIndex((r) => !r.earned);
    rule();
    for (let i = 0; i < ladder.length && y <= 20; i++) {
      const rung = ladder[i];
      if (!rung.earned) {
        // Locked rungs are drawn, greyed, in the same cell as an earned one (T14: hiding a
        // locked slot hides the ladder). The rung the player is actually climbing toward
        // carries the money; rungs beyond it just name the level they will open at.
        t.strFit(X, y, `${i + 1} LOCKED`, W, { fg: C.dgrey });
        y++;
        if (y <= 20) {
          // Only the rung the player is actually climbing toward gets a countdown. Every
          // locked cell quoting its own "TO GO" turned the ladder into a price list and left
          // four competing goals on screen; the ones beyond the next just name the level
          // they will open at, which is the currency the rest of the game speaks.
          // The rung being climbed toward gets a countdown; the rest name a level. A next
          // rung with nothing missing means savings cleared it but the ladder has not caught
          // up — unreachable today, because `cashOut` is the only writer to savings and it
          // syncs straight after — so it falls back to the level rather than printing a
          // contradictory "bank more" with nothing left to bank.
          const lv = rung.threshold === null ? null : levelFor(rung.threshold);
          const note =
            i === firstLocked && rung.missing > 0
              ? `${money(rung.missing)} TO GO`
              : lv === null
                ? 'EARNED BY BANKING'
                : `LEVEL ${lv}`;
          t.strFit(X + 2, y, note, W - 2, { fg: C.dgrey });
          y++;
        }
        rule();
        continue;
      }
      const sym = s.slots[i];
      const on = i === this.sel.desk;
      if (!sym) {
        // One string, not a label plus a right-aligned hint: `1 -- EMPTY` is ten columns
        // and `PRESS ENTER` right-aligned into twenty starts at column ten, so the pair
        // overwrote each other's last glyph (`1 -- EMPTPRESS ENTER`). The empty row has
        // no price columns to align against anyway.
        const st = on ? { fg: C.black, bg: C.lcyan } : { fg: C.dgrey };
        t.strFit(X, y, `${i + 1} PRESS ENTER`, W, st);
        y++;
        rule();
        continue;
      }
      assetRow(y, `${i + 1} ${sym}`, sym, on, true, s.watchlist.includes(sym));
      y++;
      rule();
    }

  }

  /**
   * The catalog, as a modal over the desk. Grey card, inverse of the terminal — same
   * reading as the onboarding note: this is *over* the screen, and the desk stays legible
   * around it so the player can see which slot they are filling.
   *
   * Rows are hit regions registered after the card's, so a click lists that asset instead
   * of landing on the card. A row for something already on the desk is drawn with its `*`
   * and left to the engine's refusal rather than quietly disabled — a disabled row is a
   * control the player cannot see the reason behind.
   *
   * The card carries a detail block for the row under the cursor — name, category,
   * volatility and the catalog's flavor text (DESIGN.md §4.8 settled this as what the
   * catalog browse must offer). Listing is permanent, so price and change alone ask the
   * player to pick a risk profile they cannot see; the chart panel already reads this way
   * for desk symbols, and the picker was the one surface that knew a price with no
   * context at all.
   */
  private drawPicker(t: Term, s: GameState): void {
    const p = this.picker!;
    const W = TradingDosComponent.W;
    const cardW = 52;
    const X = Math.floor((W - cardW) / 2);
    const PRICE_W = 38; // right edge of the price column, inside the card
    const CHG_W = 49;
    const n = Math.max(1, s.assets.length);
    const sel = s.assets[Math.min(p.sel, n - 1)];
    // Detail block: title line + flavor wrapped to the card's inner width. Sized from the
    // wrapped line count so a short flavor doesn't reserve a blank row forever.
    const flavor = sel ? Term.wrap(this.engine.engine.catalogFlavor(sel.symbol), cardW - 4) : [];
    const L = Math.max(1, flavor.length);
    // top border + column header + rows + detail (title + flavor) + gap + prompt + bottom border
    const cardH = 6 + n + L;
    const Y = Math.max(2, Math.floor((TradingDosComponent.H - cardH) / 2) - 2);
    t.fill(X, Y, cardW, cardH, ' ', { fg: C.black, bg: C.grey });
    t.box(X, Y, cardW, cardH, { fg: C.black, bg: C.white }, ` LIST INTO SLOT ${p.slot + 1} `);
    t.hit(X, Y, cardW, cardH, 'picker-card');
    this.mouse.on('picker-card', () => {
      this.message = 'UP/DN CHOOSE  ENTER LIST  ESC CANCEL.';
    });

    t.str(X + 2, Y + 1, 'SYM', { fg: C.black });
    t.strRight(X, Y + 1, 'PRICE', PRICE_W, { fg: C.black });
    t.strRight(X, Y + 1, 'CHG%', CHG_W, { fg: C.black });

    s.assets.forEach((a, i) => {
      const y = Y + 2 + i;
      const on = i === p.sel;
      const listed = this.engine.engine.isListed(a.symbol);
      const st = on ? { fg: C.white, bg: C.blue } : { fg: C.black };
      t.str(X + 2, y, `${on ? '▸' : ' '} ${listed ? '*' : ' '}${a.symbol}`, st);
      t.strRight(X, y, this.priceOf(a.symbol).toFixed(2), PRICE_W, st);
      const chg = this.changePct(a.symbol);
      t.strRight(X, y, `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%`, CHG_W, st);
      t.hit(X + 2, y, cardW - 4, 1, `picker-row-${i}`);
      this.mouse.on(`picker-row-${i}`, () => {
        this.picker = { slot: p.slot, sel: i };
        const res = this.engine.dispatch({
          type: 'listAsset',
          symbol: a.symbol,
          slot: p.slot,
        });
        this.note(
          res,
          `${a.symbol} LISTED IN SLOT ${p.slot + 1}. LISTINGS ARE PERMANENT.`,
        );
        if (res?.ok) {
          this.picker = null;
          this.sel.desk = p.slot;
        }
      });
    });

    // Detail block, following the cursor: `Name — CATEGORY · VOL x.x%` over the wrapped
    // flavor. Same reading as the chart panel's header for a desk symbol.
    if (sel) {
      const dy = Y + 2 + n;
      t.str(
        X + 2,
        dy,
        `${sel.name} — ${sel.category.toUpperCase()} · VOL ${(sel.volatility * 100).toFixed(1)}%`,
        { fg: C.black },
      );
      flavor.forEach((line, k) => {
        t.strFit(X + 2, dy + 1 + k, line, cardW - 4, { fg: C.dgrey });
      });
    }

    t.str(X + 2, Y + cardH - 2, 'ENTER LIST   ESC CANCEL', { fg: C.black });
  }

  /** Samples in the visible chart window — keeps CHG% tied to what the picture shows. */
  private static readonly CHG_WINDOW = 29;

  /**
   * Percentage change over the trailing `CHG_WINDOW` samples.
   *
   * Deliberately NOT "change since the seed history began": the seed is a synthetic
   * random walk, so an all-history figure is meaningless noise (it read +12.7% on a
   * flat market). Scoping it to the chart window makes the number describe the shape
   * the player can actually see.
   */
  /**
   * Per-sample colour for the chart: green when a tick closed at or above the previous
   * one, red when below. Columns with no predecessor in the visible window fall back to
   * neutral so the left edge doesn't invent a direction.
   */
  private changePct(symbol: string): number {
    const bars = this.closes.get(symbol);
    if (!bars || bars.length < 2) return 0;
    const w = Math.min(bars.length, TradingDosComponent.CHG_WINDOW);
    const first = bars[bars.length - w];
    const last = bars[bars.length - 1];
    return first === 0 ? 0 : ((last - first) / first) * 100;
  }

  private drawChart(t: Term, s: GameState): void {
    const X = 23; // first inner column of the middle panel
    const W = 33; // inner width (dividers at x=21 and x=57)
    const sym = this.selectedSymbol(s);
    const asset = s.assets.find((a) => a.symbol === sym);

    if (!asset) {
      t.strCenter(X, 10, 'NO SYMBOL SELECTED', W, { fg: C.dgrey });
      t.strCenter(X, 12, 'ARROWS + TAB', W, { fg: C.dgrey });
      return;
    }

    const listed = this.engine.engine.isListed(asset.symbol);
    const chg = this.changePct(asset.symbol);
    const up = chg >= 0;

    t.str(X, 2, asset.symbol, { fg: C.white });
    t.strFit(X + 5, 2, asset.name, 13, { fg: C.grey });
    t.strRight(X, 2, `$${asset.price.toFixed(2)}`, W, { fg: C.yellow });
    t.strFit(X, 3, this.engine.engine.catalogFlavor(asset.symbol), 24, { fg: C.dgrey });
    t.strRight(X, 3, `${up ? '+' : ''}${chg.toFixed(2)}%`, W, {
      fg: up ? C.lgreen : C.lred,
    });
    if (!listed) {
      // Defensive only: the chart reads the symbol out of a desk slot and listings are
      // permanent, so this needs a save from before listings were permanent to fire. It
      // used to say PRESS L, which stopped doing anything in T18 — a hint to a key that
      // refuses is the same lie as the key being dead.
      t.strFit(X, 4, 'NOT ON YOUR DESK', 24, { fg: C.lred });
    }

    // Chart box: y 5..15 inclusive, inner 9 rows × 31 cols.
    const BX = X + 1;
    const BY = 5;
    const BW = 31;
    const BH = 11;
    t.box(BX, BY, BW, BH, { fg: C.dgrey });
    const bars = this.closes.get(asset.symbol) ?? [];
    // Colour the data points, not the picture. The whole line used to take one colour from
    // the aggregate window change, so the entire chart flipped green<->red as that number
    // crossed zero — a summary signal rendered in the one place that cannot use it. The
    // summary already lives in the CHG% readout; here each tick is coloured by its own
    // direction, which is what a ticker tape actually shows.
    t.area(BX + 1, BY + 1, BW - 2, BH - 2, bars, { fg: C.grey }, (v, prev) =>
      prev === undefined || v === prev ? { fg: C.grey } : { fg: v > prev ? C.lgreen : C.lred },
    );

    // LO/HI describe the window the picture actually shows, not the whole 241-sample
    // buffer — otherwise the readout claims a range the player cannot see drawn.
    if (bars.length) {
      // Same window the picture uses: the area is drawn BW-2 columns wide.
      const win = bars.slice(-(BW - 2));
      const lo = Math.min(...win);
      const hi = Math.max(...win);
      t.strFit(BX, 16, `LO ${lo.toFixed(2)}`, 11, { fg: C.dgrey });
      t.str(BX + 11, 16, `HI ${hi.toFixed(2)}`, { fg: C.dgrey });
    }
    t.strRight(BX, 16, `VOL ${(asset.volatility * 100).toFixed(1)}%`, BW, { fg: C.dgrey });

    // Position readout for the selected symbol.
    const pos = s.positions.find((pp) => pp.symbol === asset.symbol);
    if (pos) {
      const unreal = (asset.price - pos.avgCost) * pos.qty;
      t.strFit(X, 18, `HOLD ${pos.qty} @ ${pos.avgCost.toFixed(2)}`, 20, { fg: C.white });
      t.strRight(X, 18, `${unreal >= 0 ? '+' : ''}$${unreal.toFixed(2)}`, W, {
        fg: unreal >= 0 ? C.lgreen : C.lred,
      });
      const val = asset.price * pos.qty;
      t.strFit(X, 19, `VALUE $${val.toFixed(2)}`, 20, { fg: C.dgrey });
      t.strRight(X, 19, `COST $${(pos.avgCost * pos.qty).toFixed(2)}`, W, { fg: C.dgrey });
    } else {
      t.strFit(X, 18, 'NO POSITION', 20, { fg: C.dgrey });
    }

    if (listed) {
      t.strRight(X, 20, `QTY ${this.qty}`, W, { fg: C.dgrey });
    }
  }

  private drawRight(t: Term, s: GameState): void {
    const X = 59;
    const W = 19; // inner width (outer border at x=79)
    let y = 2;

    // The broker's notice, in the panel that went empty. A forced liquidation is the most
    // confusing thing that can happen to the player — the book just vanished — and the
    // explanation belongs where they are already looking, not in a box over the screen.
    const notice = this.liquidationNotice(s);
    if (notice) {
      const red: Style = { fg: C.lred };
      t.strFit(X, y, '⚠ BROKER NOTICE', W, red);
      y++;
      t.strFit(X, y, 'FORCED LIQUIDATION', W, red);
      y++;
      t.strFit(X, y, notice.reason, W, { fg: C.grey });
      y += 2;
      for (const line of notice.body) {
        t.strFit(X, y, line, W, { fg: C.dgrey });
        y++;
      }
      y++;
      const r = notice.realized;
      t.strFit(X, y, 'REALIZED', 10, { fg: C.grey });
      t.strRight(X, y, `${r >= 0 ? '+' : '-'}$${Math.abs(r).toFixed(2)}`, W, {
        fg: r >= 0 ? C.lgreen : C.lred,
      });
      y += 2;
    }

    if (s.positions.length === 0) {
      t.strFit(X, y, 'FLAT — NO POSITIONS', W, { fg: C.dgrey });
      y += 2;
    }
    for (const p of s.positions) {
      if (y > 12) break;
      const price = this.priceOf(p.symbol);
      const pnl = (price - p.avgCost) * p.qty;
      t.str(X, y, p.symbol, { fg: C.white });
      t.strRight(X, y, `${p.qty} SH`, W, { fg: C.grey });
      y++;
      t.strFit(X, y, `AVG ${p.avgCost.toFixed(2)}`, 12, { fg: C.dgrey });
      t.strRight(X, y, `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`, W, {
        fg: pnl >= 0 ? C.lgreen : C.lred,
      });
      y++;
    }
    this.drawStatus(t, s);
  }

  /**
   * The bars the STATUS box shows, top to bottom.
   *
   * MUL is always there. DEL and DEX are **omitted, not drawn empty**, until their effect is
   * active — a player who is on nothing should not read three gauges and find one of them is a
   * dead control. The rows are positional rather than packed (see drawStatus), so the first one
   * to arrive lands on row 18 and moves nothing.
   *
   * Neither has a driver yet: `GameState` carries no delirium and no substance read, and this
   * is the one place that changes when they land. That is a deliberate empty rather than a
   * stub bar — `activeEffects` returning nothing is the honest picture of the game as it is.
   */
  private statusBars(_s: GameState): StatusRow[] {
    const m = this.engine.engine.state.multiplier;
    const level = multLevel(m.level);
    return [
      {
        label: 'MUL',
        level: `x${level}`,
        // MULT_STEPS is the MATH — how many wins a level-up takes — and has nothing to do with
        // how many cells are drawn. The bar fills the space it is given at whatever resolution
        // that space has, so the win count can be retuned without redrawing anything.
        frac: m.bar / MULT_STEPS,
        // The colour is the TIER, not the fill: a bar at 3/12 is entirely the 2x colour, and
        // every cell changes together when the level does.
        tone: m.level,
      },
      ...this.activeEffects(this.engine.engine.state),
    ];
  }

  /**
   * Effects currently active that show a bar. **Always empty** — nothing in the game sets a
   * delirium or a DEX read yet, and inventing the mechanic here would be designing the game
   * from inside the renderer. This is the seam: when the system lands it reads the state field
   * and returns `{ label: 'DEL', level, frac }` and `{ label: 'DEX', level, frac }`.
   */
  private activeEffects(_s: GameState): StatusRow[] {
    return [];
  }

  /**
   * The STATUS box: one row per stat, `MUL ███ x1`, stacked from row 17 down.
   *
   * Styled after the warehouse HUD meters — whole cells, no gradient, because a text-mode UI
   * has no gradient. The fill is ONE colour, taken from TIER_RAMP by the level: a bar is grey
   * at 1x, blue at 2x, yellow at 3x, red at 4x, and every cell changes together. The colour
   * says which tier you are ON; the bar says how close the next one is.
   *
   * Whole cells only — a fill is a float that is constantly falling, and a partial cell would
   * need a half-block glyph this font has not proven it has.
   */
  private drawStatus(t: Term, s: GameState): void {
    const bars = this.statusBars(s);
    // Rows are POSITIONAL, not packed: MUL is always row 17 and whatever comes after it takes
    // the next row down. Packing them would let DEL appearing shove MUL off its row, and a
    // gauge the player has to go looking for twice is a gauge they stop reading.
    for (let i = 0; i < bars.length && 17 + i <= 20; i++) {
      this.drawStatusRow(t, 17 + i, bars[i]);
    }
  }

  /** One `MUL ████ x1` row: label at the left, cells across the middle, level at the right. */
  private drawStatusRow(t: Term, y: number, b: StatusRow): void {
    const X = 59; // first inner column of the right panel
    const PW = 19; // inner width of that panel
    const LB = 3; // label field
    const LW = 2; // level field
    const BW = PW - LB - LW - 2; // 12 cells: 3 + 1 + BW + 1 + 2 = the 19-column panel

    t.str(X, y, b.label, { fg: C.dgrey });
    // Right-aligned to the panel's LAST column. `strRight(X, y, s, LW)` right-aligns within
    // width LW starting AT x, so passing the panel origin parks the level at the LEFT — the
    // row then read `MULx2 ...` with the cells starting after it. The origin is the offset.
    t.strRight(
      X + PW - LW,
      y,
      b.level,
      LW,
      { fg: b.level === 'x1' ? C.dgrey : C.yellow },
    );

    // MULT_STEPS is the MATH — how many wins a level-up takes — and has nothing to do with how
    // many cells are drawn. The bar fills the space it is given at whatever resolution that
    // space has, so the win count can be retuned without redrawing anything.
    //
    // The bar starts FULL and the earned part is the dotted half, which is the shape of the
    // mechanic rather than the other way round: `multiplier.bar` RISES on a winning close and
    // then drains on the clock. Drawing it as a growing progress bar described only the rise;
    // starting it full and eating the right end says "this is progress you have and are losing".
    // So dotted counts up from the LEFT as the bar fills, and recedes as it drains — the solid
    // block is pushed to the far end, away from the label. The other way round (spending from the
    // right, solid staying against the label) was tried first and felt off: the earned cells read
    // as belonging to the level rather than to the bar.
    //
    // TWO colours per row, unchanged: the solid part is the tier you are ON and the dotted part
    // is the tier you are climbing TOWARD. Grey solid under blue dots at 1x, blue under yellow
    // at 2x — the row still says "here" and "next" without a number in between.
    //
    // Clamped at the top rung rather than wrapping: there is no tier above 4x, so the last one
    // draws in its own colour and the row stays red end to end. A wrap would have painted grey
    // into a red bar and read as a fifth tier that does not exist.
    const i = (b.tone ?? 1) - 1;
    const track = TIER_RAMP[i % TIER_RAMP.length];
    const fill = TIER_RAMP[Math.min(i + 1, TIER_RAMP.length - 1)];

    const spent = Math.round(Math.min(1, b.frac) * BW);
    for (let c = 0; c < BW; c++) {
      const temp = c < spent; // the earned-but-unbanked cells, eating in from the left
      t.str(X + LB + 1 + c, y, temp ? MULT_SPENT : '█', {
        fg: temp ? fill : track,
      });
    }
  }

  /**
   * Today's broker notice, or null. Scoped to the day it happened on rather than a timer:
   * "the broker closed you out" is news about that session, and a countdown would have the
   * explanation disappearing while the player is still trying to understand it.
   */
  private liquidationNotice(
    s: GameState,
  ): { reason: string; realized: number; body: string[] } | null {
    const l = s.lastLiquidation;
    if (!l) return null;
    const at = new Date(BASE_GAME_EPOCH_MS + l.atMs * INGAME_SPEED);
    const now = this.engine.engine.inGameNow();
    if (
      at.getFullYear() !== now.getFullYear() ||
      at.getMonth() !== now.getMonth() ||
      at.getDate() !== now.getDate()
    ) {
      return null;
    }
    const margin = s.marginDebt > 0;
    return {
      reason: l.reason,
      realized: l.realized,
      body: margin
        ? ['Positions closed', 'at market to cover', 'the margin loan.']
        : ['All positions were', 'closed at market.'],
    };
  }

  // ---- mail client (F1) ----

  /** newest first, matching the modern inbox */
  private inbox(s: GameState): EmailItem[] {
    return [...s.emails].reverse();
  }

  private drawMail(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;
    const mail = this.inbox(s);
    this.mailSel = Math.min(this.mailSel, Math.max(0, mail.length - 1));

    // `openEmailId` can name a letter that isn't there (a save loaded from another run);
    // require the message itself, or the reader draws nothing and the inbox is unreachable.
    if (s.openEmailId !== null && mail.some((m) => m.id === s.openEmailId)) {
      this.drawMailReader(t, s);
      return;
    }

    const unread = mail.filter((m) => !m.read).length;
    t.box(0, 1, W, 21, { fg: C.grey }, ` INBOX — ${mail.length} MSG, ${unread} UNREAD `);
    t.str(2, 2, 'FROM', { fg: C.cyan });
    t.str(26, 2, 'SUBJECT', { fg: C.cyan });

    if (mail.length === 0) {
      t.str(3, 4, 'No mail.', { fg: C.dgrey });
      return;
    }

    // 17 list rows fit between the header (y=2) and the box floor (y=20)
    const top = 4;
    const rows = 17;
    if (this.mailSel >= top + rows) this.mailScroll = this.mailSel - rows + 1;
    if (this.mailSel < this.mailScroll) this.mailScroll = this.mailSel;
    const from = Math.max(0, Math.min(this.mailScroll, mail.length - rows));

    for (let i = 0; i < rows; i++) {
      const m = mail[from + i];
      if (!m) break;
      const y = top + i;
      const on = from + i === this.mailSel;
      const st = on ? { fg: C.black, bg: C.cyan } : { fg: C.grey, bg: C.black };
      t.strFit(1, y, ' ', W - 2, st);
      t.str(1, y, on ? '>' : ' ', st);
      // unread marker in bright white so it reads even unselected
      t.str(3, y, m.read ? '  ' : 'NEW', on ? { fg: C.blue, bg: C.cyan } : { fg: C.white });
      const mt = this.txt(m);
      t.strFit(7, y, mt.from, 19, st);
      t.strFit(27, y, mt.subject, W - 29, st);
      // The whole row is the target — from-column, subject, marker all open the same
      // letter. Without this the inbox was keyboard-only while every other list in the
      // terminal (menu bar, picker, link actions) answered the mouse.
      t.hit(1, y, W - 2, 1, `mail-row-${from + i}`);
      this.mouse.on(`mail-row-${from + i}`, () => this.openMail(from + i));
    }
  }

  /**
   * Message reader. Link actions are a selectable list below the body rather than
   * inline buttons: the claim-seed link *is* the onboarding entry point, so it has to
   * be impossible to miss. Enter activates; unknown actions are shown as inert text,
   * never as a button that does nothing.
   */
  private drawMailReader(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;
    const m = s.emails.find((e) => e.id === s.openEmailId);
    if (!m) {
      // The letter went away underneath us (loaded into another run, say). Nothing to
      // report closed, so just fall back to the list.
      return;
    }

    t.box(0, 1, W, 21, { fg: C.grey }, ` MESSAGE ${m.id} `);
    const mt = this.txt(m);
    t.strFit(2, 2, `FROM:  ${mt.from}`, W - 4, { fg: C.yellow });
    t.strFit(2, 3, `SUBJ:  ${mt.subject}`, W - 4, { fg: C.white });
    t.hline(1, 4, W - 2, '─', { fg: C.dgrey });

    const segs = this.segments(m);
    // The link actions are lifted out of the prose into the LINKS block below, so the text
    // halves have to close up where they were. Joining with a space put a stray line there:
    // the uncle's letter has the claim link on its own paragraph, and "…future.\n\n" + " " +
    // "\n\nOnce…" is a line containing one space, which Term.wrap keeps as a blank row.
    //
    // Collapse 3+ newlines to 2 as well. Removing a whole paragraph's worth of markup leaves
    // the newlines from BOTH sides of it (\n\n + \n\n = three blank rows); two is the
    // paragraph break the letter was written with. Mid-sentence links are unaffected, since
    // Term.wrap collapses runs of spaces anyway.
    const bodyText = segs
      .filter((g) => g.kind === 'text')
      .map((g) => (g as { text: string }).text)
      .join('')
      .replace(/\n{3,}/g, '\n\n');
    const bodyLines = Term.wrap(bodyText, W - 4);
    const maxBody = 12;
    if (bodyLines.length > maxBody) {
      this.mailScroll = Math.max(0, Math.min(this.mailScroll, bodyLines.length - maxBody));
    } else {
      this.mailScroll = 0;
    }
    for (let i = 0; i < maxBody; i++) {
      const line = bodyLines[this.mailScroll + i];
      if (line !== undefined) t.strFit(2, 5 + i, line, W - 4, { fg: C.grey });
    }
    if (bodyLines.length > maxBody) {
      t.strRight(0, 5 + maxBody - 1, ' SCROLL ', W, { fg: C.black, bg: C.dgrey });
    }

    t.hline(1, 18, W - 2, '─', { fg: C.dgrey });
    t.str(2, 18, ' LINKS ', { fg: C.cyan });

    const actions = segs
      .filter((g) => g.kind === 'action')
      .map((g) => g as Extract<EmailSegment, { kind: 'action' }>);
    if (actions.length === 0) {
      t.str(2, 19, '(no actions)', { fg: C.dgrey });
    } else {
      this.actionSel = Math.min(this.actionSel, actions.length - 1);
      let x = 2;
      actions.forEach((a, i) => {
        const known = this.engine.engine.isKnownLinkAction(a.action.name);
        // `label` is the player-facing text; `raw` is only for rendering an *unknown*
        // action as inert literal text so a typo never becomes a dead button.
        const label = known ? a.action.label : `${a.action.raw} (unavailable)`;
        // A spent action drops out of yellow: once the offer is taken there is nothing left
        // to press, and leaving it yellow invites a click that only earns a refusal.
        // Brackets mark it inert — the text-mode idiom for "this is not a control".
        const live =
          known && this.engine.engine.linkActionAvailable(a.action.name, a.action.payload);
        const on = live && i === this.actionSel;
        const st = !live
          ? { fg: C.dgrey, bg: C.black }
          : on
            ? { fg: C.black, bg: C.yellow }
            : { fg: C.yellow, bg: C.black };
        const text = live ? ` ${label} ` : `[ ${label} ]`;
        t.strFit(x, 19, text, W - x - 1, st);
        // Only a live action is a control. A spent or unknown one gets no region at all
        // rather than a region whose handler refuses: the grey brackets already say it
        // is not pressable, and a click that quietly does nothing is worse.
        if (live) {
          const id = `link-${i}`;
          t.hit(x, 19, text.length, 1, id);
          this.mouse.on(id, () => this.runLink(a.action));
        }
        x += text.length + 2;
      });
    }
  }

  /**
   * The letter's text as it should read NOW. Resolved from mail.json when the letter
   * carries a key, so editing a letter updates the ones already in the inbox; otherwise
   * the stored snapshot. See emailText().
   */
  private txt(m: EmailItem): { from: string; subject: string; body: string } {
    return emailText(m);
  }

  private segments(m: EmailItem): EmailSegment[] {
    return parseEmailBody(this.txt(m).body).map((seg) =>
      seg.kind === 'action' && !this.engine.engine.isKnownLinkAction(seg.action.name)
        ? { kind: 'text' as const, text: seg.action.raw }
        : seg,
    );
  }

  private openSelectedMail(): void {
    this.openMail(this.mailSel);
  }

  /** Open the letter at `index` in the newest-first inbox, moving the cursor with it. */
  private openMail(index: number): void {
    const m = this.inbox(this.state)[index];
    if (!m) return;
    this.mailSel = index;
    this.mailScroll = 0;
    this.actionSel = 0;
    this.engine.dispatch({ type: 'readEmail', id: m.id });
  }

  /**
   * Dismiss the open message. One method, because the close is an *event*: Uncle Ray's
   * letter is queued off `emailClosed`, so forgetting to report it would strand the intro
   * on the landlord's letter. The engine clears `openEmailId` as part of the command —
   * there is no local copy to fall out of sync with.
   */
  private closeOpenMail(): void {
    const id = this.state.openEmailId;
    this.mailScroll = 0;
    if (id !== null) this.engine.dispatch({ type: 'closeEmail', id });
  }

  /** How many link-actions the letter currently open carries (0 = nothing to select). */
  private mailActionCount(s: GameState): number {
    const m = s.emails.find((e) => e.id === s.openEmailId);
    return m ? this.segments(m).filter((g) => g.kind === 'action').length : 0;
  }

  private activateAction(): void {
    const m = this.state.emails.find((e) => e.id === this.state.openEmailId);
    if (!m) return;
    const actions = this.segments(m).filter((g) => g.kind === 'action');
    const a = actions[this.actionSel];
    if (!a) return;
    this.runLink((a as Extract<EmailSegment, { kind: 'action' }>).action);
  }

  /**
   * Run one link action by name. Both input paths go through here — the keyboard
   * presses the *selected* action, a mouse click presses *whichever region was hit* —
   * so neither can report success differently from the other.
   */
  private runLink(act: EmailAction): void {
    if (!this.engine.engine.isKnownLinkAction(act.name)) {
      this.message = `ACTION "${act.name}" NOT AVAILABLE.`;
      return;
    }
    const res = this.engine.engine.runLinkAction(act.name, act.payload);
    this.message = res.ok ? 'DONE.' : (res.message ?? 'FAILED.');
  }

  // ---- finance (F2) ----

  /**
   * The routes FINANCE offers. Derived rather than hardcoded: the business account only
   * means anything once the warehouse is unlocked, and advertising a route into an
   * account you cannot use is advertising a control that refuses.
   *
   * Savings appears only as a *destination*. It is the progression currency and it is
   * one-way, so there is no route out of it — and the engine refuses one anyway.
   */
  /**
   * `from` is `AccountId`, not `AccountName`, because savings is never a source. The narrow
   * type is what makes `transfer` accept `r.from` without a cast in the branch that uses it.
   */
  private xferRoutes(): { label: string; from: AccountId; to: AccountName }[] {
    const warehouse = this.state.warehouseUnlocked;
    const routes: { label: string; from: AccountId; to: AccountName }[] = [];
    if (warehouse) {
      routes.push(
        { label: 'BUSINESS → BROKERAGE', from: 'business', to: 'brokerage' },
        { label: 'BROKERAGE → BUSINESS', from: 'brokerage', to: 'business' },
      );
    }
    routes.push(
      ...(warehouse
        ? [{ label: 'BUSINESS → SAVINGS', from: 'business' as const, to: 'savings' as const }]
        : []),
      { label: 'BROKERAGE → SAVINGS', from: 'brokerage', to: 'savings' as const },
    );
    return routes;
  }

  /**
   * Send the selected route. Savings goes through `cashOut`, never `transfer`:
   * cashOut is the only writer to the ladder, so it also syncs slots and fires the
   * back-rent beat. Routing savings through `transfer` would move the money and skip
   * both — the engine refuses it now, so this is the only way through.
   */
  private runTransfer(): void {
    const routes = this.xferRoutes();
    const r = routes[this.xferSel % routes.length];
    if (!r) return;
    const amount = this.xferAmount;
    const res =
      r.to === 'savings'
        ? this.engine.dispatch({ type: 'cashOut', from: r.from, amount })
        : this.engine.dispatch({ type: 'transfer', from: r.from, to: r.to, amount });
    this.message = res.ok ? `SENT $${amount.toFixed(2)}  ${r.label}` : (res.message ?? 'FAILED.');
  }

  private txTime(atMs: number): string {
    const d = new Date(BASE_GAME_EPOCH_MS + atMs * INGAME_SPEED);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  private drawFinance(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;
    t.box(0, 1, W, 21, { fg: C.grey }, ' FINANCE — ACCOUNTS & TRANSFERS ');

    const rows: [string, string, number][] = [
      ['BROKERAGE', money(s.accounts.brokerage), s.accounts.brokerage],
      ['SAVINGS', money(s.accounts.savings), s.accounts.savings],
      ['EQUITY', money(this.engine.engine.equity()), this.engine.engine.equity()],
    ];
    if (s.warehouseUnlocked) {
      rows.splice(2, 0, ['BUSINESS', money(s.accounts.business), s.accounts.business]);
    }
    rows.forEach(([label, value, amount], i) => {
      const y = 2 + i;
      t.str(2, y, label, { fg: C.cyan });
      // A negative balance is the point of the tutorial, not an error — red says
      // "this needs attention" without pretending the run is broken.
      t.strRight(0, y, `${value} `, 30, { fg: amount < 0 ? C.red : C.white });
    });
    const after = 2 + rows.length;
    if (s.marginDebt > 0) {
      t.str(2, after, 'MARGIN DEBT', { fg: C.cyan });
      t.strRight(0, after, `${money(s.marginDebt)} `, 30, { fg: C.red });
    }

    // Transfers sit directly under the accounts rather than on a second page: finance is
    // the place you move money, so it should be on the screen you land on, not behind a
    // mode switch. Two rows only — the ledger below is the other thing this screen is
    // for, and six rows of route list would cost it half its history.
    const ty = after + (s.marginDebt > 0 ? 2 : 1);
    const routes = this.xferRoutes();
    if (this.xferSel >= routes.length) this.xferSel = 0;
    const route = routes[this.xferSel];
    t.hline(1, ty, W - 2, '─', { fg: C.dgrey });
    t.str(2, ty, ' TRANSFERS ', { fg: C.cyan });
    // Inset by the frame, not flush to column 0/79: `strRight` paints the string's own
    // padding, so a full-width run here erases the box's right border on that row.
    t.strRight(
      1,
      ty,
      `UP/DN ROUTE   ,/. AMOUNT   ENTER SEND   AMOUNT ${money(this.xferAmount)} `,
      W - 2,
      { fg: C.dgrey },
    );
    if (route) {
      // The source balance rides along on the selected row, so "insufficient funds" is
      // something the player can see coming instead of discovering on ENTER.
      // accounts is keyed by AccountName; an AccountId is a subset of it, so widen to read.
      const avail = this.state.accounts[route.from as AccountName];
      t.str(2, ty + 1, `▸ ${route.label}`, { fg: C.yellow });
      t.strRight(0, ty + 1, `AVAILABLE ${money(avail)} `, 44, {
        fg: avail >= this.xferAmount ? C.white : C.red,
      });
    }

    // Bill block sits under the transfers, on its own so the fail state stays visible.
    const by = ty + 2;
    t.hline(1, by, W - 2, '─', { fg: C.dgrey });
    // While the back rent stands there IS no next bill, so printing a countdown would be
    // a lie (and billDueInMs() is Infinity, which renders as "InfinityD"). Say what the
    // grace period actually is instead, and name the number that ends it.
    if (this.engine.engine.billOnHold) {
      const owed = this.engine.engine.debtOutstanding;
      t.str(2, by + 1, `BACK RENT  ${money(owed)} OWED — bank it to start paying rent`, {
        fg: C.red,
      });
    } else {
      t.str(
        2,
        by + 1,
        `NEXT BILL  ${money(s.billAmount)}  DUE IN ${this.engine.engine.billDueInMs() === 0 ? 'NOW' : this.dueString()}`,
        {
          fg: C.yellow,
        },
      );
    }
    if (this.engine.engine.canDeferBill()) {
      t.str(2, by + 2, `DEFER FEE ${money(this.deferCost())}  [D]`, { fg: C.green });
    }

    t.hline(1, by + 3, W - 2, '─', { fg: C.dgrey });
    t.str(2, by + 3, ' LEDGER ', { fg: C.cyan, bg: C.black });

    // Moves between Jared's own accounts are not P&L (see ledger.ts).
    const pnl = s.transactions.filter(isPnl);
    const pending = pnl.filter((x) => x.status === 'pending').reverse();
    const settled = pnl.filter((x) => x.status === 'settled').reverse();
    const all = [
      ...pending.map((x) => ({ ...x, pending: true })),
      ...settled.map((x) => ({ ...x, pending: false })),
    ];
    const top = by + 4;
    const room = 20 - top;
    if (all.length === 0) {
      t.str(3, top, 'No transactions yet.', { fg: C.dgrey });
      return;
    }
    for (let i = 0; i < room && i < all.length; i++) {
      const tx = all[i];
      const y = top + i;
      // Sign follows the ledger's contract: positive is money in, negative is money
      // out. Zero (a waived bill) carries no sign, so it cannot read as a deposit.
      const amt = `${tx.amount > 0 ? '+' : tx.amount < 0 ? '-' : ''}${money(Math.abs(tx.amount))}`;
      t.strFit(2, y, this.txTime(tx.atMs), 18, { fg: C.dgrey });
      t.strFit(20, y, `${tx.label}${tx.pending ? ' (PENDING)' : ''}`, 38, {
        fg: tx.pending ? C.dgrey : C.grey,
      });
      t.strRight(0, y, `${amt} `, W, {
        fg: tx.amount > 0 ? C.green : tx.amount < 0 ? C.red : C.grey,
      });
    }
  }

  private dueString(): string {
    const ms = this.engine.engine.billDueInMs();
    // Mirrors trading.component.ts. Without this a disarmed schedule (back-rent grace,
    // or a maxOccurrences stop) formats Infinity as "InfinityD" on screen.
    if (!Number.isFinite(ms)) return '—';
    const hrs = Math.floor(ms / 3_600_000);
    if (hrs >= 24) return `${Math.floor(hrs / 24)}D ${hrs % 24}H`;
    return `${hrs}H ${Math.floor((ms % 3_600_000) / 60_000)}M`;
  }

  private deferCost(): number {
    return this.engine.engine.deferBillCost();
  }

  private drawStatusBar(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;

    // Help draws its own footer and must not inherit the app underneath it: the desk
    // bar advertises B BUY / S SELL / ESC EXIT, none of which are live on this screen,
    // and a footer that names dead keys is the same lie as a dead button.
    if (this.app === 'help') {
      // Help draws its own footer and must not inherit the app underneath it: the desk
      // bar advertises B BUY / S SELL / ESC EXIT, none of which are live on this screen,
      // and a footer that names dead keys is the same lie as a dead button. It goes through
      // the same renderer as everyone else now, with no keys — row 23 stays blank rather
      // than being recycled for something else, which is how it became a junk drawer.
      this.drawBarRows(
        t,
        { label: ' HELP ', state: topicTitle(this.helpFrom), keys: [], flags: [], msgBarBg: C.black },
        C.blue,
        C.white,
      );
      return;
    }

    // T24: red means "you cannot trade right now" — but only on the DESK, where that is
    // true and where the banner says so in words. Tried it on every screen first: a red
    // strip over the inbox explains nothing, because nothing on the mail screen is about
    // the market, and red-without-a-referent reads as an alarm. An unexplained alarm is
    // worse than no signal, so the colour stays where the meaning is.
    // After-hours keeps the blue bar on the desk too: it runs 4:00–9:30 and 16:00–20:00,
    // over half the game day, and a permanently amber banner is a banner nobody reads.
    const sess = this.engine.engine.session();
    const closed = sess === 'closed' && this.app === 'desk';
    // T26: out of hours the ladder may refuse new risk outright. The bar stays BLUE — the
    // market is open and prices are moving, this is a permission the player has not earned
    // yet, not an emergency. Red is reserved for "the market is shut"; the words carry the
    // difference, which is why three states do not need three colors.
    const ahGate = this.engine.engine.afterHours;
    const buysLocked = sess === 'after-hours' && !ahGate.unlocked;
    const barBg = closed ? C.red : C.blue;
    // Yellow on red is mud. The banner keeps its label/value hierarchy by going
    // monochrome-white when it is red, rather than by dimming one half of it.
    const accent = closed ? C.white : C.yellow;
    t.bar(22, barBg, C.white);
    this.drawBarRows(t, this.barModel(s, closed, buysLocked), barBg, accent);
  }

  /**
   * Paint rows 22–24 against the T27 column contract. Row 22: label at col 1, state from the
   * fixed state column truncated to leave room for accounts, accounts right-aligned. Row 23:
   * keys from col 1 truncated to leave room for flags, flags right-aligned. Both are skipped
   * when empty, so a screen with nothing to say does not draw a row of spaces.
   */
  private drawBarRows(t: Term, m: BarModel, barBg: number, accent: number): void {
    const W = TradingDosComponent.W;
    const right = m.accounts ? ` ${m.accounts} ` : '';

    t.str(1, 22, m.label, { fg: C.white, bg: barBg });
    if (m.state) {
      t.strFit(
        TradingDosComponent.BAR_STATE_COL,
        22,
        m.state,
        W - TradingDosComponent.BAR_STATE_COL - right.length,
        { fg: accent, bg: barBg },
      );
    }
    if (right) t.strRight(0, 22, right, W, { fg: C.white, bg: barBg });

    // Flags get the right end and keys are truncated around them: a long key list and a
    // long flag (`· BUYS LOCKED OUT OF HOURS`) used to concatenate into one dim string
    // that read as a single undifferentiated sentence.
    // An alert supersedes the ambient flags rather than sitting beside them: two right-hand
    // lines is one too many, and `· MARKET CLOSED` next to `MARGIN CALL` reads as a list of
    // equal trivia when only one of them is costing money.
    const flags = m.alert ? '' : m.flags?.length ? `  ${m.flags.join('  ')}` : '';
    const keys = m.keys.join('  ');
    if (keys || flags) {
      t.strFit(0, 23, keys, W - flags.length, { fg: C.dgrey });
      if (flags) t.strRight(0, 23, flags, W, { fg: C.dgrey });
    }
    if (m.alert) t.strRight(0, 23, `  ${m.alert}  `, W, { fg: C.lred });

    if (m.msgBarBg !== undefined) t.bar(24, m.msgBarBg, C.white);
    t.strFit(0, 24, `> ${this.message}`, W, { fg: C.white });
  }

  /**
   * What each app says on the bottom three rows. One switch, no hand-placed columns: the
   * geometry lives in `drawBarRows()` so every screen lines up with every other screen.
   */
  /**
   * The bar model with the broker warning stamped on. Applied in one place rather than in
   * each app's branch: a margin call is a fact about the account, not about whichever
   * screen happens to be open, and a branch that forgot it would be the only way to hide
   * it. The desk additionally explains it in the POSITIONS panel (see `drawRight`).
   */
  private barModel(s: GameState, closed: boolean, buysLocked: boolean): BarModel {
    const m = this.barModelFor(s, closed, buysLocked);
    if (s.marginCall) m.alert = '⚠ MARGIN CALL — DEPOSIT FUNDS';
    return m;
  }

  private barModelFor(s: GameState, closed: boolean, buysLocked: boolean): BarModel {
    if (this.app === 'mail') {
      if (s.openEmailId === null) {
        const mail = this.inbox(s);
        const m = mail[this.mailSel];
        return {
          label: ' MAIL ',
          state: m ? `${this.mailSel + 1}/${mail.length}  ${this.txt(m).subject}` : 'INBOX EMPTY',
          // No navKeys(), same reason as finance: this row is what you can do in the inbox,
          // and the menu bar already carries the way out.
          keys: ['TAB CYCLE', 'UP/DN SELECT', 'ENTER OPEN', 'ESC BACK'],
        };
      }
      const mail = this.inbox(s);
      return {
        label: ' READING ',
        state: `MESSAGE ${s.openEmailId} OF ${mail.length}`,
        // LEFT/RIGHT only moves a cursor that exists: a letter with no link-actions has
        // nothing to select, so naming the key would be the same lie as a dead button.
        keys: [
          'UP/DOWN SCROLL',
          ...(this.mailActionCount(s) > 0 ? ['LEFT/RIGHT ACTION'] : []),
          'ENTER GO',
          'ESC BACK',
        ],
      };
    }

    if (this.app === 'finance') {
      // The defer hint follows canDeferBill(): during the back-rent grace there is no bill
      // to defer, and advertising a key that refuses is the same lie as a dead button.
      return {
        label: ' FINANCE ',
        state: `BILL $${s.billAmount.toFixed(2)}  D ${this.dueString()}`,
        // No navKeys() here. The menu bar already carries every app switch, and this row is
        // the finance row: it says what you can do ON the finance screen. F2 MAIL / F3 DESK
        // at the end of it read as finance controls that happen to be called F-keys.
        keys: [
          ...(this.engine.engine.canDeferBill() ? ['D DEFER BILL'] : []),
          'UP/DN ROUTE',
          ',/. AMOUNT',
          'ENTER SEND',
        ],
      };
    }

    const sym = this.selectedSymbol(s) ?? '---';
    const cost = this.priceOf(sym) * this.qty;
    // Quoting a buy price the engine will refuse is the same lie as a live button on a
    // dead screen, so the state segment names the situation instead (T24).
    // The picker's keys replace the desk's while it is up: L LIST stopped doing anything
    // the moment the picker opened. A closed market refuses B *and* S; a locked after-hours
    // refuses B only, because selling to reduce risk still works (T26).
    return {
      label: ' DESK  ORDER ',
      state: this.deskOrderLabel(closed, this.engine.engine.session(), sym, cost),
      keys: this.picker
        ? ['UP/DN CHOOSE', 'ENTER LIST', 'ESC CANCEL']
        : [
            'UP/DN MOVE',
            'ENTER LIST',
            ...(closed || buysLocked ? [] : ['B BUY']),
            ...(closed ? [] : ['S SELL']),
            'W WATCH',
            ',/. QTY',
            // The exit is locked until the warehouse is met, so the row must not advertise
            // it — a key that does nothing when pressed is the same lie as a key listed that
            // was never wired up.
            ...(this.canLeaveTerminal() ? ['ESC EXIT'] : []),
          ],
      // The red bar already carries "you cannot trade", but colour alone is not a signal —
      // so the desk still says it in words, in the reserved flag column (T27).
      flags: this.picker ? [] : closed ? ['· MARKET CLOSED'] : buysLocked ? ['· BUYS LOCKED OUT OF HOURS'] : [],
      accounts: `CASH $${s.accounts.brokerage.toFixed(2)}  EQ $${this.engine.engine.equity().toFixed(2)}`,
    };
  }

  /**
   * App-switch keys that are actually open, as row-23 `F3 FINANCE` entries. Navigation is a
   * key like any other, so it belongs in the key list rather than concatenated onto the end
   * of it; the current app is excluded because it is not somewhere you can go.
   */
  private navKeys(): string[] {
    return APP_KEYS.filter((a) => a.id !== this.app && this.appOpen(a.id)).map(
      (a) => `${a.key} ${a.label}`,
    );
  }


  /**
   * What the desk's middle banner segment says about ordering right now (T24/T26).
   *
   * A quote is only shown for an order the engine would actually take: quoting a price the
   * broker will refuse is the same lie as a live button over a dead one. So the session's
   * state replaces the quote rather than sitting next to it.
   */
  private deskOrderLabel(closed: boolean, sess: string, sym: string, cost: number): string {
    if (closed) return 'MARKET CLOSED  ORDERS REFUSED';
    if (sess === 'after-hours') {
      const g = this.engine.engine.afterHours;
      if (!g.unlocked) {
        // Name the LEVEL, not the dollar figure — matching the broker's own refusal
        // (`unlockCopy`: "after-hours trading unlocks at level 2"), which already said it
        // this way while the banner beside it said "unlocks with savings". "With savings"
        // was also unactionable, and "$X SAVINGS" put a second price tag on screen next to
        // the desk's prices. Same ladder source, `LV.` shorthand as the chrome's `LV. n`.
        const lv = levelFor(g.threshold);
        return lv === null
          ? `AFTER HOURS  UNLOCKS AT $${g.threshold.toLocaleString()} SAVINGS`
          : `AFTER HOURS  UNLOCKS LV. ${lv}`;
      }
      return `AFTER HOURS  ORDERS CAPPED AT $${AFTER_HOURS_MAX_NOTIONAL.toLocaleString()}`;
    }
    return `BUY ${this.qty} ${sym}  $${cost.toFixed(2)}`;
  }
}
