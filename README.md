# Jared Simulator

Simulate "being Jared": juggle the Day Trader and Gun Broker jobs in real time.

- Design: [DESIGN.md](DESIGN.md)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- Subsystem specs: [`docs/`](docs/README.md) — split out as the root specs grew
- Prototype: [`prototype/`](prototype/) — the disposable Angular app (see below)
- References: [`references/`](references/README.md) — verified-working code snippets, semi-durable

## Repo layout

```
DESIGN.md / ARCHITECTURE.md / STYLE.md   durable specs & decisions
docs/                                    subsystem specs (index: docs/README.md)
references/                              semi-durable verified snippets
prototype/                               disposable Angular app (npm lives here)
```

The specs describe the *future* proper build; the prototype is a throwaway vertical slice that exists to surface design truths.

## Prototype scope (current)

Vertical slice following ARCHITECTURE.md §7:

- **Engine core** (`src/engine/`) — framework-agnostic: GameClock (pauses on focus loss), EventBus, command-dispatch state model, save system (6 slots + autosave)
- **Trading** (Day Trader) — random-walk markets, buy/sell, realized/unrealized P&L, lightweight-charts price graph, account transfers, one-way cash-out to Personal
- **Kick flow** — business account ≤ $0 ejects you to the warehouse
- **Warehouse** (Gun Broker) — Three.js first-person room; E to sell rusting guns (rust ticks in real time, everywhere) and collect holsters (+$500 business); broker goal ($5k earned) returns you to trading

Not yet built (per design doc): rodents/infestation, dirtiness/health/death, deliveries, log book, photograph/steadiness mechanic, unlocks (smartphone, photo gear, pest control), calendar.

## Run the prototype

```bash
cd prototype
npm install
npm start        # dev server
npm run build    # production build
```

Optional: set the in-game start date/time with `JARED_START="YYYY-MM-DDTHH:mm" npm start` (default `2026-01-05T08:00`).