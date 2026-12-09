- Prefer tabs to spaces
- Prefer classes to interfaces/types
    - Classes used as types don't need a constructor unless they are executable
    - Classes used as data (entities, wire models, response payloads) get the
      data-class convention below
- Make sure all awaits are caught with errors handled after in the control flow. They should generally not bubble.
    - Example: `await someFun().catch(err => { console.log(err); return null; });
    - Void functions don't need a return.
    - Avoid try/catch unless for things like `JSON.parse`
- Prefer enums to string constants
- Make sure classes have public/private declarations
- Comments are preferred in this `// Sample` format when a block is not required
- Comments should clarify features, they shouldn't provide history or justification
- **Feature layout (api)**: plain directories under `src/` — `src/user/`,
  `src/health/` — holding the entity (if any), wire model, service, controller,
  and specs together. No per-feature `Module` files. Entities are registered in
  the TypeORM config and controllers/providers in the root `src/app.module.ts`.
- **Data-class convention (api, entities + wire models)**: constructor accepts
  `Partial<T>`, clones it with `structuredClone`, and fills the fields that
  exist in the class; `toPublic()` returns a wire type alias (`Public<T>` =
  `Pick<T, ...>` of the wire fields), built as a `Partial<Public<T>>` and cast.
- **Layout order**: `Public<T>` exported first, then the class with the
  constructor at the top (before the fields), fields with `//` comments, and
  `toPublic()` at the end.
- **Imports**: relative imports in the api use the `.js` extension (ESM,
  `module: nodenext`).
- **Specs**: co-located with the source (`*.spec.ts` next to the file), one
  `*.spec.ts` per module; tests use vitest globals.
