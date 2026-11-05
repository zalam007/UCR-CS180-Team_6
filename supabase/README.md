# iHunt party database

This directory lives at the **repository root**, alongside `iHunt/`. The first migration creates guest lobbies. The later game migration, Edge Function and cleanup schedule add shared rounds, uploads, challenges, voting and rematches. Follow [MULTIPLAYER_SETUP.md](MULTIPLAYER_SETUP.md) after the initial setup below. Permanent account signup is not implemented.

## Apply the initial database setup

1. Enable **Allow anonymous sign-ins** in Supabase Authentication.
2. In VS Code press Ctrl+P, type `supabase/migrations/20261104000100_party_lobbies.sql`, and press Enter.
3. Copy the entire SQL file (Ctrl+A, Ctrl+C).
4. In the intended Supabase project's dashboard, click **SQL Editor** in the left sidebar, then **New query** (or **+**).
5. Paste the SQL and click **Run**. Run it once. Successful creation normally reports `Success. No rows returned.`
6. Open **Table Editor** and verify `party_rooms` and `party_members` exist. No sample data is required.

The initial migration creates tables and functions. If it has already been successfully applied, do not re-run it; an `already exists` error is not a reason to delete tables. Use a new migration for later changes.

## Connect the app

Copy `iHunt/.env.example` to `iHunt/.env.local`, and set the project URL and **publishable** key from the dashboard's **Connect** panel. `.env.local` is ignored by Git. Never use a secret/service-role key or the database password in Expo. Expo public variables are bundled into the app; database permissions enforce access.

Run inside `iHunt/`:

```powershell
npm install
npx.cmd expo start --web --clear
```

Restart Expo after changing environment variables. Each browser profile retains its own guest identity and current room. Clearing browser storage loses access to that guest identity. Closing a tab does not remove the guest from its room; click **Leave room**. Rooms expire after 24 hours; expired memberships can still be left.

## Test two players

Use Chrome and Edge, or a regular and an incognito browser window, at the **same Expo URL**. Do not use two ordinary tabs that share the same login storage.

1. Both players choose **Skip** on the welcome screen.
2. Player A chooses a mode, enters a party name, and clicks **Create a room**.
3. A copies the six-character code from the **Party lobby**.
4. B selects **Join with a room code**, enters a party name and the code, and clicks **Join room**.
5. Both see the same member list. B marks ready; A sees the change.
6. A edits the timer/lives settings; B sees the change, but cannot edit settings.
7. Refresh B's lobby: the same guest and room are restored.
8. A leaves: B becomes host. After the last member leaves, the code cannot be joined again.

After the multiplayer deployment, the host has a **Start the hunt** control enabled when two or more players are all ready. **Play a solo demo** on a mode screen opens the original simulated game.

## Permissions and synchronization

- Authenticated guests can read only rooms they belong to and those rooms' members.
- Clients cannot write directly to the tables. Validated database functions derive the identity from `auth.uid()`.
- Joins, leaves, and settings lock the room row. This enforces eight-player capacity and serializes membership changes.
- A guest can belong to only one current room. Repeating a join to that same room is safe.
- Only the host changes settings. A member can change only their own name/readiness.
- Every room mutation increments its revision. Only the room table is published to Supabase Realtime. Clients refresh the authorized snapshot when it changes.
- A 15-second fallback read and foreground refresh recover missed events. The countdown is not written to the database every second.
- This milestone does not automatically delete expired room rows or guest accounts. A later maintenance migration can define retention. Anonymous signup abuse protection should be configured before a public launch.

## GitHub integration

GitHub deployment is optional. This repository's Supabase **working directory is `.`**, because `supabase/` is at the repository root. The Expo app remains in `iHunt/`.

Check the repository connected in **Supabase Project Settings → Integrations**. The screenshot showed `zalam007/UCR-CS180-Team_6`, whereas this checkout's `origin` was `Jmena023/UCR-CS180-Team_6`. Those are different repositories; deploying from a fork won't automatically deploy commits pushed only to the team repository.

The SQL Editor setup above works independently of GitHub. If you later enable migration deployment from GitHub after manually applying this SQL, reconcile the remote migration history with the CLI before deploying it again. Do not send already-applied initial SQL through an untracked deployment.

## Automated checks

From `iHunt/`:

```powershell
npm run typecheck
npm run lint
npm test
npm run test:party
npm run test:party:web
```

`npm test` runs the existing game tests and embedded PostgreSQL tests for the actual lobby migration, including RLS, validation, capacity, host transfer, and expiry.

`test:party` requires the migration on the configured Supabase project. It creates three temporary guest identities and checks live database permissions and realtime delivery; it leaves its test rooms afterward but does not delete auth users. Repeated test runs count against Supabase anonymous signup rate limits.

`test:party:web` requires Chrome and a running Expo server (defaults to `http://localhost:8081`). It creates two isolated browser sessions and validates the app flow. Set `IHUNT_TEST_URL` to another Expo URL if needed, or `CHROME_PATH` to another Chrome executable. Screenshots go in ignored `iHunt/preview/`.
