# Q Companion

Q Companion is a simple browser-based scorekeeping prototype for live tabletop tile games with Q-style scoring.

## Run Locally

Open `index.html` in a browser. There is no build step and no external dependency.

For phone testing, run:

```sh
npm run phone
```

That starts a local static server, prints the same-Wi-Fi phone URL, and opens a temporary localtunnel URL. Use `npm run phone:lan` if you only want same-Wi-Fi testing without a public tunnel. Press `Ctrl+C` in that terminal when done.

## Test

Run:

```sh
npm test
```

Tests cover the pure scoring, ranking, round, winner, undo, manual score edit, and archive snapshot logic in `core.js`.

## Branding

Branding is centralized in the `BRAND` object at the top of `app.js`. Update that object to change the app name, short mark, subtitle, storage keys, scoring button labels, and reserved disclaimer copy.

The current prototype name is `Q Companion`. A future public release can swap branding without changing each screen by hand.

## Themes

Themes are registered in `BRAND.themes` in `app.js` and applied through `data-theme` on the root HTML element. To add another theme, add its id and label to `BRAND.themes`, then add a matching `[data-theme="theme-id"]` CSS variable block in `styles.css`.

## Storage

Current game state is saved to `localStorage` through a small `STORAGE_ADAPTER` in `app.js`. Saved records include a schema version, saved timestamp, and game payload.

That adapter is intentionally isolated so a future backend or realtime sync provider can replace or extend local storage without rewriting the rendering and scoring flow.

Recent player names are saved separately from the active game, so starting a new game can prefill the last table while still allowing the names to be cleared or edited.

Finished games can be saved to a separate game history archive. The archive is read-only browsing: opening an old game never replaces the currently tracked active game.

Finished games automatically enter the account’s local Game History, including while offline or while cloud backup is paused. Cloud backup requires separate consent.

Guests default to `Save All Games` and can choose `Sessionless` on the start screen. In Sessionless mode, guests can save individual games from the results screen with `Save Game` or by saving notes. The browser remembers the guest’s explicit preference.

## MVP Features

- 2-4 players
- Custom names
- Recent player names remembered for replay
- Player order setup
- Turn-by-turn scoring
- Turn-order visualization with player totals
- Line bonus
- Last tile bonus
- Two-step manual end game without assigning a winner
- Calculator-style numpad
- Keyboard input
- Running scoreboard
- Mobile and desktop scoring layouts
- Recent layout selection remembered
- Sessionless or Save All Games history mode
- Saved game history with notes
- Bounded quick undo for recent score entries
- Manual score sheet editing with edited-score indicators
- Photo upload placeholder for future storage work
- Paper-style multi-column score grid
- Final score sheet in player-column format
- Score sheet
- Final rankings
- New game reset

## Scoring Flow

Enter the total base score for the current turn, then use bonus buttons if needed.

- `+6` adds a six-point bonus.
- `+12` sets the current turn score to 12.
- `0 / Reset Hand` records a zero-point turn.
- `Last Tile +6` adds six points and ends the game after submission.

## MVP Exclusions

- Multiplayer link sharing
- Cloud sync
- User accounts
- Tile placement or board validation

## Future Extension Ideas

- Export/import of saved game history
- Shareable realtime game links
- Backend storage adapter
- Lightweight installable PWA support
- Different game flavors using the same scorekeeping shell with tuned setup, labels, scoring shortcuts, and end-game flows

## Optional archive backup (single-owner pilot)

Open Game History → Backup & restore. Export/import JSON works without cloud credentials. The cloud uses explicit backup snapshots, not automatic sync. Enter the private owner key for each visit to the backup panel. No active game or preference is uploaded. Restore/import merges new IDs, skips identical records and preserves local copies of conflicting IDs; neither replaces active state. Keep an independent JSON export before any restore. A preview has its own localStorage origin; export from the existing production app/browser when that capability becomes available or use a synthetic game on the preview. No existing data is uploaded automatically.

The API uses one owner namespace and a high-entropy key stored server-side. It is not a multi-user sign-in system. Do not share the key or paste it in GitHub/chat. Configure QC_OWNER_KEY and QC_DATABASE_URL only for the intended environment, using a restricted database role. Apply db/migrations/001_archive.sql. Use a separate database for production. No secrets are checked in. API responses are not cached. Cloud backup accepts archives up to 500 KB and 100 snapshots per owner (local JSON import/export permits up to 5 MB); at the cap it refuses new snapshots rather than deleting history. Identical latest backups are skipped. For a future provider implement list(owner), get(owner,id), save(owner,archive) in the server storage adapter. The frontend and archive format are independent of Neon.

Vercel runs npm test, then an authenticated Neon round-trip smoke test on preview using a separate synthetic owner, and copies only browser assets to public/. The smoke test never reads or changes the personal owner namespace. Production deployment requires its own configuration and approval.

## Hybrid cloud preview
The manual pilot is preserved in feature/cloud-backup. This branch replaces its private key with optional Google sign-in using managed Neon Auth. Guest history and the active game remain in their original browser keys. Signing in switches to a separate account-local archive and active-game namespace; signing out restores guest access. Local account history remains available if the session expires; no upload occurs until the identity is verified again. No credentials are persisted by the app. Account-local storage is not encryption and is readable by someone with access to the browser profile.

Enable backups explicitly. Copy guest history only if you choose to; originals remain local. Auto backup sends only changed saved games while the page runs. Queue metadata is persisted with games. Edits use server revisions, not device clocks; conflicts retain local copies and require explicit resolution. Restore is manual, additive, and does not replace the active game. Deleting locally never deletes cloud data. Explicit cloud deletion removes current and historical payloads, preserves tombstone IDs to reject stale uploads, and pauses backup on the requesting device. Other authorized devices can still upload new IDs. Historical recovery keeps up to three previous versions per game. The pilot caps 500 record IDs and 5 MB of current payloads per owner, plus a 500 KB per-game limit; tombstones count toward record limits. JSON local export/import remains available to guests and signed-in users. For full account deletion, contact the project owner; cloud library deletion does not delete the Neon Auth identity. Legacy manual cloud snapshots are not exposed to new accounts; export via the original preview, then import explicitly.

Setup: apply db/migrations/002_hybrid.sql in isolated branch; create restricted role for qcloud schema only; configure QC_HYBRID_DATABASE_URL, NEON_AUTH_BASE_URL, NEON_AUTH_JWKS_URL on intended Vercel branch. Enable managed Better Auth, Google shared development OAuth, and exact trusted preview origins. No shared owner key is accepted by the hybrid API. Production requires dedicated OAuth credentials and separate production infrastructure, explicit approval and review of email requirements. Build bundles official Neon Auth SDK with esbuild; frontend remains vanilla JS. JWTs verified with jose against branch issuer, audience, JWKS, expiration and authenticated role. Owner always comes from verified subject. Backups use explicit owner predicates; Row-level security provides defense in depth: every DB transaction sets its verified owner context, both tables fail closed without it, and the runtime role cannot bypass RLS. Apply migration 003 after creating the restricted q_hybrid_app role. Build test uses only isolated synthetic owner namespaces and never personal user data. Browser login, mobile cookie persistence, and multi-device UI must still be validated before release.

The branch-only browser workflow runs with mock identity and API on a standard public GitHub Actions runner, without credentials or personal data. It verifies the real frontend flow at a mobile viewport. Real Google authentication and browser cookie behavior still require actual account-owner testing. Auth tokens are cached only in memory for up to 45 seconds; scope switching waits until the menu/history to avoid interrupting a game. Cloud-deleted local originals are explicitly local-only; resolution can create a new backup copy when needed.

Explicit guest mode remains selected until sign-in is requested; scope switches refuse to proceed if the outgoing active game cannot be saved. The deployed database smoke test also verifies unscoped and cross-owner reads are denied by RLS and tests deletion only in a separate synthetic owner namespace.
