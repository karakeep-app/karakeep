# Karakeep Project Overview

This document provides context about the Karakeep project for the different agents.

## Project Overview

Karakeep is a monorepo project managed with Turborepo. It is a "read-it-later" bookmarking application with a focus on collecting and organizing information. The project is built with a modern tech stack, including:

- **Frontend:** Next.js, React, TypeScript, Tailwind CSS
- **Backend:** Hono (a lightweight web framework), tRPC
- **Database:** Drizzle ORM on SQLite
- **Tooling:** Oxfmt, oxlint, tsrs (type checking, in place of `tsc`), Vitest, pnpm

## Project Structure

The project is organized into `apps` and `packages`:

### Applications (`apps/`)

- **`web`:** The main web application, built with Next.js.
- **`browser-extension`:** The browser extension for saving content to Karakeep (Chrome, Firefox, Safari).
- **`cli`:** A command-line interface for interacting with the service.
- **`landing`:** A landing page for the project.
- **`mobile`:** The iOS and Android app, built with Expo / React Native.
- **`mcp`:** The Model Context Protocol (MCP) server to communicate with Karakeep.
- **`workers`:** Background workers for processing tasks.

### Packages (`packages/`)

- **`api`:** The main API, built with Hono and tRPC.
- **`db`:** Database schema and migrations, using Drizzle ORM.
- **`e2e_tests`:** End-to-end tests for the project.
- **`open-api`:** OpenAPI specifications for the API.
- **`plugins`:** Pluggable backends (queue, asset store, search, rate limiting, vector store).
- **`sdk`:** A software development kit for interacting with the API.
- **`shared`:** Shared code and types between packages.
- **`shared-react`:** Shared React components and hooks.
- **`shared-server`:** Shared logic that's meant to be used on the server-side.
- **`trpc`:** tRPC router and procedures. Most of the business logic is here.

### Docs

- **docs/docs/03-configuration.md**: Explains configuration options for the project.

## Development Workflow

- **Package Manager:** pnpm
- **Build System:** Turborepo
- **Code Formatting:** Oxfmt
- **Linting:** oxlint
- **Testing:** Vitest

## Other info

- This project uses shadcn/ui. The shadcn components in the web app are in `apps/web/components/ui`.
- This project uses Tailwind CSS.
- For the mobile app, we use [expo](https://expo.dev/).
- Skills in `.agents/skills`: `dev-env` (run web + workers in a worktree and log in as the seeded user) and `fill-translations` (sync locales from English).

### Common Commands

- `pnpm typecheck`: Typecheck the codebase.
- `pnpm lint`: Lint the codebase.
- `pnpm lint:fix`: Fix linting issues.
- `pnpm format`: Format the codebase.
- `pnpm format:fix`: Fix formatting issues.
- `pnpm test`: Run tests.
- To scope any of the above to one package, pass a turbo filter: `pnpm typecheck --filter=@karakeep/web` (prefer this over `pnpm --filter`).
- `pnpm db:generate --name description_of_schema_change`: db migration after making schema changes

Starting services:
- `pnpm dev:worktree`: Start web + workers in a git worktree, avoiding port and DB clashes with other worktrees. See the `dev-env` skill.
- `pnpm web`: Start the web application (this doesn't return, unless you kill it).
- `pnpm workers`: Starts the background workers (this doesn't return, unless you kill it).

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
