# Karakeep

pnpm + Turborepo monorepo. Most business logic is in `packages/trpc`.

- Check a package with `pnpm typecheck --filter=@karakeep/<pkg>` (same for `lint`, `format`, `test`). Use this turbo filter, not `pnpm --filter`. `pnpm lint:fix` and `pnpm format:fix` fix what they can.
- After changing `packages/db/schema.ts`, run `pnpm db:generate --name <what_changed>`.
- `pnpm web` and `pnpm workers` never exit. Run them in the background. In a git worktree, use `pnpm dev:worktree` instead (see the `dev-env` skill).

## How to work in this repo

### Keep changes small

- Build the simplest version that solves the problem and is easy to review. If complexity grows, propose cutting scope or corner cases before adding machinery.
- Keep one concern per change. Leave unrelated code, formatting, copy and translations alone; report unrelated bugs separately.
- Fix the cause where it belongs. Remove unused code and dependencies instead of adding workarounds around them.
- Keep the main flow easy to follow. Add helpers, modules, error handling and tracing only when they clarify enough to justify their cost.

### Work with the framework

- Follow the framework's model of the app. If a solution bypasses it, stop and find the intended approach, or propose simplifying the feature.
- Check official documentation, current releases and reported issues before claiming a limitation or patching a dependency.
- Reuse existing helpers and standard components. Supply chain risk is real: add a dependency only when it's widely used and actively maintained, and when it's worth the ongoing cost.

### Protect compatibility and production data

- Keep API changes compatible both ways: old mobile and extension clients call new servers, and new clients call old servers. Explain and verify how the change handles both.
- Design queries for a large multi-tenant SQLite database. Check index use, keep lookups targeted and avoid scans across users or redundant I/O.
- Check permissions against each role's responsibilities and use the least privilege needed.
- Make features requiring extra services opt-in through environment variables, preserving existing behavior by default. Keep mobile feature switches server-controlled.

### Verify the actual behavior

- Run the change; passing typechecks is not enough. For bug fixes, reproduce the failure before and verify the behavior after.
- Match tests to risk. Avoid elaborate mocks or new internal exports for obvious fixes; give new subsystems coverage comparable to existing ones, and exercise core flows with varied scenarios.
- Supply before/after screenshots for every visual change without being asked, in light and dark mode at desktop and phone widths. Inspect them yourself for contrast, spacing, alignment and missing styling on every affected page.
- Exercise affected interactions in the browser, especially after shared component changes, and audit every callsite for behavior changes.
- Verify against the dev environment's seed data (see the `dev-env` skill) rather than creating your own test data.
- Verify mobile changes on iOS and Android, layout changes on tablets, and extension changes in supported browsers.

### Preserve the product's conventions

- Preserve established appearance, interactions and terminology unless a change is requested. Keep shared flows consistent across clients and respect platform conventions, including system gestures.
- Keep UI copy short and plain, and use translation keys. English is the source of truth and the only special locale.
- Add only English strings in feature PRs; other locales follow separately.
