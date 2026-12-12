# `docs/` — subsystem specs

Split out of the root specs as they grew. **Index:**

| Doc | Covers | Status |
|---|---|---|
| [event-system.md](event-system.md) | Trigger / condition / effect rule system — bills, news, onboarding reveals, notification link-actions | Confirmed design, not yet built (T10) |
| [persistence.md](persistence.md) | Storage backend, data categories, candle lifecycle, save-schema split | Confirmed shape; several open items (§8) |

The root specs remain the entry points:

- [`../DESIGN.md`](../DESIGN.md) — game design + the Decisions Log (the running record)
- [`../ARCHITECTURE.md`](../ARCHITECTURE.md) — technical structure and engine contracts
- [`../STYLE.md`](../STYLE.md) — voice & tone
- [`../references/`](../references/README.md) — semi-durable verified code snippets

**Rules of the house** (from `AGENTS.md`): these docs hold *landed conclusions*, not the journey
of trial-and-error. If a subsystem spec grows again, split further and update this index.