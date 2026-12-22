import { AfterViewInit, Component, HostListener, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import {
  BarData,
  CandlestickSeries,
  IChartApi,
  ISeriesApi,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';
import { AFTER_HOURS_MAX_NOTIONAL, MARGIN_LEVERAGE } from '../../engine/GameEngine';
import { BASE_GAME_EPOCH_MS, INGAME_SPEED } from '../../engine/Env';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';
import { levelFor } from '../../engine/ladder';
import { TelemetryService, TrackedView } from '../telemetry.service';
import { AccountId, EmailItem, GameState, Position, Transaction } from '../../engine/types';
import { modalDef, fillModal, ModalLine } from '../../engine/modal-content';
import { EmailAction, EmailSegment, parseEmailBody } from '../../engine/Rules';
import { emailText } from '../../engine/mail-content';
import { isPnl } from '../ledger';

/**
 * One candle per 5s of wall-clock time. A market tick is now one *game* minute (~1s real,
 * ARCHITECTURE.md §3.1), so that is ~5 ticks per candle — the old "+2.5" predated the move off
 * the real-ms accumulator. Note the axis is wall clock while prices move on game time; see
 * T25 for whether that split should survive.
 */
const BAR_SEC = 5;
const SEED_BARS = 90;
const MAX_BARS = 600;
const UP = '#26a69a';
const DOWN = '#ef5350';

interface Candle extends BarData {
  time: UTCTimestamp;
}

@Component({
  selector: 'app-trading',
  templateUrl: './trading.component.html',
  styleUrl: './trading.component.scss',
  imports: [FormsModule, DecimalPipe, MoneyPipe],
})
export class TradingComponent implements OnInit, AfterViewInit, OnDestroy {
  // NOTE: must be a method, not a computed — the engine state object is mutated
  // in place, so a computed would return the same reference every time and its
  // Object.is equality check would never notify consumers. Reading version()
  // inside the method keeps every template binding tracked.
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  /**
   * The modal that is up, or null — read off engine state, so it is the SAME fact the
   * warehouse and the DOS view read and the one `tick()` pauses on.
   *
   * This view used to draw no modals at all. That was harmless while the only cards were
   * view latches inside the DOS component, but it is not harmless now: the pause is a fact
   * about engine state, so a card raised anywhere would freeze the market on this view with
   * no card on screen and no key that reaches it. Drawing it here is what makes the pause
   * safe rather than a soft-lock — the same obligation §4.1a puts on every view.
   *
   * Tokens are not filled here. These cards carry none, and a `{token}` left in prose would
   * be a content bug to fix in `modals.json`, not something to paper over in a view.
   */
  protected note(): { title: string; lines: ModalLine[]; prompt: string } | null {
    const id = this.s().modal?.id;
    if (!id) return null;
    // Same loader and same filler the DOS view uses, so both views draw ONE content file
    // rather than two copies of the prose. An unknown id draws a fallback card rather than
    // being dropped: the engine holds the clock on it, and discarding it here would freeze
    // the market with nothing on screen to explain the freeze.
    const def = modalDef(id) ?? { key: id, title: ` ${id} `, lines: [], prompt: 'ENTER  CONTINUE' };
    return fillModal(def, {});
  }

  /** A redacted line is blocks, not text — the glyph and its ink are the view's (§modal-content). */
  protected noteLine(line: ModalLine): string {
    if (line.redacted) return (line.indent ?? '') + '█'.repeat(line.blocks ?? 0);
    return (line.indent ?? '') + (line.text ?? '');
  }

  /**
   * Take the card down, in the engine. Not a local clear: `tick()` returns early while
   * `state.modal` is set, so only a dispatch hands the clock back.
   */
  protected closeNote(): void {
    if (this.s().modal) this.engine.dispatch({ type: 'closeModal' });
  }

  /**
   * ENTER and ESCAPE are the two ways down, and nothing else is.
   *
   * On the document rather than on the root element: a keydown handler on the root only
   * fires once something inside it has focus, and a card that arrives with nothing focused
   * would swallow the key the player is already pressing. Guarded on a card actually being
   * up, and on the target not being a field — Enter in the quantity box is a BUY, not a
   * dismiss, and this must not steal it.
   *
   * Escape is bound alongside it because the DOS view answers to both and a player who has
   * learned "Escape backs out" here would otherwise be met by a card that ignores them.
   */
  @HostListener('document:keydown.enter')
  @HostListener('document:keydown.escape')
  protected onEnter(): void {
    if (!this.s().modal) return;
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    this.closeNote();
  }

  readonly selected = signal('JRC');
  /** right-panel tab (prototype of the tabbed trading UI — DESIGN.md §7 2e) */
  /**
   * Starts on **email**, and email is the first tab. The game opens with an unread
   * letter whose link action is the onboarding arc, so the inbox is where a player has
   * to be — landing them on an empty trade ticket buries the only thing that moves the
   * game forward. Tab order in the template already matches (email, finance, trade,
   * positions); this makes the initial view agree with it.
   */
  readonly tab = signal<'trade' | 'positions' | 'finance' | 'email'>('email');

  /** single quantity field shared by buy and sell (they used to be separate — sell was stuck at 1) */
  readonly qty = signal(1);
  /** whether the quantity field is read as shares or dollars */
  readonly ticketMode = signal<'shares' | 'dollars'>('shares');
  readonly transferAmount = signal(100);
  readonly transferFrom = signal<AccountId>('brokerage');

  readonly unrealizedPnl = computed(() => {
    const state = this.s();
    return state.positions.reduce((sum, p) => {
      const asset = state.assets.find((a) => a.symbol === p.symbol);
      return sum + (asset ? (asset.price - p.avgCost) * p.qty : 0);
    }, 0);
  });

  private chart!: IChartApi;
  private chartRb?: ResizeObserver;
  private series!: ISeriesApi<'Candlestick'>;
  private candles = new Map<string, Candle[]>();
  /** session opening price per symbol — basis for the change-% column */
  private sessionOpen = new Map<string, number>();

  private unsub: () => void;

  constructor(
    private engine: EngineService,
    private telemetry: TelemetryService,
  ) {
    this.unsub = this.engine.engine.bus.on((e) => {
      if (e.type === 'state') this.onState();
    });
  }

  // ---- playtest telemetry (DESIGN.md §7 2e): do players use the tabs? ----

  private dwellTimer?: ReturnType<typeof setInterval>;

  /**
   * Every pane except mail is shut until the seed money is claimed, mirroring the DOS
   * view's `appOpen()`. Before that there is no money, no asset and no position, so
   * those panes are empty furniture — and hidden, not greyed, which is how locked
   * tabs are handled everywhere else here.
   */
  get appsUnlocked(): boolean {
    return this.engine.engine.seedClaimed;
  }

  selectTab(t: TrackedView): void {
    this.tab.set(t);
    this.telemetry.recordOpen(t);
  }

  /** The level number a ladder threshold is named by in copy (0-indexed, ladder.ts).
   *  Slot thresholds are rungs by construction, so this never comes back null here. */
  protected lvl(threshold: number): number | null {
    return levelFor(threshold);
  }

  // ---- investable slots (DESIGN.md §4.8) ----

  /** left panel tab: the desk's slots, or the player's watchlist */
  readonly sideTab = signal<'desk' | 'watch'>('desk');

  /** which empty slot the browser is filling, null when browsing without listing */
  readonly listingSlot = signal<number | null>(null);
  readonly browserOpen = signal(false);

  /**
   * Which message is open, null when the list is showing. A real open/close state rather
   * than "every read message is expanded" because closing one is now an *event*: Uncle
   * Ray's letter is queued off `emailClosed`, so a client with no way to close a message
   * would strand the whole intro on the landlord's.
   */
  readonly openEmailId = signal<number | null>(null);

  /** the whole catalog — the universe slots draw from (DESIGN.md §4.8) */
  readonly catalog = computed(() => this.s().assets);

  readonly watchedSymbols = computed(() => this.s().watchlist);

  flavor(symbol: string): string {
    this.s();
    return this.engine.engine.catalogFlavor(symbol);
  }

  isWatched(symbol: string): boolean {
    this.s();
    return this.s().watchlist.includes(symbol);
  }

  hasEmptySlot(): boolean {
    this.s();
    return this.engine.state.slots.includes(null);
  }

  openBrowser(slotIndex: number | null = null): void {
    this.listingSlot.set(slotIndex);
    this.browserOpen.set(true);
  }

  closeBrowser(): void {
    this.browserOpen.set(false);
    this.listingSlot.set(null);
  }

  watch(symbol: string): void {
    this.engine.dispatch({ type: 'watchAsset', symbol });
  }

  unwatch(symbol: string): void {
    this.engine.dispatch({ type: 'unwatchAsset', symbol });
  }

  /** list from the browser, then jump the chart to it */
  listFromBrowser(symbol: string): void {
    // The rung names the asset, so the browser cannot choose one: this lists the next earned
    // rung's own asset and refuses anything else, rather than filling whichever row was free.
    const next = this.engine.state.slots.indexOf(null);
    const bound = next === -1 ? undefined : this.engine.engine.assetForSlot(next);
    // TS18048 again: a `?.`-derived number is not comparable, so test for undefined.
    if (bound === undefined || bound.symbol !== symbol) {
      this.engine.engine.bus.emit({
        type: 'toast',
        message:
          bound === undefined
            ? 'NO EMPTY SLOTS — BANK MORE TO EARN ANOTHER'
            : `SLOT ${next + 1} IS ${bound.symbol} — ONE ASSET PER RUNG`,
      });
      return;
    }
    const r = this.engine.dispatch({ type: 'listAsset', symbol });
    if (r.ok) {
      this.closeBrowser();
      this.selected.set(symbol);
      this.sideTab.set('desk');
    }
  }

  /** the slot strip: owned slots, then the next savings rung when there is one */
  readonly slots = computed(() => {
    const st = this.s();
    const owned = st.slots.map((sym, i) => ({ index: i, symbol: sym }));
    // `st` came through this.s(), so touching version() is what makes a banked dollar
    // redraw this rung; nextSlot itself reads the same state object.
    return { owned, next: this.engine.engine.nextSlot };
  });

  /**
   * What the next earned rung would list — one asset per rung, so this is never a menu.
   * Null when every earned rung is filled, which is the state the browser's list button
   * has to refuse on rather than silently filling a different row.
   */
  readonly listableAssets = computed(() => {
    const st = this.s();
    const next = st.slots.indexOf(null);
    if (next === -1) return [];
    const a = this.engine.engine.assetForSlot(next);
    return a && !st.slots.includes(a.symbol) ? [a] : [];
  });

  /** assets that are on the desk (tradable) */
  readonly listedSymbols = computed(() =>
    this.s().slots.filter((sym): sym is string => sym !== null),
  );

  isListed(symbol: string): boolean {
    this.s();
    return this.engine.engine.isListed(symbol);
  }

  slotLabel(index: number): string {
    return `Slot ${index + 1}`;
  }

  private startDwell(): void {
    this.telemetry.recordOpen(this.tab());
    this.dwellTimer = setInterval(() => {
      // count dwell only while the run is actually going
      const phase = this.engine.state.phase;
      if (phase !== 'menu' && phase !== 'gameover') {
        this.telemetry.tickDwell(this.tab());
      }
    }, 1000);
  }

  ngOnInit(): void {
    this.seedHistory();
    this.startDwell();
  }

  ngAfterViewInit(): void {
    const el = document.getElementById('price-chart');
    if (!el) return;
    this.chart = createChart(el, {
      layout: {
        background: { color: '#131722' },
        textColor: '#b2b5be',
        fontSize: 11,
        // no TradingView watermark in the game interface — the official option;
        // Apache-2.0 does not require attribution (see the View licenses menu)
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: '#1e222d' },
        horzLines: { color: '#1e222d' },
      },
      crosshair: {
        vertLine: { color: '#758696', labelBackgroundColor: '#363a45' },
        horzLine: { color: '#758696', labelBackgroundColor: '#363a45' },
      },
      rightPriceScale: { borderColor: '#2a2e39' },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#2a2e39',
      },
      autoSize: true,
    });
    this.series = this.chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      borderVisible: false,
    });
    this.loadSelectedSeries();
    this.watchChartVisibility();
  }

  /**
   * The chart pane stays in the DOM but is `display:none` on every tab but trade, so the
   * chart is *created* at zero size and `fitContent()` computes a degenerate range that
   * never recovers: `autoSize` resizes the canvas later but does not refit the time scale.
   * Since the view now opens on **email**, that left the candles piled against the right
   * edge on the player's first trip to the chart.
   *
   * Refit on the 0 -> visible transition only. Refitting on *every* resize would throw
   * away the player's own scroll position whenever the window changed size.
   */
  private watchChartVisibility(): void {
    const el = document.getElementById('price-chart');
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastW = el.clientWidth;
    this.chartRb = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (lastW === 0 && w > 0) {
        this.chart?.timeScale().fitContent();
        this.series?.applyOptions({}); // nudge a repaint at the new size
      }
      lastW = w;
    });
    this.chartRb.observe(el);
  }

  ngOnDestroy(): void {
    this.unsub();
    clearInterval(this.dwellTimer);
    this.chartRb?.disconnect();
    this.chart?.remove();
  }

  select(symbol: string): void {
    this.selected.set(symbol);
    this.loadSelectedSeries();
  }

  buy(): void {
    const qty = this.ticketQty();
    if (qty < 1) return;
    this.run(() => this.engine.dispatch({ type: 'buy', symbol: this.selected(), qty }));
  }

  sell(): void {
    const qty = Math.min(this.ticketQty(), this.positionQty(this.selected()));
    if (qty < 1) return;
    this.run(() => this.engine.dispatch({ type: 'sell', symbol: this.selected(), qty }));
  }

  /** interpret the ticket amount (shares or dollars) as a whole-share count */
  private ticketQty(): number {
    const amount = Number(this.qty()) || 0;
    if (this.ticketMode() === 'shares') return Math.floor(amount);
    const asset = this.s().assets.find((a) => a.symbol === this.selected());
    if (!asset || asset.price <= 0) return 0;
    return Math.floor(amount / asset.price);
  }

  /** buying power in dollars: cash + unused margin capacity, respecting session caps */
  private buyingPower(): number {
    const s = this.s();
    const marginCapacity = Math.max(
      0,
      MARGIN_LEVERAGE * this.engine.engine.equity() - s.marginDebt,
    );
    let notional = s.accounts.brokerage + marginCapacity;
    if (this.engine.engine.session() === 'after-hours') {
      notional = Math.min(notional, AFTER_HOURS_MAX_NOTIONAL);
    }
    return Math.max(0, notional);
  }

  /** panic button label: how many shares Buy Max would grab right now */
  buyMaxQty(): string {
    const asset = this.s().assets.find((a) => a.symbol === this.selected());
    if (!asset || asset.price <= 0) return '0';
    return String(Math.max(0, Math.floor(this.buyingPower() / asset.price)));
  }

  /** panic button label: how many shares Sell All would dump right now */
  sellAllQty(): string {
    return String(Math.max(0, this.positionQty(this.selected())));
  }

  /** PANIC: buy as many shares as possible, immediately — no field-filling */
  buyMax(): void {
    const asset = this.s().assets.find((a) => a.symbol === this.selected());
    if (!asset || asset.price <= 0) return;
    const qty = Math.floor(this.buyingPower() / asset.price);
    if (qty < 1) return;
    this.run(() => this.engine.dispatch({ type: 'buy', symbol: this.selected(), qty }));
  }

  /** PANIC: dump the entire long position, immediately */
  sellAll(): void {
    const qty = Math.max(0, this.positionQty(this.selected()));
    if (qty < 1) return;
    this.run(() => this.engine.dispatch({ type: 'sell', symbol: this.selected(), qty }));
  }

  // ---- positions tab helpers ----

  positionValue(p: Position): number {
    const asset = this.s().assets.find((a) => a.symbol === p.symbol);
    return (asset?.price ?? 0) * p.qty;
  }

  positionPnl(p: Position): number {
    const asset = this.s().assets.find((a) => a.symbol === p.symbol);
    return asset ? (asset.price - p.avgCost) * p.qty : 0;
  }

  // ---- finance tab helpers ----

  billDueIn(): string {
    const ms = this.engine.engine.billDueInMs();
    if (!Number.isFinite(ms)) return '—';
    const total = Math.ceil(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  canDeferBill(): boolean {
    this.engine.version();
    return this.engine.engine.canDeferBill();
  }

  deferCost(): number {
    this.engine.version();
    return this.engine.engine.deferBillCost();
  }

  deferBill(): void {
    this.run(() => this.engine.dispatch({ type: 'deferBill' }));
  }

  /**
   * pending transactions table: the bill currently owed.
   *
   * Moves between Jared's own accounts are not P&L, so they are not shown here —
   * the rule lives in ledger.ts so the terminal's panel cannot drift from this one.
   */
  pendingTxs(): Transaction[] {
    return this.s()
      .transactions.filter((t) => t.status === 'pending' && isPnl(t))
      .reverse();
  }

  /** settled transactions, newest first */
  settledTxs(): Transaction[] {
    return this.s()
      .transactions.filter((t) => t.status === 'settled' && isPnl(t))
      .reverse();
  }

  /** in-game date/time label for a ledger timestamp */
  txTime(atMs: number): string {
    const d = new Date(BASE_GAME_EPOCH_MS + atMs * INGAME_SPEED);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  // ---- email tab (engine-owned inbox — DESIGN.md §4.3.3) ----

  /** newest first */
  emails(): EmailItem[] {
    return [...this.s().emails].reverse();
  }

  unreadEmails(): number {
    return this.emails().filter((m) => !m.read).length;
  }

  /** Clicking a row opens it; clicking the open one closes it. Mirrors the DOS reader. */
  openEmail(id: number): void {
    const m = this.s().emails.find((e) => e.id === id);
    if (!m) return;
    if (this.openEmailId() === id) {
      this.closeEmail();
      return;
    }
    this.openEmailId.set(id);
    this.run(() => this.engine.dispatch({ type: 'readEmail', id }));
  }

  closeEmail(): void {
    const id = this.openEmailId();
    this.openEmailId.set(null);
    if (id !== null) this.run(() => this.engine.dispatch({ type: 'closeEmail', id }));
  }

  /**
   * Render an email body as text + link-action buttons. Unknown actions fall back to
   * their raw token as plain text — never a button that does nothing.
   */
  /** The letter's text resolved from mail.json when it carries a key (see emailText()). */
  emailText(m: EmailItem): { from: string; subject: string; body: string } {
    return emailText(m);
  }

  emailSegments(m: EmailItem): EmailSegment[] {
    return parseEmailBody(this.emailText(m).body).map((seg) =>
      seg.kind === 'action' && !this.engine.engine.isKnownLinkAction(seg.action.name)
        ? { kind: 'text' as const, text: seg.action.raw }
        : seg,
    );
  }

  /**
   * A link-action whose underlying command would refuse is rendered disabled rather than
   * left clickable — the DOS view does the same, so the two agree on what "spent" looks like.
   */
  actionAvailable(action: EmailAction): boolean {
    return this.engine.engine.linkActionAvailable(action.name, action.payload);
  }

  runAction(action: EmailAction): void {
    this.run(() => this.engine.engine.runLinkAction(action.name, action.payload));
  }

  transfer(): void {
    const from = this.transferFrom();
    const to: AccountId = from === 'business' ? 'brokerage' : 'business';
    this.run(() =>
      this.engine.dispatch({ type: 'transfer', from, to, amount: this.transferAmount() }),
    );
  }

  cashOut(): void {
    this.run(() =>
      this.engine.dispatch({
        type: 'cashOut',
        from: this.transferFrom(),
        amount: this.transferAmount(),
      }),
    );
  }

  positionQty(symbol: string): number {
    return this.s().positions.find((p) => p.symbol === symbol)?.qty ?? 0;
  }

  equity(): number {
    this.engine.version();
    return this.engine.engine.equity();
  }

  /** in-game date/time string — touches version so it re-renders as the clock runs */
  gameClock(): string {
    this.engine.version();
    const d = this.engine.engine.inGameNow();
    return (
      d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
      ' ' +
      d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    );
  }

  session(): string {
    this.engine.version();
    return this.engine.engine.session();
  }

  hasShorts(): boolean {
    return this.s().positions.some((p) => p.qty < 0);
  }

  /** change % vs. the session open — drives the red/green color coding */
  changePct(symbol: string): number {
    const open = this.sessionOpen.get(symbol);
    const asset = this.s().assets.find((a) => a.symbol === symbol);
    if (!open || !asset) return 0;
    return ((asset.price - open) / open) * 100;
  }

  selectedAsset() {
    return this.s().assets.find((a) => a.symbol === this.selected());
  }

  // ---- internals ----

  private run(fn: () => { ok: boolean; message?: string }): void {
    const result = fn();
    if (!result.ok && result.message) {
      this.engine.engine.bus.emit({ type: 'toast', message: result.message });
    }
    this.onState();
  }

  private onState(): void {
    this.pushCandles();
    if (this.series) {
      const bars = this.candles.get(this.selected()) ?? [];
      const last = bars[bars.length - 1];
      if (last) this.series.update(last);
    }
  }

  private seedHistory(): void {
    const state = this.engine.state;
    // wall-clock time for the chart axis — elapsedMs is ~0 on a fresh game
    // and lightweight-charts requires ascending positive times
    const nowBucket = this.bucket(this.nowSec());
    for (const asset of state.assets) {
      // synthesize a little backstory so the chart isn't empty
      const bars: Candle[] = [];
      let close = asset.price * (0.9 + Math.random() * 0.2);
      for (let i = SEED_BARS; i > 0; i--) {
        const open = close;
        close = Math.max(0.01, close * (1 + (Math.random() - 0.5) * asset.volatility));
        const high = Math.max(open, close) * (1 + Math.random() * asset.volatility * 0.4);
        const low = Math.min(open, close) * (1 - Math.random() * asset.volatility * 0.4);
        bars.push({
          time: (nowBucket - i * BAR_SEC) as UTCTimestamp,
          open,
          high,
          low,
          close,
        });
      }
      // current price becomes the live bar
      bars.push({
        time: nowBucket as UTCTimestamp,
        open: close,
        high: Math.max(close, asset.price),
        low: Math.min(close, asset.price),
        close: asset.price,
      });
      this.candles.set(asset.symbol, bars);
      this.sessionOpen.set(asset.symbol, bars[0].open);
    }
  }

  private pushCandles(): void {
    const state = this.engine.state;
    const bucket = this.bucket(this.nowSec());
    for (const asset of state.assets) {
      const bars = this.candles.get(asset.symbol) ?? [];
      const last = bars[bars.length - 1];
      if (last && last.time === (bucket as UTCTimestamp)) {
        // same bar: extend it
        last.close = asset.price;
        last.high = Math.max(last.high, asset.price);
        last.low = Math.min(last.low, asset.price);
      } else {
        // new bar: opens at the previous close
        const open = last ? last.close : asset.price;
        bars.push({
          time: bucket as UTCTimestamp,
          open,
          high: Math.max(open, asset.price),
          low: Math.min(open, asset.price),
          close: asset.price,
        });
        if (bars.length > MAX_BARS) bars.splice(0, bars.length - MAX_BARS);
      }
      this.candles.set(asset.symbol, bars);
    }
  }

  private bucket(tSec: number): number {
    return Math.floor(tSec / BAR_SEC) * BAR_SEC;
  }

  private nowSec(): number {
    return Math.floor(Date.now() / 1000);
  }

  private loadSelectedSeries(): void {
    if (!this.series) return;
    const bars = this.candles.get(this.selected()) ?? [];
    this.series.setData(bars);
    this.chart.timeScale().fitContent();
  }
}
