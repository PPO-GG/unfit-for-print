# AGENTS.md

This file provides guidance to coding agents (Codex, and others that read AGENTS.md) when working with code in this repository. `CLAUDE.md` imports it, so Claude Code reads the same text.

## Project Overview

**Unfit for Print** (https://unfit.cards) — a Cards Against Humanity-style multiplayer party game. Nuxt 4 + Vue 3, Nuxt UI v4 / Tailwind 4, Postgres via Drizzle, and Yjs CRDTs synced through a Cloudflare Durable Object sync worker. Package manager is **pnpm**.

## Commands

```bash
pnpm dev            # Dev server on 0.0.0.0:3000
pnpm build          # nuxt build (nitro preset: node-server)
pnpm preview        # Preview the production build
pnpm test           # Vitest (watch)
pnpm test:coverage  # Vitest run + coverage
pnpm test:db        # Server/DB suites, serial (--no-file-parallelism)
pnpm db:generate    # drizzle-kit generate (after editing server/db/schema.ts)
pnpm db:migrate     # Apply migrations to $DATABASE_URL
pnpm db:studio      # Drizzle Studio
```

Single test file / single test:

```bash
pnpm vitest run tests/composables/useSfx.test.ts
```

```bash
pnpm vitest run tests/server/db/game-engine.test.ts -t "deals a full hand"
```

```bash
pnpm typecheck      # vue-tsc --noEmit
```

There is **no linter** in this project (no ESLint/Prettier/Biome) — don't invent `pnpm lint`. `pnpm typecheck` is **clean** and CI's `Typecheck` job fails on any error, so keep it at zero. It is the only check that catches a property read off something that no longer exists — Tests and Build both passed while the home page 500'd on a removed TTS provider. If it reports an error inside `node_modules` or references a package you removed, run `pnpm nuxt prepare` first: `.nuxt/tsconfig.json` is generated and goes stale.

**pnpm settings live in `pnpm-workspace.yaml` — not `package.json`, not `.npmrc`.** pnpm 12 stopped reading the `pnpm` field from `package.json` and `shamefully-hoist` from `.npmrc`, and moving a setting back to either place does not error. The `overrides` emit one `[WARN]` line and are then ignored; the hoisting setting is dropped with no warning at all. With the overrides inert, resolution pulled `esbuild` 0.18.20 in beside the pinned 0.28.2 and put an `h3` 2.0.1-rc in the tree — and `typecheck`, `test` and `build` all passed, so CI will not catch it. That file holds the 28 security `overrides`, `shamefullyHoist`, the `allowBuilds` decisions pnpm 12 demands, and `minimumReleaseAge`.

`Dockerfile` must `COPY` `pnpm-workspace.yaml` alongside `package.json` and the lockfile, or the image build fails `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`. CI checks out the whole repo and so never sees that failure.

Do **not** reach for `pnpm clean --lockfile` when a supply-chain policy check fails, even though pnpm suggests it — it re-resolves from scratch, which moved 295 packages when tried (`eslint` 9 → 10, `srvx` 0.11 → 1.0). Exclude the one flagged package with `minimumReleaseAgeExclude` instead.

**A pre-12 pnpm launcher cannot install the `packageManager` pin.** On Windows, every pnpm command fails with:

```
ERR_PNPM_NO_MATCHING_VERSION  No matching version found for @pnpm/win-x64@12.5.1
The latest release of @pnpm/win-x64 is "11.27.1".
```

The pin is fine and 12.5.1 is a real release — pnpm 12 renamed its platform binary packages from `@pnpm/win-x64` to `@pnpm/exe.win32-x64` (see `pnpm@12.5.1`'s own `optionalDependencies`), so the old name genuinely stops at 11.27.1. A pnpm 10/11 launcher left in `%LOCALAPPDATA%\pnpm` reads `packageManager` and fetches the pre-12 name, so it can never install a pnpm 12. Fix the launcher, don't downgrade the pin: `pnpm self-update 12.5.1`, run from **outside** a project, because `self-update` rewrites `packageManager` in whatever project it is run in. The corepack shim (`C:\Program Files\nodejs\pnpm`) already resolves the pin correctly, so whether you hit this depends on which entry wins on `PATH` — `%LOCALAPPDATA%\pnpm\bin` or Node's directory. CI runs on `ubuntu-latest` through `pnpm/action-setup`, and both Dockerfiles install pnpm fresh, so none of them can reproduce it.

## Testing rules (important)

`tests/server/setup.ts` runs for every suite and hard-fails unless `TEST_DATABASE_URL` is set **and differs from `DATABASE_URL`**. This guardrail exists because `tests/server/db/*.test.ts` unconditionally `db.delete(...)` real tables in `beforeEach` — on 2026-08-27 that wiped the live dev database. Never repoint it at the real DB to "make tests pass".

`vitest.config.ts` splits the run into two projects — `unit` and `db` — because the `tests/server/db/*` suites all point at one database and `TRUNCATE` its tables in `beforeEach`. Running two of them at once deadlocks Postgres (`40P01`), and the locks a deadlocked run leaves behind then fail unrelated card/pack suites on the *next* pass, which reads convincingly as a change having broken something it never touched. The `db` project sets `fileParallelism: false`, so a plain `vitest run` is safe; `pnpm test:db` still exists and does the same thing for that subset alone.

`vitest.config.ts` loads `.env` (plain vitest, unlike `nuxt dev`, does not), so a `TEST_DATABASE_URL` line there is all that's needed — and the guardrail can now actually compare the two URLs instead of seeing an undefined `DATABASE_URL`. The disposable instance is a local container:

```bash
docker start unfit-postgres-test
```

If it needs recreating: `docker run -d --name unfit-postgres-test -p 5433:5432 -e POSTGRES_USER=unfit -e POSTGRES_PASSWORD=unfit -e POSTGRES_DB=unfit postgres:16-alpine`, then apply migrations with `DATABASE_URL=$TEST_DATABASE_URL pnpm db:migrate`.

Known-failing suites as of 2026-09-18, unrelated to card handling: `lobby-detail-admin`, `lobby-prune` (DB), plus `userPrefsStore` — 3 files. Compare against that baseline rather than expecting green. `AvatarDecoration`, `useVoicePreview`, `lobby-registry` and `BlackCard` were on this list and pass again, so treat the list as drifting: re-derive it before assuming a failure is yours.

That baseline now also lives in code, as `KNOWN_FAILING` in `vitest.config.ts`. It is skipped only when `VITEST_SKIP_KNOWN_FAILING=1`, which `.github/workflows/ci.yml` sets so a pull request gates on the 1375 tests that do pass. A local `pnpm test` still runs everything, failures included — that is deliberate, so the debt stays visible where you work. Delete entries from the list as suites are repaired; never add one to silence a new failure.

**Windows-only, added 2026-09-09 with the Vitest 4.1.11 security bump (GHSA-82fw-gwwq-j7x9):** some suites fail collection on Windows with `TypeError: The argument 'filename' must be a file URL object, ...`. Root cause is upstream, not app code — confirmed via `@vue/compiler-sfc`'s own `compileTemplate()` that neither component's plain `<img src="/img/...">` markup ever gets turned into an import, and via Vite's debug log that Vite itself resolves the asset fine; the crash is Vitest 4's new `vm.runInContext`-based module evaluator mishandling a non-drive-letter `file://` URL when it tries to load that resolved asset as a module. Matches a Vitest PR closed without merging (vitest-dev/vitest#9310, "Use `meta.url` as the argument to `createRequire()`... can cause bugs on Windows"). Does not reproduce on Linux (a non-drive-letter `file://` URL is valid POSIX) and does not affect this project's CI, which runs on `ubuntu-latest` (`.github/workflows/ci.yml`). Does not affect the built app (`pnpm build` is clean). If you're on Windows, expect these on top of the baseline above:

```
tests/components/AdminCardPreview.test.ts
tests/components/AdminDecoContextStrip.test.ts
tests/components/AdminDecoStage.test.ts
tests/components/game/BlackCard.test.ts
tests/components/game/WhiteCard.test.ts
tests/pages/adminDecorationCatalog.test.ts
tests/pages/adminDecorationStudio.test.ts
```

This list drifts as components gain and lose plain `<img src="/...">` markup — it was two suites when first written and is seven now (`BlackCard` joined it on 2026-09-18, when it came off the `KNOWN_FAILING` ledger and started running again). Re-derive it (`vitest run 2>&1 | grep "(0 test)"`) before assuming a collection failure is yours. They report as `0 test`, not as failing assertions, which is how you tell them apart from a real break.

The same setup file stubs Nitro/H3 globals (`defineEventHandler`, `createError`, …) so server route modules can be imported directly in unit tests without a running server.

## Architecture

### Dual persistence — the central idea

Two stores, split by lifetime:

- **Ephemeral game state → Yjs `Y.Doc`**, held by `sync-worker/` (one Durable Object per lobby) and synced over WebSocket. Every in-game mutation (play card, reveal, judge, next round, score) runs **client-side** and replicates via CRDT. The doc survives restarts and deploys, and is deleted 10 minutes after the last client disconnects.
- **Durable metadata → Postgres** (Drizzle, `server/db/schema.ts`): users, lobbies, players, white/black cards + packs, submissions, reports, decorations. Reached only through Nitro routes in `server/api/`.

**Packs have ids.** `card_packs` is the pack registry (`id` uuid, unique `name`, `is_default`), and cards reference it through `pack_id`. Renaming a pack is a one-row update. A lobby's `settings.cardPacks` holds pack **ids**; lobbies created before migration `0012_pack_ids` hold the raw pack key, which the migration kept in the retired `card_packs.pack` column while promoting any display name to `name`. Those legacy refs resolve by that retired key first and by `name` only when no key matches — server-side via `resolvePackRefs(db, refs, { legacyKeys: true })` (`server/utils/packs.ts`) in `game/start` (which also hands the resolved ids back in `config.cardPacks`, so starting a game upgrades the doc) and `game/draw-cards`, and client-side via `normalizePackSelection` against `/api/cards/packs`' `meta[].legacyKey`, which `LobbyRulesEditor` (the host, once the doc has synced) and `GameSettings.vue` use to rewrite them to ids. Key first matters: a key/display-name swap between two packs would otherwise resolve to the wrong one. Admin routes accept a `packId` or a legacy `pack` name and still answer with `pack` = the current name. The Card Explorer addresses packs by id; the name form stays for the admin screens that still key by name (the duplicates page and the add-card modal's `cards/create`). The retired columns — `white_cards.pack`, `black_cards.pack`, `card_packs.pack`, `card_packs.display_name`, and table `default_card_packs` — are kept but never written, and the legacy-key lookup above is the one sanctioned read (of `card_packs.pack`); don't add others. The PR that drops these columns must preserve the key → id mapping first (e.g. copy `card_packs.pack` into a `legacy_key` column) or every pre-migration lobby loses its display-named packs.

Consequence: **game mutations must go through Yjs, not new API routes.** The only server calls during a game are `POST /api/game/start` (initial deck fetch), `POST /api/game/draw-cards` (deck replenishment), `POST /api/cards/resolve` (per-client white-card text lookup), and `POST /api/bot/decide` (Jev's pick for a bot, from the host's client) — none of them mutate game state.

**Admin Card Explorer (`/admin/cards`).** One screen: pack list · card table · inspector. The page (`app/pages/admin/cards/index.vue`) is wiring only. Rules live in pure utils — `listSelection` (click / Ctrl-⌘ / Shift, always over the on-screen order; the pack selection prunes against the whole roster, so a pack filter never deselects), `packListView` (filter, sort, group by series), `cardTableView`, `bulkField`, `explorerQuery` (URL state). `useAdminPackRoster` and `useAdminCards` load by pack id; `useExplorerMutations` owns every write, and the page reloads the roster and cards after every mutation — success or failure, since a partly failed write must not leave the view contradicting the database — instead of patching local state. `useExplorerActions` is the single list of actions read by the right-click menus, the selection bars and `defineShortcuts` — add an action there, not in a component. Editors never autosave; `dirty` drives a discard confirm before a selection change.

### Lifecycle

1. **Lobby phase** — Postgres holds lobby/player rows for discovery and joins (`/api/lobby/*`).
2. **Game phase** — `useLobbyDoc()` connects the Y.Doc; `useYjsGameEngine()` runs all rules; `useLobbyReactive()` bridges Y types into Vue refs.

### Composable layers (this is where the logic lives — pages are thin)

| Composable | Role |
|---|---|
| `useLobbyDoc.ts` | Y.Doc factory + y-partyserver provider. Owns `DOC_KEYS` (`meta`, `settings`, `gameState`, `submissions`, `customCards`, `cards`, `hands`, `players`, `chat`) — **import these, never hardcode map names**. Exposes typed `getX()` accessors. |
| `useLobbyReactive.ts` | Observes Y.Maps and exposes Vue refs. Values are stored as **JSON strings** in Y.Maps and parsed here. |
| `useCardTexts.ts` | Per-client card-text resolution: batch-fetches the white and black texts this client displays from `/api/cards/resolve` and caches them locally. Never writes back to the doc. |
| `useYjsGameEngine.ts` | The game rules. Each action reads state → validates phase/actor → mutates inside `doc.transact()`. Public API: `playCard`, `revealCard`, `selectWinner`, `nextRound`, `skipPlayer`, `skipJudge`, `setReadAloud`, `convertToPlayer`, `resetGame`, `markReturnedToLobby`, `handlePlayerLeave`, `replenishWhiteDeck`, `drawCards`. |
| `useLobbyMutations.ts` | Lobby-level Y.Doc writes: `initializeLobby`, `addPlayer`, `removePlayer`, `setPlayerReady`, `updateSettings`, `startGame`. (Lobby status is written by the engine directly — `getMeta().set("status", …)` at three sites.) |
| `useLobby.ts` | Composes all of the above + Postgres-backed lobby discovery. The façade most UI uses. |
| `useCompactLayout.ts` | `isCompact`: the phone-size rule (`width < 768 \|\| height < 500`), which the lobby, game over and sheets switch on. `isCompactGame`: that rule **or** a touch-first device (`(hover: none) and (pointer: coarse)`); only the game table (`GameBoard`) switches on it, because the desktop hand is a hover-driven fan. `isTouchTablet`: touch-first but not compact, gating the tablet tuning inside the compact game. Plus orientation. Components inside the compact game tree should not read `isCompact` — on a tablet it is false while that tree is showing. |
| `useRoundUi.ts` | Per-client round UI the doc doesn't hold: a player's picks, the judge's pending winner, `canAdvance`. Used by the compact game view. |

Game phases (`app/types/game.d.ts`): `waiting → submitting → submitting-complete → judging → roundEnd → complete`.

Y.Doc quirks worth knowing before editing the engine:

- **No card text is stored in the Y.Doc, with one exception (`customCards`, below).** The doc carries card *ids* plus one `blackPicks` map (black card id → pick count) in the `cards` map. `pick` has to be there because `nextRound` runs inside a `transact()` and its eligibility loop reads it for candidates it may skip — that is the one lookup that cannot be async. Everything else is resolved per client by `useCardTexts.ts`: `collectVisibleCardIds` for white ids, the current `blackCard.id` for black, both through `POST /api/cards/resolve` (which queries one table per call, hence the split). `useLobby` swaps the result in as `reactive.cardTexts` and overlays `blackCard.text` via `withResolvedBlackText`, so **no component needed changing** — they still read `cardTexts[id]?.text` and `blackCard.text`.
- **Legacy doc support is deliberate, not vestigial.** Docs created before this change embedded texts under `cardTexts` and chunked `cardTexts_0…N` keys. `mergeCardTextKeys()` in `app/utils/cardTexts.ts` is the single reader for those keys, `readBlackPicks` falls back to the `pick` values inside them, and `withResolvedBlackText` prefers an embedded text when present — so a game in flight across a deploy keeps working. That shared reader also exists because three hand-rolled copies of the merge once hid replenished cards from `UserHand` while the judging table looked fine.
- **Map values are JSON strings**, so writes need `JSON.stringify` and reads go through the `safeParseJson` helpers. This also means Yjs is acting as a sync channel, not a merge engine — two clients writing different fields of the same object clobber each other rather than merging. The phase guards plus `transact()` are what keep that safe, so don't loosen them.
- **Submissions are their own Y.Map, keyed by player id — not a blob under `gameState`.** They are the only object in the doc with more than one writer: every submitting player's client writes its own play. While that was one JSON blob under a single `gameState` key, two players tapping submit inside one network round trip both wrote that key from the same starting value, and Yjs resolved it last-writer-wins rather than merging — one submission vanished, while the player's `hands[pid]` write survived because it was a different key. The player was left a card short with nothing on the table, the round stalled waiting on a submission that no longer existed, and the played card leaked out of the game (in no hand, no submission, so never discarded). That is what the `hand-underfilled` watchdog rule was reporting. `app/utils/submissions.ts` is the single reader/writer: `readSubmissions` merges the per-player map over the retired `gameState.submissions` blob so a game in flight across the deploy keeps working, and writes go **only** to the map — dual-writing the blob would put the clobber back, since an old client's whole-object write could erase a new client's entry from the only field an old client can see. The reactive layer overlays the map onto `gameState.submissions`, so components still read it there and none needed changing.
- **`customCards` is the one sanctioned place card text lives in the doc.** It holds the text of blank cards a player wrote (`custom:<uuid>` → JSON `{ text, authorId }`). It is round-scoped and author-keyed, written in the same `transact()` as the submission it belongs to, and cleared together with submissions. Everything in `app/utils/customCards.ts`; the reactive layer exposes it as `customCards`.


### Server (`server/`)

~80 Nitro routes, deliberately narrow: auth, lobby CRUD/discovery, card queries, one TTS proxy (`kokoro-speak`: `requireAuth`, 20 calls/min per user and 300 overall, upstream from `NUXT_KOKORO_URL` because Kokoro has no auth of its own — keep it on a private address), Discord webhooks, bots, reports, and `/api/admin/*`.

- DB handle: `useDb()` from `server/db/client.ts` (lazy `pg` Pool + Drizzle singleton).
- Auth guards: `server/utils/session.ts` — `requireAuth`, `requirePlayerInLobby`, `requireHost`. Auth accepts **either** a Nuxt session cookie **or** a `Bearer` Discord-Activity token (`server/utils/activityToken.ts`).
- `requireAdmin` also accepts the read-only admin token, `Bearer ufr_…` matching `NUXT_ADMIN_READ_TOKEN` (`server/utils/adminReadToken.ts`), on GET/HEAD only: a write method gets 403, a wrong or unconfigured token 401, and a `ufr_` bearer never falls through to session or Activity auth. It returns the actor `admin-read-token`, not a user id, so an admin GET route must not use `requireAdmin`'s return value as a user.
- `server/plugins/lobby-sweeper.ts` prunes stale lobbies every 30 min; it self-disables under `VITEST`/`NODE_ENV=test`.
- **Lobby rows are reconciled server-side, not by the host's browser.** The Y.Doc is authoritative for lobby state, but Postgres is what the public browser filters on. Those columns used to be mirrored by watchers in `app/pages/game/[code].vue` that ran **only in the host's tab**, so a host closing their tab stranded a lobby as `playing` until the sweeper caught it hours later, and a mid-game rename never reached Postgres at all. Now `/api/lobby/list` pulls the sync worker's `/lobbies/summary` and applies `planLobbyReconciliation` (`server/utils/reconcileLobbies.ts`) before filtering. It is deliberately conservative — a lobby with no live doc is left alone (absence is not evidence; pruning is `pruneLobbies`' job), a field the summary omits is left alone, and an unreachable sync worker fails open rather than erroring the browser.
- **Deploy ordering:** deploy `sync-worker/` before the web app that points at it; the web app's `/api/lobby/list` reconciliation fails open while the worker is unreachable.
- `playerType` is mirrored by `POST /api/players/convert`, fired by the engine after `convertToPlayer` succeeds. You may deal yourself in; only the host may deal in someone else.
- `server/utils/game-engine.ts` is *not* a server-side game engine — it only fetches/shuffles card IDs for `game/start.post.ts`.

### Discord Activity

The app runs both as a website and as a Discord Activity (embedded iframe). Client requests should go through `$activityFetch` (`app/plugins/activity-fetch.client.ts`), which injects Activity auth headers from `useAuthHeaders()` when running inside Discord. Middleware `discord-csp.ts` / `discord-redirect.ts` and `app/middleware/discord-activity.global.ts` handle the embedded context.

### `sync-worker/`

Cloudflare Worker + Durable Objects, with its own `package.json`, lockfile and `pnpm-workspace.yaml` — **not** part of the pnpm workspace. Deploys with `pnpm run deploy` (Wrangler; plain `pnpm deploy` is pnpm's built-in command, not this script) to `sync.unfit.cards`; local dev is `pnpm dev` on port 1235. One `LobbyRoom` DO per lobby code (`y-partyserver`'s `YServer`) syncs the Y.Doc, saves it to DO storage, and wipes it 10 minutes after the last player leaves; a single `LobbyRegistry` DO holds one row per live lobby. HTTP endpoints keep Teleportal's contract: `/health`, `/lobbies/summary` (public), `/status` and `POST /gc` / `DELETE /gc/:docId` (bearer `SYNC_ADMIN_TOKEN`, sent by the web app from `NUXT_SYNC_ADMIN_TOKEN`), and `/snapshot/:code` (the client preloads it before connecting — cheap, and it speeds large joins). The web app's `/api/admin/teleportal/*` routes (base URL from `server/utils/teleportal.ts`) now proxy to the worker's `/status` and `/gc`, and the env var keeps its old name, `NUXT_PUBLIC_LOBBY_TELEPORTAL_URL`. No auth on the WebSocket — knowing the lobby code is the access control. `teleportal-server/` is the retired Node server, kept only until the cutover overlap ends.

Liveness and limits: clients send a text `ping` every 15 s and the room answers `pong` through a runtime auto-response, which does not wake a hibernated room; the client closes the socket when a ping goes unanswered for 45 s, so `YProvider` reconnects. The room cannot rely on close events for the reverse case — a killed phone or slept laptop sends none — so while anyone is connected its alarm runs every 2 min and closes (code 4000, `Heartbeat timeout`) any socket with no answered ping, inbound frame or connect in the last 150 s — long enough for a hidden tab, whose ping timer the browser throttles to about once a minute; that alarm is shared with expiry, whose deadline is stored as `expiresAt`. Inbound frames are capped at 1 MiB, except y-protocol sync step 2 frames (the doc-recovery path), which may be up to 8 MiB; more than 200 messages per second closes the socket. Tests run real Durable Objects locally through `@cloudflare/vitest-pool-workers` (`cd sync-worker && pnpm test`), and CI has a separate `Sync worker` job for it.

## Conventions

- Feature logic goes in `app/composables/`; pages are orchestrators. `app/pages/game/[code].vue` is the main game room and wires composables together — resist adding rules there.
- Components auto-register **without prefixes** (`~/components/game`, `/lobby`, `/decorations` are flattened in `nuxt.config.ts`), so component names must stay globally unique.
- Theming lives in `app/app.config.ts` (Nuxt UI color aliases + slot overrides; dark-first, slate neutrals). Card/lobby CSS in `app/assets/css/lobby.css`.
- i18n: 9 locales in `i18n/locales/`, strategy `no_prefix`. Add new user-facing strings to `en.json` at minimum.
- Runtime config is env-driven (`NUXT_*`); see `.env.example`. Anything under `runtimeConfig.public` ships to the client bundle.
- Commits follow **Conventional Commits** — enforced by commitlint in CI and consumed by release-please (`feat`, `fix`, `perf`, `refactor`, `docs` are user-visible in the changelog). Scopes in use: `web`, `server`, `bot`. Do not hand-edit `CHANGELOG.md` or `package.json` version — release-please owns them.
- **`main`** is the only long-lived branch; `dev` no longer exists. `main` is branch-protected: changes land through a pull request from a short-lived branch, and the `Tests` and `Build` checks in `.github/workflows/ci.yml` must pass. CI runs only on pull requests, so pushing straight to `main` skips the gate — don't, even though admin pushes aren't blocked.

## Legacy vestiges

The project migrated off Appwrite to Postgres, but the **`$id` wire format is still live**, not dead code: routes like `server/api/admin/decorations/list.get.ts` explicitly map Drizzle's `id` → `$id` in their response, and `app/types/player.d.ts` / `decoration.d.ts` plus the admin components read it. Don't "clean up" `$id` piecemeal — it's an API contract shared by routes, types, and components, and renaming it is an all-at-once refactor.

Genuinely dead Appwrite naming has been removed (`app/utils/resolveId.ts`). A stale "Appwrite Registry" comment in `useLobby.ts` still labels what is now Postgres-backed discovery.

`AGENTS.md` is the only copy of this guide. `CLAUDE.md` holds just `@AGENTS.md`, which makes Claude Code load this file, so edit this file and keep local notes in `CLAUDE.local.md` (gitignored).
