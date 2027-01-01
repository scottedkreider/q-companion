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

Finished games automatically enter the current local Game History. Guests and signed-in accounts have separate histories. Opening a saved game leaves the active game in place.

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
- Tile placement or board validation

## Future Extension Ideas

- Shareable realtime game links
- Lightweight installable PWA support
- Different game flavors using the same scorekeeping shell with tuned setup, labels, scoring shortcuts, and end-game flows

## Optional cloud backup

Turn on **Cloud Backup** in the start menu after signing in with Google. While the app is open and online, it backs up the account’s finished games. Turning the switch off keeps the last cloud copy available. Guest history stays in the browser.

Signing in adds missing account games to the browser’s Game History and keeps local edits. A cloud icon marks a game saved to the account. Use **Cloud+** to save one game or its local edits, including while automatic backup is off. **Cloud Backup Options** can delete the whole cloud backup while keeping browser history.

Deleting a cloud-saved game removes it from the account and from other browsers when they next sync. If the app is still checking the account, wait for the delete confirmation to show which copies will be removed. Guest games stay local.

The server keeps deleted game IDs in the existing account snapshot, including when no games remain. A revision check protects the games and deletion list together. Only an explicit deletion marks an ID, so new offline games can still upload. Clearing the entire cloud backup also clears its deletion list. Deletions made before this feature have no marker and may need to be repeated once if an older browser restores a copy.

Use separate Neon environments for preview and production. Apply `db/migrations/004_account_backups.sql` after migrations 002 and 003, with the existing restricted `q_hybrid_app` role. The migration copies the latest recoverable per-game records once and initializes the new setting to off. Configure `QC_HYBRID_DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL` on Vercel.

Run `npm test` for scoring, history, and API checks. Run `npm run test:browser` with Chrome installed for the mobile browser flow. Vercel also runs a synthetic Neon round trip during preview builds.
