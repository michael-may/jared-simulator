# T64 — The storage door answers with a holster message

**Status:** 🔶 open (raised 2026-12-22, noted for later — not yet investigated) · **Area:** warehouse, doors, prompts

Walking up to the **Storage** door and trying to open it answers **"holster not available"**.
That message has no business being there.

## What is wrong with it

The door is a door. Whatever the holster has to do with it, the player did not ask about the
holster — they asked about the door, and the room answered about a completely different object.
This is the same family of bug as the ones already fixed on this screen:

- `[F] USE TRADING COMPUTER` that refused in words nobody could see (the toast channel the DOS
  view does not render), so the key read as dead.
- `SLEEP AT THE COT (SLEEP TILL MORNING)`, which advertised an action without saying what it cost.

A refusal is only honest if it is about the thing you pressed, and it is only visible if it lands
on a channel the player is looking at. A door that talks about a holster fails both.

## Where to look

- `WarehouseRenderer.doorTarget()` — the label and the door id the prompt is built from.
- `WarehouseComponent.doorVerb(id, money)` — the verb per door, and whatever money/permission
  check sits behind it.
- Whatever ranks `nearby()`. **Known trap:** `nearby()` ranks a package, then guns, then trash
  ABOVE a door, and crates spawn at random inside the delivery zone — which the Storage doorway
  sits on. A holster (or a crate, or a gun) sitting on the doorway can outrank the door itself, so
  the prompt the player reads may not be the door's prompt at all. That would explain a holster
  message appearing at a door without any door code mentioning a holster.

## What to settle

1. **Is the message coming from the door at all, or from something standing in the doorway?**
   Read `nearby()?.kind` at that spot before changing any copy — if the kind is not `'door'`,
   this is a ranking bug wearing a copy bug's clothes.
2. **Should the storage door be gated at all?** If it is, the refusal must name the door and the
   requirement, in words, on the prompt band (the warehouse's own channel — see `say()` in
   `warehouse.component.ts`, which exists because the shell's toast does not render in the DOS view).
3. **Does the holster belong in the door's logic at all?** The holster is meant to be EMPTY.

Raised while fixing the desk/cot rig; parked so the rig work could land first.