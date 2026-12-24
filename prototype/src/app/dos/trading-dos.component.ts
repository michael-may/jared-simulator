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
import { PcSpeaker } from '../pc-speaker';
import { CrtAudio } from '../crt-audio';
import { modalDef, fillModal, ModalDef } from '../../engine/modal-content';
import { Session } from '../../engine/MarketCalendar';
import { AccountName, Bill, EmailItem, GameState } from '../../engine/types';
import { EmailAction, EmailSegment, parseEmailBody } from '../../engine/Rules';
import { emailText } from '../../engine/mail-content';
import { DosMouse } from './dos-mouse';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from '../../engine/Env';
import { C, DELIRIUM_RAMP, Style, rungCorrupt, TIER_RAMP, Term } from './term';
import {
  AFTER_HOURS_MAX_NOTIONAL,
  DEFAULT_ORDER_QTY,
  DELIRIUM_TIERS,
  STARTING_DEBT,
  multLevel,
} from '../../engine/GameEngine';
import { levelFor, levelOf } from '../../engine/ladder';
import { clockText, clockTextShort } from '../clock-text';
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
  /**
   * The DOTTED portion of the bar, 0..1 — how much has gone. A row at 0 is intact and a row at
   * 1 is entirely spent. Unchanged for MUL, which passes its progress straight through.
   *
   * Which END the solid part sits at is `bar`, not this: both rows say how much is gone, and
   * only the direction they say it in differs.
   */
  frac: number;
  /**
   * Which way the spent part eats in. 'spend' takes the LEFT cells and pushes the solid block
   * away from the label (MUL). 'keep' takes the RIGHT cells and leaves the solid block against
   * the label (LIQ).
   *
   * They are not interchangeable. A meter whose solid block retreats AWAY from its label reads
   * as being pushed rather than spent, which is why handing LIQ the multiplier's direction made
   * the liquidation bar animate backwards on the way down.
   */
  bar?: 'spend' | 'keep';
  /**
   * Which colour this row's fill is: an index into TIER_RAMP. For MUL that is the level, so
   * the colour says which tier you are AT. Omitted for a bar with no tiers, which draws in a
   * single neutral colour rather than borrowing a tier it does not have.
   */
  tone?: number;
  /**
   * A direct colour, bypassing TIER_RAMP. For gauges that are not on the tier ladder at all —
   * the liquidation gauge is green/yellow/red on how much room is left, which is a different
   * scale from the multiplier's four rungs and must not be indexed into it.
   */
  fg?: number;
  /**
   * A figure instead of cells. Setting this draws the label and the number and nothing else.
   * The realized-loss row is a number, and a bar drawn for a number would be a bar the player
   * has to read twice: once for the cells and once for the value that explains the cells.
   */
  value?: string;
  valueFg?: number;
  /**
   * A word taking the WHOLE remainder of the row in the row's colour, from where the cells would
   * start to the panel's last column; the columns it does not reach are filled with the dotted
   * gauge cell. Only LIQUIDATED uses it: the gauge's own cells are all dotted by then, so the
   * row would say "empty" without saying why — and centring the word inside the cells left a
   * dotted cell on either side that read as part of the word.
   */
  overlay?: string;
}

/**
 * What the three persistent bottom rows say (T27). One job per row, and nothing else:
 *   22 — identity + state (accent), accounts right-aligned. **Never keys.**
 *   23 — keys left, ambient system flags right-aligned.
 *   24 — the message line.
 *
 * `keys` is a list rather than a string on purpose. T24 established that a footer must never
 * advertise a key the engine will refuse (a closed market drops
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
   * A live broker warning, drawn on row **24** — the `>` status line — in red, REPLACING whatever
   * status text was there.
   *
   * Row 24, not row 23. Row 23 is that screen's KEY LIST, and a key row is the screen's control
   * list: it says what the player can do here. A margin call is not something the player can do,
   * and parked among `B BUY  S SELL  W WATCH` it read as one more key. The `>` line is where the
   * desk talks to the player, so the warning belongs there.
   *
   * It replaces the message rather than sharing the line. Two unrelated sentences on one row
   * compete, and truncating the pair to fit cut the WARNING once the message grew long — a
   * warning that an unimportant trade note can push off the screen is not a warning. The status
   * line has one voice, and while the account is being called it is this one.
   *
   * Red rather than a flag because it is the one ambient state that costs money every second it
   * is ignored, and because a dim `·`-prefixed line is the same colour as `· MARKET CLOSED`.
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
/**
 * The liquidation gauge's colour: green with room to spare, yellow as the maintenance line
 * comes up, red inside it. Module scope for the same reason as money() — two draws of the
 * same threshold would be free to disagree about where the warning starts.
 *
 * The break at 0.4 is a PRESENTATION choice, not a rule from the engine: the engine's two
 * lines are MARGIN_MAINT_RATIO (the call) and MARGIN_LIQ_RATIO (the close-out), and both are
 * already folded into `frac`. This only decides when the row changes colour on the way down.
 */
function riskFg(frac: number): number {
  return frac >= 1 ? C.lgreen : frac >= 0.4 ? C.yellow : C.lred;
}

function money(n: number): string {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Prose money: `$2,000`, no cents. For CARD text, where the figure is a number being argued
 * about rather than a balance being read. The cents are the difference between a line that fits
 * the measure and one that wraps under a six-figure balance, and nobody reads "twenty dollars"
 * as "twenty dollars and forty cents".
 *
 * Screens that report a BALANCE keep `money()` — a balance with rounded cents disagrees with the
 * ledger, and that disagreement is worse than a long word.
 */
function moneyPlain(n: number): string {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

/**
 * The finance screen's three regions. TAB moves between them and each owns UP/DN, so the
 * arrows mean one thing at a time and the screen says which region is listening.
 */
/**
 * The three regions TAB walks. The third used to be called `transfer`, after the accounts it
 * moved money between; there is one account now, so what it does is PAY a bill (or the back
 * rent) or CASH OUT to savings. The name follows the work, not the history.
 */
type FinSec = 'pending' | 'ledger' | 'pay';

/**
 * One row of the bottom box's destination list: a staged bill, or an account.
 *
 * A bill belongs in a DESTINATION list because that is what it is from the money's point of
 * view — somewhere the balance is going. Putting it there is what makes the bottom box one
 * interface for paying and transferring rather than two screens that happen to sit together.
 */
type XferDest = Payable | { kind: 'account'; to: AccountName };

/**
 * A row the player can put money toward: a scheduled bill, or the back-rent deficit.
 *
 * Back rent is a payable row rather than a bill in `state.bills` on purpose. A queued bill
 * is machinery — it has a due date, autopay collects it, deferring escalates it, missing it
 * penalises it, and the scheduler spawns more. The deficit is none of those things: it is a
 * one-time hole in savings with no date and nothing to escalate. Giving it a queue entry to
 * hang off would make `debugBillNow`, autopay and the deferral counter all able to act on
 * something that should never move on a timer.
 *
 * It is a PAYABLE row so the player meets it exactly like a bill — staged into the bottom
 * box, paid from an account — and the engine difference stays inside `payRow`.
 */
type Payable = { kind: 'bill'; bill: Bill } | { kind: 'debt' };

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
  /**
   * Half-period of a flashing tab, in ms — 1.1 s for a full on/off cycle.
   *
   * Deliberately slow. Anything at or above the 3 Hz photosensitivity threshold is a
   * hazard, and a fast blink on the one row that is on screen for every screen is the
   * kind of thing players learn to stop seeing within a minute. Around 1 Hz reads as a
   * warning light rather than a flicker.
   *
   * One rate for every tab that flashes, so two warnings side by side beat together
   * rather than drifting in and out of phase.
   */
  private static readonly TAB_BLINK_MS = 550;
  /** Three-letter month names, for the menu bar's MON DD date. */
  private static readonly MONTHS = [
    'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
    'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
  ] as const;
  /**
   * How close a bill has to be before FINANCE starts flashing, in elapsed ms.
   *
   * A bill enters the queue `leadMs` (60 s) before it is due, so anything at or above
   * that covers the whole payable window — the flash is on from the moment the bill
   * exists, which is the earliest honest moment to say so. 90 s leaves margin over the
   * lead WITHOUT swallowing a bill that has been deferred: deferral pushes the date out
   * by another `everyMs`, so a twice-deferred bill sits ~180 s out and should not be
   * waving from the bar while the player has all afternoon.
   *
   * TUNING NUMBER, not a designed one. The window it guards is short in real time — the
   * sim accumulates elapsedMs at wall-clock speed, so 60 s of lead is about a minute at
   * the desk, which is exactly why the warning has to start at the beginning of it.
   */
  private static readonly BILL_FLASH_LEAD_MS = 90_000;
  /**
   * The STATUS box's first bar row and last usable row. The divider that carries the box title
   * is `STATUS_START - 1`, so the title, the rule and the first bar are one fact rather than
   * three numbers that can drift — the same reason a UI mark is derived from the constant it
   * marks rather than written beside it.
   *
   * Row 13 is the last row the POSITIONS panel can paint (drawRight breaks at y > 12 and a
   * position is two rows), so 15 leaves exactly one blank row between the two boxes.
   */
  private static readonly STATUS_START = 15;
  /**
   * The LAST INTERIOR row, one above the bottom border — not one less than it, which is what
   * this was. `drawFrame` puts the frame's bottom rule on row 21 and both panels share it, so
   * the right column's inside is rows 1..20 and 20 was a blank row sitting under REAL inside a
   * box that claimed to end at REAL. A spare row under the bottom row is not padding; it is
   * the box drawing its own second bottom edge.
   */
  private static readonly STATUS_LAST = 20;
  /**
   * The screens `state.dosScreen` may name. A save is user-editable localStorage and the
   * vocabulary changes between builds, so the value is checked against the real screen list
   * before it is used as one — an unknown name would leave the terminal drawing nothing.
   */
  /**
   * The session bar: one background per market state, and the ink that survives on each.
   *
   * `ink` and `accent` are stored WITH the background because legibility is a property of the
   * pair. The bar used to hardcode `C.white` for its text and swap only the background, which
   * was fine while the two backgrounds were blue and red — both dark. A yellow bar breaks that:
   * white on yellow is the brightest possible mistake, the bar goes bright and every word on it
   * vanishes.
   *
   * Two of the three go monochrome. Yellow-on-red is mud, and on yellow there is no accent that
   * stays readable while still reading as a different weight — so the label and the state
   * separate by POSITION (the state column is fixed) rather than by colour. That is the same
   * call the red bar already made.
   *
   * Keyed by `Session`, so a fourth session is a compile error rather than a bar that silently
   * keeps the morning's blue.
   */
  private static readonly SESSION_BAR: Record<Session, { bg: number; ink: number; accent: number }> = {
    // Blue: the market is open and the player may trade. Yellow text, as it always was.
    'regular': { bg: C.blue, ink: C.white, accent: C.yellow },
    // Yellow: prices are moving but the desk is not the full desk. BLACK text — the only ink
    // that reads on yellow at this brightness.
    'after-hours': { bg: C.yellow, ink: C.black, accent: C.black },
    // Red: shut. Reserved for this and nothing else.
    'closed': { bg: C.red, ink: C.white, accent: C.white },
  };

  private static readonly RESUME: readonly DosApp[] = ['mail', 'desk', 'finance', 'help'];

  /** close-price history per symbol, newest last (see the note above) */
  private readonly closes = new Map<string, number[]>();
  private readonly lastSeen = new Map<string, number>();

  /**
   * Where the terminal opens. `state.dosScreen` is the answer, with 'mail' as the floor:
   * a NEW run has an unread letter whose link action is the whole onboarding arc, and a
   * player who lands on an empty desk has to go hunting for the one thing that moves the
   * game forward.
   *
   * It is read in the constructor rather than initialized here: a field initializer cannot
   * read a constructor-injected service (TS2729), and 'mail' is already the right floor for
   * a run with nothing saved. The value is checked against `RESUME` rather than cast, since
   * the engine stores a plain string and a save can name a screen this build has never
   * heard of — which would leave the terminal drawing no screen at all.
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
   * There is no field for this any more. A card is **`state.modal`**, raised through dispatch
   * and read back off state, because the clock is held while a modal is up and a view latch the
   * engine never hears about would be a card drawn over a running game. See `activeNote`.
   */
  /**
   * Token values for the card that is up. Only the two clamp cards carry tokens — the rest are
   * static prose and ignore this — so it is set alongside the raise and nowhere else.
   *
   * VIEW state, and deliberately not on `GameState`: the engine stores an id and never learns
   * what fills it, so the numbers live here and the join happens at the one place that draws.
   * Cleared by `closeNote`, never by a bare assignment, so a card can never inherit the
   * numbers from the card it replaced.
   */
  private introValues: Record<string, string | number> = {};
  /**
   * What each card says when the player answers it with Escape. Keyed by modal key so a card
   * cannot borrow another card's line — this used to be one hard-coded string, which meant
   * every card except the Finance one answered "STAYING ON FINANCE" to a player who had not
   * been on Finance. A card that misreports what it just asked is worse than no card.
   */
  private static readonly ESC_REPLY: Record<string, string> = {
    // ⚠ Was "STAYING ON FINANCE.", which was true only while the card also SENT the player
    // there. It does not any more (see `syncTradeNote`), so the line answered a question the
    // card never asked — the player was at the desk the whole time. Same shape as the
    // debt-goal card below: the card holds the clock, so the reply says the clock is running,
    // and it names the key, because that is the whole thing the card is pointing at.
    'finance-accounts': 'CLOCK RUNNING. F4 FOR FINANCE.',
    'desk-unaffordable': 'NO TRADE — NOTHING WAS BOUGHT.',
    'desk-short': 'STILL SHORT.',
    // The card's own promise, kept: it said the clock was held, so the reply says it is now
    // running. "NOTED." would leave the player unable to tell whether reading cost them time.
    'desk-liquidation': 'CLOCK RUNNING.',
    // Same promise, same reasoning. This one is asked BEFORE anything has been taken, so the
    // reply also names what is still true: the position is still open and the bar is still there.
    'desk-margin': 'CLOCK RUNNING. THE BAR IS STILL ON YOUR SCREEN.',
    // Same promise kept. This one points at a key, so the reply names where the player is
    // going rather than only that time resumed — "NOTED." would leave F4 unmentioned.
    'desk-debt-goal': 'CLOCK RUNNING. F4 FOR FINANCE.',
  };
  /** Latch for the "you just traded, here is where money lives" note. Never re-arms. */
  private tradeNoteSeen = false;
  /**
   * Latch for the short-selling card. Never re-arms, and deliberately NOT persisted: it rides
   * the same session-local rule as `tradeNoteSeen`, so a reload can show it once more rather
   * than a save carrying a key that prose no longer has.
   */
  private shortNoteSeen = false;
  /**
   * Latches for the two ORDER SIZED DOWN cards — one each.
   *
   * Shown ONCE, then the bottom status carries it. The card's whole job is to teach that `,`
   * and `.` set the quantity; once it has been read, a card on every clamped order is noise
   * sitting on top of the trade the player is actually making. And the first clamp is a gift
   * anyway: MOD at $128.50 against $1,000 of seed money cannot carry the desk's default 10
   * shares, so the very first buy is the lesson arriving by itself.
   *
   * TWO latches rather than one, despite the shared title. The cards teach different mechanics
   * — the buy card is the margin ceiling, the sell card is that a clamped sell did NOT short
   * you — and a single latch would let whichever came first silence the other for the run.
   *
   * Session-local and NOT persisted, for the reason `shortNoteSeen` gives: a reload may show a
   * teaching card once more, rather than a save carrying a key the prose no longer has.
   */
  private clampBuySeen = false;
  private clampSellSeen = false;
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
  /** Index into the PENDING list — bills only. Transfers have their own section now. */
  private finSel = 0;
  /**
   * Which section of the finance screen has the keyboard.
   *
   * One cursor used to span every actionable row on the screen — bills, then transfer
   * destinations — which meant the thing you could DO was interleaved with a list you were
   * reading, and the transfer was drawn at the bottom of the PENDING column where it read
   * as one more bill. TAB gives each region its own focus, so UP/DN means one thing at a
   * time and the screen says which region is listening.
   */
  private finSec: FinSec = 'pending';
  /**
   * The account the strip has highlighted — the SOURCE of the transfer being set up.
   *
   * The strip used to be a readout: three balances, nothing you could point at. The routes
   * you could act on lived in a flat list under the bills, so "move money" meant scrolling
   * past whatever was owed to find `BROKERAGE → SAVINGS` written out in full. Naming the
   * account first and then choosing where it goes is the order the player thinks in, and it
   * gives the strip's dead space a job.
   *
   * SAVINGS is never here: it is the ladder currency and one-way, so there is no route out
   * of it and the engine refuses one. MARGIN is a debt, not an account you hold.
   */

  /** Which destination the TRANSFER section has selected. */
  private finTo = 0;
  /**
   * The bill ENTER staged into the bottom box, if any.
   *
   * Staging rather than paying on ENTER, because `payBill` used to decide the source for you
   * — brokerage first, business overflow, savings never — and the player had no say in which
   * account went short. Staging moves the decision to the box where the source is already a
   * control (LEFT/RIGHT), at the cost of one keystroke on the common path.
   *
   * Held by id and re-resolved through `stagedBill()`, never trusted directly: a staged bill
   * can be paid in full, miss, or leave the queue underneath the cursor.
   */
  private finStaged: Payable | null = null;
  /**
   * The shared amount field. **0 means FULL** — ENTER on a bill pays the whole remainder
   * unless the player has dialled a smaller figure.
   *
   * It used to default to $100, which made ENTER on a $250 bill pay in PART: the player
   * selects a bill, presses PAY, and half of it quietly stays owed. The common case has to
   * be the default, and paying in part is the exception you opt into by dialling down.
   */
  private xferAmount = 0;
  /**
   * Line offset into the settled-ledger column.
   *
   * A PAGE offset, not a line one, while the ledger was reached with PGUP/PGDN — and those
   * keys are not reliably present on laptop and compact keyboards, so the one column you
   * could read back through was the one column whose keys might not exist. TAB to the
   * ledger and UP/DN scroll it a line at a time instead: every keyboard has arrows.
   */
  private ledTop = 0;

  private readonly sel = { desk: 0 };
  /**
   * The BUY/SELL quantity for the SELECTED slot — a window onto `state.orderQty`, not a copy.
   *
   * It was a plain field seeded to 10, and that seeded value was re-applied every time this
   * component was constructed. The desk is torn down whenever the phase changes, so walking to
   * the warehouse and back — or reloading — reset every slot to 10, whatever the player had
   * dialled. `dosScreen` had exactly this problem and was already moved into the save for
   * exactly this reason (`openEmailId` is the precedent); the quantity is a fact about the
   * player's order and belongs in the same place.
   *
   * An accessor rather than a field so that no reader has to know: every `,` / `.` / `[` / `]`
   * handler, the order confirmation and the QTY readout keep working unchanged, and switching
   * slots picks up that slot's own figure for free.
   */
  private get qty(): number {
    return this.engine.engine.state.orderQty[this.sel.desk] ?? DEFAULT_ORDER_QTY;
  }
  private set qty(n: number) {
    this.engine.engine.state.orderQty[this.sel.desk] = n;
  }
  private message = 'READY.';

  // mail client state
  private mailSel = 0;
  // Which letter is open is `state.openEmailId`, not a field here. It used to be local,
  // and a reload (or a warehouse round-trip) tore the view down before `closeEmail` could
  // be dispatched — stranding the intro on Larry's letter, since Uncle Cornelius's rule is
  // `once: true` and waits on that close. Engine state comes back with the save.
  private mailScroll = 0;
  private actionSel = 0;

  private raf = 0;
  private mouse!: DosMouse;
  /**
   * The picture as currently in the DOM, so an unchanged frame can skip the write.
   *
   * MEASURED, not assumed: on a live world (`elapsedMs` moving 941 ms/s) **92.1% of frames
   * produced a byte-identical buffer** — 221 of 240. Every one of those still tore the whole
   * terminal down, rebuilt it, re-laid it out, re-painted it and re-blurred the entire CRT
   * surface, because `.dos-crt` carries `filter: blur(1px)` plus a two-layer text glow. That is
   * compositor work, which is why it showed up as a laggy screen with an almost-idle CPU: a JS
   * profile cannot see it, and the first profile I ran found nothing here.
   *
   * Skipping an identical write cannot change what the player sees — the DOM already holds those
   * exact bytes.
   */
  private lastHtml: string | null = null;

  /* `exitView` lived here and was bound to the shell's `toggleDos()`, which swapped the
     whole presentation for the modern interface. ESC now leaves the DESK (see leaveDesk);
     nothing in this component changes which machine the game is played on. */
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
    private readonly speaker: PcSpeaker,
    private readonly crt: CrtAudio,
  ) {
    // Resume the screen the player left. Checked against the real screen list rather than
    // cast, because a save is user-editable localStorage and an unknown name would leave the
    // terminal drawing no screen at all.
    const saved = this.engine.engine.state.dosScreen;
    if (TradingDosComponent.RESUME.includes(saved as DosApp)) {
      this.restoreApp(saved as DosApp);
      // The card may have been raised while the player was in the warehouse, where nothing
      // here was on screen to send them anywhere. Coming back to the computer is the moment
      // the trip becomes possible, so this is where it happens.
      this.funnelToDebtGoal();
    }
  }

  /**
   * Send the player to FINANCE to pay the landlord back — ONCE.
   *
   * The congratulations card says "go to F4", but a card is a thing you read and a trip is a
   * thing you take, and the two only line up when the desk is already the thing on screen.
   * Two ways the two come apart, and one rule that covers both:
   *
   *  - **In DOS**, ENTER on the card takes you straight there (see the card branch in `onKey`):
   *    locked clock to locked clock, no market moves in between.
   *  - **In the warehouse** the same card fires — `tick()` only bails on menu/gameover/credits,
   *    so prices move while the player is walking about — and there is no FINANCE app to go to.
   *    They may close it and stay in the warehouse for an hour. The desk entry above funnels
   *    them the next time they sit down.
   *
   * Keyed on FACTS ABOUT STATE rather than on "the card was dismissed", because the thing worth
   * acting on is that the rent is still owed and the money to clear it is finally there. A card
   * the player never saw, or saw and ignored, still leaves that fact true — and a latch of its
   * own, because a funnel that re-fired every time they opened the desk would be a hijack.
   */
  private funnelToDebtGoal(): void {
    const e = this.engine.engine;
    const s = e.state;
    if (s.flags['debtFunnel']) return;
    // A card that is up is not a screen to navigate away from — `setApp` would retire it, which
    // is the same automatic dismissal this funnel is otherwise careful never to cause. The
    // facts below are durable, so this DEFERS instead of spending the latch: a resume that
    // happened to land on a card waits for the next one rather than losing the trip for good.
    if (s.modal) return;
    // `savings < 0` IS the back rent: savings opens at −$2,000 and nothing moves it back down,
    // so it is still owed exactly while it is still negative. Clearing it is what `cashOut` does.
    if (e.liquid < STARTING_DEBT || s.accounts.savings >= 0) return;
    s.flags['debtFunnel'] = true;
    this.setApp('finance');
  }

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
    this.raiseNote('desk-seed');
  }

  /**
   * The first transaction introduces FINANCE. Deliberately after the trade, not with the
   * seed money: the accounts only become interesting once there is money moving between
   * them, and a note explaining a screen is worth less on a screen you have not used.
   *
   * Latched on holding a position, which is the observable fact that a trade happened —
   * the desk has one slot to start, so buying IS the first transaction. Never re-arms:
   * a player who sells back down to nothing has still had their first trade.
   *
   * ⚠ RULING REVERSED (2026-12-30): this raises the card and stays put. It used to call
   * `setApp('finance')` first, on the reasoning that a note explaining a screen is worth
   * more ON that screen. That is the wrong trade — the desk is where the player just spent
   * their money and is reading the fill, and a screen switch underneath their first trade
   * takes the one moment they were looking at somewhere else. FINANCE sits at F4 in the menu
   * bar on every screen, so the card points at a place the player can already reach.
   *
   * The card itself stays, because it is the only place CASH and SAVINGS are glossed and the
   * only place the player is told that savings is the ladder. Losing the trip is not licence
   * to lose that; if the card ever goes, the glossary has to move first.
   */
  private syncTradeNote(s: GameState): void {
    // deskTrades rather than positions.length: the counter is the fact that a trade
    // happened, and it stays true after the player sells back down to flat. A short sold
    // into existence is a trade too, and one that closes again leaves no position at all.
    const holding = s.deskTrades > 0;
    // The card introduces a SCREEN, so it only fires once that screen exists. A trade that
    // happens while FINANCE is still gated has to wait for the gate rather than be spent on
    // a tab that is not there — `tradeNoteSeen` stays false until both are true.
    // And it waits its turn behind a card that is already up. `setApp` closes the card, so
    // firing over another note would silently delete it: a player whose FIRST action is a sell
    // opens a short and trades at once, and both notes want the screen — the short card lost
    // and the player was never told what instrument they had just bought themselves into.
    // Not latching here is the point: the card is deferred, not spent — so this branch must
    // leave `hadPosition` alone too. Folding it in above would mark the note as seen on the
    // way past, and the finance intro would be skipped for exactly the player it matters to.
    //
    // ⚠ The `setApp` guard above existed to stop a card being retired by a screen switch that no
    // longer happens. It is NOT removed: `raiseNote` still has to wait its turn behind a card
    // that is up, or this one silently deletes whatever the player was reading.
    if (this.activeNote) return;
    if (!holding || !this.engine.engine.financeOpen) {
      this.hadPosition = holding;
      return;
    }
    if (this.tradeNoteSeen || this.hadPosition) {
      this.hadPosition = holding;
      return;
    }
    this.tradeNoteSeen = true;
    this.hadPosition = true;
    this.raiseNote('finance-accounts');
  }

  /**
   * The first-regular-close note: a soft suggestion of the second job that lands
   * *before* the broke-kick ever would (design decision — the modal is an addition to
   * the kick requirements, not a replacement). The warehouse is unlocked by the same
   * flag (rules.json `onboarding-warehouse-open`), so ENTER is an honest trip rather
   * than a suggestion to walk into a locked door.
   *
   * ⚠ RULING (2026-12-28), do not re-attempt: the gate is `firstRegularClose` ALONE, and it
   * stays that way even though the warehouse can open EARLIER — `creditSavings` unlocks it the
   * moment savings crosses out of debt (GameEngine.ts:2265), which a good day does at noon.
   * Raising the card on that route was built, tested and REVERSED: the card lands on top of the
   * debt-repaid toast, so the one announcement that actually explains what just happened is the
   * one the player never reads. On the early route the toast IS the announcement, and `ESC` is
   * the affordance — `canLeaveTerminal()` reads `warehouseUnlocked`, so the key starts working
   * and the footer starts offering `ESC EXIT` at the same instant. See tickets/T73 §4.
   *
   * Known gap, accepted for the prototype: if the player is in the warehouse phase
   * when 16:00 lands, this component is unmounted (app.html @switch on phase) and the
   * note is missed — the unlock toast carries the news instead. The first-frame adoption
   * below is what keeps that gap from turning into a replay: the same remount that loses
   * the note must not resurrect it hours later.
   */
  private syncCloseNote(_s: GameState): void {
    if (this.closeNoteSeen) return;
    const closed = this.engine.state.flags['firstRegularClose'] === true;
    // ADOPT THE FIRST FRAME. Without this the note replays on every remount, and the
    // component is remounted by app.html's @switch on phase — so leaving the desk and
    // coming back, or sleeping and returning in the morning, put the card back up saying
    // "Normal trading hours are over. Come back tomorrow." at 07:30 the NEXT morning.
    // The field was typed `boolean | null` and documented as adopting, for exactly this
    // reason; the adoption was simply never written. A close that LANDS while this
    // component is mounted arrives as false → true and still raises.
    if (!closed) {
      this.closeNoteSeen = false;
      return;
    }
    // Never announce a trip the engine would refuse (T24). Onboarding unlocks the
    // warehouse well before the first close, so this is belt-and-braces — but a skipped
    // or half-finished onboarding would otherwise hand the player a card whose only
    // action answers "Warehouse not unlocked". Latching on "shown" rather than on "flag
    // seen" is what lets it wait here instead of burning its one appearance.
    if (!this.engine.state.warehouseUnlocked) return;
    // A close already on the books when this component mounts (a save loaded past it, or
    // a phase remount) is ADOPTED, not replayed — see above. This is the half that was
    // missing: `closed` is true and we have simply not shown it yet, which is indistinguishable
    // from "it happened before this screen existed" without the first frame's baseline.
    if (this.closeNoteSeen === null) {
      this.closeNoteSeen = true;
      return;
    }
    this.closeNoteSeen = true;
    // Pulled to the desk the way the finance note pulls to finance: the note is about
    // leaving, and it should land where the leaving happens.
    this.setApp('desk');
    this.raiseNote('trading-day-done');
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
    // A modal has exactly two ways down: ENTER and ESCAPE. Nothing else retires it.
    //
    // This used to be "everything dismisses it, and any other key dismisses it AND acts",
    // on the theory that a note which swallowed keys looked like a frozen screen. That
    // traded one confusion for a worse one: a card the player was still reading vanished
    // under a stray keypress, and the key that made it vanish also fired whatever it was
    // bound to underneath — so `,` on a card about sizing an order down changed the
    // quantity while the explanation was still on screen. A card that can be dismissed by
    // accident is not a card the player can read.
    //
    // The frozen-screen worry is answered by the card itself: it says ENTER / ESC on its
    // own prompt row, in as many words, and a swallowed key gets an answer on row 24
    // rather than silence. The F1 check above is deliberately BEFORE this — help is never
    // gated, and a card is not a reason to break that.
    const note = this.activeNote;
    if (note) {
      // The close note is a one-way door: it reports the day ending and clocks you in.
      // Escape does NOT mean "stay" here — the card offers no staying, and a key that
      // quietly declined the trip would be the note lying about itself. Both exits are
      // the same trip, which is why they share one branch.
      //
      // ⚠ RULING (2026-12-28), because the card's body reads like it disagrees: it says
      // "Maybe you should ESC for a bit", and that is NOT a promise of rest in place. ESC
      // clocks the player into the warehouse, where the cot offers SLEEP UNTIL — rest is a
      // DESTINATION the card points at, not something it declines to give. "The card offers
      // no staying" above therefore still holds: no staying AT THE DESK. Do not reconcile the
      // two by changing the body or the handler; the pair is deliberate (tickets/T73 §5).
      if (note === 'trading-day-done') {
        this.clockIn();
        e.preventDefault();
        return;
      }
      // closeNote, and it dispatches: the card holds the clock, so clearing anything but the
      // engine's own copy would leave the game frozen with no card to explain the freeze.
      if (k === 'Enter') {
        this.closeNote();
        // NO trip anywhere. This card is a plain confirm, and it used to be the back half of a
        // round trip: a funnel put the player ON finance to be told about it, then ENTER threw
        // them back to the desk — off the screen the card had just described, with the cursor
        // somewhere else than the sentence was pointing at. That funnel is gone entirely (2026-
        // 12-30, see `syncTradeNote`), so the card is now raised where the player already is
        // and neither exit moves them. ENTER and ESC land in the same place by construction
        // rather than by agreement, which is the sturdier of the two states.
        // The debt card's whole job is to send the player to CASH OUT, and a card that says
        // "go to F4" and then leaves you at the desk has asked twice. Latched so the desk-entry
        // funnel above does not repeat the trip on the next load.
        if (note === 'desk-debt-goal') {
          const s = this.engine.engine.state;
          s.flags['debtFunnel'] = true;
          this.setApp('finance');
        }
        e.preventDefault();
        return;
      }
      if (k === 'Escape') {
        this.closeNote();
        // Per card, because the reply is the card speaking about itself: 'STAYING ON FINANCE'
        // was hard-coded here and so lied on every other card that used this path.
        this.message = TradingDosComponent.ESC_REPLY[note] ?? 'NOTED.';
        e.preventDefault();
        return;
      }
      // Any other key is EATEN, and says why on row 24. Not silence: the player pressed a
      // key and got nothing back, which is the frozen screen this branch was meant to
      // avoid — but the answer names the two keys that do work, so the card teaches the
      // exit instead of being dismissed by it.
      this.message = 'READING — PRESS ENTER OR ESC.';
      e.preventDefault();
      return;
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

    // Desk app: Escape leaves the DOS view. Inside mail it means "back" instead —
    // see onMailKey — so the nesting is message -> inbox -> desk -> exit.
    //
    // Not while the warehouse is still unmet: the exit is the half-the-game trap, so the
    // lock is on the exit rather than on the app. Answered in words on row 24 — a key that
    // silently does nothing reads as a dead keyboard, which is the same complaint the F-key
    // refusals above already answer.
    if (k === 'Escape') {
      // Locked exit is a NOOP, not a refusal. The key row already withholds `ESC EXIT` in
      // this state, so there is no promise to contradict — and a "NOT YET" for a key the
      // screen never advertised is the screen scolding a guess. The hint and the key move
      // together: shown when it works, silent when it does not.
      if (!this.canLeaveTerminal()) {
        e.preventDefault();
        return;
      }
      // Leave the DESK, not the presentation. This used to emit `exitView`, which the shell
      // bound to `toggleDos()` — so the key that means "I am done at this terminal" swapped
      // the entire game into the modern interface. One key cannot mean both "walk away" and
      // "change machines", and the swap was the trap: a player leaving the desk to go work
      // came out the other side on a different computer.
      this.leaveDesk();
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
      this.listSlot();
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
    if (app === 'mail') return true;
    // One getter on the engine, not a rule copied into the view: the unlock is a fact about
    // the player's money and their calendar, and the modern desk has to agree with this tab
    // or the same progress opens the screen on one end of the game and not the other.
    if (app === 'finance') return this.engine.engine.financeOpen;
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
    this.gotoScreen(app, true);
  }

  /**
   * Put the terminal back on the screen the player left. That is NOT a trip, and it must not
   * take the card that is up with it.
   *
   * This used to call `setApp`, and the difference is invisible until it bites: a card raised in
   * the WAREHOUSE — the briefing the rules fire on the first door — was dismissed the instant the
   * player sat back down, with no keypress and no click. The terminal re-mounts on the way back,
   * its constructor restores the last screen, and "restore" was indistinguishable from
   * "navigate" to a method whose fifth act is to take the card down. Measured: `warehouse-intro`
   * up in the warehouse, `null` in `state.modal` after `returnToTrading` — the clock handed back
   * with nothing on screen to say why it had been held.
   *
   * It also stops `closeNote` from clearing `introValues`, which the card still needs to draw:
   * filling a token card with an emptied value map throws at draw time. Only the two clamp cards
   * carry tokens and both are raised from this component's own key handlers, so neither can
   * straddle a re-mount today — but a restore that cleared them would be a loaded gun.
   */
  private restoreApp(app: DosApp): void {
    this.gotoScreen(app, false);
  }

  private gotoScreen(app: DosApp, retireNote: boolean): void {
    if (this.app === app) return;
    if (app !== 'help') this.helpFrom = app;
    // Written straight to state rather than dispatched: this is view state with no rule, no
    // gate and no side effect, and `openEmailId` is the precedent for a screen fact living
    // in the save. It has to be written here and nowhere else, or the save remembers the
    // last screen the component was BUILT on rather than the last one the player saw.
    this.engine.engine.state.dosScreen = app;
    // A note is a one-time thing on the screen it was pushed over. LEAVING that screen retires
    // it, so coming back does not get told the same news twice — and retiring it hands the clock
    // back, because a card the player has left behind is not holding anything.
    //
    // A RESTORE is not leaving. The player never saw the screen they are returning to; the
    // component was simply not mounted. See `restoreApp`.
    if (retireNote) this.closeNote();
    this.app = app;
    this.mailScroll = 0;
    this.actionSel = 0;
    this.message =
      app === 'mail'
        ? 'INBOX. ENTER OPEN, ESC BACK.'
        : app === 'finance'
          ? (this.finPendingHint() ?? 'ACCOUNTS & LEDGER.')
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
        // Clear the badge without opening anything. Gated on there being unread mail —
        // the hint is withheld in that state, so a press there is a noop rather than a
        // refusal for a key the screen never offered.
        case 'f':
        case 'F': {
          const unread = mail.filter((m) => !m.read).length;
          if (unread === 0) break;
          const res = this.engine.dispatch({ type: 'markAllRead' });
          this.message = res.ok ? (res.message ?? 'DONE.') : (res.message ?? 'REFUSED.');
          break;
        }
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
            // The end of the back chain is the same trip the desk's Escape takes: out of
            // the terminal and into the warehouse — not out of the DOS presentation.
            this.leaveDesk();
          }
          // Otherwise a noop, like the desk's locked ESC: no hint is shown in this state, so
          // there is nothing for a message to answer.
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
      // ESC CLOSES THE COMPUTER here, the same trip the desk's ESC takes — it used to step
      // back to the desk app instead, which is why this row had to say BACK. One key, one
      // meaning, on every screen: ESC leaves the terminal. Locked exit is a noop, matching
      // the desk, and the row withholds the hint in that state.
      if (this.canLeaveTerminal()) this.leaveDesk();
      e.preventDefault();
      return;
    }
    // TAB is the section switch. Everything below reads `finSec` rather than guessing which
    // region a key belongs to, so a key can only ever mean one thing on this screen.
    if (e.key === 'Tab') {
      const order: FinSec[] = ['pending', 'pay', 'ledger'];
      this.finSec = order[(order.indexOf(this.finSec) + 1) % order.length];
      // Coming back around to the pending list, the status line has to describe it again —
      // otherwise it still carries whatever the pay section last said, over a screen that is
      // asking for something else.
      if (this.finSec === 'pending') this.message = this.finPendingHint() ?? this.message;
      e.preventDefault();
      return;
    }

    const rows = this.finRows();
    if (this.finSel >= rows.length) this.finSel = 0;
    const targets = this.xferDests();
    if (this.finTo >= targets.length) this.finTo = 0;
    const up = e.key === 'ArrowUp';
    const down = e.key === 'ArrowDown';

    switch (e.key) {
      // UP/DN belong to whichever section TAB left focused. One cursor used to span every
      // actionable row on the screen, which interleaved the thing you could DO with a list
      // you were only reading.
      case 'ArrowUp':
      case 'ArrowDown': {
        const dir = up ? -1 : 1;
        if (this.finSec === 'pending') {
          if (rows.length) {
            this.finSel = (this.finSel + dir + rows.length) % rows.length;
            this.xferAmount = 0;
            // The cursor moved, so the line under it says what ENTER will do with the row it
            // now sits on. Set here rather than only on entry: this is the moment the player
            // is choosing, and it is the choice the line is about.
            this.message = this.finPendingHint() ?? this.message;
          }
        } else if (this.finSec === 'pay') {
          if (targets.length) {
            this.finTo = (this.finTo + dir + targets.length) % targets.length;
            this.xferAmount = 0;
          }
        } else {
          // The ledger scrolls a LINE at a time. It used to page, on PGUP/PGDN, and those
          // keys are not reliably on laptop or compact keyboards — so the one column you
          // read back through was the one whose keys might not exist. Arrows are universal.
          this.ledTop += dir;
        }
        e.preventDefault();
        return;
      }
      // LEFT/RIGHT used to pick WHICH account a transfer came from. With one spendable
      // account there is nothing to pick, and a key with nothing to choose between is a key
      // that does nothing — so it is not handled here at all rather than handled and ignored.
      case 'Enter':
        if (this.finSec === 'pay') this.runTransferTo();
        else if (this.finSec === 'pending') this.stageRow();
        e.preventDefault();
        return;
      // Same amount keys as the desk's quantity, so one pair of keys means one thing
      // wherever it is pressed. The field is SHARED with a partial bill payment: the
      // amount you dialled is what ENTER spends, on whichever row is selected.
      case ',':
        // Floored at 0, which is FULL — so stepping down past the smallest dialled step
        // returns to paying the whole thing rather than stranding the field on a figure
        // no key can reach again.
        this.xferAmount = Math.max(0, this.xferAmount - 100);
        e.preventDefault();
        return;
      case '.':
        this.xferAmount += 100;
        e.preventDefault();
        return;
    }

    const k = e.key.toLowerCase();
    if (k === 'd' || k === 'a') {
      if (this.finSec !== 'pending') {
        this.message = k === 'd' ? 'NOTHING TO DEFER HERE.' : 'NOTHING TO SET AUTO ON HERE.';
        e.preventDefault();
        return;
      }
      const row = rows[this.finSel];
      // Back rent has no due date to push and no autopay to switch: D and A are true of a
      // scheduled bill and false of a deficit, so the row they act on is withheld rather
      // than answered with a refusal.
      if (!row || row.kind !== 'bill') {
        this.refuse(
          k === 'd' ? 'NOTHING TO DEFER HERE.' : 'NOTHING TO SET AUTO ON HERE.',
        );
        e.preventDefault();
        return;
      }
      const bill = row.bill;
      this.note(
        k === 'd'
          ? this.engine.dispatch({ type: 'deferBill', billId: bill.id })
          : this.engine.dispatch({ type: 'toggleBillAutopay', billId: bill.id }),
        'DONE.',
      );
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

  /**
   * Put a card over the screen. `values` fills the card's `{tokens}`; see `fillModal`.
   *
   * Through dispatch, not a field: the card holds the game clock, and a latch the engine never
   * hears about would be a card drawn over a running market. The tokens stay here because the
   * engine stores an id and never learns what fills it.
   */
  private raiseNote(key: string, values: Record<string, string | number> = {}): void {
    this.introValues = values;
    this.engine.dispatch({ type: 'raiseModal', id: key });
  }

  /**
   * The numbers a card needs that only the VIEW can supply, derived at DRAW time from live state.
   *
   * This exists because `state.modal` carries an ID and nothing else — the engine says *something
   * is up* and never learns what fills it. `introValues` covers the cards this component raises
   * itself, but a RULE-raised card arrives with an empty map, and `fillModal` THROWS on a token
   * with no value. So a card raised by a rule could not carry a token at all without a second
   * mechanism; deriving here is that mechanism, and it is keyed on the note so one card can never
   * inherit another's figures.
   *
   * Derived rather than captured at raise because these figures are cheap to re-read and the card
   * is content: a number baked into `introValues` at raise time is a number that can go stale
   * under a card that outlives the moment it was raised in.
   *
   * `default` is an empty map, not a guess. A card with no tokens never reaches for a value, so
   * this cannot change how any token-free card draws.
   */
  private noteValues(note: string): Record<string, string | number> {
    const e = this.engine.engine;
    switch (note) {
      // The back-rent goal card states two figures, and both are variables: what the player has
      // and what still stands. It used to hardcode $2,000 for the first, which was wrong on the
      // day it fired — the trigger is `liquid >= STARTING_DEBT`, so a player who arrived with a
      // trading profit was told a balance they did not have.
      case 'desk-debt-goal':
        return { cash: moneyPlain(e.liquid), owed: moneyPlain(e.debtOutstanding) };
      default:
        return {};
    }
  }

  /**
   * The card that is up — read straight off engine state, with no view-side copy.
   *
   * One fact, one owner. Rules-raised cards (`liquidated`, `doorOpened`) and view-raised cards
   * (the clamp, unaffordable and short cards) land in the same field, so neither kind can be
   * drawn while the clock runs, and there is no second flag that could disagree with the first.
   */
  private get activeNote(): string | null {
    return this.engine.engine.state.modal?.id ?? null;
  }

  /**
   * Take a card down, in the engine. Clearing a view copy alone would leave `tick()` returning
   * early forever — a frozen game with no card on screen to explain the freeze — which is the
   * exact failure this whole arrangement exists to prevent.
   */
  private closeNote(): void {
    if (this.engine.engine.state.modal) this.engine.dispatch({ type: 'closeModal' });
    this.introValues = {};
  }

  private note(res: { ok: boolean; message?: string } | null, fallback: string): void {
    this.message = res ? (res.ok ? fallback : (res.message ?? 'REFUSED.')) : fallback;
    // Row 24 already carries the words. The sound is for the moment BEFORE anyone reads
    // them — a keypress that did something and a keypress that was told no have to be
    // tellable apart without stopping to parse a sentence.
    if (res) {
      if (res.ok) this.speaker.accept();
      else this.speaker.reject();
    }
  }

  /**
   * A refusal that never reached the engine: the key did nothing because there was
   * nothing there to do. `note()` covers everything the engine answers; this is the
   * other half, and without it a local refusal is silent while its engine-borne twin
   * buzzes — two identical-looking lines on row 24 sounding different.
   */
  private refuse(text: string): void {
    this.message = text;
    this.speaker.reject();
  }

  private trade(side: 'buy' | 'sell'): void {
    const sym = this.selectedSymbol(this.state);
    if (!sym) {
      this.refuse('NO SYMBOL SELECTED.');
      return;
    }
    if (!this.engine.engine.isListed(sym)) {
      this.refuse(`${sym} IS NOT LISTED ON THE DESK.`);
      return;
    }
    // Holdings BEFORE the order: the sell fills to what was held, and after the fill the
    // position no longer says what it said before.
    const heldBefore = Math.max(0, this.state.positions.find((p) => p.symbol === sym)?.qty ?? 0);
    // What the account could carry BEFORE the order, for the same reason `heldBefore` exists:
    // `buyCap` reads the balance, and the order has just spent from it. Asking afterwards
    // reports the cap of the NEXT order — one share lower every time — so a card written "you
    // can only afford {cap}" would quote a number the player never had. Measured, not assumed:
    // on $1,000 at $128.50 the pre-trade cap is 7 and the post-trade one is 6.
    const capBefore = side === 'buy' ? this.engine.engine.buyCap(sym) : 0;
    const res = this.engine.dispatch(
      side === 'buy'
        ? { type: 'buy', symbol: sym, qty: this.qty }
        : { type: 'sell', symbol: sym, qty: this.qty },
    );
    // `filled` is what actually traded. The engine sizes the order down rather than refusing
    // it, so the confirmation has to quote the fill and not the request — a line that says
    // "SOLD 10" over a 3-share fill is the desk lying about a trade.
    const filled = res.filled;
    // The multiplier's cut, quoted on the line the trade already printed. It is real money the
    // player cannot otherwise see: it lands in brokerage and in realizedPnl, neither of which
    // is on this screen. Row 24 rather than a toast because it happens on every winning close —
    // a toast five times a minute is noise, and a suffix on the confirmation is not.
    const bonus = res.bonus;
    // `bonusRate`, not `state.multiplier.level`: the bar advances AFTER the bonus is paid, so
    // the level in state after the fill is the one the NEXT trade earns. Quoting it here would
    // overstate every close that happened to bank a level-up.
    this.note(
      res,
      `${side === 'buy' ? 'BOUGHT' : 'SOLD'} ${filled ?? this.qty} ${sym} @ ${this.priceOf(sym).toFixed(2)}` +
        (bonus && bonus > 0 ? `  +$${Math.round(bonus)} x${res.bonusRate} BONUS` : ''),
    );
    // The refusal in row 24 already quotes what is on the account, but a bare "Can't afford MOD"
    // still reads as a dropped keypress, so the card states the plain fact: no size of this
    // order fits, and nothing moved. Row 24 still carries the refusal underneath it — the card
    // is not a replacement for saying no.
    //
    // NOT a remedy card, and it used to try to be. The old copy taught `,` and `.` here, on the
    // reasoning that the fix was a smaller order. That is the wrong branch: `cap <= 0` means even
    // ONE share is out of reach, so "size it down" sends the player to dial a number that cannot
    // help. The too-big-but-affordable case is the clamp card's, and the clamp card is the one
    // that owns `,` and `.`.
    //
    // Not latched, and that is deliberate: it re-raises every time the order is still too big,
    // because a player watching the same refusal twice is more likely to read it.
    //
    // It used to close on ANY key, on the reasoning that the very keystroke the card asks for was
    // the one that retired it. That reasoning is why no card may be dismissable by a stray key.
    if (!res.ok && res.code === 'unaffordable' && side === 'buy') {
      this.raiseNote('desk-unaffordable');
      return;
    }
    // Sized down rather than refused: say so, with the numbers. A silent partial fill reads as
    // a dropped keypress, and the player has no way to learn that , and . set the quantity.
    if (res.ok && filled !== undefined && filled !== this.qty) {
      const sell = side === 'sell';
      const seen = sell ? this.clampSellSeen : this.clampBuySeen;
      if (!seen) {
        if (sell) this.clampSellSeen = true;
        else this.clampBuySeen = true;
        this.raiseNote(
          sell ? 'desk-clamp-sell' : 'desk-clamp-buy',
          // `cap` is the engine's own getter, not arithmetic here: "what the account can
          // carry" has one definition and it is `buyCap` — read BEFORE the order, above.
          // `symbol` goes because the card names the asset the player was trying to buy.
          { asked: this.qty, filled, held: heldBefore, symbol: sym, cap: capBefore },
        );
        // The card says "The BUY/SELL quantity has automatically been adjusted to 1", so the
        // field has to actually read 1 afterwards — a card promising an adjustment the
        // readout contradicts is worse than no card. Buys only: the sell card makes no such
        // promise, and a thin-account sell still leaves the gap standing on purpose.
        if (!sell && res.onboard) this.qty = filled;
        return;
      }
      // Already taught: fall THROUGH rather than returning, so whatever follows still runs.
      // Row 24 carries `BOUGHT 7 MOD @ 128.50` — the fill, not the request, which is the
      // honest number and the one that disagrees with the QTY readout above it. That gap is
      // the lesson now, and it does not need a card to point at it.
    }
    // The first short is a different instrument wearing the same key as a sell: the position
    // pays out when the price FALLS, and the loss has no ceiling. Read off the book rather
    // than off the command — `sell` opens a long close, an extension and a fresh short through
    // the same door, and only the resulting position says which one happened.
    //
    // On the OPENING, not on the attempt: a short refused by the ladder gate never created one,
    // and a card that announced "you just sold shares you do not own" after refusing the order
    // would be describing a trade that did not happen.
    if (
      side === 'sell' &&
      res.ok &&
      !this.shortNoteSeen &&
      this.state.positions.some((p) => p.symbol === sym && p.qty < 0)
    ) {
      this.shortNoteSeen = true;
      this.raiseNote('desk-short');
    }
  }

  private toggleWatch(): void {
    const sym = this.selectedSymbol(this.state);
    if (!sym) {
      this.refuse('NO SYMBOL SELECTED.');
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
  /**
   * List the asset that BELONGS to the selected rung. One asset per rung now, so there is
   * nothing to choose: the picker that offered all five is gone. The inventory panel already
   * names every rung, locked ones included, and a menu with exactly one valid answer is a
   * confirmation dialog pretending to be one.
   */
  private listSlot(): void {
    const slot = this.sel.desk;
    const taken = this.state.slots[slot];
    if (taken !== undefined && taken !== null) {
      this.refuse(`SLOT ${slot + 1} IS ${taken} — LISTINGS ARE PERMANENT.`);
      return;
    }
    const asset = this.engine.engine.assetForSlot(slot);
    this.note(
      this.engine.dispatch({ type: 'listAsset', slot }),
      asset
        ? `${asset.symbol} LISTED IN SLOT ${slot + 1}. LISTINGS ARE PERMANENT.`
        : 'NOTHING TO LIST.',
    );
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
    // Delirium text corruption for the whole page. The warehouse HUD sets the same module value
    // from its own frame; this one exists because the DOS view is the surface the player is on
    // most of the time and its own frame loop is the only one running then.
    //
    // ⚠ ONE FUNCTION with the warehouse call site — `rungCorrupt` owns the mapping (and the reason
    // it takes the RUNG rather than `delirium.corrupt`). Two views write this module value from
    // their own frame loops, so the arithmetic lives in one place or it gets half-updated.
    Term.setCorrupt(rungCorrupt(s.delirium?.tier ?? 0, DELIRIUM_TIERS));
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
        break;
    }
    // One note path for every card. The note is raised alongside the setApp() that puts it
    // over the right screen, so it draws over whatever is up rather than being re-listed
    // per case — a per-case list is how a new note ends up drawn nowhere.
    const note = this.activeNote;
    if (note) {
      const def = modalDef(note);
      // Filled here rather than at the raise: the card is content and the numbers are code,
      // so the join happens at the one place that draws it. `introValues` is the raise-time map
      // for cards this component raises; `noteValues` derives the rest from live state, and the
      // raise-time map wins so a card whose numbers were chosen deliberately keeps them.
      if (def) this.drawNote(t, fillModal(def, { ...this.noteValues(note), ...this.introValues }));
      // An unknown id is NOT dropped here. The engine holds the clock on it, so silently
      // discarding it would freeze the game with no card on screen and no way to know why —
      // `modalDef` falls back to a dismissable card, which is the safe drawing of a typo.
      // `closeNote` is the only way down.
    }
    this.drawStatusBar(t, s);

    const html = t.toHTML();
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    this.host.nativeElement.innerHTML = html;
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
    // title row + body + GAP + prompt row + bottom border.
    //
    // The gap row is deliberate. The yellow band used to be drawn on the row immediately
    // after the last line of prose, so the highlight touched the text it was labelling and
    // the two read as one solid block — you could see where the band started but not where
    // the sentence ended. One blank row of card grey is the separation; a character grid has
    // no half-row to give.
    const cardH = def.lines.length + 4;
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
    // Step over the gap row BEFORE drawing the band. The card's grey fill already covers
    // `cardH`, so this row is grey by construction — nothing to paint, only to skip.
    by++;
    t.strFit(x + 2, by, def.prompt, cardW - 4, { fg: C.black, bg: C.yellow });
  }

  /**
   * Take a note down without acting on it. The end-of-day card does NOT use this: it is a
   * one-way door and every exit through it clocks the player in (see clockIn).
   */
  private dismissNote(): void {
    this.closeNote();
  }

  /**
   * Retire the close note and clock the player in. Every exit routes here — keys, the
   * click, and the card's only prompt — so there is no path that dismisses the news
   * without acting on it.
   */
  private clockIn(): void {
    this.closeNote();
    this.leaveDesk();
  }

  /**
    Walk away from the terminal and into the warehouse. Shared by the end-of-day card and
    by ESC, because they are the same trip: the player is done at the desk.

    Switch the monitor off, THEN hand over. The dispatch has to come after the animation,
    not before: Angular swaps the terminal out the moment the phase changes, so an effect
    that watches for trading→warehouse would be collapsing the WAREHOUSE instead of the
    desk that just ended — and `forwards` would leave it invisible.
   */
  private leaveDesk(): void {
    if (this.leaving) return;
    this.leaving = true;
    // The monitor goes off WITH the picture, not after it. Same rule the collapse
    // animation follows (see above): this component owns the moment it is leaving,
    // because by the time the phase has changed there is no desk here to switch off.
    this.crt.powerOff();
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
   *
   * Unread mail FLASHES the tab rather than counting it. `F2 MAIL (24)` was
   * load-bearing — the uncle letter and its claim link are the entry point to the whole
   * arc — but a count grows, and this is the one row that is on screen for every screen,
   * so a two-digit badge pushed the apps and the clock around as the run went on. Yellow
   * says "there is mail" in a fixed number of columns, which is the whole signal anyone
   * needs; how many is visible the moment they press F2.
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
    const p2 = (n: number): string => String(n).padStart(2, '0');
    // A DATE, not `DAY 2` — a running day count cannot be compared to the ledger or the
    // bill queue without arithmetic, and "is this bill due before or after that sale" meant
    // counting up from a day one had to know the number of.
    //
    // MON DD, not MM/DD. `01/05` is 5 January to an American and 1 May to most of the rest
    // of the world, and a run crosses month boundaries, so the ambiguity is not theoretical
    // — it is on the row the player reads every other column against. The month name costs
    // ONE column, and the right block is right-aligned, so the cost lands on the gap rather
    // than on the width.
    //
    // NOTE the columns still stamp MM/DD (`shortDate`). They are a separate 11-column slot
    // in the ledger; moving them to MON DD needs that slot widened to 12 and the label
    // offset with it. Left alone until that is wanted.
    const date = `${TradingDosComponent.MONTHS[now.getMonth()]} ${p2(now.getDate())}`;
    const clock = this.clockString(now);
    const unread = s.emails.filter((m) => !m.read).length;

    t.bar(0, C.grey, C.black);
    // ⚠ NO BUILD NUMBER. This read ` JARED SIM 2.1 `, and the bar ran out of room: the chips
    // reached column 56 while the right-hand block (` JAN 08  11:49 PM  LV. 3 `, 27 columns)
    // is drawn afterwards and right-aligned into W, so it painted over the tail of the last
    // chip and F4 read `F4 FINANC`. The version was the least load-bearing text on the bar —
    // a player cannot act on it — so it went rather than shortening the app's name. `BANK`
    // for F4 is still on the table if the bar tightens further; that one needs the help
    // screen's title and the two "on FINANCE" strings renamed with it, or one screen ends up
    // with two names.
    const title = ' JARED SIM ';
    t.str(0, 0, title, { fg: C.black, bg: C.grey });

    // ⚠ DERIVED, NOT A LITERAL. This was `15` with a comment explaining why it was 15 and not
    // 14 — the title's last column is a space, and starting the chip on it painted that space
    // over so the grey butted into F1 HELP with no gap. A literal cannot follow the title when
    // the title changes, which is how this bar overflowed in the first place.
    let x = title.length + 1;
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
      const text = ` ${key} ${label} `;
      const on = this.app === id;
      // Unread mail FLASHES the tab: yellow ground with black text, alternating with the
      // resting grey. Not while it is the active tab — that is already blue/white inverse,
      // and two inverse chips side by side leave neither reading as the exception.
      //
      // Inverse rather than yellow TEXT because the bar's own idiom is inversion
      // (` JARED SIM 2.1 ` is black-on-grey), so the one chip that changes ground is the
      // one that reads as news.
      //
      // The phase comes off the clock, not a counter: `loop()` already redraws every
      // frame, so a blink derived from Date.now() needs no timer, no second source of
      // truth, and nothing to cancel on destroy.
      const blink = Math.floor(Date.now() / TradingDosComponent.TAB_BLINK_MS) % 2 === 0;
      // Two things flash this bar, and they are the same signal in two places: money or
      // mail that needs a decision before the game makes it for you. Neither flashes while
      // its tab is the active one — inverse video already marks that.
      const lit =
        !on &&
        blink &&
        ((id === 'mail' && unread > 0) ||
          (id === 'finance' && this.engine.engine.billDueInMs() <= TradingDosComponent.BILL_FLASH_LEAD_MS));
      t.str(
        x,
        0,
        text,
        on
          ? { fg: C.white, bg: C.blue }
          : lit
            ? { fg: C.black, bg: C.yellow }
            : { fg: C.grey, bg: C.black },
      );
      // The menu bar is a menu, so it should behave like one under a pointer.
      t.hit(x, 0, text.length, 1, `app-${id}`);
      this.mouse.on(`app-${id}`, () => this.setApp(id));
      x += text.length + 1;
    }

    // Top-right carries the player's ladder level, not the debug time-scale: the time-scale
    // is a playtest knob (and lives in the debug panel), while the level is the run's
    // headline progression and belongs on the always-visible bar.
    t.strRight(0, 0, ` ${date}  ${clock}  LV. ${levelOf(s.accounts.savings)} `, W, {
      fg: C.black,
      bg: C.grey,
    });
  }

  private clockString(now: Date): string {
    // In-game wall time straight from the engine's clock (inGameNow), NOT from the real-ms
    // `elapsedMs` the sim accumulates — the two run at INGAME_SPEED (60x) apart. Formatting
    // `elapsedMs` here used to show a clock 60x slower than the world it was reporting on.
    //
    // The FORMAT is not this file's to choose: the warehouse draws the same instant, and the
    // two used to disagree (24-hour here, 12-hour with a meridiem there). See clock-text.ts.
    return clockText(now);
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
    // moves as the book fills is a box the player has to find twice.
    //
    // Row 14, up from 16. STATUS had two spare rows and had no use for them, while the box
    // that needed room — the one carrying the liquidation gauge and the figure above it — was
    // the one that was short. Row 14 still clears everything positions can reach: drawRight
    // breaks at y > 12 and a position is two rows, so the last thing it can paint is row 13.
    t.hline(58, TradingDosComponent.STATUS_START - 1, 21, '─', st);
    t.px(57, TradingDosComponent.STATUS_START - 1, '├', st);
    // The box is STATUS, not PERFORMANCE, and that is a load-bearing choice rather than a
    // better name: the multiplier is one of several bars this box will hold (delirium and a
    // DEX read are both planned, neither mechanic built yet). A title that named the one
    // mechanic inside it would have to be renamed the day the second arrived. Rows 15–20 are
    // free below the multiplier, so the others slot in without moving anything.
    t.str(59, TradingDosComponent.STATUS_START - 1, ' STATUS ', { fg: C.yellow, bg: C.black });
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
    rule();
    for (let i = 0; i < ladder.length && y <= 20; i++) {
      const rung = ladder[i];
      if (!rung.earned) {
        // Locked rungs are drawn, greyed, in the same cell as an earned one (T14: hiding a
        // locked slot hides the ladder), and they take ONE line, not two.
        //
        // They used to be `2 LOCKED` over `$2,000.00 TO GO` for the next rung and `LEVEL n`
        // for the rest. Two things were wrong with that. The countdown made the ladder read as
        // a price list with four competing goals on it, and the two-line cells meant the box
        // grew as the ladder did — five rungs at two lines each did not fit the panel.
        //
        // One line, label left, level right, dots across whatever is between them. The level
        // is the currency the rest of the game speaks; the dollar figure is a tuning number
        // and belongs in the content file, not on the desk.
        const lv = rung.threshold === null ? null : levelFor(rung.threshold);
        // The rung names the asset it holds. A locked row that says only `2 LOCKED` is a
        // price list with no goods on it; naming the instrument turns the ladder into five
        // specific things to climb toward, which is what the 1:1 binding buys.
        const locked = this.engine.engine.assetForSlot(i);
        const label = locked ? `${i + 1} ${locked.symbol}` : `${i + 1} LOCKED`;
        const tail = lv === null ? 'BANK' : `LV ${lv}`;
        const grey: Style = { fg: C.dgrey };
        t.str(X, y, label, grey);
        // Dots only where there is room for them. `EARNED BY BANKING` is 17 columns of the
        // panel's 20, so the general case cannot assume a gap exists.
        const from = X + label.length + 1;
        const to = X + W - tail.length - 1;
        if (to > from) t.str(from, y, '.'.repeat(to - from), grey);
        t.strRight(X, y, tail, W, grey);
        y++;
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
        // Earned but empty: name what ENTER will list, so the key's consequence is legible
        // before it is pressed rather than discovered by pressing it.
        const up = this.engine.engine.assetForSlot(i);
        t.strFit(X, y, `${i + 1} ${up ? `${up.symbol} ` : ''}PRESS ENTER`, W, st);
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

    // ⚠ The dividend, on the instrument's own stat row (T72). Row 17 was blank; it sits directly
    // under VOL because VOL and the yield are the two numbers that say what this instrument is —
    // one is what it can cost you, the other is what it pays you for just holding it — and the
    // whole reason MOD is worth holding late is that the second one is outside the walk.
    //
    // DRAWN ONLY FOR PAYERS. A `DIV 0.0%` row on the other four would be a row that explains
    // nothing, and the absence of the row is itself the information: this one pays, those do not.
    // The rate is the AUTHORED fraction, not a computed payout, so it is a fact about the
    // instrument rather than a claim about a week that may or may not have happened yet.
    const divYield = asset.dividendYield;
    if (divYield && divYield > 0) {
      t.strFit(X, 17, `DIV ${(divYield * 100).toFixed(1)}% OF VALUE / WK`, 24, { fg: C.lgreen });
      t.strRight(X, 17, 'LONGS ONLY', W, { fg: C.dgrey });
    }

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

    // There is no broker notice here any more. It used to open this panel with the reason, a
    // few lines of explanation and the realized figure, which put a nine-row wall of red
    // between the player and the POSITIONS title every time they were closed out — and pushed
    // the book they were trying to read back down the screen.
    //
    // What it said now lives in the STATUS box: REAL carries the figure, LIQ carries the
    // close-out. What it said that STATUS cannot carry is the REASON and the explanation, and
    // that is the first-time card rather than a permanent panel.

    if (s.positions.length === 0) {
      t.strFit(X, y, 'FLAT — NO POSITIONS', W, { fg: C.dgrey });
      y += 2;
    }
    for (const p of s.positions) {
      if (y > 12) break;
      const price = this.priceOf(p.symbol);
      const pnl = (price - p.avgCost) * p.qty;
      // The RETURN, alongside the ticker. The dollars on the row below are the same fact scaled
      // by the size of the bet and they say nothing on their own: +2.45 is +0.3% on a $900
      // position and +3% on a $90 one, and the panel showed the first number and not the second.
      //
      // It goes on the TICKER row rather than beside the dollars because that row cannot hold
      // both — the panel is 19 columns and `AVG 128.90` plus `+2.45 (+1.9%)` is 23 of them.
      // Ticker-and-percentage on one line is also what a trading screen already reads as.
      const qty = `${p.qty} SH`;
      const cost = p.avgCost * p.qty;
      const pct = cost > 0 ? (pnl / cost) * 100 : 0;
      const pctText = `${pnl >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      const pctX = X + p.symbol.length + 2;
      // Drawn only while it cannot reach the right-aligned quantity. `strRight(X, …, qty, W)`
      // ends at X + W - 1, so the percentage has to stop one column before the quantity starts;
      // a four-character ticker and a four-figure return come close enough that an overlap would
      // paint two numbers into the same cells with no error anywhere to report it.
      t.str(X, y, p.symbol, { fg: C.white });
      if (pctX + pctText.length <= X + W - qty.length) {
        t.str(pctX, y, pctText, { fg: pnl >= 0 ? C.lgreen : C.lred });
      }
      t.strRight(X, y, qty, W, { fg: C.grey });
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
   * The bars the STATUS box shows, top to bottom, indexed by ROW rather than by order.
   *
   * MUL is always there. DEL and DEX stay at their reserved rows until their effect is active,
   * and a row with nothing to say is left blank rather than dropped (see drawStatus), so the
   * first one to arrive lands where its row always was and moves nothing.
   *
   * Neither has a driver yet: `GameState` carries no delirium and no substance read, and this
   * is the one place that changes when they land. That is a deliberate empty rather than a
   * stub bar — `activeEffects` returning nothing is the honest picture of the game as it is.
   */
  private statusBars(_s: GameState): (StatusRow | null)[] {
    const eng = this.engine.engine;
    const m = eng.state.multiplier;
    const level = multLevel(m.level);
    const risk = eng.marginRisk();
    const notice = this.liquidationNotice(_s);
    const bars: (StatusRow | null)[] = [
      {
        label: 'MUL',
        level: `x${level}`,
        // `bar` is ALREADY a 0..1 fraction — the size of each winning close's return — so it
        // needs no scaling. The number of cells drawn is a rendering choice with nothing to do
        // with the math, so the fill rule can be retuned without redrawing anything.
        frac: m.bar,
        // The colour is the TIER, not the fill: a bar at 3/12 is entirely the 2x colour, and
        // every cell changes together when the level does.
        tone: m.level,
      },
    ];

    // REAL and LIQ are ONE story, not two gauges, and both exist only while it is being told.
    //
    // The realized figure is the LIQUIDATION's, not the lifetime total: a running P&L would be
    // a second accounting screen wearing a STATUS row, and the desk already has EQUITY, which
    // is the number that actually decides whether you can trade tomorrow.
    //
    // Fixed positions, blanks where there is nothing to say. LIQ and REAL are the LAST TWO
    // INTERIOR rows of the box, so they cannot be pushed down by a gauge that appears later —
    // and the two effect rows above them stay reserved for DEL and DEX, neither of which has a
    // mechanic behind it yet.
    //
    // LIQ ABOVE REAL, because the gauge is the cause and the figure is the result. The bar is
    // what is happening to the account right now; the realized number is what that did to the
    // book. Reading them the other way up put the conclusion above its own premise.
    //
    // Index 3 is an intentionally BLANK row: the box holds six interior rows and has five things
    // to say, and the spare goes BETWEEN the two groups rather than under the last one. It
    // separates the performance bars from the margin story; a blank under REAL would just be the
    // box growing a second bottom edge.
    //
    // A cash long-only account has no margin machinery at all — updateMargin() returns early
    // without debt or shorts — so both rows are blank rather than drawn full. The row's FIRST
    // APPEARANCE is the player meeting this mechanic, which is why it arrives as a pair with
    // the liquidation card rather than as a bar that quietly starts existing.
    // DEL is live now (it reads `state.delirium.level`, which the ramp has been filling since
    // T67). DEX is still a reserved row with nothing behind it, so it stays blank rather than
    // drawing a zero gauge for a stat that does not exist.
    const effects = this.activeEffects(eng.state);
    bars[1] = effects[0] ?? null; // DEL
    bars[2] = effects[1] ?? null; // DEX — reserved, no mechanic yet
    bars[3] = null; // the group separator — always blank, on purpose

    bars[4] =
      risk.active || notice
        ? {
            label: 'LIQ',
            level: '',
            // The headroom, drawn from the label back. Safe is a full bar; as the two lines
            // come for you the solid part shrinks toward LIQ, and a close-out empties it.
            frac: notice ? 1 : 1 - risk.frac,
            bar: 'keep',
            // The COLOUR reads the remaining risk, so a bar that is almost entirely dotted is
            // already red rather than about to be.
            fg: notice ? C.lred : riskFg(risk.frac),
            overlay: notice ? 'LIQUIDATED' : undefined,
          }
        : null;

    // The LAST INTERIOR row of the box, directly above the bottom border. It is the settled
    // number under the gauge that produced it, and it is the row the player reads last because
    // it is the one that says what it cost.
    bars[5] = notice
      ? {
          label: 'REAL',
          level: '',
          frac: 0,
          bar: 'keep',
          value: money(notice.realized),
          valueFg: notice.realized < 0 ? C.lred : C.lgreen,
        }
      : null;

    return bars;
  }

  /**
   * Effects currently active that show a bar. **Always empty** — nothing in the game sets a
   * delirium or a DEX read yet, and inventing the mechanic here would be designing the game
   * from inside the renderer. This is the seam: when the system lands it reads the state field
   * and returns `{ label: 'DEL', level, frac }` and `{ label: 'DEX', level, frac }`.
   */
  private activeEffects(s: GameState): StatusRow[] {
    // Delirium (T67). The ramp has been running the whole time and nothing was reading it, which
    // is why a player could sit 40 hours awake in a filthy warehouse and see no evidence of it at
    // all — the one visible meter, FILTH, is an INPUT to this system, not its output.
    //
    // This row is presentation only. `state.delirium.level` is already 0..1 and already means
    // "how far gone", so there is no new mechanic here and no number to invent.
    //
    // BLANK until the warehouse is unlocked, which is the ramp's own gate (`rampDelirium` returns
    // early on `state.warehouseUnlocked !== true`). Showing a bar at zero before the mechanic can
    // exist would be advertising a gauge that cannot move — and the first appearance of a row is
    // the player meeting the mechanic, same rule LIQ and REAL follow.
    if (s.warehouseUnlocked !== true) return [];
    const d = s.delirium;
    const level = d?.level ?? 0;
    const tier = d?.tier ?? 0;
    return [
      {
        label: 'DEL',
        // No number beside it, on purpose. FILTH draws no number either, and an exact figure here
        // would turn a felt condition into a quota — the bar and the colour already say how far
        // gone you are, and the tier is not a score the player is meant to be optimising.
        level: '',
        // `frac` is how much is GONE, so delirium has to be handed its complement: level 0 is a
        // bar with nothing in it, level 1 is a bar full to the last cell.
        frac: 1 - level,
        // 'keep' anchors the solid block at the label so it GROWS right as you come unglued.
        // Delirium accumulates, it is not a resource being spent — the opposite reading is what
        // 'spend' is for.
        bar: 'keep',
        // Off the multiplier ladder (TIER_RAMP is the 1x-4x rungs and has no tier 0 — indexing it
        // with `tone: 0` would ask for TIER_RAMP[-1]). Delirium has its own four rungs and its own
        // colours, so it names them here rather than borrowing a ladder it is not on.
        fg: DELIRIUM_RAMP[Math.min(tier, DELIRIUM_RAMP.length - 1)],
      },
    ];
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
    // Rows are POSITIONAL, not packed: MUL is always row 15, the effect rows are always next,
    // and LIQ and REAL are always the last two INTERIOR rows. A null entry leaves its row BLANK
    // rather than letting the row below move up into it.
    //
    // That is the opposite of the old packing rule, and deliberately so: REAL and LIQ used to
    // appear and disappear, which slid the whole bottom of the box up and down. Reserving the
    // rows means a gauge that turns up tomorrow is in the same place it will always be.
    //
    // STATUS_START is the one place this box's top edge is written; the divider in drawFrame
    // sits one row above it, so the title, the rule and the first bar cannot disagree.
    for (
      let i = 0;
      i < bars.length && TradingDosComponent.STATUS_START + i <= TradingDosComponent.STATUS_LAST;
      i++
    ) {
      const b = bars[i];
      if (b) this.drawStatusRow(t, TradingDosComponent.STATUS_START + i, b);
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

    // A value row is a number and stops there — no cells. Right-aligned over the cells AND the
    // level field together, so the figure keeps the same right edge every row in the box has.
    //
    // The origin is X + LB, NOT X + PW: `strRight` right-aligns within its width STARTING AT
    // the x it is given, so passing the panel's right edge parks the figure entirely outside
    // the box and the row draws its label and nothing else. Width PW - LB ends the figure on
    // the panel's last column, which is the same right edge MUL's level field uses.
    if (b.value !== undefined) {
      t.strRight(X + LB, y, b.value, PW - LB, { fg: b.valueFg ?? C.white });
      return;
    }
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

    // How many cells a bar is drawn with is a rendering choice and has nothing to do with how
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

    // A row with a direct colour is off the tier ladder: the solid cells are that colour and
    // the cells that are GONE go dim, rather than borrowing a rung of a ladder they are not on.
    //
    // On the tier ladder the SOLID cells are the tier you are ON and the dotted ones are the
    // tier you are climbing toward. That way round was swapped once by accident and the bar at
    // 1x came out solid blue — every cell solid, all of them the colour of a level the player
    // has not reached. Grey is 1x; blue is what 1x is working toward.
    const solid = b.fg ?? track;
    const eaten = b.fg === undefined ? fill : C.dgrey;

    // TWO directions, and the choice is the row's meaning rather than a shared default.
    //
    // 'spend' (MUL): the dotted part eats in from the LEFT and the solid block is pushed away
    // from the label. The bar is progress you have and are losing, so the growing dotted part
    // is the news.
    //
    // 'keep' (LIQ): the solid part is anchored at the LABEL and shrinks back toward it. This is
    // a meter running out, and a meter that empties from the left reads as filling from the
    // left — the eye follows the solid block, and a block retreating AWAY from the label looks
    // like it is being pushed rather than spent. Handing it the multiplier's direction made the
    // liquidation bar animate backwards on the way down.
    const keep = b.bar === 'keep';

    // An overlay row fills the WHOLE remainder of the row: the word runs from where the bar
    // would start to the panel's last column, and any column the word does not reach is filled
    // with the gauge's dotted cell so the row is edge to edge. Ten letters centred inside the
    // twelve cells left a dotted cell on EITHER side and both read as junk around the word —
    // `LIQ ░LIQUIDATED░` is two things fighting over one row.
    //
    // The dotted tail stays on BOTH sides once the word is centred — that is the fill working as
    // intended, not the old problem returning. What made `LIQ ░LIQUIDATED░` bad was the word
    // floating inside the twelve cells with a gap around it inside a row that had room; centred
    // across the full remainder the dots are an even margin either side, and the row reads as a
    // full width of "gone" with the word named in the middle of it.
    //
    if (b.overlay) {
      const rest = BW + 1 + LW; // cells + gap + level field, to the panel's last column
      const word = b.overlay.length > rest ? b.overlay.slice(0, rest - 1) + '…' : b.overlay;
      // CENTRED across the whole remainder, not left-aligned at the bar's start. The word is the
      // row's whole content by now, and a ten-letter word sitting hard against the label with
      // five dotted cells trailing off the right read as a label that had run out of room.
      //
      // The offset is computed HERE rather than handed to `strCenter`, because the fill needs it
      // too and the two must not be able to disagree. Filling from the word's LENGTH measured
      // from the row's start overwrote the word's own last two cells — `LIQUIDATED` came out
      // `LIQUIDAT░░░░░`, which reads as a truncated word rather than a centred one.
      const pad = Math.max(0, Math.floor((rest - word.length) / 2));
      t.str(X + LB + 1 + pad, y, word, { fg: b.fg ?? C.lred });
      for (let c = 0; c < rest; c++) {
        if (c >= pad && c < pad + word.length) continue; // the word is already there
        t.str(X + LB + 1 + c, y, MULT_SPENT, { fg: eaten });
      }
      // RETURN, not fall-through. Without it the cells loop below runs over the top of the word
      // and paints twelve dotted cells across it — the row came out all ░ with the notice
      // invisible, which is the same failure as drawing nothing.
      return;
    }

    const frac = Math.min(1, Math.max(0, b.frac));
    // WHICH INCREMENT the bar has reached, not the nearest twelfth of it.
    //
    // `round` was the wrong rounding for a bar this sparse. A close's return is 1-3% and the bar
    // is twelve cells, so a typical win is 0.02 of it: `round(0.02 * 12)` is ZERO cells. The
    // player could win three trades in a row and watch the row sit perfectly still, which read as
    // the multiplier being broken rather than as it being hard — and it IS meant to be hard (the
    // raw return feeds it, unscaled, on purpose; see the buy case's note in GameEngine).
    //
    // So the first cell is lit for ANY progress at all: the cells answer "how far up the ladder
    // have I got", one cell per twelfth entered, and a nonzero bar is never an empty bar. This
    // is a DISPLAY rule and nothing else — `state.multiplier.bar` is untouched, so the difficulty
    // of banking a rung does not move by a single close.
    //
    // Scoped to progress bars, and deliberately NOT applied to the 'keep' meters. Those count
    // what is LEFT, and a nearly-liquidated account showing one cell of headroom would be
    // lying about the one number on the screen that matters most.
    const cells = frac > 0 && !keep ? Math.max(1, Math.ceil(frac * BW)) : Math.round(frac * BW);
    for (let c = 0; c < BW; c++) {
      const gone = keep ? c >= BW - cells : c < cells;
      t.str(X + LB + 1 + c, y, gone ? MULT_SPENT : '█', {
        fg: gone ? eaten : solid,
      });
    }
  }

  /**
   * Today's broker notice, or null. Scoped to the day it happened on rather than a timer:
   * "the broker closed you out" is news about that session, and a countdown would have the
   * explanation disappearing while the player is still trying to understand it.
   *
   * And scoped to the book being EMPTY, which is the other half. A close-out is news about an
   * empty account; the moment the player opens a position again it is history, and carrying it
   * forward meant a figure from a trade they made twenty minutes ago sat in the box labelled as
   * though it had just happened. "Bought something" is the reset, and it is derived from the
   * book rather than latched on the buy command so that a save reloaded mid-position reads the
   * same way it would have live.
   *
   * The LIVE risk gauge is unaffected — that reads marginRisk(), not this, so buying back onto
   * margin keeps its bar and only the LIQUIDATED word and the realized figure go.
   */
  private liquidationNotice(
    s: GameState,
  ): { reason: string; realized: number; body: string[] } | null {
    const l = s.lastLiquidation;
    if (!l) return null;
    if (s.positions.length > 0) return null;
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

    // One row BELOW the title's, not on the row after it. The rule and the ` LINKS ` label
    // both sit on row 18, and the actions used to sit on 19 — so the yellow highlight touched
    // the rule that labelled it and the two read as one band. Row 20 is the box's last
    // interior row (the bottom border is `y + h - 1` = 21) and was dead space, so the gap
    // costs nothing: the prose keeps all 12 of its rows.
    //
    // A named constant because the DRAW and the HIT REGION have to be on the same row — they
    // were two literals three lines apart, which is how a control ends up painted on one row
    // and clickable on another with nothing to show for it.
    const ACTION_Y = 20;
    const actions = segs
      .filter((g) => g.kind === 'action')
      .map((g) => g as Extract<EmailSegment, { kind: 'action' }>);
    if (actions.length === 0) {
      t.str(2, ACTION_Y, '(no actions)', { fg: C.dgrey });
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
        t.strFit(x, ACTION_Y, text, W - x - 1, st);
        // Only a live action is a control. A spent or unknown one gets no region at all
        // rather than a region whose handler refuses: the grey brackets already say it
        // is not pressable, and a click that quietly does nothing is worse.
        if (live) {
          const id = `link-${i}`;
          t.hit(x, ACTION_Y, text.length, 1, id);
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
   * Dismiss the open message. One method, because the close is an *event*: Uncle Cornelius's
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
      this.refuse(`ACTION "${act.name}" NOT AVAILABLE.`);
      return;
    }
    this.note(this.engine.engine.runLinkAction(act.name, act.payload), 'DONE.');
  }

  // ---- finance (F2) ----

  /**
   * The finance screen's ACTIONABLE list: every outstanding bill in due order, then the
   * transfer routes.
   *
   * One list rather than two focus modes. A screen with a hidden mode switch is a screen
   * the player has to discover, and the two things here are the same gesture anyway —
   * move to a row, press ENTER. The settled ledger is read-only and scrolls on its own.
   */
  private finBills(): Bill[] {
    return [...this.state.bills].sort((a, b) => a.dueMs - b.dueMs);
  }

  /**
   * What the PENDING column lists and ENTER can stage: the back-rent deficit when one
   * stands, then every scheduled bill in due order.
   *
   * The deficit goes FIRST and is tested on `debtOutstanding` rather than `billOnHold` —
   * the question the player is asking is "how much do I owe", not "is the scheduler parked".
   * In normal play the two are exclusive (a deficit holds the rent schedule shut, so no
   * bills can spawn), but a loaded save can arrive with both, and a row that is unreachable
   * is worse than one that is merely early.
   */
  private finRows(): Payable[] {
    const out: Payable[] = [];
    if (this.engine.engine.debtOutstanding > 0) out.push({ kind: 'debt' });
    for (const bill of this.finBills()) out.push({ kind: 'bill', bill });
    return out;
  }

  /**
   * The SCHEDULED rent, for the pending list's empty state: what it will cost and when it lands.
   *
   * ⚠ Deliberately not a `Payable`. `finRows()` is the selectable list and every row in it is
   * something the player can act on; a scheduled bill is none of those yet — the scheduler has not
   * created it, there is no `dueMs` to order by and `payBill` would refuse. Returning null here
   * (disarmed schedule, or a bill already queued) falls the panel back to "No bills due."
   */
  private nextRentLine(): { label: string; amount: number; when: string } | null {
    const eng = this.engine.engine;
    const spawn = eng.nextBillSpawnInMs();
    if (!Number.isFinite(spawn) || eng.nearestBill() !== null) return null;
    // The in-game date the bill will be CREATED on. The engine does the conversion — see
    // `inGameDateFromNow`; doing it here would mean the view knowing INGAME_SPEED.
    const at = eng.inGameDateFromNow(spawn);
    const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    return {
      label: 'Rent & utilities',
      amount: eng.state.billAmount,
      // ⚠ The DATE and nothing else. This first read "SCHEDULED FEB 1 — IN 26D 21H", which is
      // wider than the column and came out as "SCHEDULED FEB 1 — IN 26D…" — a truncated date is
      // worse than a short one, because it reads as a rendering fault rather than as a limit.
      // The countdown already lives on the status bar directly beneath, one screen-position away,
      // and printing it twice on one screen is the mistake this panel made with the back rent.
      when: `SCHEDULED ${months[at.getMonth()]} ${at.getDate()}`,
    };
  }

  /** What a payable row is called on screen. */
  private payLabel(r: Payable): string {
    return r.kind === 'debt' ? 'Back rent' : r.bill.label;
  }

  /** What it would take to clear it — the deficit, or the bill's unpaid remainder. */
  private payOwed(r: Payable): number {
    return r.kind === 'debt'
      ? this.engine.engine.debtOutstanding
      : this.engine.engine.owed(r.bill);
  }

  /**
   * What a destination row is called. An account is named for itself — until it is not an
   * account any more: while the deficit stands, banking into `savings` is paying the landlord,
   * so the row says so. See the draw site for why the two names cannot both be on screen.
   */
  private payLabelFor(d: XferDest, inDebt: boolean): string {
    if (d.kind !== 'account') return this.payLabel(d);
    return inDebt ? 'BACK RENT' : d.to.toUpperCase();
  }

  /**
   * The staged bill, if it is still a bill worth staging: in the queue and still owed.
   *
   * Re-resolved by id every read rather than held as a live reference, because the bill can
   * be paid in full, missed, or swept out from under the cursor between two draws. A staged
   * bill that has gone simply stops being on the list — there is no separate unstage key,
   * and none is needed, because staging ADDS a line above the accounts rather than replacing
   * them: moving down is how you get back to a plain transfer.
   */
  private stagedRow(): Payable | null {
    const held = this.finStaged;
    if (!held) return null;
    if (held.kind === 'debt') {
      return this.engine.engine.debtOutstanding > 0 ? { kind: 'debt' } : null;
    }
    const live = this.state.bills.find((b) => b.id === held.bill.id);
    return live && this.engine.engine.owed(live) > 0 ? { kind: 'bill', bill: live } : null;
  }

  /**
   * The bottom box's destination list: the staged bill first, then every account.
   *
   * The bill goes ABOVE the accounts, which is where a thing you are about to pay should sit
   * relative to places money merely moves. `xferTargets` stays account-only — `xferRoutes`
   * builds the help reference out of it, and a bill is not a help topic.
   */
  private xferDests(): XferDest[] {
    const out: XferDest[] = [];
    const staged = this.stagedRow();
    if (staged) out.push(staged);
    // While the deficit stands, the account row IS the debt — `savings < 0` is the back rent,
    // stated as a balance instead of an obligation (see the draw site, which renames it). So a
    // staged back-rent row and the account row would be the same obligation twice, under two
    // names, with two different figures. Only one of them is drawn.
    const inDebt = this.engine.engine.debtOutstanding > 0;
    if (!(inDebt && staged?.kind === 'debt')) out.push({ kind: 'account', to: 'savings' });
    return out;
  }

  /**
   * ENTER on a bill in PENDING. Stages it and moves the cursor down to it, rather than
   * paying — see `finStaged` for what that buys and what it costs.
   */
  /**
   * The status line for the FINANCE pending list: what ENTER does with the row under the
   * cursor. Returns null when there is nothing to stage, so the line falls back rather than
   * promising a keypress that has nothing to act on.
   *
   * It exists because ENTER here does not PAY — it takes the row down to the PAY / CASH OUT
   * box at the foot of the screen, where the amount is managed and a second ENTER spends it.
   * `STAGE` in the key row says the verb but not the destination, and the bottom box looks
   * like a readout of the accounts rather than somewhere the cursor is going. The line names
   * the destination by the label that is actually painted there.
   *
   * ⚠ Not a duplicate of the key row. That row owns WHICH key; this owns WHERE it goes. The
   * two drift apart the day the destination moves, which is the argument for naming the box
   * rather than writing "below".
   */
  private finPendingHint(): string | null {
    if (this.finRows().length === 0) return null;
    return 'ENTER TAKES IT DOWN TO PAY / CASH OUT.';
  }

  private stageRow(): void {
    const row = this.finRows()[this.finSel];
    if (!row) return;
    this.finStaged = row;
    this.finSec = 'pay';
    // The staged line is always first, so this lands the cursor on what was just staged.
    this.finTo = 0;
    // The field starts on the FIGURE, not on the word FULL. `,` steps DOWN from whatever is
    // dialled, so a field parked at 0 — which displays as FULL — had nothing to step from and
    // three presses of `,` moved nothing on screen: the player reads a dead key, dials nothing,
    // and ENTER pays in full when they meant to pay in part. Staging dials the sum it would
    // pay, which is the same money as FULL and a number the amount keys can actually move.
    this.xferAmount = this.payOwed(row);
    // No "choose an account / choose a source" any more. Staging used to be half of a two-step
    // choice — WHICH payable and WHICH account — and the account half went with the collapse. A
    // prompt that names a choice the screen does not offer sends the player looking for a key
    // that does nothing, which is the one promise a prompt must never break.
    this.message =
      row.kind === 'debt'
        ? 'BACK RENT STAGED — ENTER TO BANK IT.'
        : `${this.payLabel(row).toUpperCase()} STAGED — ENTER TO PAY.`;
  }

  /** ENTER in the bottom box: pay the staged bill, or cash out to savings. */
  private runTransferTo(): void {
    const dest = this.xferDests()[this.finTo];
    if (!dest) return;
    if (dest.kind !== 'account') {
      this.payRow(dest);
      return;
    }
    this.runTransfer({ label: 'CASH → SAVINGS', to: dest.to });
  }

  /**
   * Pay the staged bill.
   *
   * There is no source argument any more, because there is nothing to choose: one account
   * holds everything the player can spend, and the row on screen showing AVAILABLE is the
   * whole answer to "which account".
   */
  private payRow(row: Payable): void {
    const owed = this.payOwed(row);
    // FULL, or anything dialled at or past the remainder, clears it in full. The engine
    // clamps an overpayment either way, but saying so is the honest report.
    const partial = this.xferAmount > 0 && this.xferAmount < owed;
    const amount = partial ? this.xferAmount : owed;

    if (row.kind === 'debt') {
      // THE HACK, NAMED. Back rent is not paid to anyone; it is BANKED. `cashOut` is the
      // engine's only write path to savings, and crediting savings is what lifts the deficit
      // and arms the rent schedule — so the payment and the deposit are one transaction, not
      // two. Nothing is invented here and no second ledger is consulted: the deficit IS
      // `savings < 0`, and this is the only command that can move it.
      //
      // Partial payment works because savings is a ladder, not a switch: bank $500 of a
      // $2,000 hole and it becomes a $1,500 hole, which is a real decision about when the
      // rent clock starts rather than an on/off gate.
      const res = this.engine.dispatch({ type: 'cashOut', amount });
      const left = this.engine.engine.debtOutstanding;
      this.note(
        res,
        left <= 0
          ? `BACK RENT CLEARED — $${amount.toFixed(2)} BANKED.`
          : `BANKED $${amount.toFixed(2)} — $${left.toFixed(2)} OF BACK RENT LEFT.`,
      );
      return;
    }

    const res = this.engine.dispatch({
      type: 'payBill',
      billId: row.bill.id,
      amount: partial ? this.xferAmount : undefined,
    });
    this.note(
      res,
      partial
        ? `PAID $${this.xferAmount.toFixed(2)} OF $${owed.toFixed(2)} — ${row.bill.label}.`
        : `PAID $${owed.toFixed(2)} — ${row.bill.label}.`,
    );
  }

  /**
   * Cash out. Savings goes through `cashOut`, which is the only writer to the ladder, so it
   * also syncs slots and fires the back-rent beat.
   */
  private runTransfer(route: { label: string; to: AccountName }): void {
    const amount = this.xferAmount;
    // 0 means FULL, which is not a cash-out — there is no sum called "the whole thing" the
    // engine can act on without being told the number. Refuse in words rather than moving
    // nothing: a screen that swallows ENTER looks broken, and one that says why is a lesson.
    if (amount === 0) {
      this.refuse('SET AN AMOUNT WITH , / .');
      return;
    }
    this.note(
      this.engine.dispatch({ type: 'cashOut', amount }),
      `SENT $${amount.toFixed(2)}  ${route.label}`,
    );
  }

  /**
   * Money, abbreviated once it stops fitting the account strip: `$1.23M`, `$4.50B`.
   *
   * The cent survives until a million — past that the digits that matter are the leading
   * ones, and a nine-figure balance pushed its own label off the row.
   */
  private moneyShort(n: number): string {
    const a = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
    return money(n);
  }

  /**
   * Compact stamp: `12/21 5:30p`. The long form ("Dec 21, 5:30 PM", 15 chars) does not fit
   * a two-column screen next to a label and an amount, and a truncated amount is worse than
   * a compressed date.
   *
   * The TIME half is the shared formatter, not an in-house one. This used to build its own
   * 24-hour string, which put `17:30` in the ledger directly under a bar reading `5:30 PM` —
   * one screen, two conventions, and no way for a player to tell a formatting difference from
   * the game lying about the hour.
   */
  private shortDate(atMs: number): string {
    const d = new Date(BASE_GAME_EPOCH_MS + atMs * INGAME_SPEED);
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${clockTextShort(d)}`;
  }

  /**
   * FINANCE, two columns: everything you can ACT on on the left, everything already
   * SETTLED on the right. Both scroll.
   *
   * The old single stack gave the ledger whatever rows were left over — eight before the
   * warehouse unlocked, four after — and dropped the rest silently. Splitting the screen
   * is what makes the backlog visible at all: a queue you cannot see a length in is not
   * a queue.
   */
  private drawFinance(t: Term, s: GameState): void {
    const W = TradingDosComponent.W;
    // The ledger gets the wider column: a date, a label and an amount in 38 columns meant
    // the label was truncated to a stub and still collided with the amount. The bills
    // column only ever holds a name and a figure, so it can give the width up.
    const LX = 2;          // bills column origin
    const LW = 30;         // bills column width
    const DIV = 33;        // vertical rule between the columns
    const RX = 35;         // ledger column origin
    const RW = 42;         // ledger column width
    // The date stamp's column. 12, not the 11 that fitted 24-hour exactly: the shared
    // formatter prints `12/21 10:30p` at 10:00-12:59 and `strFit` would clip the meridiem.
    const LEDGER_DATE_W = 12;
    // The accounts sit in a band of their own. Butted straight against the column heads
    // they read as one crowded block — three balances, then two headings, then data, with
    // no break anywhere. A rule under the strip is the cheapest way to buy that break.
    const HEAD = 4;        // column-head row
    const TOP = 5;         // first content row
    // 12, not 13. The columns used to have the extra row and the bottom box needed two
    // destination lines. Staging a bill needs THREE — the bill plus both accounts — and the
    // third landed on the box's bottom border, overwriting it. One row taken off the columns
    // buys it back; both columns read ROWS rather than a literal, so they give it up together.
    const ROWS = 12;       // content rows per column
    // Rows 18-20 are the TRANSFER section, full width and outside both columns. It used to
    // be drawn at the foot of the PENDING column, where `TRANSFER FROM BROKERAGE` read as
    // one more pending item — the thing you could DO was filed under the thing you were
    // reading. A band of its own, reached with TAB, is neither column's business.

    t.box(0, 1, W, 21, { fg: C.grey }, ' FINANCE ');

    // Accounts on one row. A negative balance is the point of the tutorial, not an error —
    // red says "this needs attention" without pretending the run is broken.
    // One strip of balances: a fixed-width label with its value immediately after it, and
    // a pipe between accounts.
    //
    // Two earlier attempts are worth not repeating. Right-aligning each value to the edge
    // of a 25-column cell put the figure up to fifteen columns from its own label, which
    // is what made the row hard to read — you had to count across a gap to know which
    // balance you were looking at. And a highlighted cell for SAVINGS (cyan ground, yellow
    // text) looked worse than the problem it solved: muddy on a CRT palette, and emphasis
    // by colour is the wrong signal for "this is the score" when the number is usually
    // negative anyway.
    // ONE account. It used to be BROKERAGE and BUSINESS side by side, which read as though the
    // two were different kinds of money; they are not, and the only thing that ever separated
    // them was a free transfer. `CASH` names what it is: money you can spend.
    const accts: [string, number][] = [['CASH', s.accounts.cash]];
    if (s.marginDebt > 0) accts.push(['MARGIN', s.marginDebt]);
    // ⚠ ATF FINES (T75), and it is a BALANCE on the strip rather than a bill in the PENDING
    // column, because it is not one: a bill has a date you can miss, and a garnishment has none —
    // it takes a slice of whatever arrives. Putting it under PENDING would imply a key that pays
    // it, and there is none.
    //
    // ⚠ Shown as a POSITIVE number under a red-tinted label even though it is money owed, because
    // the strip's red means "negative balance". An ATF balance of $400 is not a negative balance;
    // it is a claim. The word carries that, not the colour.
    const atfOwed = s.logbook?.owed ?? 0;
    if (atfOwed > 0) accts.push(['ATF FINES', atfOwed]);
    // SAVINGS rightmost: it is the one number the run is measured by (§4.6's cashed-out
    // score), and the others are working capital that exists to be spent.
    accts.push(['SAVINGS', s.accounts.savings]);
    // Packed left to right, not spread across the row. Spreading put the pipe wherever the
    // cell happened to end, which floated it in empty space several columns from the
    // balance it was meant to separate.
    // 12, not 11: a label plus its marker has to fit, and at eleven the longest balance
    // would begin one column after the name and read as one word with it.
    const LABEL_W = 12;
    let ax = 1;
    accts.forEach(([label, amount], i) => {
      // A readout, no marker. The `>` that used to mark the transfer's source account is gone
      // with the choice — there is nothing left to pick, and a marker on the only account in
      // the strip would advertise a control the screen does not have.
      t.strFit(ax, 2, `  ${label}`, LABEL_W, { fg: C.cyan });
      const val = this.moneyShort(amount);
      t.str(ax + LABEL_W, 2, val, { fg: amount < 0 ? C.red : C.white });
      ax += LABEL_W + val.length;
      if (i < accts.length - 1) {
        t.str(ax, 2, ' │ ', { fg: C.dgrey });
        ax += 3;
      }
    });

    // Column titles sit ON the rule, which is what makes them read as column heads
    // rather than as a third divider.
    t.hline(1, 3, W - 2, '─', { fg: C.dgrey });
    // The focused head is inverted. TAB moves focus between regions and UP/DN belongs to
    // whichever one is lit, so the screen has to say which — otherwise the arrows do
    // something and nothing on screen tells you why.
    const head = (on: boolean) => (on ? { fg: C.black, bg: C.cyan } : { fg: C.cyan, bg: C.black });
    t.str(LX, HEAD, ' PENDING TRANSACTIONS ', head(this.finSec === 'pending'));
    t.str(RX, HEAD, ' LEDGER ', head(this.finSec === 'ledger'));

    const rows = this.finRows();
    if (this.finSel >= rows.length) this.finSel = 0;
    const selRow: Payable | null = rows[this.finSel] ?? null;

    if (rows.length === 0) {
      // ⚠ "Nothing due" IS NOT "nothing scheduled" (2026-12-30). This branch used to mean the
      // second thing, and it read as a broken schedule: the rent was armed and counting down and
      // the only panel in FINANCE that could have said so printed "No bills due." The date lived in
      // the bottom bar, which is a status line nobody reads as a list.
      //
      // It is drawn here, in the list's own shape — same two rows, same columns — so the answer to
      // "when is rent" is in the place the player looks for it.
      //
      // ⚠ It is NOT a Payable and not selectable, on the same rule as every other hint on this
      // screen: a row you can highlight and ENTER cannot act on is a dead button with a label.
      // The bill does not exist until the scheduler fires it, so there is nothing to pay.
      const sched = this.nextRentLine();
      if (sched) {
        t.strFit(LX, TOP, `  ${sched.label}`, LW, { fg: C.white });
        t.strRight(LX, TOP, `${money(sched.amount)} `, LW, { fg: C.white });
        t.strFit(LX, TOP + 1, `     ${sched.when}`, LW, { fg: C.dgrey });
      } else {
        t.str(LX, TOP, 'No bills due.', { fg: C.dgrey });
      }
    } else {
      // Two rows a bill: what it is and what it costs, then when and what state it is in.
      // Scroll so the selection is always on screen. The band stops above the transfer so
      // a long queue cannot push the choice off the column.
      const per = Math.ceil(ROWS / 2);
      let first = 0;
      const selIdx = rows.findIndex(r => r === selRow);
      if (selIdx >= per) first = selIdx - per + 1;
      if (first > Math.max(0, rows.length - per)) first = Math.max(0, rows.length - per);
      rows.slice(first, first + per).forEach((r, i) => {
        const y = TOP + i * 2;
        const sel = r === selRow;
        const fg = sel ? C.yellow : C.white;
        t.strFit(LX, y, `${sel ? '>' : ' '} ${this.payLabel(r)}`, LW, { fg });
        t.strRight(LX, y, `${money(this.payOwed(r))} `, LW, { fg });
        if (r.kind === 'debt') {
          // Not a bill with a date. This is the one line of onboarding copy that explains
          // what banking it STARTS, and it has no other home — the row above it says how
          // much is owed, not why paying it matters. Styled like a bill's second line: the
          // deficit is not an error, it is the first thing the account looks like.
          t.strFit(LX, y + 1, '   bank it — starts the rent.', LW, { fg: C.dgrey });
          return;
        }
        const b = r.bill;
        t.strFit(LX, y + 1, `   due ${this.shortDate(b.dueMs)}`, LW, { fg: C.dgrey });
        const flags: string[] = [];
        if (b.autopay) flags.push('AUTO');
        if (b.deferrals > 0) flags.push(`DEFERRED x${b.deferrals}`);
        if (b.misses > 0) flags.push(`MISSED x${b.misses}`);
        if (flags.length) t.strRight(LX, y + 1, flags.join(' '), LW, { fg: C.green });
      });
    }

    // The rule between the columns, drawn over the content rows only.
    for (let y = TOP; y < TOP + ROWS; y++) t.str(DIV, y, '│', { fg: C.dgrey });

    // SETTLED only. Pending rows used to sit at the top of this column, which meant every
    // spawned bill appeared twice — once as a payable bill on the left and once as a
    // `Rent & utilities -$250.00` on the right that read as money already gone. Nothing
    // has been spent; the debt is the bill on the left.
    const all = s.transactions
      .filter(x => isPnl(x) && x.status === 'settled')
      .reverse();
    const maxTop = Math.max(0, all.length - ROWS);
    if (this.ledTop > maxTop) this.ledTop = maxTop;
    if (this.ledTop < 0) this.ledTop = 0;
    const slice = all.slice(this.ledTop, this.ledTop + ROWS);
    if (all.length === 0) {
      t.str(RX, TOP, 'No transactions yet.', { fg: C.dgrey });
    }
    slice.forEach((tx, i) => {
      const y = TOP + i;
      // LEDGER_DATE_W is the date column and nothing else. It was 11, which fitted 24-hour
      // (`12/21 09:40`) exactly and does NOT fit the shared 12-hour stamp: `12/21 10:30p` is
      // 12 wide, and `strFit` truncates from the right — which would clip the meridiem off,
      // the one character that says which half of the day it was. Budget the widest case.
      //
      // A column of spaces after the date: `strFit` pads to the exact width, so the stamp
      // butts straight against the label and reads as one word.
      t.strFit(RX, y, this.shortDate(tx.atMs), LEDGER_DATE_W, { fg: C.dgrey });
      const amt = `${tx.amount > 0 ? '+' : tx.amount < 0 ? '-' : ''}${money(Math.abs(tx.amount))}`;
      t.strFit(RX + LEDGER_DATE_W + 1, y, tx.label, RW - LEDGER_DATE_W - 13, { fg: C.grey });
      t.strRight(RX, y, `${amt} `, RW, {
        fg: tx.amount > 0 ? C.green : tx.amount < 0 ? C.red : C.grey,
      });
    });
    // A position marker rather than a page count: the column scrolls a line at a time now,
    // and `3/7` described pages that no longer exist.
    //
    // On the HEAD row, not the last content row. The slice fills every content row, so a
    // marker drawn at the bottom landed on top of a transaction — `Commission -$101` ran
    // straight into `1-13/36` and read as one broken figure. The head has ` LEDGER ` on the
    // left and free space at the right end, which is where a count belongs anyway.
    if (maxTop > 0) {
      t.strRight(RX, HEAD, ` ${this.ledTop + 1}-${Math.min(this.ledTop + ROWS, all.length)}/${all.length} `, RW, {
        fg: C.dgrey,
      });
    }

    // ---- PAY / TRANSFER: the third section, full width along the bottom ----
    // 17, one row up with the columns, so three destination lines end above the border.
    const TY = 17;
    t.hline(1, TY, W - 2, '─', { fg: C.dgrey });
    // Named for what it now is. It used to say TRANSFER because it only moved money between
    // accounts; a staged bill lands in this same list, and a heading that under-describes the
    // box is how a player misses that they can pay from here.
    t.str(LX, TY, ' PAY / CASH OUT ', head(this.finSec === 'pay'));
    const dests = this.xferDests();
    // The one account, since there is only one. It used to be the highlighted source's balance,
    // which meant the number on this row changed with LEFT/RIGHT — a figure that moves when you
    // press a key you did not press it for is not a warning.
    const avail = this.state.accounts.cash;
    // The source's balance and what ENTER will actually spend, so "insufficient funds" is
    // something the player can see coming instead of discovering on ENTER.
    //
    // FULL is not one sum. Against an account it means nothing and the transfer refuses;
    // against a STAGED BILL it means the bill's remainder, which is a real figure the source
    // may not have. Comparing availability against the raw `xferAmount` therefore read 0 for
    // every bill and painted the balance WHITE over a payment about to be refused — the one
    // number on the row whose whole job is to warn. So FULL resolves to the figure it stands
    // for, on screen and in the test together.
    const dest = dests[this.finTo];
    const payOwedNow = dest && dest.kind !== 'account' ? this.payOwed(dest) : 0;
    const spend = this.xferAmount > 0 ? this.xferAmount : payOwedNow;
    const amtLabel =
      this.xferAmount > 0 ? money(this.xferAmount) : payOwedNow > 0 ? money(payOwedNow) : 'FULL';
    t.strRight(LX, TY, `AMOUNT ${amtLabel}  AVAILABLE ${money(avail)} `, W - LX - 3, {
      fg: avail >= spend ? C.white : C.red,
    });
    dests.forEach((d, i) => {
      const y = TY + 1 + i;
      const on = this.finSec === 'pay' && this.finTo === i;
      const fg = on ? C.yellow : C.white;
      // WHILE THE DEFICIT STANDS, THERE IS NO SAVINGS ACCOUNT TO CHOOSE.
      //
      // `savings < 0` IS the back rent (GameEngine: `savings` opens at −$2,000 and nothing moves
      // it back down), so drawing the account row as it stands put ONE obligation on screen
      // twice — `BACK RENT  OWE $1,000.00` directly above `SAVINGS  −$1,000.00`. Two rows, two
      // names, two figures for the same money. A player reads that as two different things to
      // manage, and the lesson it teaches is the false one: that paying rent and banking savings
      // are separate skills. They are one keypress, and until the deficit clears the word
      // "savings" is simply the wrong word for it.
      //
      // So the row takes the debt's name and the debt's figure. `SAVINGS` appears only once it
      // is true — a real balance to build, not a hole. The dispatch underneath is unchanged:
      // `cashOut` already disambiguates on `wasInDebt`, so this is the label catching up with
      // what the key has always done, not a new command.
      const inDebt = this.engine.engine.debtOutstanding > 0;
      const isAccountDebt = d.kind === 'account' && inDebt;
      const isPay = d.kind !== 'account' || isAccountDebt;
      const owed = d.kind === 'account' ? this.engine.engine.debtOutstanding : this.payOwed(d);
      const label = `${on ? '>' : ' '} ${this.payLabelFor(d, inDebt).toUpperCase()}`;
      // A bill's right-hand figure is what it OWES, not what it holds — the two questions are
      // opposite, and reading the wrong one is how a partial payment gets dialled. `OWE` goes
      // in front of the figure rather than `OWES` behind it only for room: see below.
      const right = isPay ? `OWE ${money(owed)} ` : `${this.moneyShort(s.accounts[d.to])} `;
      // BOTH strings are drawn into the same 30 columns — the label truncated from the left,
      // the figure right-aligned — so the label has to be told what the figure leaves. At the
      // full 30, `> RENT & UTILITIES` ended exactly where `OWE $300.00` began and the two ran
      // together into one word. One column of gap is the difference between a row and a
      // collision, and it is the LABEL that yields, because a figure is never truncatable.
      t.strFit(LX, y, label, Math.max(8, 30 - right.length - 1), { fg });
      // What each row is worth, so a choice here is a decision about a number and not about
      // a word: a destination's balance, or a bill's remainder.
      t.strRight(LX, y, right, 30, { fg: isPay && !on ? C.dgrey : fg });
    });
  }

  /**
   * Whether the row under the cursor can be deferred, and so whether `D` belongs on the key row.
   *
   * Gated on deferability rather than on "is this a bill": `canDelay` is per-schedule content,
   * and the rent is deliberately NOT deferrable — a calendar due date with a month's leeway has
   * nothing to push. "It is a bill" and "D works here" therefore stopped being the same question,
   * and listing D on a bill that refuses it is the dead key this screen has been avoiding.
   *
   * A separate method rather than an inline condition because TypeScript will not narrow
   * `finRows()[finSel]` across two array accesses, and repeating the lookup twice to satisfy it
   * would read as though the two halves could disagree.
   */
  private selCanDefer(): boolean {
    const r = this.finRows()[this.finSel];
    return r?.kind === 'bill' ? this.engine.engine.canDefer(r.bill) : false;
  }

  private dueString(ms: number = this.engine.engine.billDueInMs()): string {
    // Without this a disarmed schedule (back-rent grace, or a maxOccurrences stop) formats
    // Infinity as "InfinityD" on screen.
    //
    // ⚠ THE UNIT IS GAME TIME, NOT WALL TIME (2026-12-30). `state.elapsedMs` runs at
    // INGAME_SPEED = 60: measured live, 60,000 elapsed ms is exactly ONE game hour, which is
    // `DELIRIUM_GAME_HOUR_MS` in the engine. This divided by 3,600,000 — a wall-clock hour — so
    // every countdown read 60× too small: the rent armed 54.9 GAME DAYS out printed "21H", which
    // is not a slightly-off number, it is "due tonight" followed by a bill that never comes. That
    // is most of why the schedule looked unscheduled rather than merely unlisted.
    //
    // (This used to say it mirrored trading.component.ts. That file is gone; there is one
    // formatter and it was the one that was wrong.)
    if (!Number.isFinite(ms)) return '—';
    const GAME_HOUR = 60_000;
    const hrs = Math.floor(ms / GAME_HOUR);
    if (hrs >= 24) return `${Math.floor(hrs / 24)}D ${hrs % 24}H`;
    return `${hrs}H ${Math.floor((ms % GAME_HOUR) / 1000)}M`;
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
        // Not a session bar: help is not about the market, so it takes no session colour.
        C.white,
      );
      return;
    }

    // T24: colour means "what may I do right now" — but only on the DESK, where that is
    // true and where the banner says so in words. Tried it on every screen first: a red
    // strip over the inbox explains nothing, because nothing on the mail screen is about
    // the market, and red-without-a-referent reads as an alarm. An unexplained alarm is
    // worse than no signal, so the colour stays where the meaning is.
    const sess = this.engine.engine.session();
    const onDesk = this.app === 'desk';
    const closed = sess === 'closed' && onDesk;
    const ahGate = this.engine.engine.afterHours;
    // T26: out of hours the ladder may refuse new risk outright. That is a PERMISSION, and
    // permissions do not get the market's colour — after-hours with buys locked is still
    // after-hours, and the words on row 22 carry the difference.
    const buysLocked = sess === 'after-hours' && !ahGate.unlocked;
    // One colour per session, so the bar reads as a clock rather than as an alarm. It used to
    // be two: blue for everything that was not shut, which made after-hours and the regular
    // session indistinguishable and left the player to read the words to find out which half
    // of the day it was. The three states now each own a colour, and off the desk the bar stays
    // neutral blue — T24's reasoning still holds for the mail and finance screens.
    const bar = onDesk
      ? TradingDosComponent.SESSION_BAR[sess]
      : TradingDosComponent.SESSION_BAR['regular'];
    const barBg = bar.bg;
    // The ink comes from the SAME table as the background, because legibility is a property of
    // the PAIR and picking one without the other is how a yellow bar ends up with white text on
    // it. White on yellow is the specific failure: the bar goes bright and every word on it
    // disappears.
    const ink = bar.ink;
    const accent = bar.accent;
    t.bar(22, barBg, ink);
    this.drawBarRows(t, this.barModel(s, closed, buysLocked), barBg, accent, ink);
  }

  /**
   * Paint rows 22–24 against the T27 column contract. Row 22: label at col 1, state from the
   * fixed state column truncated to leave room for accounts, accounts right-aligned. Row 23:
   * keys from col 1 truncated to leave room for flags, flags right-aligned. Both are skipped
   * when empty, so a screen with nothing to say does not draw a row of spaces.
   */
  private drawBarRows(
    t: Term,
    m: BarModel,
    barBg: number,
    accent: number,
    ink: number,
  ): void {
    const W = TradingDosComponent.W;
    const right = m.accounts ? ` ${m.accounts} ` : '';

    t.str(1, 22, m.label, { fg: ink, bg: barBg });
    if (m.state) {
      t.strFit(
        TradingDosComponent.BAR_STATE_COL,
        22,
        m.state,
        W - TradingDosComponent.BAR_STATE_COL - right.length,
        { fg: accent, bg: barBg },
      );
    }
    if (right) t.strRight(0, 22, right, W, { fg: ink, bg: barBg });

    // Flags get the right end and keys are truncated around them: a long key list and a
    // long flag (`· BUYS LOCKED OUT OF HOURS`) used to concatenate into one dim string
    // that read as a single undifferentiated sentence.
    const flags = m.flags?.length ? `  ${m.flags.join('  ')}` : '';
    const keys = m.keys.join('  ');
    if (keys || flags) {
      t.strFit(0, 23, keys, W - flags.length, { fg: C.dgrey });
      if (flags) t.strRight(0, 23, flags, W, { fg: C.dgrey });
    }

    // The alert REPLACES the message on the `>` line rather than sharing it.
    //
    // It used to ride at the right end with the message truncated around it, which put two
    // unrelated sentences on one line: `> BOUGHT 10 MEME   ⚠ MARGIN CALL — DEPOSIT FUNDS`. The
    // trade note is news about the past and the warning is about now, and the truncation cut
    // whichever was longer — including the warning, once the message got long enough. A warning
    // that can be pushed off the line by an unimportant sentence is not a warning.
    //
    // The `>` prompt stays: it is the line's identity, and dropping it makes the row look like
    // something other than the status line the player reads.
    const alert = m.alert ? `> ${m.alert}` : null;
    if (m.msgBarBg !== undefined) t.bar(24, m.msgBarBg, C.white);
    if (alert) t.strFit(0, 24, alert, W, { fg: C.lred });
    else t.strFit(0, 24, `> ${this.message}`, W, { fg: C.white });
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
          keys: [
            'TAB CYCLE',
            'UP/DN SELECT',
            'ENTER OPEN',
            // Only while there is something to clear. Same rule as every other hint here:
            // a key listed for an action with nothing to act on is a control that refuses.
            ...(s.emails.some((m) => !m.read) ? ['F MARK ALL READ'] : []),
            'ESC BACK',
          ],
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
        // ONE true statement at a time. This line used to read the NEXT bill's amount — a
        // scalar, a bill that has not spawned — beside the NEAREST QUEUED bill's due date, so
        // with an empty queue it printed `BILL $250.00  D —`: a bill with no due date, which
        // is not a thing. It also put a bare "D" in front of a value, which reads as the DEFER
        // key rather than as the word it meant.
        // The bill, or nothing. This used to short-circuit to `BACK RENT $x OWED` whenever a
        // bill was on hold, which said the same figure the payable list directly below it
        // already carried as its "Back rent" row — one number, twice on one screen, and the
        // tab's own state stopped describing the thing the tab is named for.
        //
        // It also fell back to `NEXT BILL $250.00 IN —`, read off `state.billAmount`, the
        // single-bill SCALAR that predates the bill queue. With no queued bill the schedule
        // is disarmed, `nextBillSpawnInMs()` is Infinity and `dueString` renders `—`, so the
        // line promised a bill and then had no answer for when — a promise with a hole in it.
        // That was the last thing in any view reading the legacy scalar; the queue is the
        // billing system, and when the queue is empty the tab says nothing rather than
        // describing a bill that does not exist. drawBarRows skips an empty state, so this
        // leaves a clean row rather than a row of spaces.
        state: (() => {
          const eng = this.engine.engine;
          const bill = eng.nearestBill();
          if (bill) {
            return `BILL ${money(eng.owed(bill))} DUE ${this.dueString(eng.billDueInMs())}`;
          }
          // NO BILL IN THE QUEUE — and that is the normal state, not an error. A bill only enters
          // the queue when the scheduler FIRES it, a month after it is armed, so for almost the whole
          // run this branch is the one that runs. Returning '' here is why the tab looked like it had
          // no schedule at all: the rent was armed and counting down and the row said nothing.
          //
          // The two empty reasons are different facts and the player is entitled to which one they
          // are in. `billOnHold` is rent held by the back-rent deficit — T73 — and it is the state a
          // NEW player is actually in, so it gets named rather than left blank.
          if (eng.billOnHold) {
            return `RENT ON HOLD — CLEAR THE ${money(eng.debtOutstanding)} BACK RENT`;
          }
          const spawn = eng.nextBillSpawnInMs();
          if (!Number.isFinite(spawn)) return '';
          // The amount is `billAmount`, the same scalar `spawnBill` stamps onto the bill it creates,
          // so this cannot disagree with the figure the bill itself carries when it arrives.
          return `NEXT RENT ${money(eng.state.billAmount)} IN ${this.dueString(spawn)}`;
        })(),
        // No navKeys() here. The menu bar already carries every app switch, and this row is
        // the finance row: it says what you can do ON the finance screen. F2 MAIL / F3 DESK
        // at the end of it read as finance controls that happen to be called F-keys.
        // ONE control list for this screen, and it lives down here rather than repeated
        // inside the panel: two lists drift, and the one in the panel was already listing
        // keys the screen no longer has.
        // The row names what UP/DN does RIGHT NOW, in the section TAB has focused — listing
        // every section's keys at once would put `ENTER PAY` and `ENTER SEND` on one row and
        // leave the player to work out which one is live. Same one-place rule, read per
        // section.
        keys: [
          ...(this.finSec === 'pending'
            ? this.finRows().length > 0
              ? [
                  'UP/DN SELECT',
                  'ENTER STAGE',
                  // D and A act on a scheduled bill and are false of the back-rent deficit —
                  // no due date to push, no autopay to switch. Withheld on that row rather
                  // than listed and refused.
                  //
                  // ⚠ D is gated on the DEFERRABILITY of the row under the cursor, not on it
                  // being a bill — see `selCanDefer`.
                  ...(this.selCanDefer() ? ['D DEFER'] : []),
                  ...(this.finRows()[this.finSel]?.kind === 'bill' ? ['A AUTO'] : []),
                ]
              // ⚠ Nothing, not a lone 'UP/DN SELECT'. The rule three lines up is that a key
              // listed for an action with nothing to act on is a control that refuses, and this
              // branch is exactly that: no payable rows means no cursor, so UP/DN moves nothing.
              // It was hidden by the old "No bills due." state never having a schedule in it —
              // the panel is now populated-but-unselectable, which is the first time this branch
              // is reachable with a row on screen.
              : []
            : []),
          ...(this.finSec === 'pay'
            ? [
                'UP/DN TO',
                ',/. AMOUNT',
                // The bottom box does two things now and the row has to say which ENTER
                // currently does — the same rule that stopped `ENTER PAY` and `ENTER SEND`
                // being listed together. The verb is the one that is LIVE, and on a payable
                // it is also the verb the row itself uses: the back rent is BANKED, not paid,
                // and the message row said "ENTER TO BANK IT" while this row said `ENTER PAY`.
                // A prompt that names a different action than the one it just described reads
                // as two different controls.
                (() => {
                  const staged = this.stagedRow();
                  const on = this.xferDests()[this.finTo];
                  if (!staged || on?.kind === 'account') return 'ENTER SEND';
                  return staged.kind === 'debt' ? 'ENTER BANK' : 'ENTER PAY';
                })(),
              ]
            : []),
          ...(this.finSec === 'ledger' ? ['UP/DN SCROLL'] : []),
          'TAB SECTION',
          // ESC is live here and closes the computer, so it is listed as EXIT — and only
          // listed when it will actually close it. The row used to list no way out at all,
          // which is the same lie in the other direction from advertising a key that
          // refuses: a player who does not know ESC exists cannot learn it without pressing
          // it, and the screen with no exit listed is the one most likely to be read for a
          // while.
          ...(this.canLeaveTerminal() ? ['ESC EXIT'] : []),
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
      keys: [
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
      //
      // Margin gets its own flag rather than waiting to be discovered by a refusal. The lock
      // is invisible otherwise: the desk quotes a price, the order line looks live, and the
      // broker only says no when the player tries to borrow. Saying it up front turns a
      // refusal into a fact about the account — and the flag is the one column that already
      // means "here is what you cannot do right now".
      // The bottom-right of the desk is for ONE thing: the market being shut. It used to carry
      // two more flags and both were wrong to be there.
      //
      // `· BUYS LOCKED OUT OF HOURS` was on for the whole first day — the after-hours gate opens
      // at level 2 — so it was wallpaper, and it duplicated row 22, which already reads
      // `AFTER HOURS  UNLOCKS LV. 1` from deskOrderLabel().
      //
      // `· MARGIN LOCKED` was a fact about the account, but parked beside the keys it read as
      // part of the screen's furniture rather than news. Margin has its own card and its own
      // refusal; the desk does not need to announce a lock the player has not earned yet.
      flags: closed ? ['· MARKET CLOSED'] : [],
      accounts: `CASH $${s.accounts.cash.toFixed(2)}  EQ $${this.engine.engine.equity().toFixed(2)}`,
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
