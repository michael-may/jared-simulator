import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, signal, WritableSignal, effect } from '@angular/core';
import { EngineService } from '../engine.service';
import { DebugFlags } from '../debug-flags';
import { AudioVolume } from '../audio-volume';
import { SharedAudio } from '../shared-audio';
import { GameState, Gun, Package } from '../../engine/types';
import { modalDef, ModalDef } from '../../engine/modal-content';
import {
  BROKER_GOAL, CLEAN_SUPPLY_NAMES, DELIRIUM_TIERS, MULT_LEVELS, PHOTO_SHOTS_TIER1,
  PHOTO_SHEETS_ENABLED, multLevel,
} from '../../engine/GameEngine';
import { wakeLabel } from '../../engine/Env';
import { levelFor } from '../../engine/ladder';
import { WarehouseRenderer, NearbyTarget, liveRoomRects } from '../../render/WarehouseRenderer';
import { C, DELIRIUM_RAMP, TIER_RAMP, Term } from '../dos/term';
import { GATE_EDGE, GATE_INK, GATE_PROMPT, pauseCard } from '../dos/system-card';
import { DosMouse } from '../dos/dos-mouse';
import { clockText } from '../clock-text';
import { foulOf, type FoulMap, type FoulRegion } from '../../engine/fouling';
import {
  FOCUS_WHEEL_PER_NOTCH, METER_STOPS, SCRUB_TICKS_PER_SEC, SHUTTERS, SHUTTER_LABELS,
  TILT_PITCH_MAX, TILT_RATE, TILT_YAW_MAX, defaultShutter, exposureStops, focalDistance,
  focusBand, focusError, gradeShot, handTremor, offFaceFromYaw, photoAttrs, photoRig,
  scrubFactor, wetFactor, stepWet, NOTE_FLOOR, type PhotoAttr, type FramingInput,
} from './station-rigs';

/**
 * The minigame currently owning the keyboard (tickets/T69), or null.
 *
 * Both stations are MODES over the live warehouse view rather than screens: the gun stays in
 * the player's hands, the room stays rendered, and WASD is re-bound instead of the view being
 * replaced. That is why this is one union the whole component checks rather than two overlays
 * that each have to remember to stop the walk handler.
 */
type Station =
  // `wet` is how soaked the surface is, 0..1 — the fluid the bench's F key puts down. It is on the
  // station rather than a bare field because the CARD draws it, and the card reads the signal.
  /**
   * ⚠ `foul` IS THE PER-REGION MAP and `region` is the third under the rag (T77). The single `rust`
   * stays because it is what the price reads and what the tier floor is compared against, but a
   * player scrubbing a Mossberg needs to see WHICH end is still filthy — one averaged bar told them
   * the gun was 60% done while the stock was untouched.
   */
  | {
      kind: 'clean'; id: string; supply: string; floor: number; rust: number; wet: number;
      foul: FoulMap; region: FoulRegion | null;
    }
  | { kind: 'photo'; id: string; tier: number; focus: number; shutter: number; sway: number }
  /**
   * THE LOG BOOK (T75). `cursor` is the line the player is on, `page` is the jitter generation the
   * lines were read at — the two together are what lets the card show a page that has since
   * re-rolled, which is the mechanic rather than a decoration.
   *
   * ⚠ `page` is NOT compared against anything here. It is carried so the card can DRAW the moment
   * the page turned (a flicker on the row that moved), and because a stale cursor is the one real
   * hazard: the page shuffles, so `cursor` can now be pointing at a different line than it was.
   * That is not clamped away — clamping it would mean the book quietly follows the player's
   * intention, and the whole point is that it does not.
   */
  | { kind: 'log'; id: string; cursor: number; page: number };

/**
 * Where the focus ring starts, on the log dial. Mid-scale rather than on the subject: a station
 * that opened already-correct would have nothing to adjust. `0.5` reads ~2.0 m, which is roughly
 * the photo table's distance from the interact point, so the first frame is close but not right —
 * close enough to show the player what the ring does, off enough to be worth turning.
 *
 * ONE constant, because `openPhoto()` writes it twice (the rig and the station signal). Two typed
 * 0.5s and a change to the opening pose is a station that opens somewhere its own reset never
 * reaches.
 *
 * ⚠ `retakePhoto()` NO LONGER writes it — a retake carries the player's settings forward now, so
 * this is the OPENING pose and nothing else.
 */
const PHOTO_FOCUS_DEFAULT = 0.5;

/**
 * A taken shot, on the review screen.
 *
 * NO DOLLARS AND NO NOTE any more. The photo is going to be an INPUT into the gun's total possible
 * value rather than a price of its own, so a `$12 / $18` pair on this card was quoting a range the
 * design no longer has — and the diagnosis line it replaced is now the +/- attribute list, which
 * says the same thing per-attribute instead of as one superlative.
 */
interface Shot {
  quality: number;
  /** sheets left after this one, or null when unlimited */
  shotsLeft: number | null;
  /**
   * The shot's attributes with what each one cost, straight off the grade. The review card's +/-
   * list READS this rather than rebuilding a list of its own: a card with its own list can name an
   * attribute the grade never charged for.
   */
  attrs: PhotoAttr[];
  /**
   * THE FRAME THE SHUTTER CLOSED ON, as a data URL — or null if the canvas could not be read.
   *
   * A real picture of what the player was looking at, read straight off the render canvas, not a
   * stand-in. It can be null and the review still has to work: the grade, the value and the keys
   * are the things the player acts on, and a missing print is a smaller failure than a shot that
   * cannot be taken.
   */
  frame: string | null;
}

/**
 * An opaque black field with a titled border — the shape every HUD panel in this view sits in.
 *
 * Module-level rather than a closure inside `drawDosHud` because the station cards need it too
 * (a shared fact used by two callers is extracted, not copied). The field is OPAQUE on purpose:
 * the overlay as a whole is transparent so the room stays visible, but text drawn straight over a
 * sunlit warehouse wall is unreadable, and a real text-mode program would fill exactly this much.
 */
function panelField(t: Term, w: number, h: number, title: string): void {
  t.fill(0, 0, w, h, ' ', { fg: C.lgreen, bg: C.black });
  t.box(0, 0, w, h, { fg: C.green }, title);
}

@Component({
  selector: 'app-warehouse',
  templateUrl: './warehouse.component.html',
  styleUrl: './warehouse.component.scss',
})
export class WarehouseComponent implements AfterViewInit, OnDestroy {
  // method, not computed: engine state is mutated in place (see trading.component.ts)
  protected s(): GameState {
    this.engine.version();
    return this.engine.state;
  }

  readonly brokerGoal = BROKER_GOAL;

  /** Panels share the desk's character metrics but are positioned by CSS, not by grid
   *  coordinates, so each pins to the edge it belongs to on any window shape.
   *
   *  USER keys only. `` G `` and the double-backquote debug menu used to be listed here,
   *  which was advertising a developer's toolkit to a player: the legend is a promise about
   *  what the game expects you to press. Both still work and both are still findable —
   *  double `` ` `` opens the debug panel, which now has the Coords overlay switch in it. */
  protected readonly keyLegend =
    ' WASD MOVE   SHIFT SPRINT   C CROUCH   E GRAB   F USE   MOUSE LOOK ';

  /**
   * The legend as it is actually DRAWN, i.e. possibly corrupted.
   *
   * ⚠ The bar used to be a plain `#{{ keyLegend }}` interpolation, which meant delirium could not
   * reach it: corruption lives in `Term.px()`, and a template interpolation never goes through a
   * Term. It was the one piece of chrome the effect missed, and the bottom bar is the most-read
   * line on the screen.
   *
   * A signal rather than a per-frame repaint because the bar has no hit regions and no layout to
   * preserve — `Term.glitch` on the same string is the whole job. It rides `onState`, which fires
   * on the engine's 250 ms notify beat, so the bar re-rolls on roughly the corruption's own period
   * rather than sixty times a second.
   */
  protected readonly keyLegendDrawn = signal(Term.glitch(''));

  @ViewChild('hudStatus') private hudStatus?: ElementRef<HTMLElement>;
  @ViewChild('hudAccts') private hudAccts?: ElementRef<HTMLElement>;
  /** The bar WRAPPER, not the `<pre>` inside it. The wrapper is what spans the viewport;
   *  the buffer is only as wide as its own text, so measuring the buffer would tell us
   *  nothing about how much room is left. */
  @ViewChild('hudTopbar') private hudTopbar?: ElementRef<HTMLElement>;
  /** Fixed-width measuring stick for the character advance. See CHAR_PROBE_COLS. */
  @ViewChild('hudCharProbe') private hudCharProbe?: ElementRef<HTMLElement>;
  /**
   * Character advance in px, MEASURED off a fixed-width probe, and zero until it is.
   * Invalidated on resize, because the DOS font size is viewport-derived.
   */
  private charW = 0;
  /** Last `top` value pushed onto the carrying line, so the style is only touched on a change. */
  private carryTop = '';
  @ViewChild('hudCarry') private hudCarry?: ElementRef<HTMLElement>;
  @ViewChild('hudPrompt') private hudPrompt?: ElementRef<HTMLElement>;
  @ViewChild('hudShift') private hudShift?: ElementRef<HTMLElement>;
  @ViewChild('hudDone') private hudDone?: ElementRef<HTMLElement>;
  /** The station card. Also a `Term` funnel — see `drawStationCard`. */
  @ViewChild('stationCard') private stationCard?: ElementRef<HTMLElement>;
  @ViewChild('dbgCoords') private dbgCoords?: ElementRef<HTMLElement>;
  private mouse!: DosMouse;

  readonly locked = signal(false);
  /** Debug gate suppression; owned by DebugFlags so the panel can reach it. */
  readonly ignoreLock = signal(false);
  /** Whether the lock has ever been granted this session. Tells "click to start" apart from
   *  "[PAUSED]" — arriving is not the same fact as having stopped. */
  private everLocked = false;
  /** The arrival lock request was refused, so the player needs to click. False on the normal
   *  path, which is the point: the card is a recovery affordance, not a threshold. */
  private gateArmed = false;
  private gateGrace?: ReturnType<typeof setTimeout>;
  /**
   * The gate card over the live 3D view: the warehouse onboarding, once, and a plain
   * [PAUSED] card after that. Drawn with `term.ts` rather than dressed in CSS because the
   * desk's own modals are character buffers, and a CSS approximation of a `═` border with a
   * title cut into it is the one place this would stop reading as the same machine.
   *
   * A signal of HTML, not a painted <pre>: the overlay is inside an `@if (!locked())`, so a
   * ViewChild would be re-created every time the lock dropped and the imperative paint would
   * have to race change detection to find the new node. A bound string has no such moment.
   */
  readonly gateCard = signal('');
  readonly nearby = signal<NearbyTarget | null>(null);
  readonly room = signal('');
  /** Compass bearing, refreshed with the room — see WarehouseRenderer.heading. */
  readonly heading = signal({ deg: 0, card: 'N' });
  /** Bumped 1x/second so the clock repaints on its own — see gameClock(). Not a time. */
  private readonly clockTick = signal(0);
  private clockTimer?: number;
  /**
   * On-screen debug coords: room, x/y/z, yaw/pitch, heading, distance to the front door
   * with its escalation tier, and the live fog/clear hex. Off by default; G and the debug
   * panel's Coords row both toggle it.
   *
   * It exists because a report of "I see X from over HERE" is useless without the position,
   * and the DOS HUD only refreshes on a state tick (`notify()` fires on dispatch), so the
   * heading goes stale while walking. It was the readout that finally localised the
   * front-door red — see ARCHITECTURE (iv)/(v).
   *
   * Owned by DebugFlags rather than here so the debug panel can reach it: the panel and
   * the warehouse are siblings under app.html.
   */
  readonly coords: WritableSignal<boolean>;
  readonly carrying = signal<Gun | null>(null);
  readonly carryingPkg = signal<Package | null>(null);

  /**
   * The photo station is up. A BOOLEAN, not the sway dot's position: the dot is gone (the
   * tremor is in the camera's aim now), and this signal's remaining job is to be the one owner
   * of "a photo minigame owns E and G" — three call sites read it for exactly that.
   */
  protected readonly photoUp = signal(false);

  /**
   * The viewfinder's focus mark: 0 sharp, 1 drifting, 2 off. Cut from the SAME `focusError` the
   * lens shader blurs by (see `focusBand`), so the mark cannot disagree with the picture.
   *
   * WRITTEN ONLY WHEN THE BAND CHANGES, not every frame. The station's rAF tick runs at display
   * rate and the tremor moves the effective error continuously; a signal write per frame is a
   * change-detection pass per frame for a value that reads the same 60 times a second. Same rule
   * as the panel funnel's `lastHtml`: skip a write whose bytes did not change.
   */
  protected readonly focusBand = signal<0 | 1 | 2>(2);
  private photoRaf = 0;
  private photoStart = 0;
  private lastScrub = 0;
  /** The previous frame's tremor, so the smear has a DIRECTION and not just a strength. */


  // ---- stations (tickets/T69) ----
  /**
   * Which minigame owns the keyboard, or null. ONE owner, the same rule the E/F split follows:
   * while a station is up, WASD means something else and walking is not available. It is a
   * signal because the template draws over it, but the LOOP reads the plain fields below — a
   * per-frame signal write is 60 notifications a second for a value nobody diffs.
   */
  protected readonly station = signal<Station | null>(null);
  private cleanRaf = 0;
  /** fouling when the bench opened, so the bar can show progress down to the tier floor */
  private cleanFrom = 0;
  private cleanYaw = 0;
  private cleanPitch = 0;
  private scrubPx = 0;
  /** the rig's live knob values; the template reads them through `station()` */
  private rig = { focus: 0.5, shutter: SHUTTERS.length - 1 };
  private swayOffset = 0;
  /** the graded shot on the review screen, or null while still shooting. A signal because the
   *  review screen is drawn from it and nothing else reads it per frame. */
  protected readonly shot = signal<Shot | null>(null);

  private held = new Set<string>();
  /** Last rAF timestamp, for the bench's real-delta tilt (see `openClean`). */
  private cleanTickMs = 0;

  private renderer!: WarehouseRenderer;
  private unsub: () => void;

  constructor(
    protected readonly engine: EngineService,
    private readonly host: ElementRef<HTMLElement>,
    private readonly volume: AudioVolume,
    private readonly shared: SharedAudio,
    private readonly flags: DebugFlags,
  ) {
    this.coords = this.flags.coords;
    this.ignoreLock = this.flags.ignoreLock;
    // T66: constructed HERE, not at the end of ngAfterViewInit where it was written.
    // `drawDosHud` is reachable from five places, three of which run before that
    // assignment — the 1 Hz clock timer set up right below, the bus subscription in
    // ngOnInit, and onResize. It opens with `if (!this.renderer) return` and then calls
    // `this.mouse.beginFrame()`, and the `!` on the field is a promise to TypeScript,
    // not a runtime check. DosMouse needs only the host element, so nothing about it
    // is actually late; it was late only because it was written last. An ngAfterViewInit
    // that aborts part-way used to leave this undefined with the timer and the bus
    // subscription live, so every later dispatch threw inside drawDosHud.
    this.mouse = new DosMouse(this.host.nativeElement);
    // CGA render mode (T51). An effect rather than a call inside syncCoords: this is a
    // uniform on a pass the renderer built, not something the frame loop re-reads, and the
    // effect re-runs on its own whenever the panel's checkbox moves. Guarded on the renderer
    // because this runs on construction, before the warehouse canvas has one.
    effect(() => {
      // `cgaActive`, not `cga`: the checkbox is one of two inputs and a delirium burst is the
      // other (DebugFlags.syncCga ORs them and owns the preset). Driving the renderer off the
      // checkbox alone would make the burst invisible unless the developer had also ticked it.
      this.flags.cgaActive();
      this.renderer?.setCgaMode(this.flags.cgaActive());
      this.flags.cgaChroma();
      this.renderer?.setCgaChroma(this.flags.cgaChroma());
      this.flags.flatLens();
      this.renderer?.setFlatLens(this.flags.flatLens());
      this.flags.lightExposure();
      this.flags.lightPoints();
      this.renderer?.setLightTest(this.flags.lightExposure(), this.flags.lightPoints());
      // The soundtrack's energy. Nothing drives it in play yet — the delirium bar owns CORRUPTION
      // (below) but not energy, so the debug panel is still the only way to hear this end.
      this.flags.musicEnergy();
      this.renderer?.setMusicEnergy(this.flags.musicEnergy());
      // CORRUPTION IS ALSO DRIVEN BY THE GAME, but not from here: `state.delirium.corrupt` is not a
      // signal and engine state is mutated in place, so an effect() reading it would never re-run
      // (ARCHITECTURE.md §4.5). `onState` pushes it each tick instead, which is the one place that
      // already runs on every tick with the renderer in hand.
      this.flags.musicCorrupt();
      this.renderer?.setMusicCorruption(this.flags.musicCorrupt());
    });
    this.unsub = this.engine.engine.bus.on((e) => {
      if (e.type === 'state') this.onState();
      // ⚠ The rats reveal (T74). The engine armed it when a qualifying door opened and RELEASED it
      // when the tutorial card went down, because the card covers the screen and holds the clock —
      // panning at the doorway would spend the whole beat behind an opaque panel.
      //
      // It rides the bus rather than a signal because nothing about it is state the view polls:
      // `ratsRevealPending` is cleared the instant it is consumed, so an effect would race the
      // clear. One-shot moments go on the bus; the coords flag above is state and stays an effect.
      if (e.type === 'ratsReveal' && this.renderer) {
        this.renderer.lookAtRats();
      }
      // A door swinging on its own (delirium tier 1+). The engine owns WHEN — the ramp, the
      // cooldown, the escalation — and the renderer owns WHICH and performs the swing, because the
      // hinge, the collider and the ladder lock all live there. Same split as `ratsReveal`.
      //
      // ⚠ The renderer reports the outcome back through `doorStates`, which lands in
      // `state.doors` — so the save mirrors the leaf that actually moved rather than a guess that
      // one did. A locked room or an empty pool returns null and nothing is recorded.
      if (e.type === 'deliriumDoor' && this.renderer) {
        this.renderer.deliriumDoor();
      }

      // T78 — the swap moved these guns. ⚠ Without this the feature is invisible: the engine writes
      // `gun.x/gun.z`, but those are only the SEED a physics body is built from, and a live body owns
      // its own transform. The numbers moved and the room looked exactly the same.
      if (e.type === 'deliriumRoomSwap' && this.renderer) {
        // ⚠ The player has to be OUT of both rooms, and out of any doorway between them. Moving the
        // floor out from under the player is not a hallucination, it is a fall-through bug — and a
        // doorway relocating under their hand reads as the INPUT having failed.
        const where = this.renderer.roomAt(this.renderer.pos.x, this.renderer.pos.z);
        const nearDoor = this.renderer.nearestDoorDist() < 2.5;
        if (e.rooms.includes(where) || nearDoor) {
          // Contents still move — that half is safe and already ruled — but the walls wait for the
          // next swap rather than relocating around the player.
          this.renderer.teleportGuns(e.ids);
        } else {
          this.renderer.swapRooms(e.rooms[0], e.rooms[1]);
          this.renderer.teleportGuns(e.ids);
        }
      }
    });
    // The coords painter follows the FLAG, not the key that happens to flip it. The debug
    // panel's checkbox sets `flags.coords` directly, and only the G key called syncCoords — so
    // ticking the box showed an EMPTY `<pre>` (the `.on` class made it visible, but the
    // renderer had no element to paint into). Two ways to set one flag have to reach one
    // place. Guarded on the renderer because this runs on construction, before ngAfterViewInit
    // has built one; the explicit call at the end of ngAfterViewInit covers that first run.
    effect(() => {
      this.coords();
      this.syncCoords();
    });
    // The clock is the one thing on this screen that moves with nobody touching anything, and
    // every other repaint here is driven by a signal or an event — so standing still FROZE it
    // while the desk's clock, reading the same `inGameNow()`, kept running. One second of real
    // time is one game minute at INGAME_SPEED 60, which is exactly the resolution the readout
    // shows, so this is the smallest tick that cannot lag a visible minute.
    this.clockTimer = window.setInterval(() => {
      this.clockTick.update((n) => n + 1);
      this.drawDosHud();
    }, 1000);
  }

  ngAfterViewInit(): void {
    const canvas = document.getElementById('warehouse-canvas') as HTMLCanvasElement;
    this.renderer = new WarehouseRenderer(canvas);
    // T78 — the engine cannot see the scene, so it is handed the question, ONCE, here rather than
    // from a bus callback: a predicate installed by an event handler is only installed once an
    // event happens to fire, and a swap could be proposed before that.
    //
    // ⚠ `roomVisible` answers `true` (visible) when there is no physics world yet, so this is
    // fail-safe: an unwired or half-built renderer means no swap, never a blind one.
    ((this.engine as any).engine ?? this.engine).roomVis =
      (name: string) => this.renderer.roomVisible(name);
    // T78 — and the renderer's answer to "can these two exchange at all", so the engine never reports a
    // swap the geometry will refuse. ⚠ This is the fix for every button looking dead: the engine's own
    // pair list admitted five, the map carries one, and the button cheerfully announced swaps that never
    // happened.
    ((this.engine as any).engine ?? this.engine).roomCanSwap = (a: string, b: string) =>
      this.renderer.canSwap(a, b);
    // The engine clock stops the world on a pause, but the renderer animates door swings,
    // fouling cycles and film grain off its OWN clock, so a paused world would still shimmer
    // behind the PAUSED card. Handed over as a query, not pushed from an effect: an effect in
    // the constructor reading `engine.paused()` was never re-run (silently — no error, world
    // still moving), and a query the loop reads every frame cannot miss a change. The clock
    // stays the single owner; this only asks it.
    this.renderer.pausedQuery = () => this.engine.paused();
    // The debug-panel volume fan-out reaches the door's drone/stabs through here,
    // and the door sounds hang off the app's ONE shared AudioContext.
    this.renderer.audioVolume = this.volume;
    this.renderer.audioContextProvider = this.shared;
    this.renderer.init();
    this.renderer.sync(this.engine.state);
    this.renderer.onLockChange = (locked) => {
      this.locked.set(locked);
      if (locked) this.everLocked = true;
      this.drawGate();
      if (locked) this.onState();
    };
    // Redraw, don't just set the signal: the DOM HUD reads room() through an Angular
    // binding, but the DOS HUD is imperative innerHTML that only refreshes when
    // onState() runs. Without this the terminal's room line lagged a state tick behind
    // the door you just walked through.
    this.renderer.onRoomChange = (room) => {
      this.room.set(room);
      this.renderer.debugRoom = room;
      this.drawDosHud();
    };
    // The renderer owns the player's position, so it is the renderer that knows when the
    // thing in front of you stops being in front of you. Refreshing `nearby` here — rather
    // than recomputing it inside onKey — keeps one answer for the prompt and for the key
    // that acts on it; computing it two ways is how they drift apart.
    this.renderer.onNearbyChange = (t) => {
      this.nearby.set(t);
      this.drawDosHud();
    };
    // The ladder lives in the engine, so the renderer asks it rather than reading the
    // thresholds itself — one copy of "savings >= threshold", the same reason the engine
    // exposes `nextSlot` instead of making every client do the arithmetic.
    this.renderer.roomLockProvider = (room) => this.engine.engine.roomLock(room);
    // Which camera the photo room is dressed with, so the room matches the card. Polled by the
    // renderer each frame rather than pushed here: savings can cross a rung while the player is
    // standing in the room, and a pushed value would be whichever tier the last dispatch saw.
    this.renderer.photoTierProvider = () => this.engine.engine.photoTier;
    // …and which supplies the clean bench has, for the same reason: the shelf beside the bench
    // stocks the kit the ladder has unlocked, and the ladder moves with savings.
    this.renderer.cleanTierProvider = () => this.engine.engine.cleanTier;
    // Doors were renderer-local for a long time and that was written down as deliberate:
    // `doorOpened` answers "when did it open", which is what a rule wants, and nothing else
    // needed the fact. A save needs it — every route back to the desk rebuilds this renderer
    // and every leaf is built shut, so the building used to forget itself on each visit.
    // The renderer stays the ONLY writer; the engine holds a mirror so it survives.
    this.renderer.doorStateSink = (open) => this.engine.dispatch({ type: 'doorStates', open });
    this.renderer.applyDoorState(this.engine.engine.state.doors);
    this.room.set(this.renderer.room);
    // ⚠ T76 — THE REVERSAL'S HALF-BEAT. Coming back in from the credits rebuilds this whole
    // renderer, so there is no leaf left open: the door is shut because the world was rebuilt
    // around the player. `playArrival()` starts it wide and swings it closed anyway, because the
    // alternative is a door that is quietly shut with nobody having shut it.
    //
    // The one-shot is acknowledged here rather than derived, and it has to be: `won` stays true
    // for the rest of the run, so anything keyed off it would replay the beat on every remount.
    if (this.engine.engine.state.entering) {
      this.renderer.playArrival();
      this.engine.dispatch({ type: 'ackEntering' });
    }
    this.renderer.start();
    // Drop in. Every route into the warehouse is a click or an ENTER on another screen, so
    // transient activation is usually still live and this is granted — the player walks in and
    // is standing. If it is refused (unfocused document, a browser that says no) the scene is
    // already up and playable apart from mouse-look, so after a grace period the card appears
    // to say what to do. Requesting here rather than on a click is what removes the card.
    this.renderer.requestLock();
    this.gateGrace = setTimeout(() => {
      if (!this.locked()) {
        this.gateArmed = true;
        this.drawGate();
      }
    }, LOCK_GRACE_MS);
    window.addEventListener('keydown', this.onKey);
    // Station input. Registered once and gated inside, not added and removed per station:
    // a listener that has to be remembered on the way IN is a listener that gets stranded on
    // the way out, and `closeStation()` would then be the only thing standing between a
    // mousemove handler and the rest of the player's life in the warehouse.
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('mousedown', this.onScrubDown);
    window.addEventListener('mouseup', this.onScrubUp);
    // The DOS font size is `min(1.9vw, 3.3vh)`, so a resize changes how many columns the
    // top bar has. Drop the measurement and let the next paint take a new one.
    window.addEventListener('resize', this.onResize);
    this.drawGate();
    this.onState();
    this.syncCoords();
    // dev hook for Playwright smoke tests (prototype-only)
    (window as unknown as Record<string, unknown>)['__warehouse'] = this.renderer;
    // Same idea for the HUD: `locked` and `nearby` are public signals, so a smoke test
    // can drive the prompt/crosshair paths without a real pointer-lock gesture (which
    // headless Chromium will not grant).
    (window as unknown as Record<string, unknown>)['__warehouseHud'] = this;
    // The live room rects, for the tiling check. ⚠ `ROOMS` is module-private to the renderer, so a
    // probe could only infer room geometry by probing `roomAt()` on a grid — indirect and slow, which
    // is how a seam between two swapped rooms stayed invisible for a whole arc.
    (window as unknown as Record<string, unknown>)['__roomRects'] = liveRoomRects;
  }

  ngOnDestroy(): void {
    clearTimeout(this.gateGrace);
    clearInterval(this.clockTimer);
    this.stopUnredact();
    this.mouse?.destroy();
    cancelAnimationFrame(this.photoRaf);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('mousedown', this.onScrubDown);
    window.removeEventListener('mouseup', this.onScrubUp);
    this.closeStation();
    this.unsub();
    this.renderer?.dispose();
    // T66: these pointed at THIS destroyed instance from then on, so a probe reading them
    // at the desk saw `hasHud: true, canvas: false` and read it as "the warehouse is
    // still up". A dev hook is teardown too — a global that outlives the object it names
    // is a lie the next probe believes.
    const w = window as unknown as Record<string, unknown>;
    if (w['__warehouse'] === this.renderer) delete w['__warehouse'];
    if (w['__warehouseHud'] === this) delete w['__warehouseHud'];
  }

  private onResize = (): void => {
    this.charW = 0;
    this.drawDosHud();
  };

  protected gameClock(): string {
    // `clockTick` is read ONLY so this template binding re-evaluates on the 1 Hz timer below.
    // `inGameNow()` reads plain engine state, which no change detection watches — without the
    // signal the clock repainted only when some OTHER signal moved, and a player standing
    // still watched it stop. The engine stays the one source of the time; this only decides
    // how often the view asks it.
    this.clockTick();
    const d = this.engine.engine.inGameNow();
    return (
      d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
      ' · ' +
      // The shared formatter, not `toLocaleTimeString`: the desk used to print this same
      // instant in 24-hour, so the two screens disagreed about what hour it was.
      clockText(d)
    );
  }

  // public: bound from the template (the click-to-play overlay sits above the canvas)
  onCanvasClick = (): void => {
    // A modal is in front, so the click belongs to it.
    if (this.s().modal) {
      this.dismissModal();
      return;
    }
    if (this.locked()) return;
    this.drawGate();
    this.renderer.requestLock();
  };

  /**
   * Arrival drops the player straight in — no card. The lock is requested on mount, and the
   * card exists only for the case where that request did not land (`gateArmed`). The warehouse
   * briefing is not here at all: it is a modal the rules raise on the first door open.
   */
  private drawGate(): void {
    this.gateCard.set(this.everLocked ? gatePaused() : this.gateArmed ? gateStart() : '');
  }

  /**
   * A rules-raised modal owns the screen: it is drawn over the live view, the gate stands down
   * behind it, and the pointer lock is released so the card can be clicked as well as keyed.
   * Dismissing takes the lock straight back, so one interaction returns you to playing.
   */
  private dismissModal(): void {
    this.run(() => this.engine.dispatch({ type: 'closeModal' }));
    this.drawGate();
    this.renderer.requestLock();
  }

  /** Card HTML for a modal id. Unknown ids still get a dismissable card — a modal the player
   *  cannot close is a soft lock, and a content typo should not be able to cause one. */
  /**
   * ⚠ The un-redaction step (T74). 0 is "still a black bar", `UNREDACT_STEPS` is "fully read".
   * A signal because the card is an `innerHTML` binding in a zoneless app: a plain field would
   * repaint only when something else did.
   */
  private readonly unredactStep = signal(UNREDACT_STEPS);
  private unredactTimer: number | null = null;

  /**
   * Has the log book's pedestal been uncovered? (T75)
   *
   * A method rather than a field or a computed because the engine mutates state in place and the
   * same reference survives: reading `state.logbook.found` off a cached object is how a bar stays
   * black after the thing it hides is already in the player's hands (ARCHITECTURE §4.5).
   */
  private logbookFound(): boolean {
    return this.engine.engine.state.logbook?.found === true;
  }

  protected modalCard(id: string): string {
    // ⚠ The room is the DOORWAY THE RULES RAISED THIS FROM (T75), which rides on the modal itself.
    // Read off state rather than passed in, because the template calls this with the modal ID only
    // and the id says nothing about which door opened it.
    //
    // It used to come from `state.ratsOriginDoor` — the RAT gate's field. That was right only while
    // every gated room was also a card room; Storage left the card's list, and the two then disagreed
    // in the one case that matters: open Storage first (rats, no card), then Photo Room (card, no
    // rats) and the card is raised with `ratsOriginDoor` still naming Storage, so no bar matches and
    // the step for the room you are standing in stays black.
    const room = this.engine.engine.state.modal?.door;
    const html = modalById(id, room, this.unredactStep(), this.logbookFound());
    if (html === undefined) {
      console.warn(`[jared-sim] modal "${id}" has no card; the rules raised something un drawn`);
      return gateUnknown(id);
    }
    return html;
  }

  /**
   * Play one un-redaction when a card with bars comes up (T74).
   *
   * ⚠ Driven off the modal ARRIVING, not off the door. The card can be raised by any rule and the
   * reveal only makes sense on the one that names a room, so this no-ops for every other card in
   * the catalog rather than special-casing an id in the template.
   */
  private playUnredact(): void {
    const def = modalDef(this.engine.engine.state.modal?.id ?? '');
    const room = this.engine.engine.state.modal?.door;
    // ⚠ Only play it when there is a bar to take off THIS run. Every other card in the catalog has
    // none, and running the timer anyway would mean a step cycle on every modal in the game for an
    // effect nobody can see — plus a live interval that `ngOnDestroy` has to remember to clear.
    // ⚠ Same two-shape rule as the draw: a `room` bar matches the doorway, a `found` bar matches
    // the discovery. Testing only `reveal?.room === room` here would skip the timer for the one card
    // whose bar is most worth watching come off, and the failure is silent — the bar just stays on.
    const found = this.logbookFound();
    const hasBar =
      def?.lines.some((l) => {
        const rev = l.redacted ? l.reveal : undefined;
        if (!rev) return false;
        return 'room' in rev ? rev.room === room : found;
      }) ?? false;
    if (!hasBar) return;
    this.stopUnredact();
    this.unredactStep.set(0);
    let step = 0;
    this.unredactTimer = window.setInterval(() => {
      step += 1;
      this.unredactStep.set(step);
      if (step >= UNREDACT_STEPS) this.stopUnredact();
    }, UNREDACT_STEP_MS);
  }

  private stopUnredact(): void {
    if (this.unredactTimer !== null) {
      window.clearInterval(this.unredactTimer);
      this.unredactTimer = null;
    }
    this.unredactStep.set(UNREDACT_STEPS);
  }

  returnToTrading(): void {
    this.run(() => this.engine.dispatch({ type: 'returnToTrading' }));
  }

  protected goalPct(): number {
    return Math.min(100, (this.s().brokerEarned / BROKER_GOAL) * 100);
  }

  /**
   * dirtiness meter (T05). T68 req. 4 redefined what it measures — density over the whole map,
   * guns and rats included, sale floor excluded — and it now reads the ENGINE's method rather
   * than recomputing a count here. One derivation, so the bar and the delirium ramp cannot drift;
   * that is the same rule that moved FILTH_MAX into the engine in T67.
   *
   * The meter pegs at FILTH_BAD_DENSITY while the internal density keeps rising (ruled): the bar
   * shows an arbitrary "bad" line, the simulation is unbounded.
   */
  protected dirtPct(): number {
    return this.engine.engine.filthFrac(this.s()) * 100;
  }

  private onState = (): void => {
    this.renderer.sync(this.engine.state);
    // ⚠ The un-redaction plays when the card ARRIVES, not when the door opens (T74). Riding the
    // state event is the only signal the view has: the engine mutates state in place and there is
    // no per-field notification, and the door fires ~620 ms before the card is even dismissable.
    if (this.engine.state.modal && this.unredactTimer === null) this.playUnredact();
    // Delirium corruption (T67 §3a tier 1, "progressive music corruption"). Pushed here rather
    // than from the constructor's effect() because the engine's state is mutated in place and
    // carries no signal to subscribe to.
    //
    // MAX against the debug slider, not a replacement for it: the slider is how you audition the
    // effect, and a max means it still works at the top end while the game is delirious. The cost
    // is that you cannot audition a QUIETER room than the game is currently running, which is the
    // half of a debug control nobody reaches for.
    // The delirium CGA burst (§3a tier 3/4) goes in through `setDeliriumCga`, which is one of the
    // TWO inputs to the mode; `syncCga` inside DebugFlags is the one place that applies the
    // preset and restores the old knobs. It is idempotent on a repeat call, so pushing it every
    // tick needs no transition guard here.
    //
    // Not `renderer.setCgaMode` directly: that snaps the palette and nothing else, so the burst
    // would come out as the debug look at half strength — right colours, wrong lens.
    //
    // `&& fx.on !== false` is the strobe. `on` is undefined for an effect that holds rather than
    // flickers, so the `!== false` reading is what lets a held effect stay on; today `cga` is the
    // only flickering one and always sets it, but the alternative (`=== true`) would silently kill
    // any future non-flickering effect added to the registry.
    const fx = this.engine.state.delirium?.fx;
    this.flags.setDeliriumCga(fx?.id === 'cga' && fx.on !== false);

    // The bottom blue key-legend bar, re-rolled through the same corruption as every Term.
    this.keyLegendDrawn.set(Term.glitch(this.keyLegend));

    const corrupt = this.engine.state.delirium?.corrupt ?? 0;
    this.renderer.setMusicCorruption(Math.max(corrupt, this.flags.musicCorrupt()));

    // ENERGY IS THE MULTIPLIER. T60 named the pair "energy and corruption" and gave corruption a
    // driver while leaving energy on the debug slider alone, which meant the bed never changed as
    // the run went anywhere. `multLevel` is 1..4 and maps onto 0..1: x1 is the baseline pad (which
    // is not silence — 0 means "no bed on top", per Ambience) and x4 is the full bed.
    //
    // A RATHER blunt instrument on purpose: the multiplier is the run's one visible measure of
    // momentum, and the bed is how the room should feel like it is keeping up with it.
    //
    // ⚠ CONTINUOUS, via the bar as well as the level. Passing `multLevel` alone fed the stage
    // windows an INTEGER with four possible values, and those windows are smoothsteps drawn for a
    // continuous input — so the ladder they describe could not be walked. Measured, x1..x4:
    //
    //      x   energy   lead    drums   industrial  redline
    //      x1  0.00     off     off     off         off
    //      x2  0.33     0.26    off     off         off
    //      x3  0.67     1.00    0.21    OFF         off
    //      x4  1.00     1.00    1.00    1.00        1.00
    //
    // Industrial and redline were both dead below x4 and then arrived TOGETHER at the top: energy
    // jumped 0.67 -> 1.0 in one step, so `IND_AT` (0.72) and `RED_AT` (0.86) never got a frame in
    // which to ramp. The handover the windows exist for could not happen. `bar` is already a 0..1
    // fraction of the next rung, so adding it makes the bed climb as the bar fills — which is the
    // only reading of "energy" that matches a meter drawn continuously right next to it.
    const m = this.engine.state.multiplier;
    //
    // ⚠ The `Math.min(1, …)` is load-bearing. At the top rung the bar can still hold a fraction
    // (`advanceMultBar` stops filling at the cap but does not clear what is there), so the raw sum
    // reaches 1.12 — measured, `{level:4, bar:0.37}`. Every stage mix clamps its own input so it
    // would have looked fine, which is exactly why it needed writing down: an out-of-range value in
    // a 0..1 field is a latent bug that the next consumer will not clamp.
    const energy =
      Math.min(1, (multLevel(m.level) - 1 + Math.min(1, Math.max(0, m.bar))) / (MULT_LEVELS.length - 1));
    this.renderer.setMusicEnergy(Math.max(energy, this.flags.musicEnergy()));
    this.heading.set(this.renderer.heading);
    const t = this.photoUp() ? null : this.renderer.nearby(this.engine.state);
    this.nearby.set(t);
    this.carrying.set(this.engine.state.guns.find((g) => g.carried) ?? null);
    this.carryingPkg.set(this.engine.state.packages.find((p) => p.carried) ?? null);
    this.drawDosHud();
  };

  /**
   * DOS HUD: a transparent character grid drawn over the live 3D view.
   *
   * The overlay is a `Term` buffer rather than restyled DOM because the whole point of
   * the presentation is the grid — box-drawing frames, inverse-video labels and block
   * meters are things character cells do natively and CSS approximates badly. Cells stay
   * TRANSPARENT (the container is `pointer-events: none`; only `data-hit` spans take
   * clicks) so the warehouse is still visible and still takes pointer lock.
   *
   * Values come from the same signals the DOM HUD reads, so there is one source of truth
   * and two renderers, not two sources of truth.
   */
  /**
   * What a doorway's prompt says. A locked one names the rung instead of promising OPEN:
   * the ladder has to be legible from the door (T14), and this prompt is the only place the
   * refusal can be explained before it happens rather than after a dead keypress.
   */
  private doorVerb(id: string, money: (v: number) => string): string {
    const lock = this.renderer.doorLock(id);
    // ⚠ NO `$` HERE (T74). `money()` already carries the sign — it is the formatter the whole HUD
    // uses, and a bare figure beside a `1,500.00` with no currency was the reason it does (see the
    // comment above it). Prefixing it here rendered `$$51.72 TO GO`, which reads as a typo in the
    // one string that is telling the player what they cannot afford.
    if (lock) return `LOCKED — LEVEL ${levelFor(lock.threshold)} · ${money(lock.missing)} TO GO`;
    return this.renderer.doorOpen(id) ? 'CLOSE' : 'OPEN';
  }

  private drawDosHud(): void {
    // T66: the renderer, not a view flag. The DOS HUD draws room and door state
    // (`doorVerb` reads `renderer.doorLock`), so with no renderer there is nothing true to
    // paint — and a half-mounted component must not turn every later engine dispatch into a
    // throw on someone else's behalf. (This guard used to also test a `dos` view flag; the
    // modern view is gone, so the renderer is the only thing left worth checking.)
    if (!this.renderer) return;
    const st = this.engine.state;
    this.mouse.beginFrame();
    // Delirium text corruption for the WHOLE PAGE. `Term.corrupt` is module state so this single
    // call reaches every Term drawn after it — this view's HUD and the DOS view's screen alike.
    //
    // ⚠ THE RUNG, NOT `delirium.corrupt`, and that is a fix rather than a preference: driven by the
    // bar a player on **T2** reported the text reading like T4, because `corrupt` starts at level
    // 0.25 and the rate curve then front-loaded it. Passing `tier / DELIRIUM_TIERS` makes the
    // effect and the `T2` printed two rows below the same number by construction.
    Term.setCorrupt((st.delirium?.tier ?? 0) / DELIRIUM_TIERS);

    // Sign outside the dollar so a savings deficit reads as owed money, not a typo. The `$` is on
    // the figure: a bare `51.72` beside a `1,500.00` asks the player to remember which currency a
    // warehouse HUD counts in, and there is no other money on screen to remember it from (T70).
    const money = (v: number): string =>
      `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const label = { fg: C.dgrey };
    const val = { fg: C.lgreen };

    // Panels get an OPAQUE black field. The overlay as a whole is transparent so the room
    // stays visible, but text drawn straight over a sunlit warehouse wall is unreadable —
    // a real text-mode program would fill exactly this much.
    const panel = panelField;

    // ---- STATUS, top bar. ----
    // Was a 44x8 box in the top-left corner: four of those rows were border and rule
    // around six lines of numbers, and the box sat over the room taking up a quadrant to
    // say what one line can.
    //
    // TWO ROWS, always: room and clock across the top, the three accounts beneath. Two
    // rather than one because the accounts GROW. At the opening balance the whole line
    // fits in ~87 columns, but savings starts at -$2,000 and the run's whole arc is that
    // number getting longer — a layout that only fits the first balance is a layout that
    // breaks later, and the failure mode is a clipped figure, which is the one field here
    // nobody can reconstruct from context.
    //
    // BLACK ON GREY, uniform — matching the desk's own menu bar, which is
    // `t.bar(0, C.grey, C.black)` in trading-dos. The first pass kept the old box's colour
    // coding (amber clock, cyan room, light-green figures) on a black field, and that was
    // the part that read as foreign: two bars of different colours framing one screen is
    // not a thing a text-mode program does.
    const clockTxt = this.gameClock();
    const accts: [string, string][] = [
      ['CASH', money(st.accounts.cash)],
      ['SAVINGS', money(st.accounts.savings)],
    ];

    // Character advance, MEASURED off a fixed-width probe, and only re-measured when it is
    // missing or the window changed. Two reasons it is a probe and not the painted bar:
    //
    //   1. This bar's WIDTH is now its column capacity, because row 1 right-aligns the
    //      clock to the right edge and that needs a real column count. Measuring the advance
    //      off the painted line would therefore feed the measurement back into itself —
    //      capacity -> width -> advance -> capacity, drifting a column per frame.
    //   2. The font's own metrics are the wrong way to find this out. This codebase has
    //      already been burned by assuming an advance width (see the chart probe note).
    const probe = this.hudCharProbe?.nativeElement;
    if (probe && this.charW <= 0) {
      // Sub-pixel: `offsetWidth` is an integer, and at the boundary that rounding made the
      // advance a hair SMALLER than the real one, which read a column of capacity that was
      // not there and clipped the last account.
      const w = probe.getBoundingClientRect().width;
      if (w > 0) this.charW = w / CHAR_PROBE_COLS;
    }
    const barEl = this.hudTopbar?.nativeElement;
    const barW = barEl ? barEl.getBoundingClientRect().width : 0;
    // NO safety column here, and that is a deliberate change. The first version reserved one
    // against `floor` landing on an exact boundary, which was correct while the advance came
    // from `offsetWidth` — an integer, whose rounding made the advance read a hair small and
    // bought a column of capacity that was not really there. Now that the advance is measured
    // sub-pixel that hazard is gone, and the reserved column was costing a visible gap: the
    // right-aligned clock sat 25 px short of the right edge of a 1280 px bar.
    //
    // `TOPBAR_MIN_COLS` is the first frame, before the probe has been measured. It is a guess
    // by necessity; every later frame replaces it with the real capacity.
    const cols =
      this.charW > 0 && barW > 0
        ? Math.max(TOPBAR_MIN_COLS, Math.floor(barW / this.charW))
        : TOPBAR_MIN_COLS;

    const ink = { fg: C.black, bg: C.grey };
    // TWO one-row buffers — room/clock and accounts — with the rule between them painted by
    // CSS (`.hud-rule`). It used to be a third Term row, and a Term row is exactly as tall as
    // the font, so a 2 px `─` stroke was buying 21 px of empty grey above it and 16 px below.
    // The rule is still there for the reason it was added: two blocks of grey text with
    // nothing between them read as one block that had wrapped badly rather than as two fields.
    //
    // It is deliberately NOT a pseudo-element on the bar anchored at `1em`. line-height is 1,
    // so that would land exactly on the row boundary today, but it would silently drift the
    // moment anyone touched the line height — and a divider floating in the middle of the
    // accounts row is the kind of thing that survives review.
    const top = new Term(cols, 1);
    const acct = new Term(cols, 1);
    // OPAQUE grey field, same reason the panels have one: text straight over a sunlit
    // warehouse wall is unreadable. Sized to `cols`, so it lands flush with the right edge
    // of the bar rather than a column short of it.
    top.fill(0, 0, cols, 1, ' ', ink);
    acct.fill(0, 0, cols, 1, ' ', ink);
    // Row 1: room at the left, clock at the right. The ROOM is what gets truncated, because
    // it is the field that varies and the clock is not — `strFit` takes the ellipsis and the
    // 3 is the guaranteed gap, so a 21-column room name can never touch the date.
    top.strFit(1, 0, this.room().toUpperCase(), Math.max(4, cols - clockTxt.length - 3), ink);
    top.strRight(1, 0, clockTxt, cols - 1, ink);
    // Row 2: TWO accounts, CASH at the left edge and SAVINGS hard against the right. T65 collapsed
    // brokerage into CASH but the layout kept THREE equal cells and two separators, so the row was
    // still laying out for an account that no longer exists: the figures sat a third of the bar
    // apart with a dead middle between them and a separator nobody read.
    //
    // ⚠ THE ANTI-SHIFT RULE SURVIVES, and right-aligning SAVINGS does not break it. What the old
    // comment forbids is the LABEL pinned to a cell edge while the VALUE is right-aligned to the
    // other edge — that makes the gap between them change width, and a moving gap is the shift the
    // layout exists to remove. Here the whole `SAVINGS $1,500.00` string is one unit: the gap is
    // fixed by the single space, and the only thing that moves is the tail of the figure growing.
    const sepInk = { fg: C.dgrey, bg: C.grey };
    void sepInk; // the separator went with the third account; kept out of the way, not deleted
    acct.str(1, 0, `${accts[0][0]} ${accts[0][1]}`, ink);
    const sv = `${accts[1][0]} ${accts[1][1]}`;
    // strRight, not strFit: the right edge is the point of this one, and the field starts after
    // CASH so a very long figure can never run into it.
    acct.strRight(Math.max(24, accts[0][0].length + 14), 0, sv, cols - Math.max(24, 14), ink);
    this.paint(this.hudStatus, top);
    this.paint(this.hudAccts, acct);
    // The carrying line sits under the bar. Its offset is MEASURED, not a hardcoded
    // `8 * 1.12em` from the old status box or a `1 *` / `2 *` guess at the bar: a wrong
    // guess puts the carry line inside the bar, and the row count used to change with the
    // window, so there is no single constant that would be right.
    const carryEl = this.hudCarry?.nativeElement;
    if (carryEl && barEl) {
      const y = `${barEl.offsetHeight}px`;
      if (this.carryTop !== y) {
        carryEl.style.top = y;
        this.carryTop = y;
      }
    }

    // ---- WHAT THIS GUN IS WORTH, under the status box. ----
    // It was `CARRYING <NAME>  FOUL 72%  PHOTO 81%` — three percentages and no answer. "Carrying"
    // restated what the player could already see in their hands, and FOUL/PHOTO are the two INPUTS;
    // the thing they act on is what those inputs are worth. So: the name, a compound bar of the two
    // service ratios, and the PRICE (tickets/T69).
    //
    // ⚠ THE TWO SEGMENTS MULTIPLY rather than add, so this bar is NOT a pie of the price. It is
    // "how much of each service is banked", drawn adjacently, which is why the dollars sit on the
    // SAME row — a compound bar read as a decomposition without the total is a wrong answer.
    const cw = 52;
    const carry = { fg: C.lcyan, bg: C.black };
    const gun = this.carrying();
    const pkg = this.carryingPkg();
    if (gun) {
      // ⚠ A BLACK BOX, not text laid straight on the room. Over the Main Work Room's bright ceiling
      // the `░` track and the captions were the same value as the wall behind them, so the row read
      // as scanlines floating in the air. The STATUS box already solved this by painting its own
      // frame over a black field; this was the one HUD element that did not. The name moves into
      // the frame's title, which is what the frame is for.
      const t = new Term(cw, 4);
      const boxSt = { fg: C.lgreen, bg: C.black };
      // ⚠ THE WHOLE BUFFER IS FILLED BLACK FIRST, interior included. `box()` paints only the
      // characters it draws, so every cell nobody wrote kept the default TRANSPARENT background —
      // and in the Main Work Room that showed the ceiling through the gaps between the bar, the
      // price and the captions. Filling the frame is not the same as filling the box.
      t.fill(0, 0, cw, 4, ' ', { fg: C.black, bg: C.black });
      t.box(0, 0, cw, 4, boxSt, ` ${gun.name.toUpperCase()} `);
      const nameW = 0;
      const parts = this.engine.engine.gunValueParts(gun);
      const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
      // CURRENT / LATENT, not current alone. `latent` is `baseValue`, which the content file
      // documents as "the in-game clean+photographed 100% price" — so the pair is exactly the
      // question this bar exists for: what is it worth, and what could it have been worth.
      // ⚠ THE CURRENT FIGURE IS AN ESTIMATE, so it carries a `~`. The auction rolls each gun ±
      // SETTLE_JITTER at settlement (T70 item 7) and the roll is deliberately NOT shown as a range —
      // DESIGN.md §4.2 has it hidden until the day closes — so the disclosure is the tilde and
      // nothing else. LATENT is exact: it is `baseValue`, a content-file number, not a quote.
      const price = `~${money(parts.total)} / ${money(parts.latent)}`;
      // Inside the frame. Three columns of slack, not two: the price is right-aligned into
      // `cw - px - 2` and a figure long enough to eat its own gutter was touching the right wall.
      const barW = Math.max(8, cw - price.length - 10);
      const cx0 = 3;
      // ⚠ ONE TRACK, TWO SEGMENTS THAT STACK. The brown is what condition is responsible for and the
      // cyan is what the photograph ADDED on top of it — `gunValueParts` splits the product so the
      // two sum to `gunValue` exactly — so this reads as one total being filled in two colours
      // rather than two gauges sitting near each other. Two half-width meters could not say that:
      // a full brown beside a half cyan left the eye to work out whether either was near done.
      //
      // Grey track first, then each segment over its own run at FRAC 1 — `meter` tints its whole
      // run, so an empty segment drawn in its own colour is a contribution the player never made.
      const track = { fg: C.dgrey, bg: C.black };
      t.meter(cx0, 1, barW, 0, track);
      // ⚠ A NONZERO CONTRIBUTION MUST BE VISIBLE, even when the gun is filthy enough that its
      // honest share of the bar is a fraction of one cell. On a fully-fouled Makarov the photo
      // added $3 to a $9 gun: `Math.round` sent that to 0 cells, so the bar did not move at the
      // shutter and the shot read as having done nothing — while the price beside it was already
      // telling the truth. The floor is one cell, not a percentage: what it guarantees is that
      // banking a photograph is never invisible, and it only ever ADDS a cell the rounding had
      // thrown away, so a gun with room to show more still shows more.
      const cells = (dollars: number): number =>
        dollars > 0 ? Math.max(1, Math.round((dollars / parts.latent) * barW)) : 0;
      const cN = cells(parts.condition);
      const pN = cells(parts.photo);
      if (cN > 0) t.meter(cx0, 1, cN, 1, { fg: C.brown, bg: C.black });
      if (pN > 0) t.meter(cx0 + cN, 1, pN, 1, { fg: C.lcyan, bg: C.black });
      // `strRight`'s x is the field's LEFT edge and w its width — passing `cw - 1` put a
      // 6-character price one column from the right edge, so five of its six characters were
      // clipped away and the panel read as a bare "$".
      const px = cx0 + barW + 2;
      t.strRight(px, 1, price, cw - px - 2, { fg: C.lgreen, bg: C.black });
      // Captions sit under the SEAM they name, and the photo caption is clipped to what is left of
      // the row. With no photograph there is no cyan segment, so the caption says NO PHOTO in grey
      // rather than labelling empty track — an unavailable contribution and a zero-performed one are
      // different facts, and a bright label over an empty bar reads as "you wasted a photo".
      const shot = gun.photo !== null;
      t.str(cx0, 2, 'CONDITION', { fg: C.brown, bg: C.black });
      // ⚠ The caption tracks the seam but never crosses the label to its left. A short brown
      // segment put PHOTO's P on top of CONDITION's N — "CONDITINO" — because both captions are
      // drawn at a column derived from the same split. Two captions on one row need a floor
      // between them, and the floor is CONDITION's own width.
      const photoX = cx0 + Math.max(cN, 'CONDITION'.length + 1);
      if (shot) t.strFit(photoX, 2, 'PHOTO', cw - photoX - 2, { fg: C.lcyan, bg: C.black });
      else t.str(photoX, 2, 'NO PHOTO', { fg: C.dgrey, bg: C.black });
      this.paint(this.hudCarry, t);
    } else if (pkg) {
      const t = new Term(cw, 1);
      t.strFit(0, 0, `CRATE (${pkg.count} GUNS)`, cw, carry);
      this.paint(this.hudCarry, t);
    } else {
      this.paint(this.hudCarry, null);
    }

    // ---- Meters, bottom left. Block characters: a text grid has no gradients. ----
    // Three rows, not five. GOAL came off: the broker goal is a trading-side number and
    // this is the shift panel — the row is reserved for the delirium bar, so the panel is
    // sized to what it actually shows rather than padded out to a shape.
    // 'F scrub · F shoot' came off too. It restated the F key that the bottom bar already
    // labels USE, and it named the two rooms you have to find anyway.
    //
    // FILTH, not DIRT: everything in this warehouse is dirty, so "dirt" was not telling
    // you which of several things it meant. The meter is a LIMIT, not a score — bright
    // only once it starts costing something.
    //
    // THREE meters, not one (2026-12-23). The comment above has been reserving a row for the
    // delirium bar since T67 and the row never arrived, because the DEL bar was built into the
    // DESK's STATUS box — a different screen, which the player is not looking at while they are
    // in the warehouse. The two meters that drive delirium and the one that delirium's whole
    // purpose is to feed all belong on the screen where they can be watched.
    //
    // Order is cause then effect: FILTH and DEL are the condition, MUL is what it is costing you.
    //
    // ROW GEOMETRY, shared by all three so their bars end on one column. The level field is
    // the last two interior columns and only MUL uses it, but FILTH and DEL keep the bar the
    // same width anyway: three bars of different lengths in one box read as three different
    // meters rather than three readings of one place.
    const mw = 30;
    const BAR_X = 9;
    const LVL_X = 27;
    const LVL_W = 2;
    const BW = LVL_X - 1 - BAR_X; // 18 cells, ending on the column before the level field
    const s = new Term(mw, 5);
    // STATUS, not SHIFT (T67). "SHIFT" named the sprint key, which this panel has nothing to do
    // with — two SHIFTs on one screen, one a control and one a readout.
    panel(s, mw, 5, ' STATUS ');
    const dirt = st.trash.length;
    const dirtFrac = this.dirtPct() / 100;
    // Meter starts at 9, not 8: FILTH is five letters where GOAL and DIRT were four.
    //
    // THE COUNT IS GONE (T67). The bar stays and the number went: filth is tracked internally
    // against a maximum the player is not told about, and an exact integer next to a meter turns
    // a felt condition into a quota to be ground to zero. The ramp still reads it either way —
    // `state.trash.length` against FILTH_MAX, whether or not this panel is drawn.
    //
    // The same rule applies to DEL: a fraction, no number. An exact figure beside a felt
    // condition turns it into a quota, and delirium is the most felt condition in the game.
    s.str(2, 1, 'FILTH', label);
    s.meter(BAR_X, 1, BW, dirtFrac, { fg: dirt > 0 ? C.lred : C.dgrey });

    // DEL — blank until the warehouse is open, which is the ramp's own gate. A gauge that cannot
    // move must not be drawn: a dead bar at the bottom of a panel reads as a broken meter.
    const del = st.delirium;
    if (st.warehouseUnlocked === true && del) {
      const tier = Math.min(del.tier, DELIRIUM_RAMP.length - 1);
      s.str(2, 2, 'DEL', label);
      // ⚠ THE TIER IS SHOWN AS A NUMBER, which REVERSES the "a fraction, no number" ruling that
      // used to sit above this row ("an exact figure beside a felt condition turns it into a
      // quota"). Raised because a player reported delirium not visibly rising: the ramp is
      // `0.55*wake + 0.45*filth`, so a clean warehouse with no sleep debt sits near the bottom and
      // the fill moves a few cells — with no readout there is nothing to tell a working ramp from a
      // dead one.
      //
      // WHAT SURVIVES of the old ruling: this is the RUNG, not a percentage. The `x4` idiom from
      // PROD below is the precedent — it prints which rung you are ON rather than how far along the
      // bar you are, so it names the state without handing the player a quota to fill. `T`-not-`x`
      // because `x` means a multiplier here and delirium is not one.
      s.strRight(LVL_X, 2, `T${tier}`, LVL_W, {
        fg: tier > 0 ? DELIRIUM_RAMP[tier] : C.dgrey,
      });
      // FILLS AS YOU COME UNGLOUED, and this took a player looking at it to get right. It shipped
      // as the complement (`1 - level`, "how much of you is left") on the reasoning that every
      // other meter here fills as its subject goes up — which reads as a BROKEN meter, because a
      // nearly-empty bar is not what anyone expects from "you are very delirious".
      //
      // The desk was never wrong and is NOT being changed: its DEL row also passes `1 - level`, but
      // with `bar: 'keep'`, which anchors the solid block at the label and counts what is GONE — so
      // the inversion cancels and level 1 paints solid there too. `Term.meter` has no 'keep'; its
      // filled cells are simply the first `frac` of them. Two painters, one meaning, and the
      // complement belongs to the one that counts what is gone.
      s.meter(BAR_X, 2, BW, del.level, { fg: DELIRIUM_RAMP[tier] });
    }

    // PROD — the productivity the staging and the winning closes are both feeding (T68). Renamed
    // from MUL on the 2026-12-23 pass: "multiplier" names the arithmetic, "productivity" names what
    // it is for. Four characters, and the label field is seven wide (x2..BAR_X-1), so it fits.
    //
    // ONE colour, not the desk's two. The desk's row draws the tier you are ON in solid and the
    // tier you are climbing toward in dots, which needs a bespoke painter; `Term.meter` takes one
    // style for both halves. Taking the ON colour keeps the panel internally consistent (every
    // row here is one colour) and keeps the reading that matters — the colour is the rung, not
    // the fill — without importing a second bar idiom into the same three rows.
    //
    // THE x VALUE IS SHOWN, because the bar alone cannot tell x1-at-zero-progress from x4-at-
    // zero-progress, and those are very different runs. Same field and same colours as the desk:
    // dim grey at x1, yellow from x2 up.
    const m = st.multiplier;
    const x = `x${multLevel(m.level)}`;
    s.str(2, 3, 'PROD', label);
    s.meter(BAR_X, 3, BW, m.bar, {
      fg: TIER_RAMP[Math.min(Math.max(m.level - 1, 0), TIER_RAMP.length - 1)],
    });
    s.strRight(LVL_X, 3, x, LVL_W, { fg: x === 'x1' ? C.dgrey : C.yellow });

    this.paint(this.hudShift, s);

    // ---- Prompt, above the bottom cluster. Inverse video: it is the live thing. ----
    // A refusal holds the band long enough to be read, because it is the only answer the
    // player gets for a key that will not do the thing the label promised.
    if (this.band && performance.now() < this.bandUntil) {
      const line = ` ${this.band.toUpperCase()} `;
      const r = new Term(line.length, 1);
      r.str(0, 0, line, { fg: C.black, bg: C.yellow });
      this.paint(this.hudPrompt, r);
    } else {
      this.band = null;
      const target = this.nearby();
      if (target && this.locked()) {
      // E acts on what you are HOLDING, not on what you are looking at (T16). Standing
      // next to a gun with another one in hand, the old chain read `PICK UP <the gun in
      // reach>` while E dropped the gun you were carrying — two different objects, one
      // screen, and the prompt is a promise about the next keypress. So while anything is
      // in hand, an E-target's prompt names the drop instead.
      const held = this.carrying() ?? this.carryingPkg();
      const eTarget = target.kind === 'gun' || target.kind === 'package';
      const verb =
        target.kind === 'gun'
          ? 'PICK UP'
          : target.kind === 'package'
            ? 'PICK UP'
            : target.kind === 'openpkg'
              ? 'OPEN'
              : target.kind === 'bench'
                ? 'SCRUB'
                : target.kind === 'photo'
                  ? 'PHOTOGRAPH'
                  : target.kind === 'computer'
                    ? 'USE'
                    : target.kind === 'stage'
                      ? 'STAGE'
                      // A rat and a holster share a verb on purpose: both are spent, not kept.
                      // "COLLECT HOLSTER" promised a thing you carry away, and the holster pays
                      // nothing and is gone the instant it is taken (T37, T67) — it is a safety
                      // valve, consumed. Same word as the rat, because that is the same action.
                      : target.kind === 'rat' || target.kind === 'holster'
                        ? 'CONSUME'
                        : target.kind === 'trash'
                          ? 'CLEAN UP'
                          : target.kind === 'cot'
                            ? 'SLEEP UNTIL'
                            : target.kind === 'door'
                              ? this.doorVerb(target.id, money)
                              : target.kind === 'outside'
                                ? 'EXIT'
                                : // ⚠ T75: two verbs, and the difference is the mechanic. SIGNING IN
                                  // can land on a decoy under delirium; signing OUT never can, so
                                  // the prompt has to say which one F will do.
                                  target.kind === 'loggun'
                                    ? 'LOG IN'
                                    : target.kind === 'unloggun'
                                      ? 'LOG OUT'
                                      : // ⚠ The empty-handed pedestal (2026-12-28). "READ", and it
                                        // has to be a different verb from LOG IN: this one has no gun
                                        // to sign and it RAISES A CARD, where LOG IN opens the station.
                                        // Sharing a verb across the two would make one key mean two
                                        // things depending on what is in the other hand, which is the
                                        // exact ambiguity `loggun`/`unloggun` were split to avoid.
                                        target.kind === 'logbook'
                                          ? 'READ'
                                          : 'COLLECT';
      const line =
        held && eTarget
          ? ` [E] DROP ${(this.carrying()?.name ?? 'the crate').toUpperCase()} `
          : target.kind === 'stage' && this.dropConsigns()
            ? ` [E]/[F] STAGE ${target.label.toUpperCase()} `
            : ` [${this.promptKey(target.kind)}] ${verb} ${target.label.toUpperCase()} `;
      const p = new Term(line.length, 1);
      p.str(0, 0, line, { fg: C.black, bg: C.yellow });
        this.paint(this.hudPrompt, p);
      } else {
        this.paint(this.hudPrompt, null);
      }
    }

    // ---- Goal met: the way back to the desk, clickable. ----
    if (st.brokerEarned >= BROKER_GOAL) {
      const d = new Term(24, 4);
      panel(d, 24, 4, ' DONE ');
      d.strCenter(1, 1, 'RETURN TO TRADING', 22, { fg: C.black, bg: C.lgreen });
      this.mouse.on('return', () => this.returnToTrading());
      d.hit(1, 1, 22, 1, 'return');
      this.paint(this.hudDone, d);
    } else {
      this.paint(this.hudDone, null);
    }

    this.drawStationCard();
  }

  // ---- the station card (tickets/T69) ----

  /**
   * The clean-bench and photo-station card, on the same machine as everything else in this view.
   *
   * It used to be hand-rolled HTML with its own SCSS: 15px Courier, a 1px border, `min-width` in
   * pixels. That is a lookalike of the terminal every other panel here is drawn on — the exact
   * failure `system-card.ts` was extracted to stop ("right words, wrong machine") — and with the
   * DOS HUD beside it the two typefaces shared one window. One `Term`, one funnel (`paint`), and
   * the card's size is the text's size, so nothing has to be re-measured when the font scales.
   *
   * The knob bars still draw the AUTOMATED ones filled and dimmed rather than hiding them: a knob
   * the tripod is holding is still a knob the player can see, and a control that vanishes reads as
   * a control that was never there.
   */
  private drawStationCard(): void {
    const st = this.station();
    if (!st) { this.paint(this.stationCard, null); return; }
    const gun = this.s().guns.find(g => g.id === st.id);
    const t =
      st.kind === 'clean'
        ? this.cleanCard(st, gun?.name ?? '')
        : st.kind === 'log'
          ? this.logCard(st, gun?.name ?? '')
          : this.photoCard(st);
    this.paint(this.stationCard, t);
  }

  /**
   * THE LOG BOOK (T75). Every line the book will accept, the one the cursor is on, and the count of
   * lines — which is the only honest way to show a page that re-rolls, because a list that grows
   * from one line to five without a count reads as the book being broken rather than the player
   * being drunk.
   *
   * ⚠ The card does NOT mark the correct line. It cannot: the correct line moves every
   * `LOG_JITTER_MS`, and a card that showed which was right would delete the mechanic. What it
   * shows is where the CURSOR is, which is a different fact and the only one the player needs.
   */
  private logCard(st: Extract<Station, { kind: 'log' }>, name: string): Term {
    const W = 52;
    const eng = this.engine.engine;
    const gun = this.s().guns.find(g => g.id === st.id);
    // ⚠ Resolved BEFORE the height, not inside it. A card whose row count depends on an expression
    // buried in the `new Term(...)` call is a card that cannot be read without reading the call, and
    // the gun can be gone by the time the rows are drawn (it sold, or it was dropped).
    const opts = gun ? eng.logOptions(gun) : [];
    const H = 6 + Math.max(1, opts.length);
    const t = new Term(W, H);
    panelField(t, W, H, ' ACQUISITION & DISPOSITION LOG ');
    const dim = { fg: C.dgrey };
    t.strFit(2, 1, gun?.name ?? name, W - 4, { fg: C.yellow });
    const tier = this.s().delirium?.tier ?? 0;
    t.strFit(
      2,
      2,
      tier > 0 ? `the page will not hold still  (tier ${tier})` : 'one line, one gun',
      W - 4,
      dim,
    );
    for (let i = 0; i < opts.length; i++) {
      const on = i === st.cursor;
      // The cursor is a `>` and the line is drawn in the accent colour. Not a box: a box around a
      // wrapped line needs the wrap, and a wrapped line inside a box reads as two lines.
      t.strFit(2, 3 + i, `${on ? '>' : ' '} ${String(i + 1).padStart(2)}. ${opts[i].label}`,
        W - 4, on ? { fg: C.lgreen } : dim);
    }
    // ⚠ H-2 and H-3, NOT H-1. `panelField` boxes the whole term, so row H-1 IS the bottom border
    // and writing the key row there paints it over the corner: the first pass rendered
    // `└─W/S LINE   ENTER SIGN   WALK AWAY TO LEAVE───────┘`, which reads as a card with no bottom
    // edge. `cleanCard` has always put its keys on H-2; this is the same rule, learned the hard way.
    t.strFit(2, H - 3, 'the book is keeping score', W - 4, dim);
    t.strFit(2, H - 2, 'W/S LINE   ENTER SIGN   WALK AWAY TO LEAVE', W - 4, { fg: C.white });
    return t;
  }

  /**
   * Clean bench. ONE bar, reading the gun's overall fouling, and it stops at the current supply's
   * floor — the `↑` on the bar row is that limit, marked where the fill actually stops.
   *
   * ⚠ THIS REVERSES THE T77 THREE-BAR RULE, on the user's playtest (2026-12-29). T77 split the card
   * into MUZZLE/ACTION/STOCK because one averaged bar could not say WHICH end was still filthy. That
   * reasoning was sound and is overruled here by a worse problem the split caused: three bars made
   * the card 11 rows tall, and an 11-row card at the bottom of the frame COVERED THE GUN — measured
   * at the bench the gun projected to y 433..570 inside a card spanning y 406..705, so the player
   * could not see the gun, the rag, or the crosshair at all. A card that hides its own subject makes
   * every readout on it unreadable, including the three bars that existed to be read.
   *
   * What SURVIVES of T77: the per-region fouling is untouched in the engine and still discriminates
   * value, and each region still floors independently — so scrubbing one spot stalls the bar once
   * that region is at the floor, and the player has to move. That stall is now signposted only by
   * the `RAG ON …` line below, which is the part of T77's answer worth keeping for one row.
   */
  private cleanCard(st: Extract<Station, { kind: 'clean' }>, name: string): Term {
    const W = 52;
    // ⚠ 7 ROWS, NOT 9. The card shed the three-bar rows down to 9, and the `RAG ON <region>` line is
    // gone as well — "it's not necessary anymore", which is true of the crosshair pointer: the region
    // is read off where the player is AIMING, so printing it back at them describes the thing their
    // own crosshair already says. Height follows the content rather than padding it.
    const H = 7;
    const t = new Term(W, H);
    panelField(t, W, H, ' CLEAN BENCH ');
    const dim = { fg: C.dgrey };
    t.strFit(2, 1, st.supply, W - 4, { fg: C.yellow });
    t.strFit(2, 2, name, W - 4, dim);
    // ⚠ THE BAR READS CLEANLINESS AND FILLS AS YOU WORK (2026-12-29, "invert the bar"), and the
    // number beside it reads the SAME field. That agreement is the whole of T77's lesson: the
    // original card put cleanliness on the bar and fouling beside it, two directions in one row, and
    // it was unreadable. `st.rust` is the MEAN of the three regions and is what the price is computed
    // from, so cleanliness is `1 - st.rust` and the bar and the price still cannot drift apart.
    const bx = 15, bw = 24;
    const clean = 1 - st.rust;
    // Where THIS supply stops: the floor is the fouling it cannot reach, so the most clean the bar
    // can ever get to is `1 - floor`. Past that marker the fill has nowhere left to go.
    const maxClean = 1 - st.floor;
    const done = clean >= maxClean - 1e-6;
    const barFg = done ? C.lgreen : clean > 0.5 ? C.lgreen : clean > 0.15 ? C.yellow : C.lred;
    t.strFit(2, 3, 'CLEANLINESS', 11, { fg: done ? C.lgreen : C.grey });
    t.meter(bx, 3, bw, clean, { fg: barFg });
    // ⚠ THE TOOL-MAX MARKER GOES AT `maxClean`, THE SAME CONVENTION AS THE BAR. The three-bar card
    // drew its marker at `(1 - floor)` on a bar reading FOULING that EMPTIED as you work, so the `↑`
    // sat two cells past where the fill actually stopped. A marker that names a limit has to be drawn
    // where the thing it limits actually ends — and since the bar now FILLS toward the max, the marker
    // is the right edge of the reachable fill, which is `maxClean`.
    t.px(bx + Math.min(bw - 1, Math.round(maxClean * bw)), 3, '↑', { fg: C.white });
    // ⚠ THE STATUS COLUMN IS 6 WIDE, NOT 4, AND THE ROWS SHARE IT. `Term.strRight` truncates with
    // `text.slice(text.length - w)` — it keeps the LAST w characters — so a 4-wide field handed "SOAKED"
    // printed "AKED". Reported off a playtest, and it is the quiet kind of bug: DAMP and DRY fit in 4
    // and looked right, so only the one state that means the spray is WORKING was ever mangled.
    const sx = W - 2 - 6;
    t.strRight(sx, 3, `${Math.round(clean * 100)}%`, 6, { fg: barFg });
    // ⚠ THE RAG ROW IS GONE (2026-12-29, playtest: "remove the RAG ON <component> part, it's not
    // necessary anymore"). It printed `RAG ON <region>` / `RAG OFF THE GUN` and carried the one line
    // that told the player to move when the bar stopped rising. The crosshair IS the readout now —
    // the region comes from where the player aims — so the row restated their own crosshair back at
    // them. `MAX` takes the status column on the bar's row instead: the ceiling is the one moment a
    // limit needs prose, and putting it beside the `↑` it explains is better than a whole row.
    if (done) t.strRight(sx, 3, 'MAX', 6, { fg: C.lgreen });
    // THE FLUID. The dry penalty is a MULTIPLIER on the player's own effort, which is the one kind of
    // rule they cannot see without a readout — a rag that cleans at a third rate for no stated reason
    // reads as a stuck input. The bar is the same `wet` the polish is scaled by, so the card cannot
    // promise a rate the scrub does not have.
    t.strFit(2, 4, 'FLUID', 12, dim);
    t.meter(bx, 4, bw, st.wet, { fg: st.wet > 0 ? C.lcyan : C.dgrey });
    t.strRight(sx, 4, st.wet > 0.66 ? 'SOAKED' : st.wet > 0.05 ? 'DAMP' : 'DRY', 6,
      { fg: st.wet > 0.66 ? C.lcyan : st.wet > 0.05 ? C.cyan : C.dgrey });
    // A blank row above the keys, as on the photo card. The old markup had a rule there; the
    // desk's key row is separated by whitespace instead, so the whitespace is what it gets.
    // ENTER, not ESC: the browser eats the Escape that drops the pointer lock, so a card that
    // promised it was promising a key the page never receives. ENTER confirms the face — which
    // off the rig means "done", and off the review means "keep it".
    // ⚠ THE KEY ROW NAMES ONLY KEYS THAT STILL DO SOMETHING (T70), and it names WHAT EACH HAND IS
    // FOR (T71). It read "WASD TURN GUN" once, and WASD turns nothing; then "HOLD LMB SPRAY MOUSE
    // POLISH", when one button did both jobs; now F is the bottle and LMB is the rag, and a row
    // that said otherwise would be advertising the spray on the key that only polishes.
    t.strFit(2, H - 2, 'HOLD F SPRAY  HOLD LMB POLISH  ENTER STOP', W - 4, dim);
    return t;
  }

  /**
   * Photo station, two faces: the rig while shooting, the review after. One card, because the
   * player does not switch screens between them — the print appears in the viewfinder above and
   * the card answers for it.
   */
  private photoCard(st: Extract<Station, { kind: 'photo' }>): Term {
    const W = 52;
    const sh = this.shot();
    const dim = { fg: C.dgrey };
    const auto = { fg: C.brown };
    const rig = photoRig(st.tier);
    // The review card is as TALL as its list. Rows are RESERVED, not packed, so the attribute count
    // decides the height and the key row sits at the bottom of whatever that is — a fixed height
    // would either clip the list or leave a blank band above the keys.
    const badN = sh ? sh.attrs.filter(x => x.loss >= NOTE_FLOOR).length : 0;
    const goodN = sh ? sh.attrs.length - badN : 0;
    // Rows used: top border, title, bar, one per attribute, KEY ROW, bottom border. Counting the
    // list but forgetting the key row puts the keys on the bottom border — which is exactly what
    // happened, and it reads as the box having no lid rather than as a clipped card.
    const h = sh ? 5 + Math.min(3, badN) + Math.min(3, goodN) : 9;
    const t = new Term(W, h);
    // `strRight`'s third argument is a WIDTH and its first is the LEFT edge, so a column that is
    // meant to end at the border has to be written as `W - 2 - w`. Passing `W - 2` as the edge
    // put the key column past the end of the buffer, where it is silently dropped — the rig card
    // rendered with no keys on it at all, which looks like a card that was never told its keys.
    const KEY_W = 10;
    const KEY_X = W - 2 - KEY_W;
    const VAL_W = 12;
    const VAL_X = W - 2 - VAL_W;
    // The review bar's run, on the SAME grid as the rig card's FOCUS meter (label 2..11, bar from
    // 12): one bar look per card, and two bars at different widths in one box read as two systems.
    const BAR_X = 12;
    const BAR_W = 20;
    // "Instant camera", not "Polaroid": a brand name is one the player could recognise and one
    // the game has no licence for — the same rule that keeps the real gun names out of the data.
    const cam = st.tier === 1 ? 'INSTANT CAMERA' : st.tier === 2 ? 'DIGITAL' : 'DIGITAL + TRIPOD';
    // NO FIELDSET TITLE. The box said ' PHOTO STATION ' and the room the player is standing in
    // is labelled PHOTO ROOM two lines above it on the HUD bar — the card was naming the room it
    // was already in, and a title costs the top row of a card that has six rows of live numbers.
    //
    // NO GUN NAME EITHER, for the same reason and one row cheaper: the HUD bar two lines up reads
    // `CARRYING <NAME>  FOUL …  PHOTO …`, so the card's second row repeated a fact the player was
    // already looking at. It also made the card a row taller than its contents needed.
    //
    // "3 SHEETS" is printed ONLY while the budget is actually being spent — a title that advertises
    // a constraint the code does not impose is a label that lies.
    panelField(t, W, h, '');
    // THE CAMERA TIER IS THE RIG CARD'S TITLE ONLY. Row 1 of the review face is PHOTO SCORE, and
    // this used to write to row 1 on BOTH faces — so the review rendered "PHOTO SCOREERA", the
    // tail of INSTANT CAMERA left standing under the shorter new title. Two writers, one row, and
    // the second one only overwrites as far as it is long.
    if (!sh) {
      t.strFit(2, 1, !PHOTO_SHEETS_ENABLED ? cam
        : `${cam} — ${PHOTO_SHOTS_TIER1} SHEETS`, W - 4, { fg: C.yellow });
    }

    if (sh) {
      // THE TITLE NAMES THE SCREEN, not the camera. "PHOTO SCORE" is what this card is FOR; the
      // camera tier went away with it because the print directly above already says which camera
      // this was — an instant print and a digital one look nothing alike.
      // The split is computed here, above the title, because the title's colour reads off it: a
      // shot with anything it lost is yellow and a shot with nothing is green. It used to read off
      // the note, and the note is gone.
      const good = sh.attrs.filter(x => x.loss < NOTE_FLOOR);
      const bad = sh.attrs.filter(x => x.loss >= NOTE_FLOOR).sort((x, y) => y.loss - x.loss);
      const tint = bad.length ? { fg: C.yellow } : { fg: C.lgreen };
      const SCORE_W = 8;
      t.strFit(2, 1, 'PHOTO SCORE', W - 4 - SCORE_W, { fg: C.yellow });
      t.strRight(W - 2 - SCORE_W, 1, `${Math.round(sh.quality * 100)}%`, SCORE_W, tint);

      // THE BAR IS THE CARD, and it is the SCORE — the same number the title prints, drawn rather
      // than repeated. It used to draw `value / ceiling`, a price, which is now wrong twice over:
      // the photo is an input into the gun's total value rather than a price of its own, so a bar
      // of one price against another was measuring something the design has stopped having. The
      // percentage beside the title is its scale, so the bar is not a shape without numbers.
      t.meter(2, 2, W - 4, sh.quality, { fg: C.brown });

      // THE BREAKDOWN, and it is the diagnosis now — the one-line "THE LIGHT FAILED" status row is
      // gone, and this replaces it per-attribute instead of as a single superlative.
      //
      // PLUSES FIRST. The wins are what tells the player the shot is worth keeping at all; leading
      // with the red made every review read as a scolding even on a good shot.
      //
      // Both halves are capped at three so the card cannot grow past the screen, and the split is
      // the SAME `NOTE_FLOOR` the grade uses to decide what it is allowed to blame: an attribute
      // too small to be a cause is not printed as a minus.
      //
      // NO SHEETS ROW ANYMORE. It printed `gun.shotsLeft` off the save, and while the budget is
      // suspended that field is a stale artifact of an older save — the card was advertising "0
      // sheets left" against a camera that has unlimited film, which is a label that lies.
      let row = 3;
      for (const a of good.slice(0, 3)) { t.str(2, row, `+ ${a.label}`, { fg: C.lgreen }); row++; }
      for (const a of bad.slice(0, 3)) { t.str(2, row, `- ${a.label}`, { fg: C.lred }); row++; }

      // ENTER ACCEPTS and ESC RETAKES. ESC is still "back out one level" — off the rig face that is
      // the station, off this one it is the sheet — so the key means the same thing on both faces
      // at a different depth. SPACE is the shutter and belongs to the rig face only.
      // ⚠ SPACE, NOT ESC. Chrome CONSUMES the Escape that releases pointer lock and never
      // delivers it to the page, so while the station holds the lock the ESC branch below could
      // not run at all: the press dropped the lock, the pause gate drew over the review, and the
      // retake never happened. A key the browser claims is not a key this card may promise.
      // SPACE is the shutter on the rig face and "take another" here — one meaning, two faces.
      t.strFit(2, row, 'ENTER ACCEPT   SPACE RETAKE', W - 4, dim);
      return t;
    }

    const knob = (row: number, label: string, frac: number, isAuto: boolean, key: string): void => {
      t.str(2, row, label, dim);
      t.meter(12, row, 20, isAuto ? 1 : frac, { fg: isAuto ? C.brown : C.lgreen });
      if (isAuto) t.str(33, row, 'AUTO', auto);
      t.strRight(KEY_X, row, key, KEY_W, dim);
    };
    knob(3, 'FOCUS', st.focus, !rig.manualFocus, 'SCROLL');
    // WHAT THE RING IS POINTED AT, in metres. The bar alone says where the ring is; the number
    // says what it is set TO, and that is the thing the player compares against the room. Focus is
    // a function of distance now, so the readout is a distance — and the live feedback is the
    // PICTURE, which goes soft as the ring falls off (see `focusError` → the lens shader).
    if (rig.manualFocus) {
      t.str(33, 3, `${focalDistance(st.focus).toFixed(1)}m`, { fg: C.brown });
    }
    // The shutter prints its SPEED where a bar would go. A bar for a five-position dial would be
    // a bar with five states in it, and the number is the thing the player is actually choosing.
    t.str(2, 4, 'SHUTTER', dim);
    t.str(12, 4, SHUTTER_LABELS[st.shutter], { fg: C.lgreen });
    // Which way the brackets go. `[ ]` says WHICH keys, not which is faster, and a five-speed
    // dial with no direction on it is a dial the player has to press twice to learn.
    // 13 wide, not 12: `strRight`'s width is a WIDTH and it clips, and a 12-cell box for a
    // 13-character hint printed "LOW ─── FAST" — a hint that names nothing.
    t.strRight(25, 4, 'SLOW ─── FAST', 13, dim);
    t.strRight(KEY_X, 4, '[ ]', KEY_W, dim);
    // THE EXPOSURE METER. A real camera's indicator is a scale with a needle in it, and that is
    // what this is: '+' is correct, the needle says how far off and which way, and the number is
    // the same fact in stops for anyone who would rather read a number. It moves with the ROOM as
    // well as the dial — that is the tube failing, live, and it is the reason a slow shutter in
    // this room is a hazard the player can watch instead of a tax on every frame.
    const stops = exposureStops(st.shutter, this.renderer.photoLightNow);
    const TRACK_X = 11, TRACK_W = 21, MID = (TRACK_W - 1) >> 1;
    let track = '';
    for (let i = 0; i < TRACK_W; i++) track += i === MID ? '+' : '-';
    t.str(TRACK_X, 5, track, dim);
    const clamped = Math.max(-METER_STOPS, Math.min(METER_STOPS, stops));
    const cell = TRACK_X + MID + Math.round((clamped / METER_STOPS) * MID);
    const inZone = Math.abs(stops) < 0.4;
    t.px(cell, 5, stops < -0.15 ? '<' : stops > 0.15 ? '>' : 'O',
      { fg: inZone ? C.lgreen : Math.abs(stops) > 1.6 ? C.lred : C.yellow });
    // The NUMBER clamps with the needle. Past the end of the scale it stops carrying anything the
    // player can act on — -3.1 and -5.4 both mean "one or two clicks slower" — and a readout that
    // walks off the end of a pinned scale reads as a broken meter rather than as a dim room.
    t.strRight(VAL_X, 5, `${clamped >= 0 ? '+' : ''}${clamped.toFixed(1)}`, VAL_W, dim);
    // FRAMING, on the card and not only in the bottom hint: `.warehouse.station-on` hides
    // `.hud-bottom`, so while a station is up the card is the only channel that exists — and
    // WASD/C are live here (the renderer owns its own key set, which no station gate reaches).
    // Leaving them off the card hid two live keys, which is the failure the key row rule names.
    t.strFit(2, 6, 'WASD MOVE  C CROUCH  — FRAME THE SHOT', W - 4, dim);
    t.strFit(2, 7, 'SPACE SHOOT  ENTER LEAVE', W - 4, dim);
    return t;
  }

  /**
   * Swap a panel's contents in. A null term empties it, which also drops its hit
   * regions — a control that isn't drawn isn't clickable.
   *
   * Keyed by ELEMENT, not one field: this is the single funnel for every HUD panel and they are
   * painted independently, so each needs its own last picture. Same reasoning as the DOS desk's
   * `lastHtml` — a frame whose bytes did not change still costs a full teardown, reflow and
   * repaint of a blurred surface if we write it anyway.
   */
  private paintedHtml = new Map<HTMLElement, string>();
  private paint(ref: ElementRef<HTMLElement> | undefined, t: Term | null): void {
    const el = ref?.nativeElement;
    if (!el) return;
    const html = t ? t.toHTML() : '';
    if (this.paintedHtml.get(el) === html) return;
    this.paintedHtml.set(el, html);
    el.innerHTML = html;
  }

  /** A line held on the prompt band: a refusal, or news the room has to deliver. See `say`. */
  private band: string | null = null;
  private bandUntil = 0;

  /**
    Put a line where this view actually paints. There is no shell toast channel any more:
    the modern view, which owned `.toast`, has been removed, so this prompt band is the
    ONLY place the game answers a keypress. It is already the line that answers one, so it
    carries both the reason a command refused and the news a command made.
   */
  private say(msg: string, ms = 2600): void {
    this.band = msg;
    this.bandUntil = performance.now() + ms;
    // The band is only repainted by onState/onNearbyChange, so a line that lands while the
    // player stands still would otherwise stay forever. Repaint when it expires. (paint()
    // no-ops on a destroyed component, so a late timer is harmless.)
    window.setTimeout(() => this.drawDosHud(), this.bandUntil - performance.now() + 40);
    this.drawDosHud();
  }

  /** Black out the viewport for the night. The HUD stays under it; the room does not. */
  private fade = signal(0);

  /**
   * T76 — white out the viewport for the walk-out. The OPPOSITE colour to `fade`, and that is the
   * point: sleep goes to black because the night is a loss, and leaving the rat race goes to white
   * because it is a win. Two signals rather than one with a colour parameter, because nothing else
   * in the file wants a configurable blackout and a shared one would have to be reset twice.
   */
  private whiteout = signal(0);

  /**
   * T76 — open the front door, walk out onto the lawn, fade to white, and hand over to the
   * credits.
   *
   * The renderer drives the motion (it owns the leaf and the camera); this owns the DISPATCH and
   * the fade, which is the same division `sleepSequence()` uses. Nothing here awaits: the
   * cinematic runs on the render loop's clock and calls back, so an `async` wrapper would only be
   * a place for the function to stop.
   */
  private walkOutSequence(): void {
    const r = this.renderer;
    if (!r) return;
    r.playWalkOut(
      () => this.whiteout.set(1),
      () => {
        const res = this.engine.dispatch({ type: 'enterCredits' });
        if (!res.ok) {
          // The screen never changed, so the white-out has to come back down or the player is
          // left staring at a blank page with no way back. Same reasoning as the sleep refusal.
          this.whiteout.set(0);
          this.say(res.message ?? 'Could not leave');
          this.onState();
        }
      },
    );
  }

  private static clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
  }

  private static wait(ms: number): Promise<void> {
    return new Promise((r) => window.setTimeout(r, ms));
  }

  /**
    Lie down → black out → the night passes → wake up.
    `sleepAtCot` moves the clock to 07:30 on the next business day. When that was instant the
    player could stand at the cot and spam F, losing a week of market time without watching a
    single day go by — the clock is the scarce resource in this game and the skip was free.
    Playing it is the commitment device: one F is one night, the keys are eaten while it runs
    (`busy`), and the morning arrives with a line saying what day it is now.
   */
  private async sleepSequence(): Promise<void> {
    await this.renderer.lieDown();
    this.fade.set(1);
    // The CSS transition is 700 ms, so a hold shorter than that means the screen is still
    // brightening toward black when it starts coming back — a dim, never a night. Fade, then
    // HOLD in the dark while the clock actually moves, then come up.
    await WarehouseComponent.wait(750);
    const res = this.engine.dispatch({ type: 'sleepAtCot' });
    if (!res.ok) {
      // Nothing happened, so nothing should look like it did.
      this.fade.set(0);
      this.say(res.message ?? 'Could not sleep');
      await this.renderer.standUp();
      return;
    }
    await WarehouseComponent.wait(550); // solid black: the night passes in here
    this.fade.set(0);
    await WarehouseComponent.wait(750); // eyes adjust before the room is legible
    await this.renderer.wake();
    // The engine's own toast is the shell's channel and does not render in the DOS view, so
    // the morning has to be stated here too. It names the DAY, not just the hour: the thing
    // the player is losing is market days, and "7:30 AM" alone does not tell them how many
    // went by.
    const now = this.engine.engine.inGameNow();
    const day = now
      .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      .toUpperCase();
    this.say(`UP AT ${wakeLabel()} — ${day}`, 4200);
    this.onState();
  }

  private run(fn: () => { ok: boolean; message?: string }): void {
    const res = fn();
    if (!res.ok && res.message) {
      this.engine.engine.bus.emit({ type: 'toast', message: res.message });
      this.say(res.message);
    }
    this.onState();
  }

  private interact(): void {
    if (this.photoUp()) return; // minigame owns E while open
    const target = this.renderer.nearby(this.engine.state);
    if (!target) return;
    switch (target.kind) {
      // gun/package pickups are the E toggle's job (onKey), not interact's
      case 'computer':
        // Sit before the cut. The rise on arrival says you stood up from this chair; the sink
        // says you are taking it again, so the two halves of the trip are one motion each way
        // rather than a cut and a camera glitch.
        void this.renderer
          .sitDown()
          .then(() => this.run(() => this.engine.dispatch({ type: 'returnToTrading' })));
        break;
      case 'bench':
        // The bench is a MODE now (T69), not one scrub tick per keypress. The old `scrub()`
        // is still the hold-E repeat path and still exists for it; F opens the game.
        this.openClean(target.id);
        break;
      case 'photo':
        this.openPhoto(target.id);
        break;
      case 'stage':
        this.run(() => this.engine.dispatch({ type: 'stageGun', id: target.id }));
        break;
      // ⚠ T75. `loggun` opens the book as a STATION, because signing in is a choice among lines
      // and a choice needs a page. `unloggun` does NOT — signing out is one act with one answer, so
      // it dispatches straight away and never jitters. Opening a card for it would be the same key
      // meaning two different things at two depths, which the rest of this view works hard not to do.
      case 'loggun':
        this.openLogbook(target.id);
        break;
      case 'unloggun':
        this.run(() => this.engine.dispatch({ type: 'unlogGun', id: target.id }));
        break;
      // ⚠ The pedestal, EMPTY-HANDED (2026-12-28). Reading the book is what discovers it, which is
      // the same discovery moving a holster box makes — see `inspectLogbook`'s doc in types.ts for
      // the half of the T75 ruling this reverses and the half it leaves standing.
      case 'logbook':
        this.run(() => this.engine.dispatch({ type: 'inspectLogbook' }));
        break;
      case 'rat':
        this.run(() => this.engine.dispatch({ type: 'consumeRat', id: target.id }));
        break;
      case 'openpkg':
      case 'package':
        // F opens a crate in place (or the carried one); the engine uses the
        // crate's own coords when it isn't carried
        this.run(() =>
          this.engine.dispatch({
            type: 'openPackage',
            id: target.id,
            x: this.renderer.pos.x,
            z: this.renderer.pos.z,
          }),
        );
        break;
      case 'trash':
        this.run(() => this.engine.dispatch({ type: 'collectTrash', id: target.id }));
        break;
      case 'outside':
        // "Outside Place" — beat the game (T06 / DESIGN §4.6)
        //
        // ⚠ T76: the beat is PLAYED HERE, in the component that is leaving, and the dispatch that
        // swaps the screen happens at the END of it (from the renderer's callback). `exitOutside`
        // no longer changes phase — it raises `exiting` — so the warehouse is still mounted while
        // the door opens and the player walks out. Checking `state.exiting` after the dispatch is
        // how the refusal is honoured: a gate that fails leaves the flag down and no cinematic
        // starts, rather than playing a walk-out for a player who was not at the door.
        this.run(() => this.engine.dispatch({ type: 'exitOutside' }));
        if (this.engine.engine.state.exiting) void this.walkOutSequence();
        break;
      case 'cot':
        // Sleep is PLAYED, not cut (T07 stub; mechanics still TBD in DESIGN §4.8). See
        // sleepSequence(): the sequence is what stops F-spam eating the week.
        void this.sleepSequence();
        break;
      case 'door': {
        // The leaf still swings HERE and nowhere else — the engine holds a mirror of the
        // result only so it survives a trip to the desk, and the renderer pushes it through
        // its own sink rather than this path writing state. What is *not* renderer-local is
        // the moment it swings: an open raises `doorOpened` below, so content can hang a
        // thing off a doorway without the engine ever having to know which wall it is on.
        const lock = this.renderer.doorLock(target.id);
        if (lock) {
          // A blocked keypress still answers. The prompt already shows the rung; the toast
          // is what makes pressing it feel like the door heard you.
          const room = target.label.toUpperCase();
          this.engine.engine.bus.emit({
            type: 'toast',
            // ⚠ One `$`, not two (T74). This one is NOT the double: it formats the figure inline
            // rather than through `money()`, so the sign has to be written here. It is called out
            // because the prompt above it had the same bug from the opposite direction, and the
            // two together are why the fix is "one formatter" rather than "count the dollars".
            message: `${room} IS LOCKED — LEVEL ${levelFor(lock.threshold)} · $${lock.missing.toLocaleString(
              'en-US',
              { minimumFractionDigits: 2, maximumFractionDigits: 2 },
            )} MORE IN SAVINGS.`,
          });
          break;
        }
        // Doors are shut until the player opens them (see applyRoomLocks), so an open is a
        // moment worth telling the engine about: rules hang tutorial modals and mechanic
        // unlocks off `doorOpened`. Only the OPEN direction raises — closing is not news.
        const hit = this.renderer.doorTarget();
        const wasOpen = hit ? this.renderer.doorOpen(hit.door.id) : false;
        const room = this.renderer.toggleDoor();
        if (hit && room && !wasOpen) {
          this.run(() =>
            this.engine.dispatch({
              type: 'doorOpened',
              door: this.renderer.doorKey(hit.door.id),
            }),
          );
          // A raised modal needs the mouse back: the lock would swallow the click that is
          // meant to close it. The gate stays down behind the card either way.
          if (this.engine.engine.state.modal) document.exitPointerLock();
        }
        break;
      }
      case 'holster':
        this.run(() => this.engine.dispatch({ type: 'collectHolster', id: target.id }));
        break;
      case 'gun':
        // NOTHING. A gun is picked up with E — the comment at the top of this switch has said
        // so for a while — so F has nothing to use it for, and the honest answer to a key with
        // nothing to do is silence. It used to fall through to `default`, which fired
        // `collectHolster` with the GUN's id, and the engine's "Holster not available" refusal
        // came back on the prompt band: a player standing at a rifle pressing USE was told the
        // game had no holster for them. That is the kind of message that sends someone looking
        // for a holster that was never part of it.
        break;
      default:
        // Unreachable while `NearbyTarget['kind']` is a closed union and every member has a
        // case above — but a NEW kind that lands here must NOT inherit an action. The old
        // `default` was `collectHolster`, so every future kind was silently a holster pickup,
        // and the engine answered with a refusal naming an object the player never touched.
        // A new kind should fail loudly in review, not quietly in play.
        break;
    }
  }

  /** one scrub tick at the bench; hold-E repeats are throttled in onKey */
  private scrub(id: string): void {
    this.lastScrub = performance.now();
    this.run(() => this.engine.dispatch({ type: 'cleanGun', id }));
  }

  // =============================================================== stations

  /**
   * Open the clean bench. The gun stays in the player's HANDS (the brief: "leave the gun in
   * their hands"), so this is a mode over the live warehouse view rather than a screen swap —
   * the carried viewmodel is already on its own render layer and keeps rendering.
   *
   * The floor is read from the engine, not passed in: which supplies the bench has is derived
   * from the ladder (`cleanTier`), and a mode that cached it could outlive a savings change.
   */
  private openClean(id: string): void {
    const gun = this.s().guns.find(g => g.id === id);
    if (!gun) return;
    const floor = this.engine.engine.cleanFloor;
    if (gun.rust <= floor) {
      this.engine.engine.bus.emit({
        type: 'toast',
        message: `Nothing left these supplies can reach — ${CLEAN_SUPPLY_NAMES[this.engine.engine.cleanTier - 1]}`,
      });
      return;
    }
    this.cleanFrom = gun.rust;
    this.scrubPx = 0;
    // Bone dry. The fluid is the player's to put on, so the bench opens with a resisted scrub and
    // a card that says so rather than with work already half done.
    this.cleanWet = 0;
    // T70: the player does not walk while they clean it, and T71: the gun does not float either —
    // it lies on the bench top where the photo station puts its subject, and the aim is snapped to
    // it ONCE here because look stays locked for the whole mode (the mouse is the polishing hand).
    this.renderer.moveLocked = true;
    this.renderer.setCleanSubject(id);
    this.renderer.aimAtCleanSubject();
    this.renderer.setCleanSupply(true, this.engine.engine.cleanTier);
    this.nearby.set(null);
    this.station.set({
      kind: 'clean',
      id,
      floor,
      supply: CLEAN_SUPPLY_NAMES[this.engine.engine.cleanTier - 1],
      rust: gun.rust,
      wet: 0,
      foul: { ...foulOf(gun) },
      region: this.renderer.cleanRegionAt(),
    });
    const tick = (nowMs: number): void => {
      if (this.station()?.kind !== 'clean') { this.cleanTickMs = 0; return; }
      const st = this.station() as { kind: 'clean'; id: string };
      const g = this.s().guns.find(x => x.id === st.id);
      if (!g) { this.closeStation(); return; }
      // REAL frame delta, not a fixed 1/60. A fixed step made the tilt rate frame-locked, so
      // the gun turned in slow motion on a slow machine: measured here, holding A took ~4 s to
      // reach 82% of full turn under swiftshader and 0.55 s at 60 fps. Everything else in the
      // warehouse is dt-scaled; a minigame that is not is a minigame that feels different on
      // every machine. Clamped so a stall or a tab switch cannot snap the gun to its limit.
      const dt = this.cleanTickMs > 0
        ? Math.min(0.1, Math.max(0, (nowMs - this.cleanTickMs) / 1000))
        : 1 / 60;
      this.cleanTickMs = nowMs;
      // TWO HANDS, TWO KEYS. F puts the fluid down and LMB polishes, so the mist runs off the same
      // real-delta clock as everything else here and only while F is held — a held key is a
      // continuous spray, a released one clears the air — while the wetness it buys drives how much
      // a pixel of polishing is worth. Both halves are dt-scaled for the same reason the tilt used
      // to be: a minigame that is not is a minigame that feels different on every machine.
      // …and it is called EVERY frame, held or not. Gating the call on the key froze the airborne
      // motes where they were: the mist has to finish falling after F comes up, not hang over the
      // bench until the next spray pushes it along.
      this.renderer.sprayStep(dt, this.sprayHeld);
      this.cleanWet = stepWet(this.cleanWet, this.sprayHeld, dt);
      // WHICH TOOL THE HAND IS SHOWING, on the frame clock rather than on the key events: `sprayHeld`
      // has a third writer (the reset on bench close), and a swap wired only to keydown/keyup would
      // strand the hand holding whichever tool was up when the mode ended.
      this.renderer.setCleanHand(this.sprayHeld);
      // ⚠ THE SCRUB RUNS HERE, ON THE FRAME CLOCK, not on mouse movement. Holding LMB with the
      // crosshair on the gun is the whole input, so it cannot live in a mousemove handler: a player
      // holding still on the muzzle would clean nothing. dt-scaled for the same reason everything
      // else here is — and it reads the crosshair's region EVERY frame, so turning the head to the
      // stock moves the work with it.
      this.scrubTick(dt, { id: st.id });
      // ⚠ REACHING THE FLOOR DOES NOT CLOSE THE BENCH. This used to call `finishClean()` the
      // instant the last bit of grime came off, so the card vanished mid-gesture and the player
      // was dropped back into the warehouse without ever reading what they had — and with the
      // scrub running fast, that was within a second of opening it. "Make the user confirm to
      // close the cleaning popover": the bar fills, the engine refuses further scrubbing in words,
      // and ENTER is the way out. The mode ends when the player says it ends.
      void g.rust;
      const wet = this.cleanWet;
      // ⚠ READ THE RAG'S POSITION EVERY FRAME, NOT ONCE AT OPEN (T77). The aim is live mouse travel
      // and the region is a function of it; a region captured at open would name the middle of the
      // gun for the rest of the session.
      const region = this.renderer.cleanRegionAt();
      this.station.update(v =>
        v && v.kind === 'clean'
          ? { ...v, rust: g.rust, wet, foul: { ...foulOf(g) }, region }
          : v,
      );
      this.cleanRaf = requestAnimationFrame(tick);
    };
    this.cleanRaf = requestAnimationFrame(tick);
  }

  private stationFloor(): number {
    const st = this.station();
    return st?.kind === 'clean' ? st.floor : 0;
  }

  // ⚠ `cleanTiltFromKeys` IS GONE (T70). A/D used to yaw the gun and W/S pitch it, which meant
  // the minigame was mostly re-aiming a fixture, and the off-face multiplier that hung off the
  // yaw had no subject left to measure. The gun floats and the mouse is the hand now; the spray
  // and the polish are both the mouse. The rig's TILT_* exports are still exported and tested —
  // they are pure functions — but nothing in the view calls them any more.

  /**
   * WASD is held, not tapped: the gun keeps turning while the key is down.
   *
   * ⚠ This used to carry two orphaned doc blocks — `onScrubMove`'s, and the off-face-multiplier note
   * that belonged to the aim it fed. Both described a `mousemove` listener that no longer exists:
   * the scrub is the crosshair hold now (`scrubTick`), so a comment promising "mouse travel buys
   * fouling ticks" above a keyup handler was a comment arguing for behaviour the code has not had.
   */
  private onKeyUp = (ev: KeyboardEvent): void => {
    this.held.delete(ev.code);
    // F is held too, at the bench: released, the spray stops. Nothing else in the warehouse holds
    // F, so this is the only keyup that clears anything but the walk set — and it has to run even
    // while `onKey` is returning early (a modal, the lock gate), or the bottle keeps misting.
    if (ev.code === 'KeyF') this.sprayHeld = false;
  };

  /**
   * The two hands of the bench, held independently.
   *
   * **LMB polishes, F dispenses.** They were one gesture — the button both sprayed and scrubbed —
   * which left the minigame with no order of operations and no reason to reach for the bottle.
   * Split, the fluid becomes a resource the player spends: soak it, work it in while the surface
   * is wet, and the rag goes back to smearing when it dries (`wetFactor`).
   */
  private polishHeld = false;
  private sprayHeld = false;
  /** 0..1, how wet the surface is. Owned by the rAF loop via `stepWet`; the card reads it back. */
  private cleanWet = 0;

  private onScrubDown = (): void => {
    if (this.station()?.kind !== 'clean') return;
    this.polishHeld = true;
  };

  private onScrubUp = (): void => {
    this.polishHeld = false;
  };

  /**
   * Scroll wheel steps FOCUS at the photo station (T69 Q5 — the keys were unspecified, and
   * WASD is dead there by design while the mouse is busy fighting sway, so the wheel is the
   * one input left that is already under the player's hand).
   *
   * `preventDefault` because a wheel that also scrolls the page moves the whole warehouse out
   * of frame mid-shot, which reads as the game breaking rather than as a knob.
   */
  /**
   * Scroll wheel steps FOCUS, scaled by the wheel's OWN delta rather than counted per event.
   *
   * ⚠ Counting events was the bug: a mouse delivers one event per notch and a trackpad delivers a
   * dozen per flick, so the same physical travel moved the ring half an octave further on a
   * trackpad — "the wheel is a bit too sensitive on a trackpad". Dividing by a NOTCH (120, the
   * unit every wheel spec reports a line in) makes the ring's travel proportional to the distance
   * the finger or wheel actually moved, which is the same on both devices, and it makes the ring
   * continuous instead of snapping in five-per-half-turn steps.
   *
   * The step is also smaller (0.03 of the log dial per notch, was 0.05): focus is graded in
   * OCTAVES now and three-quarters of an octave is the sharp band, so 0.05 was a quarter of the
   * whole tolerance in one click.
   */
  private onWheel = (ev: WheelEvent): void => {
    const st = this.station();
    if (st?.kind !== 'photo') return;
    ev.preventDefault();
    const notches = ev.deltaY / 120;
    if (notches === 0) return;
    this.nudgeRig('focus', notches, notches * FOCUS_WHEEL_PER_NOTCH);
  };

  /**
   * ⚠ THE SCRUB IS NOISY ON MOUSE MOVEMENT — it lives in the frame loop (`cleanTick`), and holding
   * LMB with the crosshair on the gun is the entire input.
   *
   * "let's just say the user is scrubbing if the crosshair is over the gun while they hold lmb."
   *
   * The old handler integrated mouse deltas into a private `cleanAim` and bought a tick per 600 px of
   * travel. That was a second pointer beside the crosshair: the same `mousemove` turned the camera in
   * `WarehouseRenderer.onMouseMove` AND moved the hand, so over 500 px the gun slid 271 px one way and
   * the rag 70 px the other — 201 px of separation — and a full rag sweep turned the camera 106°.
   * Travel is gone; `scrubPx` with it.
   */
  private scrubTick(dt: number, st: { id: string }): void {
    if (!this.polishHeld) return;
    // ⚠ THE REGION UNDER THE CROSSHAIR, and null buys NOTHING rather than falling back to the
    // middle. "Nowhere" defaulting to "the action" would clean a part the player is not pointing at,
    // which is the exact confusion this change exists to remove. Off the gun, the button does nothing
    // — which is also what makes aiming at the gun part of the minigame instead of decoration.
    const region = this.renderer.cleanRegionAt();
    if (region === null) return;
    // ⚠ DRY RESISTS, as a multiplier on the RATE rather than on travel. The engine's `cleanGun`
    // keeps its single owner and the penalty is simply fewer ticks bought per second.
    this.scrubPx += dt * SCRUB_TICKS_PER_SEC * wetFactor(this.cleanWet);
    const want = Math.floor(this.scrubPx);
    if (want <= 0) return;
    this.scrubPx -= want;
    for (let i = 0; i < want; i++) {
      // The engine's own tick, not a local subtraction: fouling has ONE owner and the bar,
      // the value readout and the refusal all read the engine's number.
      const before = this.s().guns.find(g => g.id === st.id)?.rust ?? 0;
      this.engine.dispatch({ type: 'cleanGun', id: st.id, region });
      const after = this.s().guns.find(g => g.id === st.id)?.rust ?? 0;
      if (before === after) { this.scrubPx = 0; break; } // refused — that region is at the floor
    }
  }

  private finishClean(): void {
    const st = this.station();
    if (st?.kind === 'clean') {
      const gun = this.s().guns.find(g => g.id === st.id);
      // ⚠ THE ACTUAL FOULING, NOT THE FLOOR. This printed `st.floor` — what the supplies COULD
      // reach — so a player who stopped at 72% was told they had reached 0%. With the auto-close
      // gone the bench is now left by choice, which makes stopping short the NORMAL case, and a
      // confirmation that overstates the work is worse than no confirmation.
      const pct = gun ? (gun.rust * 100).toFixed(0) : (st.floor * 100).toFixed(0);
      this.engine.engine.bus.emit({
        type: 'toast',
        message: `Cleaned with ${st.supply} — fouling down to ${pct}%`,
      });
    }
    this.closeStation();
  }

  /** Tear a station down. One exit for both, so neither can leave the tilt or a listener up. */
  private closeStation(): void {
    cancelAnimationFrame(this.cleanRaf);
    cancelAnimationFrame(this.photoRaf);
    this.renderer.clearCarriedTilt();
    // T70: the bench put the supplies in the player's hand and stopped their feet. Both have to
    // come back off here or the NEXT station opens with a spray bottle in frame and a player who
    // cannot walk — and `movementLocked` is a query the render loop reads, so nothing else would
    // have cleared it.
    this.renderer.setCleanSupply(false, 0);
    this.renderer.moveLocked = false;
    // …and the gun goes back to the player's hands. It left them when the bench opened (`BENCH_
    // SUBJECT`), and without this the next station's subject check would find nothing carried to
    // pose and the gun would stay lying on a bench in a room the player has walked out of.
    this.renderer.setCleanSubject(null);
    this.polishHeld = false;
    this.sprayHeld = false;
    this.cleanWet = 0;
    this.held.clear();
    this.shot.set(null);
    this.station.set(null);
    this.photoUp.set(false);
    this.renderer.setPhotoCamHeld(false);
    this.renderer.setPhotoSubject(null);
    this.renderer.setPhotoSim(false, 1, 0);
    // …and the shutter stops being asked for. Without this the LAST station's exposure would keep
    // smearing every frame the player walked around in, which reads as a broken lens.
    this.renderer.setPhotoExposure(0);
    // the tremor has been moving the player's REAL aim all session, so it is subtracted here —
    // a zero push would leave the last frame's offset standing in their heading
    this.renderer.releaseLookShake();
  }

  // ---- photo steadiness minigame ----

  /**
   * Open the photo station. The gun goes ON THE TABLE, and the player FRAMES it: WASD and C
   * still walk and crouch, because a shot you cannot compose is a shot you cannot take.
   *
   * ⚠ THIS SUPERSEDES A RECORDED DECISION. T69 had the player pinned at a fixed point — "a
   * camera on a tripod you can walk away from is not a camera" — and the code never actually
   * pinned them: the renderer reads WASD off its own key set, which no station gate reaches, so
   * walking already worked and only the comment said otherwise. What the brief was reaching for
   * is that the TIER-3 rig is immovable, and `photoRig(3).sway === 0` is where that lives.
   *
   * The ring starts mid-scale rather than on the subject, so a station that opened already-correct
   * would have nothing to adjust — but there is no per-gun ideal any more: focus is a function of
   * DISTANCE, and the distance the player is standing at is whatever they walked to.
   */
  private openPhoto(id: string): void {
    const gun = this.s().guns.find(g => g.id === id);
    if (!gun) return;
    const tier = this.engine.engine.photoTier;
    // The shutter opens on the speed THIS ROOM is exposed for, not on the top of the dial. It used
    // to open at 1/250, which in a dim room guaranteed a dark first shot and a "TOO DARK" scold
    // before the player had touched a control — the common case is the default.
    const shutter = defaultShutter(photoRig(tier).light);
    this.rig = { focus: PHOTO_FOCUS_DEFAULT, shutter };
    this.shot.set(null);
    // Seeded from the opening pose rather than left at the reset value: the mark is read the
    // instant the station opens, and one frame of OFF over a frame that is actually in focus
    // teaches the player to ignore the mark.
    this.focusBand.set(focusBand(focusError(PHOTO_FOCUS_DEFAULT, this.renderer.photoSubjectDistance)));
    this.photoStart = performance.now();
    this.nearby.set(null);
    this.station.set({ kind: 'photo', id, tier, focus: PHOTO_FOCUS_DEFAULT, shutter, sway: 0 });
    this.renderer.setPhotoExposure(SHUTTERS[shutter]);
    // ⚠ Set here, not incidentally. The signal used to be the sway dot's POSITION, and the only
    // writer of a non-null value was the dot's own per-frame write — so "the photo minigame is
    // up" was true only because a marker happened to be drawn. The dot is gone; the flag needs
    // an owner, and a gate that reads a signal nobody sets reads false forever, in silence.
    this.photoUp.set(true);
    // The camera comes off the shelf with the station, and the gun goes ON THE TABLE. The
    // viewfinder is a window onto that table: a window onto an empty table frames nothing, and
    // the gun staying in the hand would draw it at arm's length over the very frame being aimed.
    this.renderer.setPhotoCamHeld(true);
    this.renderer.setPhotoSubject(id);
    // …and look through it: the station opens ON the gun, not on whatever was in frame. The
    // shake is zeroed first so the anchor is the aim and not the aim plus a stale offset.
    this.renderer.setLookShake(0, 0);
    this.renderer.aimAtPhotoSubject();
    const tick = (): void => {
      const st = this.station();
      if (st?.kind !== 'photo') return;
      const t = (performance.now() - this.photoStart) / 1000;
      // a tripod takes the amplitude to zero rather than the sway being switched off somewhere
      // else, so there is ONE place tremor lives
      const tr = handTremor(t, photoRig(st.tier).sway);
      this.swayOffset = tr.mag;
      // THE VIEWFINDER SHOWS THE SETTINGS. A slow shutter is a brighter, smeared frame; an
      // unfocused lens is a soft one; both are drawn now instead of only being counted in the
      // grade, because a knob whose only output is a number after the fact teaches nothing.
      //
      // The exposure gain is DAMPED (half a stop of image per stop of error) on purpose: the
      // meter is exact and the frame still has to be lined up in. Full strength would make a
      // two-stop error a black screen or a white one — a real camera meters the exposure, it
      // does not blind the photographer.
      const stops = exposureStops(st.shutter, this.renderer.photoLightNow);
      const gain = Math.min(1.9, Math.max(0.45, Math.pow(2, stops * 0.5)));
      // THE SUBJECT'S DISTANCE, measured every frame. This is what makes focus a function of
      // distance rather than of a hidden constant: step in and the picture goes soft until the ring
      // follows you. It is read here rather than stored on open because the player can walk WHILE
      // the station is up — that is the ask framing was added for.
      const subjectM = this.renderer.photoSubjectDistance;
      // ONE measurement, two consumers: the lens blur and the focus mark. Computed once and handed
      // to both, because a mark that re-derived it — or a shader that guessed — is how a HUD ends
      // up reporting SHARP over a frame that is visibly soft.
      const mf = focusError(st.focus, subjectM);
      // The smear runs along the hand's own motion, so the direction is the tremor's velocity.
      this.renderer.setPhotoSim(true, gain, mf);
      const band = focusBand(mf);
      if (band !== this.focusBand()) this.focusBand.set(band);
      // FALSE MOUSE-LOOK: the tremor is written into the camera's own aim, so the view the player
      // is correcting is the view that is moving. It is never added to the renderer's yaw/pitch —
      // that would compound into their aim and outlive the station — and the mouse delta still
      // arrives untouched, so it fights the shake instead of being scaled against it.
      this.renderer.setLookShake(tr.yaw, tr.pitch);
      this.station.update(v => (v && v.kind === 'photo' ? { ...v, sway: this.swayOffset } : v));
      this.photoRaf = requestAnimationFrame(tick);
    };
    this.photoRaf = requestAnimationFrame(tick);
  }

  /** A control the station's tier has automated is not a control the player can turn. */
  private nudgeRig(which: 'focus' | 'shutter', dir: number, rawStep?: number): void {
    const st = this.station();
    if (st?.kind !== 'photo' || this.shot()) return;
    if (which === 'focus' && !photoRig(st.tier).manualFocus) {
      // An automated control answers the key with a word rather than silence. "Nothing happened"
      // at a knob the HUD is still drawing is indistinguishable from a dead input.
      this.engine.engine.bus.emit({
        type: 'toast',
        message: 'The tripod and auto-focus are holding this — just line it up',
      });
      return;
    }
    if (which === 'shutter') {
      // A SHUTTER is a list of speeds, not a continuous knob: one step is exactly one stop, so
      // the meter moves by a whole stop per press and the number on the card means something.
      const n = Math.min(SHUTTERS.length - 1,
        Math.max(0, Math.round(this.rig.shutter) + dir));
      if (n === this.rig.shutter) return; // at the end of the dial
      this.rig.shutter = n;
      // The renderer measures the smear, so it needs the EXPOSURE the dial is now on.
      this.renderer.setPhotoExposure(SHUTTERS[n]);
    } else {
      // `rawStep` when the caller has a real distance to convert (the wheel); a whole step for the
      // keys, which have no distance and should keep moving in notches.
      const step = rawStep ?? dir * FOCUS_WHEEL_PER_NOTCH;
      this.rig.focus = Math.min(1, Math.max(0, this.rig.focus + step));
    }
    this.station.update(v => (v && v.kind === 'photo'
      ? { ...v, focus: this.rig.focus, shutter: this.rig.shutter } : v));
  }

  /**
   * Take the shot and put it on the review screen.
   *
   * The engine still owns the grade: this computes it, dispatches it, and then READS the value
   * back rather than predicting it, so the number the player is shown is the number `gunValue`
   * will return. Predicting it here would be a second copy of the price formula, and the two
   * would drift the first time one of them changed.
   */
  private capturePhoto(): void {
    const st = this.station();
    if (st?.kind !== 'photo') return;
    const rig = photoRig(st.tier);
    // The gun being photographed, resolved BEFORE the grade: its filth is an input to it, and it is
    // no good looking the gun up after `photographGun` has already been handed a quality number
    // computed without the filth in it.
    const gun = this.s().guns.find(g => g.id === st.id);
    const grade = gradeShot(
      { focus: this.rig.focus, shutter: this.rig.shutter,
        // PIXELS THE PICTURE TRAVELLED while the shutter was open, measured off the camera by the
        // renderer — the same number the preview smeared by, so the score and the picture are one
        // opinion. It includes the player's own mouse, which is the point.
        travelPx: this.renderer.photoTravelPx,
        // MEASURED at the shutter, not at open: the player can walk while the station is up, and
        // the grade has to describe the frame that was actually taken.
        subjectM: this.renderer.photoSubjectDistance,
        // the tube's state at THIS shutter, published by the renderer that is drawing it
        liveLight: this.renderer.photoLightNow,
        // and HOW FILTHY the subject is, read at the shutter for the same reason as everything
        // else here. Absent means clean rather than dirty, so a station with no gun behind it
        // grades a clean frame instead of charging a filth it cannot see.
        fouling: gun?.rust ?? 0,
        // AND how the subject sits in the frame — coverage against this gun's own opening framing,
        // how much of it is off the edge, how far off centre. Measured at the shutter for the same
        // reason as everything else in this object: the player can walk while the station is up.
        framing: this.renderer.photoFraming() },
      rig,
    );
    const res = this.engine.dispatch({ type: 'photographGun', id: st.id, quality: grade.quality });
    if (!res.ok) {
      if (res.message) this.engine.engine.bus.emit({ type: 'toast', message: res.message });
      return;
    }
    // ⚠ Repainted HERE, not left to the engine's notify. The dispatch is what banks `gun.photo`, and
    // the carry bar reads that field — so between the shutter and the next state tick the bar is
    // showing the pre-photo value, which reads as "taking a photo did nothing". The notify does fire
    // eventually; it is not synchronous with this keypress, and a player watching the bar at the
    // shutter sees the stale one.
    this.drawDosHud();
    if (!gun) { this.closeStation(); return; }
    this.shot.set({
      quality: grade.quality,
      shotsLeft: gun.shotsLeft ?? null,
      attrs: photoAttrs(grade),
      // READ NOW, from the frame the player was looking at when the key went down. The renderer
      // keeps its drawing buffer for exactly this (`preserveDrawingBuffer`) — a key handler runs
      // between frames, so without it the read comes back blank and looks like a photo that never
      // captured, which is the failure this replaced.
      frame: this.renderer.grabFrame(),
    });
  }

  /**
   * RETAKE: back into the camera, with every control back where it started.
   *
   * This REPLACES the film budget as the thing that makes a shot cost something. There is no cap
   * any more (`PHOTO_SHEETS_ENABLED` is false) — the gate is the review: you see the print, the
   * number, and the bar toward the best case, and then you decide. Two steps, shoot and review.
   *
   * THE SETTINGS RESET, and that is the point of it. A retake that carried the last ring position
   * and the last shutter forward is a retake with the work already done, so the second shot is not
   * a decision — it is a confirmation. Resetting means the second sheet buys the player a real
   * choice they have to make again: where the ring is, how long the shutter stays open, in a room
   * whose tube has moved since. It is also the honest reading of "go back in the camera".
   *
   * `capturePhoto()` has ALREADY written `gun.photo` for the shot being abandoned, and the engine
   * keeps the BEST of them, so a retake can never leave the gun worse off than it found it.
   */
  private retakePhoto(): void {
    const st = this.station();
    if (st?.kind !== 'photo') return;
    // ⚠ THE SETTINGS CARRY FORWARD. This OVERRULES a recorded decision — "a retake that carries
    // the last settings forward is a confirmation, not a decision" — on a playtest ruling
    // (2026-12-24): *"let's not reset the camera settings on 'retake' i think that's more
    // frustrating than fun."*
    //
    // The part of the old ruling that still holds is the worry underneath it: a retake should not
    // be a free re-roll of nothing. That worry is about the SCORE, and the score was never reset
    // anyway — `gun.photo` is best-shot-wins, so a retake cannot lower what is banked. What the old
    // code reset was the RIG, and resetting the rig is the frustrating half: focus and shutter are
    // the two knobs the player just spent the shot learning about, and putting them back to their
    // defaults made every retake start from a worse setting than the one that was on screen.
    //
    // Carrying them forward is also what makes iteration legible: adjust one knob, retake, watch
    // the number move. Resetting tested whether the player could rediscover the setting.
    this.shot.set(null);
  }

  /** Leave the station. Committed or not, the shots already taken are taken — the engine has
   *  written `gun.photo` on every capture, so walking away cannot lose work that was paid for. */
  private leaveStation(): void {
    this.closeStation();
  }

  /**
   * OPEN THE LOG BOOK (T75). A station like the bench and the camera — a mode over the live room,
   * not a screen — because the alternative is a modal that covers the pedestal the player just
   * walked up to, and the one thing this beat needs on screen is the book.
   *
   * ⚠ The cursor opens on line 0 and is NOT snapped to the correct line. Snapping it would make the
   * delirium decoys unreachable at the moment they matter most: the first press.
   */
  private openLogbook(id: string): void {
    const gun = this.s().guns.find(g => g.id === id);
    if (!gun) return;
    this.nearby.set(null);
    this.station.set({ kind: 'log', id, cursor: 0, page: this.logPage() });
  }

  /**
   * Which generation of the page is showing. Read off the engine's counter rather than tracked
   * locally: the counter is the only thing that decides when the lines re-roll, and a local copy
   * would be a second opinion that can disagree with the one that matters.
   *
   * ⚠ `logbook.page`, NOT `logbook.jitterMs`. The latter is a sawtooth that resets to 0 on every
   * re-roll, so a page derived from it repeats the same arrangements forever and never advances.
   */
  private logPage(): number {
    return this.engine.engine.state.logbook?.page ?? 0;
  }

  // UX decision (DESIGN §4.2): E = pick up / put down (one toggle button),
  // F = interact (stations + targets). Key letters are prototype tuning.
  protected promptKey(kind: string): 'E' | 'F' {
    return kind === 'gun' || kind === 'package' ? 'E' : 'F';
  }

  /** True when E (put down) consigns right now: a gun in hand and the sale floor
   *  underfoot — nearby()'s `stage` kind is exactly that, and it is identity-based,
   *  so the prompt stays true between repaints. A facing-based rule (drop spot on
   *  the patch) would go stale: the HUD repaints on state/nearby changes, and
   *  turning around fires neither, so the prompt would promise E what E no longer
   *  does (ARCHITECTURE §4.3's staleness rule). In the sale floor, put-down IS
   *  consigning; everywhere else E stays put-down. */
  protected dropConsigns(): boolean {
    return !!this.carrying() && this.nearby()?.kind === 'stage';
  }

  /**
   * Attach or detach the coords painter. The renderer owns the painting (see
   * WarehouseRenderer.debugEl) so the numbers are per-frame and current with the
   * escalation colours; the component only owns whether a node is attached.
   */
  private syncCoords(): void {
    if (!this.renderer) return;
    const on = this.coords();
    this.renderer.debugEl = on ? (this.dbgCoords?.nativeElement ?? null) : null;
    this.renderer.debugRoom = this.room();
  }

  private onKey = (e: KeyboardEvent): void => {
    const enter = (e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat;
    // G — debug coords overlay. Registered before the lock gate on purpose: a screenshot
    // taken to report a rendering bug has to be toggleable from the paused/gated state too.
    if (e.code === 'KeyG' && !e.repeat && !this.photoUp()) {
      this.coords.update((v) => !v);
      this.syncCoords();
      return;
    }
    // A rules-raised modal is first in line: it can arrive while the game is running, so it
    // outranks both the gate and the warehouse's own keys.
    //
    // ENTER and ESCAPE are the two ways down and nothing else is — every other key is eaten
    // by the `return`, which is the rule the desk and the modern view follow too. A card
    // that a stray W or E retired would be a card the player could not read, and in here
    // the stray keys are the ones that move you.
    if (this.s().modal) {
      if (enter || e.key === 'Escape') this.dismissModal();
      return;
    }
    // While the lock is dropped the gate owns the keyboard, and its prompt promises ENTER —
    // so ENTER has to answer it (T24: never advertise a key the engine will refuse).
    // Same path as the click, which is what keeps the two from drifting apart.
    if (!this.locked()) {
      if (enter) this.onCanvasClick();
      return;
    }
    // A STATION owns the keyboard while it is up (tickets/T69). It goes before the posture
    // check and before the walk handler on purpose: a bench that re-binds WASD to rotation
    // while the movement handler is also reading W would turn the gun AND walk the player into
    // the bench. One owner per key, the same rule the E/F split follows.
    const st = this.station();
    if (st) {
      // ⚠ THERE IS NO ESC BRANCH HERE, and that is not an oversight. The station holds the pointer
      // lock, and the Escape that releases a lock is consumed by the browser — the page never sees
      // it. What the player got instead was the lock dropping, `gatePaused()` drawing over the
      // review, and the retake silently not happening. ESC belongs to the browser and to the pause
      // gate in here; the station's way out is walking away, and the review's retake is SPACE.
      if (st.kind === 'clean') {
        if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
          this.held.add(e.code);
        }
        // F IS THE BOTTLE, and it is a HOLD: keydown starts the mist, keyup stops it (`onKeyUp`).
        // No `!e.repeat` guard, because the repeat is the player still holding it down — and it is
        // not an exit either, which is what F means everywhere else in the warehouse. One key, one
        // meaning, at two depths: F opens the bench, and inside it F is the fluid.
        if (e.code === 'KeyF') this.sprayHeld = true;
        // ⚠ ENTER CONFIRMS THE WORK, it does not merely leave. `finishClean` says what was used
        // and what the fouling came down to; without it the player was dropped back into the
        // warehouse with no answer, and `finishClean` became dead code the moment the auto-close
        // went. One key, one meaning — confirm — and the confirmation is words.
        if (enter) { this.finishClean(); return; }
        return;
      }
      // ⚠ THE LOG BOOK (T75). W/S walk the cursor; ENTER signs the gun against the line it is on.
      // Both arrows are bound as well, because W/S is the walk key everywhere else in this view and
      // a player who has just walked up to a pedestal will reach for the key they came in on.
      //
      // ⚠ The page RE-ROLLS while this is open and the cursor does not follow it. That is not a bug
      // to fix: the cursor is a line NUMBER, and the book reorders its lines. Clamping the cursor
      // back onto the correct line would quietly remove the decoys at the one moment they matter.
      if (st.kind === 'log') {
        const gun = this.s().guns.find(g => g.id === st.id);
        const n = gun ? this.engine.engine.logOptions(gun).length : 1;
        if (e.code === 'KeyW' || e.code === 'ArrowUp') {
          st.cursor = (st.cursor - 1 + n) % n;
          this.station.set({ ...st });
          return;
        }
        if (e.code === 'KeyS' || e.code === 'ArrowDown') {
          st.cursor = (st.cursor + 1) % n;
          this.station.set({ ...st });
          return;
        }
        // ENTER SIGNS. ⚠ It dispatches with the cursor's line NUMBER and lets the ENGINE decide
        // whether that line is still the right one — see `logGun`. Re-checking it here against
        // `opts` would compare against a list drawn a frame ago and would make the jitter decorative.
        if (enter) {
          const id = st.id;
          const entry = st.cursor;
          this.leaveStation();
          this.run(() => this.engine.dispatch({ type: 'logGun', id, entry }));
          return;
        }
        return;
      }
      // photo: wheel for focus, brackets for shutter speed, SPACE to shoot, ESC to leave.
      // The key row is drawn from the same set — see photoCard(). MINUS/EQUAL are gone with the
      // exposure knob they drove, and a key row that still offered them would be advertising a
      // control that no longer exists.
      // SPACE IS THE SHUTTER and ENTER IS ACCEPT, one per face, and ESC is the RETAKE (above).
      // ENTER used to be dead here: the review guard returned before the key was ever read, so the
      // card advertised "ENTER ACCEPT" on a face where pressing it did nothing.
      // SPACE is the shutter on the rig face and the RETAKE on the review — the same key means
      // "take another photograph" at both depths, which is also why it cannot be ESC (above).
      if (e.code === 'Space' && !e.repeat) {
        if (this.shot()) this.retakePhoto();
        else this.capturePhoto();
        return;
      }
      // ENTER CONFIRMS THE FACE at both depths: keep the photograph when there is one, stand away
      // from the camera when there is not. One key, one meaning, two faces.
      if (enter) { this.leaveStation(); return; }
      if (e.code === 'BracketLeft') { this.nudgeRig('shutter', -1); return; }
      if (e.code === 'BracketRight') { this.nudgeRig('shutter', 1); return; }
      return;
    }
    // A posture change owns the keyboard while it plays. `sleepAtCot` moves the clock a whole
    // business day, so a key that lands mid-sink is a key that skips a night nobody watched.
    if (this.renderer.busy) return;
    // The old `if (this.photo())` capture branch is gone: the station block above returns
    // first, so this could never be reached while the photo station was up, and a branch that
    // cannot run is a branch nobody re-reads when the keys change.
    // E — pick up / put down toggle; drops land in front of the player,
    // never inside the physics capsule
    if (e.code === 'KeyE' && !e.repeat) {
      const [dx, dz] = this.renderer.dropSpot();
      const held = this.carrying();
      if (held && this.dropConsigns()) {
        // Putting a gun down in the sale floor consigns it (clarity pass): a gun
        // lying on the sale floor that silently never sold was a trap. F-stage
        // stays the explicit key; the prompt shows both while the rule is live.
        this.run(() => this.engine.dispatch({ type: 'stageGun', id: held.id }));
      } else if (held) {
        this.run(() => this.engine.dispatch({ type: 'dropGun', x: dx, z: dz }));
      } else if (this.carryingPkg()) {
        this.run(() => this.engine.dispatch({ type: 'dropPackage', x: dx, z: dz }));
      } else {
        const t = this.nearby();
        if (t?.kind === 'gun')
          this.run(() => this.engine.dispatch({ type: 'pickupGun', id: t.id }));
        else if (t?.kind === 'package')
          this.run(() => this.engine.dispatch({ type: 'pickupPackage', id: t.id }));
      }
      return;
    }
    // F — interact (stations, targets, door, cot…)
    //
    // The bench's hold-F-scrub special case is GONE (tickets/T69). It used to intercept F for
    // `bench` targets and call `scrub()` directly, which meant F at the bench scrubbed one tick
    // and NEVER opened the minigame — the branch sat below the station check, so it silently
    // won against the new path. F is one verb now: it opens the bench, and the bench owns F
    // from there. `scrub()` survives only as the tick the bench itself calls.
    if (e.code === 'KeyF' && !e.repeat) this.interact();
  };
}

/**
 * Card metrics shared by every card here. The desk's modals are 46–62 columns; the
 * warehouse overlay is not on an 80-column grid, so these are chosen for the copy and
 * the panel shrink-wraps whatever it draws.
 */
/** How long the arrival lock request gets before the game admits it failed and puts up the
 *  start card. `pointerlockchange` is asynchronous, so this is not a race — it is only long
 *  enough that a granted lock never flashes a card first. */
const LOCK_GRACE_MS = 500;

/**
 * Status-bar field separator. TIGHT, no padding: ` │ ` is three columns and there are four
 * of them on the top bar, so the padded form alone cost twelve — more than the compass
 * costs. Across ~88 available columns that is the difference between one row and two.
 */
const SEP = '│';
const CHAR_PROBE_COLS = 20;
/**
 * Column count assumed on the very first frame, before the character probe has been
 * measured. A guess by necessity; every later frame replaces it with the real capacity.
 */
const TOPBAR_MIN_COLS = 80;

/** Every card is drawn the same way: grey field, black ink, title cut into the border. */
function card(W: number, H: number, title: string, prompt: string): { t: Term; body: number } {
  const t = new Term(W, H);
  t.fill(0, 0, W, H, ' ', GATE_INK);
  t.box(0, 0, W, H, GATE_EDGE, title);
  t.strFit(2, H - 2, prompt, W - 4, GATE_PROMPT);
  // first body row, so callers do not have to know the border eats row 0
  return { t, body: 1 };
}

/** The warehouse briefing. Raised by content on the first door open, not by the gate —
 *  see `warehouse-intro-on-first-door` in rules.json.
 *
 *  Steps 2 and 3 are **redacted, not omitted**. The player has not unlocked the clean room or
 *  the photo station, and T24 forbids advertising a key the engine would refuse — but a
 *  briefing that quietly left two steps out would be a lie about the job, one the player
 *  discovers later as "there was more?". Black bars say *there is more here and you have not
 *  earned it yet*, which is the same promise the locked desk slots make. When those rooms do
 *  open, this is the copy to rewrite: the bars stand in for real instructions.
 */
// CP437 full block — the same code page as the box-drawing set the borders use. It lives
// HERE, not in modals.json: the catalog says a line is blacked out and how wide, and this is
// what that looks like. A prose edit must not be able to change the ink.
const REDACT = '█';
const REDACT_INK = { fg: C.black, bg: C.grey };

/**
 * The glyphs a line scrambles through on its way out of redaction (T74).
 *
 * ⚠ DETERMINISTIC, chosen by position rather than at random. A random scramble re-rolls every
 * frame, so the same frame of the animation looks different every time and nothing can assert on
 * it — and a card is drawn from a template binding, which means a re-roll would also fight
 * change detection. Indexing a fixed set by column gives a scramble that is noisy to look at and
 * identical to test.
 *
 * Block-weighted rather than letter-weighted on purpose: the eye reads the transition as "the bar
 * is breaking up", not as "someone is typing", and a bar breaking up is what the black bars have
 * been promising all along.
 */
const UNREDACT_GLYPHS = '░▒▓█#%@*';
/** Steps in one un-redaction. ~14 at 60 ms is about 0.8 s — long enough to read as an effect. */
const UNREDACT_STEPS = 14;
const UNREDACT_STEP_MS = 60;

/**
 * One column of a line still breaking up: a glyph from the scramble set, or the real character
 * once `step` has passed it.
 *
 * ⚠ THE RESOLUTION RUNS LEFT TO RIGHT AND THE BAR SHRINKS WITH IT. Resolving characters in place
 * while the bar stays 24 wide would leave the line the same width the whole way through, which
 * reads as a flicker rather than a reveal; the bar giving ground as the letters arrive is the
 * thing the eye reads as "un-redacting".
 */
function unredactCell(text: string, i: number, step: number): string {
  const settled = Math.floor((step / UNREDACT_STEPS) * text.length);
  if (i < settled) return text[i];
  return UNREDACT_GLYPHS[(i * 7 + step * 3) % UNREDACT_GLYPHS.length];
}

/**
 * Draw one card from the catalog. Steps 2 and 3 of the briefing are **redacted, not
 * omitted**: the player has not unlocked the clean room or the photo station, and T24 forbids
 * advertising a key the engine would refuse — but a briefing that quietly left two steps out
 * would be a lie about the job, one the player discovers later as "there was more?". Black
 * bars say *there is more here and you have not earned it yet*, which is the same promise the
 * locked desk slots make. When those rooms open, the copy to rewrite is in modals.json.
 */
function modalCardHtml(
  def: ModalDef,
  room?: string,
  step = UNREDACT_STEPS,
  logbookFound = false,
): string {
  const W = 58;
  // title + body + prompt + bottom border
  const H = def.lines.length + 3;
  const { t, body: y } = card(W, H, def.title, def.prompt);
  // ⚠ A RUNNING ROW, NOT THE LINE INDEX (T76). A `hidden` line prints nothing, so the rows below it
  // have to close up over the gap — indexing by `i` would leave a blank row in the middle of the
  // step list, which reads as a printing fault rather than as a step you have not earned.
  let row = 0;
  let stepNo = 0;
  // ⚠ THE STEP NUMBER IS REWRITTEN, NOT TRUSTED (T76). A step carries its number in its indent
  // (a gated line) or at the head of its text (a plain one), and a hidden line sitting at "2." must
  // not leave the list reading 1, 3, 4, 5. Renumbering over the lines that actually print costs
  // nothing on a complete card — every number is already right, so it is a no-op — and it is the
  // only way the numbering survives a line being dropped without a second source of truth.
  // ⚠ It matches ANY line opening `  <digits>. `, so prose that happens to start that way would be
  // counted. No card in the catalog does; the pattern is deliberately narrow to the step form.
  const renumber = (s: string): string =>
    s.replace(/^(\s*)\d+(\.\s*)/, (_m, a: string, c: string) => {
      stepNo += 1;
      return `${a}${stepNo}${c}`;
    });
  def.lines.forEach((line) => {
    const rev0 = line.redacted ? line.reveal : undefined;
    const shown0 =
      rev0 !== undefined &&
      ('room' in rev0 ? rev0.room === room : Boolean(logbookFound));
    // One level beyond redacted: print NOTHING at all until the reveal fires.
    if (line.hidden && !shown0) return;
    // ⚠ A redacted line un-redacts ONLY for the room that opened it (T74). Every other bar on the
    // card stays black: the card is a list of four steps and three of them are still locked, so a
    // card that revealed all of them at once would advertise work the engine would refuse — the
    // exact thing T24's redaction exists to avoid.
    // ⚠ TWO KINDS OF REVEAL, and the discriminator is which key the line carries (T75). A `room`
    // bar comes off when that doorway was opened; a `found` bar comes off when the thing it hides
    // has been uncovered. Both were written as `line.reveal.room === room`, which for a `found`
    // line compares undefined against a doorway key and is ALWAYS false — the log-book step would
    // have stayed a black bar forever and read as an unfinished feature rather than a bug.
    const rev = line.redacted ? line.reveal : undefined;
    const revealing = rev !== undefined && shown0;
    if (line.redacted && !revealing) {
      t.strFit(2, y + row, renumber(line.indent ?? '') + REDACT.repeat(line.blocks ?? 0), W - 4, REDACT_INK);
    } else if (revealing) {
      const text = rev!.text;
      // ⚠ A HIDDEN LINE HAS NO BAR TO TAKE OFF, SO IT MUST NOT ANIMATE ONE (T76). It prints because
      // the player already found the thing it is about; scrambling it out of redaction would imply
      // there was ever a redaction on screen for them to watch come off.
      const body =
        line.hidden || step >= UNREDACT_STEPS
          ? text
          : Array.from({ length: text.length }, (_, k) => unredactCell(text, k, step)).join('');
      t.strFit(2, y + row, renumber(line.indent ?? '') + body, W - 4, GATE_INK);
    } else {
      t.strFit(2, y + row, renumber(line.text ?? ''), W - 4, GATE_INK);
    }
    row += 1;
  });
  // No key list. The HUD's own bottom bar carries the keys, and the grid sits above this
  // overlay — a second copy here would be the one that goes stale.
  return t.toHTML();
}

/** Arriving is not the same fact as having stopped: the lock has never been granted. */
function gateStart(): string {
  const W = 34;
  const H = 6;
  const { t, body: y } = card(W, H, ' SYSTEM ', 'ENTER  START');
  t.strCenter(2, y + 1, '[ READY ]', W - 4, GATE_INK);
  return t.toHTML();
}

/** The lock dropped, so the machine stopped. Nothing to teach.
 *
 * The SAME card the shell draws on focus loss — `pauseCard` in dos/system-card.ts — so the two
 * cannot drift into being different windows for the same fact. ENTER here because the lock is
 * what dropped and ENTER re-grabs it. */
function gatePaused(): string {
  return pauseCard('ENTER  RESUME');
}

/** A rules typo must not be able to soft-lock the player, so an unknown id still gets a
 *  card — with the id on it, because that is the bug report. */
function gateUnknown(id: string): string {
  const W = 34;
  const H = 6;
  const { t, body: y } = card(W, H, ` ${id} `, 'ENTER  CONTINUE');
  t.strCenter(2, y + 1, '[ NO CARD ]', W - 4, GATE_INK);
  return t.toHTML();
}

/**
 * Modal id → card. The engine raises an id; this is the only place that knows what it is.
 *
 * ⚠ Takes the room and the un-redaction step because the warehouse briefing has bars that come
 * off (T74). Both are optional and default to "nothing is revealing", so every other card in the
 * catalog draws exactly as it did before.
 */
// No table here any more. The ids live in modals.json and a rule names one by key, so the
// only thing this used to map is now the catalog itself — a second copy of the id list is
// the copy that goes stale.
function modalById(
  id: string,
  room?: string,
  step = UNREDACT_STEPS,
  logbookFound = false,
): string | undefined {
  const def = modalDef(id);
  return def ? modalCardHtml(def, room, step, logbookFound) : undefined;
}
