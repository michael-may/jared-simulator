# Jared Simulator — agent context

## Project in one paragraph

Satirical life-sim: the player juggles two jobs in real time — Day Trader (2D/HTML UI) and Gun Broker (3D FPS warehouse). Angular shell + framework-agnostic engine core + Three.js renderer. Design lives in `DESIGN.md`, technical decisions in `ARCHITECTURE.md`.

**Repo layout:** durable specs (`DESIGN.md`, `ARCHITECTURE.md`, `STYLE.md`) and `references/` at the root; **everything runnable lives in `prototype/`** (Angular app — `prototype/src/engine/`, `prototype/src/app/`, `prototype/src/render/`; `package.json`, `angular.json` are there too). Spec `src/…` path references describe the future proper build, not the prototype's current tree.

## ⚠️ Current phase: PROTOTYPE — code is disposable

- The prototype exists to **surface design truths through play**, not to be polished. **Hacks are fine.** Don't refactor for elegance, don't invest in test coverage of prototype code, don't obsess over code quality.
- **The durable artifacts are the specs.** Whenever we make a change and discover something (a mechanic that works, a bug that reveals a design flaw, a tuning number that feels right), **back the discovery up in `DESIGN.md` or `ARCHITECTURE.md`** — that knowledge must survive even if the prototype code is thrown away for the proper build.
- **`references/` is the semi-durable middle layer.** Verified code/style snippets worth keeping if the prototype gets wiped live there (see `references/README.md` for rules: only verified-working code, header comments with origin/deps/gotchas). Specs record decisions; references record implementations.
- **The spec docs may be split as they grow.** If DESIGN.md or ARCHITECTURE.md gets long, breaking it into a `docs/` folder (or per-subsystem files, e.g. `docs/trading.md`, `docs/gun-broker.md`) is fine — keep a top-level index so future sessions can find things. Content matters more than file topology.
- Before the proper build starts: don't carry technical debt forward; re-implement cleanly from the specs. The prototype's job is done once the specs are honest.
- When a prototype behavior contradicts the spec, one of them is wrong — figure out which, don't silently diverge.

## Workflow norms

- Make design decisions **explicitly** and document them; don't invent mechanics unprompted — if something isn't designed yet, flag it as TBD (see "Open design questions" in DESIGN.md) rather than guessing.
- **Settle before speccing.** While iterating on UI/design experiments, reach a firm decision (with the user) _before_ writing it into DESIGN.md — don't spec the journey of trial-and-error, only the landed conclusion. Half-remembered intermediate states in the spec are worse than no entry.
- Tuning numbers are prototype-only until the design pass says otherwise; note them as such.
- Decisions Log table in DESIGN.md is the running record — add a row when we confirm something.

## Gotchas (cost us real debugging time)

- **Engine state is mutated in place.** Angular components must read via a method that touches `engine.version()` (e.g., `protected s(): GameState`), never a `computed()` returning the state object — same reference = no change detection. Documented in ARCHITECTURE.md §4.5.
- Angular is **zoneless**; templates use `@if`/`@for`/`@switch` control flow, not `*ngIf`/`*ngFor`.
- Chart time axis is **wall clock**, not game `elapsedMs` (lightweight-charts requires ascending unique times).
- `void =>` arrow bodies can't return values; index-signature window props need bracket access (`w['__engine']`). Comparing `?.` numbers trips TS18048 — use `!== undefined &&` instead.
- **pi MCP tools only register in fresh sessions.** A server added or reconfigured mid-session (including `exposure` changes; note the default is `codemode`, set `"direct"` for first-class tools) does NOT appear in a running session even after `/reload` — verified: the running session never spawns the `uvx` child process. Restart the pi session. For Blender work in the meantime, fall back to the raw socket on `127.0.0.1:9876` (`{"type":"execute_code","params":{"code":…}}`, `get_viewport_screenshot`) — see ARCHITECTURE.md §5.1.
- **`edit` tool is all-or-nothing** — one bad `oldText` aborts the whole batch; overlapping/duplicate matches are rejected. Verify exact text with `grep` or `od -c` first (macOS has no `cat -A`).
- **Targeted tests before end-to-end.** Warehouse smoke suites are slow because movement is `dt`-scaled under swiftshader (a walk needs 7–16 s). For geometry/state changes, add a device fixture and read it — don't append assertions to a walking suite. `smoke-doors.mjs` is the template; the rule and two assertion traps that made a broken build pass green are in ARCHITECTURE.md §4.4.
- **Playwright contexts are ephemeral** — localStorage does NOT persist across `chromium.launch()`; pass `--use-gl=swiftshader`; `await` `isVisible()`/`boundingBox()` inside report objects.
- **Safari mutes the `localhost` hostname but not `127.0.0.1`** — a long "title music silent in Safari" chase turned out to be Safari silencing the `http://localhost` origin specifically (a per-site thing), while the exact same audio code was audible from `file://` and from `http://127.0.0.1`. When testing local audio in Safari, load **`http://127.0.0.1:<port>/`**, not `localhost`. Also: the tab's speaker indicator is NOT evidence of audibility — a silent keep-alive loop holds it lit.
- **`tick()` is gated on `deskLive`, so a suite that never lists an asset measures a frozen clock.** `deskLive` needs a listed asset or an open position, and buying one needs the seed money, so a warehouse/pipeline suite has to walk the onboarding first (`pumpMail` → both letters → `claimSeed` → `listAsset` → `buy`). `smoke-t03` sat red for a while on exactly this: settlement and fouling never moved, and it read like three product bugs.
- **The modern view is not the default — load `?modern=1`.** DOS is the baseline presentation, so `/` has no topbar at all: no Leave-desk button, no Save/Menu, no debug panel toggle. A suite that greps for a topbar control on the bare URL is measuring a view it did not load (`smoke-t02`).
- **Ask a door's state before toggling it.** `toggleDoor()` is a toggle: a suite that calls it blind SHUT the office door (the layout leaves it open) and then walked into it, which read as three broken walks. `window.__warehouse.doorTarget()` is public for exactly this — `{door, label}`, pair it with `doorOpen(id)` / `doorLock(id)`. Locked rooms need savings past the rung or the walk is refused at the door.
- **A doorway pose can be hijacked by loose clutter, at random.** `nearby()` ranks a package, then guns, then trash **above** a door, and crates spawn at random inside the delivery zone — which the Storage doorway sits on. `smoke-t14` was red on ~⅓ of runs with `[E] PICK UP CRATE` at a locked door. Opening the crates makes it worse (their guns and trash outrank the door too), and writing `pkg.x/z` does nothing: an unopened crate is a physics body and `nearby()` reads `physPos`. Pick the pose by distance instead — `GameEngine.deliveryZone` × `WarehouseRenderer.interactRange` — and assert `nearby()?.kind`.
- **A negative control is mandatory for any test whose job is to say "nothing is wrong."** The cable burial probe reported "no vertex buried" for a full pass while the cable ran 5 cm *inside* the tower, and stayed green when I deliberately routed it through the tower's side. Cause: a `DOMMatrixReadOnly` built from three's **column-major** `elements` in the wrong order → singular → `.inverse()` all NaN → every `Math.abs(NaN - c) < tol` false → the assertion was a tautology. **A NaN comparison is never true.** Invert a rigid transform by hand (`p_local = Rᵀ(p_world − t)`), never by DOMMatrix. Corollaries that cost as much: a burial test over a **hand-picked obstacle list** grades only the obstacles you remembered (now it traverses the whole group — 22 solids, not desktop + 2 legs); **landing needs thin parts but burial does not** (a 0.012 m floor plate is below the burial threshold, so a correct endpoint read as floating 0.31 m); and `userData.path` is **already local** — transforming it again put every endpoint 10.9 m from anything. Finally: **a centre is not a face** — a comment called the CRT taper's `position.z` its "rear face", so the cable stopped 5 cm inside it.
- **Audio probes measure what the sampler catches, not what happened.** A transient needs the sampler *running when it fires*: sleeping 1600 ms after a toggle and then sampling measures the silence after the sound and reports 0, while sampling the bed instead reports a plausible non-zero "peak" that is the music. Start the sampling loop, trigger inside it, await it. Two rules that fall out of the same probe: **read state, never assume it** — a toggled door alternates, so assuming its direction silently relabels every measurement (the opening swoosh got reported as the close thud); and **never assign a bus a guessed level**, save the real gains and write them back, because forcing all three music buses to 1.0 to measure "the bed" inflated it 2× and failed three checks on a working build. Also: `undefined < 0.99` is **false**, so a comparison against a misspelled field fails while its own printed values look like they satisfy it.
- **A comment claiming a test is "broken at baseline" is a hypothesis, not a fact.** `smoke-t01` carried that note about its doorway walk for a whole arc; the walk worked the moment the fixture stopped closing the door itself. Re-test the claim before inheriting it.
- **The DOS view used to render no toasts at all**, so every engine message (`app.html` gated `.toast` on `!dosView()`) was dropped in the view players actually use. Read as a missing feature — "I just lose my position and get no explanation" — when the margin call and forced-liquidation notices had been firing correctly the whole time. The engine's toast bus and the shell's renderer are two halves; check both before believing a warning is missing. **When adding a view, grep the shell for `dosView()` gates** — each one is a channel the new view may or may not get.
- **The terminal is opaque, so an overlay placed before it in the DOM is invisible.** `.toast-dos` has to come *after* the `@switch` inside `<main>`, or the screen paints over it with no error. Measured `getBoundingClientRect()` to confirm it is on-screen; a screenshot is the only thing that proves it is visible.
- **An exit animation must be played by the component that is leaving, before it dispatches.** A shell `effect()` on the phase crossing runs *after* Angular unmounts the old screen, so it animates the arriving one — and a collapse-to-zero-scale with `forwards` would leave the warehouse invisible. `TradingDosComponent.clockIn()` adds `crt-collapse` to its own host and dispatches ~620 ms later. The bright scanline is a sibling overlay (`crt-flash`) because `scaleY` flattens children and compressing dark text makes it fainter, not brighter.
- **Jumping the in-game clock fires the whole missed bill schedule at once** — `elapsedMs += N hours` makes every overdue bill fire back-to-back with compounding escalation (six figures of bills in <1 s, then a legit game-over mid-test). In time-jump tests, push calendar events out first: `for (const e of state.scheduled) e.nextFireMs += 1e13`. Also: Monday→Saturday is 122 h, not 98.
- **⚠ A comment-bounded text replacement can silently delete code you meant to keep** — seen **twice**. In T54 phase 2 the replacement text was a comment and `this.buildWalls();` never made it in: the method was defined and never called, `ng build` was silent, and the warehouse built 4 colliders instead of 35. When a replacement turns code into a comment, re-read the resulting block.
- **A total object/mesh count is NOT a regression signal in a scene with random seeding.** Two runs of the same warehouse build gave 636 and 652 meshes (starting stock is seeded at random). Fingerprint the STRUCTURAL fields instead — colliders, slabs by material identity, and the renderer's own `doors` / `doorSigns()` records — and compare those (`/tmp/wallsfp.mjs`).
- **Doors are not named objects.** The leaf hinge Groups carry no `.name`, so a probe hunting `door:*` finds zero and looks identical before and after a change. Read `renderer.doors` and `renderer.doorSigns()`.
- **`matrixWorld.elements` is column-major: e[12], e[13], e[14] are x, y, z.** Reading `e[13]` as z silently grades Y against a z window and reports a correct scene as wrong.

## Verification workflow

- All commands run from `prototype/`.
- **The `smoke-*.mjs` suite set is DISABLED until the user explicitly says to run it**
  (user directive, 2026-12-16: "treat this like a production app and it's still in early
  prototype phase" — the suites cost minutes per pass and the app is still moving). Targeted
  tests only: headless `test-rules.ts` sections, and throwaway single-behavior Playwright
  probes in `/tmp/` for browser-facing changes. Do not re-enable or run the full set on your
  own initiative, and do not let "the suite was green last time" stand in for a targeted probe.
  (Former norm, superseded: run the whole set once when a request lands, before the commit.)
- Targeted > end-to-end, always: a headless engine probe or a single Playwright assertion
  beats a suite.
- ⚠ **swiftshader silently blanks procedural canvas textures, so it cannot measure colour.**
  Under `--use-angle=swiftshader`, the first ~10 canvases created in `buildMap()` come back
  as never-drawn (`getImageData` → `rgba(0,0,0,0)`, alpha 0): **5 of 7 room floors and the
  wall sheetrock**. The later ones (Cleaning/Outgoing floors, ceiling, signs) are fine, so the
  split runs through the middle of one synchronous build and looks like an art bug, not a
  harness bug. Verified matrix — swiftshader blanks headless AND headed, metal draws every
  canvas but renders **zero pixels** (black frame), so **no local setup produces correct
  textures and correct pixels together**. Anything that needs real rendered colour must be
  measured in the user's browser. Cost us a full arc: a reported "5 of 7 floors render black"
  bug that does not exist on real hardware, plus a wrong root-cause story built on the sheen
  term. **Before believing any pixel-colour finding from a probe, run the same probe with
  `--use-angle=metal` and diff the canvas readback** (`getImageData` alpha is the tell).
  `--use-angle=metal` on the headless shell reports `ANGLE (Apple, ANGLE Metal Renderer:
  Apple M1 Pro)` — a real GPU, useful for CPU-side assertions even though its pixels are black.
- ⚠ **Every Safari screenshot is colour-managed, so its pixels are not sRGB.** They carry an
  `iCCP` profile and a `cICP` chunk (check: walk the PNG chunks). Neutrals are profile-invariant
  and read exactly, which makes the mistake quiet — but chromatic pixels land well off their
  palette values: CGA entry 12 `#fc5454` stores as `232,96,91`, entry 14 `#fcfc54` as
  `243,245,110`, entry 4 `#a80000` as `154,30,19`. **Any "this pixel is within N of palette
  entry X" claim read off a screenshot is wrong unless the profile is accounted for**, and
  nearest-entry matching silently mis-assigns shifted chromatic pixels to whatever entry is
  closest — which is how a whole "90.6% of the frame is grey" finding got built. Albedos read
  from in-browser `getImageData` are unaffected (sRGB by definition). Cheapest fix: match against
  a per-entry calibration table of observed stored means, not against the palette itself.
  Cost: a "palette ceiling" proof whose entire argument was a 30/255 gap that turned out to be
  the profile shift (T51).
- Build check: `npx ng build` (bundle budgets in `prototype/angular.json` are raised for Three.js).
  **`npx tsc --noEmit` is NOT a build check — it compiles zero files.** The root
  `prototype/tsconfig.json` is `{ "files": [], "references": [app, spec] }`, a solution-style
  config, so bare `tsc --noEmit` type-checks nothing and always exits 0. Verified: `--listFiles`
  reports 0 files for the root config and 904 for `-p tsconfig.app.json`. Two real errors sailed
  past it (`TS2362` on `new THREE.Vector3(..) / 255`, and `TS2341` reading a `private` renderer
  field from the component). Use `npx tsc --noEmit -p tsconfig.app.json` for a fast pass, and
  `ng build` for the real one.
- **`ng build | grep "error TS"` is not a build check either — most `ng build` failures are not
  TS errors.** The AOT compiler's diagnostics are `NG####`, and the one that bit reads
  `Failed to resolve styles at position 0 to a string / Value could not be determined statically`.
  It was caused by **backticks inside a component's `styles: [\`…\`]` template literal** — a
  comment I wrote explaining a CSS rule, containing `` `text-shadow` ``, which closed the string.
  The cascade then reported `NG1010: 'imports' must be an array of components` against a *different
  file* (`app.ts` importing the component whose styles broke), so the error pointed away from the
  cause. **A build check is the exit status, or `tail` of the whole output — never a grep for one
  error class.** Same trap in `tickets-web.mjs`/`git commit -m`: backticks are hostile in three
  places and this is the third.
- **A component-scoped override CANNOT beat a global rule by writing "more" — only by
  specificity, and Angular's scoping attribute makes component rules WEAKER.** `startup.component.ts`
  got `.boot-screen { filter: none }`, which compiles to `.boot-screen[_ngcontent-x]` = one class +
  one attribute = **(0,2,0)**. The global rule it needed to beat, `html.crt-webkit .dos-crt`, is two
  classes + an element = **(0,2,1)** and won. The splash stayed blurry in Safari, the override sat in
  the served CSS looking correct, and the bug was invisible in every probe because that rule is gated
  on a class `app.ts` adds only for Apple's vendor string. **Put the exclusion on the declaration that
  needs excluding** (`.dos-crt:not(.boot-screen)` — `:not()` costs its argument's specificity, so the
  exclusion can be carried at a specificity that beats the rule it excludes), and note the exclusion
  has to BE the declaration: a bare `filter: blur(1px)` beside it still paints the screen. To test a
  browser-gated rule you cannot run, **add the gating class by hand and read `getComputedStyle`** —
  `/tmp/blurspec.mjs` reproduces the whole Safari cascade in Chromium.
- **A failed `ng build` leaves `ng serve` serving the previous good bundle, which is
  indistinguishable from staleness.** Two edits to one file, the first committed to the served
  bundle and the second not, read exactly like the stale-server trap below — I restarted the dev
  server chasing it and the symptom did not move. Check the server log for `ERROR` **before**
  believing staleness: a red build means the page is showing last week's code by design.
  **And a watch server that has failed once may stop rebuilding altogether** — after the broken
  `styles` template literal above, the log froze at the old AOT error and every later edit, however
  correct, was ignored; `touch`ing the file changed nothing. A restart was the only fix, so a probe
  that cannot see a string you just added should kill the server rather than nudge it.
- Engine tests headlessly: `npx esbuild test.ts --bundle --platform=node --outfile=test.mjs && node test.mjs` (shim `localStorage` on `globalThis` for SaveSystem).
- Browser playtests: from `prototype/`: `npx ng serve --port 4321` + Playwright scripts with `executablePath: /Users/michaelmay/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell` (the 1255 dirs were pruned by an interrupted `playwright install`; 1223 is what the playwright 1.54.2 in `web-search-mcp/node_modules` — the one the probes import — expects. WebKit for Safari-engine probes: same dir family, `webkit-2191`, needs `pw_run.sh` present or the launch fails).
- **Pointer lock cannot be granted in headless chrome**, so anything gated on it renders empty: `.click-to-play` intercepts the click and even `{force:true}` leaves `locked: false`. `smoke-t14.mjs` stubs only the gate (`window.__warehouseHud.locked.set(true)`) so the real prompt painter and key handler run — stub the gate, never the logic under test. What is left to a human: whether doors and the spawn view _look_ right, and how the swing feels.
- **The staleness traps have a headless variant: a bundled probe measures the copy it was built with.** `/tmp/mail-probe.mjs` is esbuild-bundled, so `import mailJson from '.../mail.json'` is frozen at build time. After the landlord letter was edited by hand it kept reporting `33 passed` and `body identical — 812 chars` — comparing a pre-edit copy against itself, and I read that green as confirmation. Rebuilding gave **31/33**. Any probe that imports a content file must be rebuilt before it means anything, and a green run with no rebuild step in it is not evidence. (Same family as the `ng serve` and `public/` traps: the artifact under test is a snapshot, and the snapshot does not announce itself.)
- **A probe that asserts content matches its history will fail the moment content is edited by design.** `mail-probe` asserted the catalog's prose was byte-identical to `fbb62e7^:rules.json`. That proved the *migration* was faithful, once. Once mail.json shipped, the same assertion forbade the only thing the file exists for, and the first hand edit turned it red for doing its job. Distinguish **"the move was faithful"** (settled, answer it once) from **"the content is current"** (never true forever). Report divergence; don't assert its absence.
- **A button that renders, looks right, and does nothing may be a stale build — and a restart may not be the fix.** `debugMultStep` grew a sibling `debugMultClear` whose click never fired: state unchanged, no page error, green build. The served bundle showed the tell — a compiled call site `ctx_rN.multClear()` for the button beside it and, for this one, `["(click", "multClear()", ...]` in the attribute array, i.e. the binding had been emitted as a **literal static attribute**. Two hypotheses were wrong before the truth: it was not `:host(.dos-debug)` scoping, and it was NOT the `title="...">` glued closing bracket I blamed after reformatting (restoring the glued form still compiled). Clearing `node_modules/.angular/cache` and restarting `ng serve` did not fix it either; a further edit-triggered rebuild did. **Grep the served bundle for the compiled call site before believing a template is broken**, and if it is missing, nudge a rebuild before concluding anything about the source. A DOM-level `.click()` in a probe also bypasses zoneless change detection, so a readout rendered from a signal may legitimately still be absent 300 ms after a synthetic click — assert the STATE, not the repaint.
- **A stale `ng serve` silently invalidates every probe you run.** The 4321 dev server stopped picking up file changes at some point and kept serving the old bundle. Nothing errors: the page loads, the probes run, and they report values the current code cannot produce (`pos.y = -20.61` when the only writers are an ease toward 1.7 and a `debugPose` that preserves y). I read that as a product bug and spent a long while instrumenting before checking the thing being served. **When a probe returns a number the code cannot produce, check `curl -s localhost:4321/main.js | grep -c <a-string-you-just-added>` before believing the app.** If it is 0, restart the server. Same trap as `public/`: the running server snapshots at startup.
- **`window.__warehouseHud` is the _component_, not a HUD object — so `__warehouseHud.locked = () => true` deletes the signal.** It is call-compatible with a signal, which is why the old assignment worked: the template's `locked()` still returned true. But it leaves `this.locked.set(...)` a `TypeError` for the rest of the page's life, so the first suite to also drive a real lock change crashes inside `onLockChange`. Use `.set(true)`. More generally: **a stub that happens to be shaped like the thing it replaces is worse than a stub that fails loudly** — check the real object's API before assigning over a field.
- **Doors are opened with `F`, not `E`.** `E` is the pick-up/drop-down toggle; `F` is interact, and the door prompt is an interact. A probe that presses E at a doorway gets silence, not an error, and reads as "the door is broken".
- Debug menu: **double `` ` ``**, in any view including the warehouse. The warehouse used to be
  excluded here, on the theory that a *single* `` ` `` is the perf-overlay key and the double must
  not steal it — but that was the wrong fix for a non-conflict: a double press toggles the perf
  overlay **twice** and ends up where it started, so the panel could always have opened. Excluding
  the warehouse just made the panel unreachable in the one view it is most needed in. The top bar's
  🛠 button only exists in the **modern** view (`?modern=1`) — the baseline DOS view has no topbar
  at all. Controls: time-scale up to 20×, level +1, bill-due-now, unlock warehouse, add funds,
  📍 coords overlay, 🔫 gun models.
- The **coords overlay** (room, x/y/z, yaw/pitch, heading, distance to the front door + escalation
  tier, and the live `fog`/`clear` hex) is **off by default**; `G` in the warehouse and the panel's
  📍 checkbox are two entry points to one signal. It exists because bug reports of the form "I see X
  from over HERE" are useless without the position, and the DOS HUD only refreshes on a state tick
  (`notify()` fires on dispatch), so the heading goes stale while walking. It paints from the
  **renderer's** frame loop, not an Angular one — a component rAF was observed to stall after its
  first write. The signal lives in `src/app/debug-flags.ts` (root-injectable) so the panel and the
  warehouse, which are siblings under `app.html`, can share it.
- **`debugDropGun`** (`{ type: 'debugDropGun', contentId, fouling? }`) spawns a gun at the player's
  feet; the gun viewer's **⤓ Drop** button drives it, with a fouling cycle of clean / stage 1 /
  stage 2 so the T47 rust-and-stink dressing can be looked at in the room it will be seen in. It
  refuses when `playerX`/`playerZ` are unset rather than guessing a spot. The viewer's list is
  catalog **archetype** ids (`p90`) while the warehouse resolves props through `GUN_CONTENT`
  (`fn_p90`), so drop is only offered for ids content actually knows — the holster and the three
  placeholders are display-only.
- 3D assets: build via `references/blender-asset-builders.py` (Blender 5.3.1 + mcp-for-blender, socket port 9876); verify every geometry change with `get_viewport_screenshot` (first attempt can time out — retry); screenshots catch floating/detached parts that code review misses.
- **For floating gun parts, run `python3 references/gun-joint-audit-glb.py` — not `gun-joint-audit.py`.** The older one scrapes the builder's source and its regex silently drops every call whose name is a concatenation (`'HS_Col%d' % i`) or whose dimension is computed (`top - 0.040`); all four of its "isolated" findings were wrong and the P90/PS90 were never audited. The GLB tool reads what actually ships, reports every component that is not the largest one (not just singletons), and catches a slab gap along a single axis. Run it from the repo root; it is pure stdlib. **A clean result is necessary, not sufficient** — it cannot see a part nested inside a neighbour's box, nor the Mossberg-class hole at an interpenetrating junction.

## Environment

Angular 22.1.5, Node 26.13.1, npm 11.20.0, darwin arm64. Three.js + lightweight-charts installed. Blender 5.3.1 (`/Applications/Blender.app`) + `mcp-for-blender` addon (bridge on 127.0.0.1:9876); `uv` via Homebrew. `pi --version` reports 1.8.0 but the binary/docs path is the 1.5.2 Cellar dir — read docs under that path.
