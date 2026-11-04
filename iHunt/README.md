# iHunt

An Expo SDK 58 / React Native / TypeScript frontend with an original jungle arcade design. Supabase guest identities and shared invite-code lobbies form the first multiplayer milestone. The original local game remains available as **Play a solo demo**. Email/password accounts and shared game rounds are not connected yet.

## Set up multiplayer lobbies

Follow [the Supabase setup and two-player test guide](../supabase/README.md). Apply the initial SQL migration once, enable anonymous sign-ins, and configure `iHunt/.env.local` using `.env.example`. The project URL and publishable key connect Expo to Supabase; the GitHub integration alone does not connect the running app.

Run `npx.cmd expo start --web` inside this folder and open its URL in Chrome and Edge to simulate two players. The host selects a mode and **Create a room**; the other player uses **Join with a room code**. Both see real member, readiness, and host-setting updates. Refresh restores the current guest's room. Shared rounds and photo uploads are a later milestone.

## Run on your phone

```sh
cd iHunt
npm install
npm start
```

Scan the terminal QR code with Expo Go (iPhone: Camera app; Android: Expo Go scanner). The phone and computer should share Wi-Fi. For a connection across networks:

```sh
npm run start:tunnel
```

Keep the terminal/server running. Each server session can generate a different URL, so old QR images may expire. Use an Expo Go version that supports SDK 58 (including Expo Go 58.0.5 on iPhone). Node 22.13+ is required; a project-local Node 22 runtime is included in dev dependencies for this workspace's older system Node installation. Run Expo inside the `iHunt` folder, not the repository root. The tunnel script selects the ngrok transport so an Expo account login is not required.

## Playable frontend

- Home, three illustrated mode cards, invitations, mode instructions, join-code validation, lobby, editable host settings, copy/share, friend search, requests, invitations, demo login/signup/reset, profile editing, and haptics.
- Album Hunt: native photo library picker. Live Hunt: camera capture only. Photo Battle: camera or library. All modes have an explicit sample-photo fallback.
- Shared-deadline rounds, hidden submissions, replace-before-submit, upload/wait states, locked entries, reveal, challenge confirmation, deterministic review, life deductions, elimination, round summaries, final standings, and preserved-room rematches.
- Anonymous Battle entries, disabled self-votes, one confirmed vote, cumulative points, shared winners, and no AI challenge in Battle.
- Permission errors, full/unavailable/invalid room codes, missed submissions, review failure with preserved lives, simulated disconnect/reconnect, and upload failure/retry.

The solo demo uses **JNGLE6** with simulated friends. The real join screen requires a code created by a live party host; it does not accept the hardcoded demo codes. Set the round timer and lives/rounds in the solo demo lobby for a quick game test.

The simulated crew is Zami, Stephen, Edward, and Joshua. Other players submit after 7–13 seconds; after round one, one player deliberately misses each round to exercise elimination. Review outcomes are Stephen accepted, Edward rejected, Joshua unavailable. Gameplay exposes labeled controls to simulate disconnection and a failed next upload. A retry then succeeds.

## Integration boundaries

The **party lobby** uses Supabase anonymous authentication, persistent rooms/membership, access rules, and realtime updates. `src/party` contains its context, UI, and client service; `src/lib/supabase.ts` initializes the client. The database is defined in the repository-root `supabase/` directory.

The **solo game** is a local prototype. Email/password forms, friends, sample invitations, photo uploads, AI decisions, and opponent votes remain simulated. Password reset sends no email. Solo game state is held in memory and does not survive refresh. Sample photography uses remote Unsplash URLs and needs network access. Native camera and picker behavior must be checked on a physical phone.

`src/game/engine.ts` contains the typed game model and reducer. `src/game/services.ts` defines the service interface and mock implementation; `src/game/context.tsx` runs the simulated opponents and deadlines. `src/ui` contains shared design tokens, typography, controls, vector illustrations, and photo frames. Routes live under `src/app`.

Production still needs permanent accounts, profiles/friends, photo storage, synchronized game phases, and server-authoritative deadlines, voting, reviews and results. The live lobby does not start a simulated game for connected users. Private AI credentials belong on the server. Push notifications and game sounds are unavailable.

## Verify

```sh
npm run typecheck
npm run lint
npm test
npm run test:visual
node tests/battle-visual.cjs
```

Visual checks require the Expo server on port 8081 and Chrome. Set `CHROME_PATH` for another Chrome installation. Browser screenshots are saved in `preview/`. The reducer tests cover submission locking, deadline enforcement, one-time life deductions, delayed review completion, review deduplication, review failure, self-vote prevention, scoring, draws, and rematch reset.
