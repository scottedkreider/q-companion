# Q Companion

Q Companion is a simple browser-based scorekeeping prototype for live tabletop tile games with Q-style scoring.

## Run Locally

Open `index.html` in a browser for scoring and local history. The frontend needs no build step or package installation. Vercel installs the server dependencies for cloud backup.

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

Tests cover scoring, archive export/import, and the cloud API's ownership and revision handling.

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

The start screen offers two save modes:

- `Sessionless`: choose **Edit Notes**, then **Save Notes** on the final results screen to archive that game locally.
- `Save All Games`: every finished game is automatically saved at the end.

## Backup & Restore

Open **Game History → Backup & Restore** to export or import a local JSON file. Import shows new games, duplicates, and conflicting versions before saving anything. Use **Import and keep both versions** to preserve differing copies. Each browser profile and app URL has its own local archive. Export from the original URL and device before moving.

When cloud backup is enabled, the invited owner can sign in with Google, back up finished games, and restore selected games on another device. Backup requires an explicit action and shows any items that failed or conflict. New edits stay on the device until the next backup. Cloud deletion leaves local copies in place. Keep an independent JSON export. Its history includes players' names and notes.

### Cloud configuration

1. Use separate Neon databases or branches for preview and production. Apply [the initial migration](migrations/001_history.sql) with the database owner in each environment. Use a separate runtime role with schema usage, SELECT and INSERT on `q_companion.libraries`, and SELECT, INSERT, and UPDATE on `q_companion.archives`. Database access belongs on the server. Avoid copying production data into preview.
2. Enable Neon Auth for each branch and configure its trusted app origin. Neon shared Google OAuth credentials are for development or pre-production testing. For production, register your own Google OAuth credentials and add the Neon callback URL shown in the Neon dashboard. [Neon OAuth guide](https://neon.com/docs/auth/guides/setup-oauth)
3. Scope these variables to the intended environment or preview branch in Vercel. Redeploy after a change.

| Variable | Value |
| --- | --- |
| `QC_CLOUD_ENABLED` | Set to `1` to enable cloud requests. Omit it or set it to `0` to disable them. |
| `QC_APP_ORIGIN` | The canonical HTTPS app origin for that deployment. Sign in from this URL. |
| `QC_PILOT_EMAIL` | The one permitted Google email address. The verified subject is bound to the library on first access. |
| `DATABASE_URL` | The Neon runtime role's connection string. |
| `NEON_AUTH_URL` | The managed authentication URL for the matching Neon branch. |
| `NEON_AUTH_COOKIE_SECRET` | A securely generated, environment-specific secret of at least 32 characters. |

**Preview verification** · Sign in on the configured preview URL. Back up a synthetic finished game, sign out, and restore it in a clean profile. Check duplicate backup, conflicting edits, private access, deletion, and local-only scoring. If a synthetic game is deleted from the cloud, its marker prevents a stale browser from re-creating that same backup.

**Rollback** · Set `QC_CLOUD_ENABLED=0` and redeploy. Local scoring and history remain available. Leave the database in place for recovery. For a provider move, export the application schema and verify a restore that preserves library IDs, game IDs, revisions, and deletion markers. Keep files exported by users separate from operational database copies. Remove synthetic test records after verification.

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
- Live or automatic cloud sync
- Tile placement or board validation

## Future Extension Ideas

- Shareable realtime game links
- Lightweight installable PWA support
- Different game flavors using the same scorekeeping shell with tuned setup, labels, scoring shortcuts, and end-game flows
