# T66 — The warehouse DOS HUD can be reached before the thing it needs exists

**Found:** 2026-12-29, chasing the end-of-day note replay (`efc6cad`).
**Status:** fixed.

## The crash

```
TypeError: Cannot read properties of undefined (reading 'beginFrame')
    at _WarehouseComponent.drawDosHud (main.js:12990)
    at _WarehouseComponent.onState  (main.js:12961)
    at EventBus.emit → _GameEngine.notify → _GameEngine.dispatch
```

`drawDosHud()` opens with `if (!this.dos) return;` and then immediately calls
`this.mouse.beginFrame()`. `this.mouse` is declared `private mouse!: DosMouse` — the
`!` is a promise to TypeScript, not a runtime check — and it is assigned on the **last
line but three** of `ngAfterViewInit`, after `renderer.init()`, `renderer.start()`,
`requestLock()` and two `addEventListener` calls.

Everything above that assignment can reach `drawDosHud()`:

| caller | where | when |
|---|---|---|
| `clockTimer` | **constructor**, `setInterval(…, 1000)` | every second, from construction |
| `onNearbyChange` | `ngAfterViewInit`, before the assignment | on the first frame the renderer runs |
| `onRoomChange` | `ngAfterViewInit`, before the assignment | on the first room change |
| `onState` (bus) | `ngOnInit`, before the assignment | on **every** engine dispatch |
| `onResize` | `ngOnInit` | on any resize |

So there is a window in which the HUD is reachable and `mouse` is not. The observed
trace pins it: `onState` calls `this.renderer.sync()` **first**, so if the renderer were
missing the throw would be there — the renderer existed and `mouse` did not. That means
`ngAfterViewInit` aborted between `renderer.init()` and the assignment, and the component
was left **alive** with its bus subscription and its 1 Hz timer, so every later dispatch
threw again. A half-initialised component that crashes on every state change is worse than
one that failed to mount: the crash moves to whoever dispatches next.

## Not reproduced on demand

A focused probe (`/tmp/whmouse.mjs`, two warehouse visits + a sleep + a return) never hit
it — `mouse` read as `object` at every checkpoint. The crash surfaced in a longer
leave/sleep/return sequence under swiftshader, which is also the environment that prints
the `THREE.WebGLProgram: Shader Error 1282` flood, so a renderer call throwing part-way
through `ngAfterViewInit` is the leading theory. **That is a hypothesis about the trigger,
not about the fix**: the fix removes the window, so it does not matter which line threw.

## The fix

1. **`DosMouse` is constructed in the constructor.** It takes one argument —
   `this.host.nativeElement` — and attaches delegated listeners to it. It needs nothing the
   renderer, the canvas or the view provide, so it was never actually last; it was last
   because it was written last. `ngOnDestroy` already read `this.mouse?.destroy()`, i.e.
   the field was known to be possibly-unset and the optionals were the tell.
2. **`drawDosHud()` guards on the renderer as well as `dos`.** The DOS HUD draws room and
   door state (`doorVerb` → `renderer.doorLock`), so with no renderer there is nothing true
   to paint. This converts "an aborted `ngAfterViewInit` crashes every subsequent dispatch"
   into "an aborted `ngAfterViewInit` shows no HUD" — the failure stays local.
3. **`ngOnDestroy` clears `window.__warehouse` and `window.__warehouseHud`.** Both were
   set on mount and never cleared, so after leaving the warehouse they pointed at a
   destroyed instance. Measured: `hasHud: true, canvas: false` at the desk. Harmless in the
   product, but it is a probe trap — it reads as "the warehouse is still up" and nearly
   sent me down the wrong path in this very ticket.

## Rules taken

- **A field with a `!` on it is a field whose init order matters. Put it where the first
  caller can reach it**, not where the code that uses it most often lives.
- **A component that is alive must not be able to throw on someone else's dispatch.** If
  part of its setup can fail, the paint paths it exposes have to degrade, not propagate.
  This is the same shape as the `dosView()` toast rule in §4.5: check both halves before
  believing a warning is missing — and, here, before believing a crash belongs to the
  caller.
- **A dev hook is teardown too.** A global that outlives the object it names is a lie the
  next probe believes.
