# iHunt

An Expo SDK 58 / React Native / TypeScript game with an original jungle arcade design. Supabase powers guest identities, invite-code parties, shared rounds, private photo submissions, challenges, Battle voting, results and rematches. The original local game remains available as **Play a solo demo**. Email/password account forms are still simulated.

## Set up multiplayer lobbies

Follow [the Supabase setup and two-player test guide](../supabase/README.md). Apply the initial SQL migration once, enable anonymous sign-ins, and configure `iHunt/.env.local` using `.env.example`. The project URL and publishable key connect Expo to Supabase; the GitHub integration alone does not connect the running app.

For actual gameplay, follow [the multiplayer deployment guide](../supabase/MULTIPLAYER_SETUP.md) after the lobby setup: apply the new game migration, deploy `game-media`, and apply the cleanup schedule. Run `npx.cmd expo start --web` inside this folder and open its URL in Chrome and Edge. The host creates a room; the other player joins its code. Everyone readies, then the host starts. Refresh restores the guest's current match; explicit leaving forfeits it.

Live Album/Live Hunt challenges automatically succeed for now: the challenged photo is rejected and its owner loses one life at round settlement. No self-challenge or duplicate penalty. Battle votes are anonymous until summary, one per player, with no self-voting. Photos are temporary: finished matches have a fifteen-minute grace period before scheduled removal. File validation and scheduled deletion require the deployed Edge Function and schedule, not just the frontend code.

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

The **live game** uses Supabase anonymous authentication, persistent rooms and match state, access rules, private Storage, and realtime room revisions. `src/party` owns party/session state; `src/multiplayer` contains network gameplay, photo preparation and screens. `src/lib/supabase.ts` initializes the client. Database migrations and Edge Functions live in the repository-root `supabase/` directory.

The **solo game** is a local prototype. Email/password forms, friends, sample invitations, photo uploads, AI decisions, and opponent votes remain simulated. Password reset sends no email. Solo game state is held in memory and does not survive refresh. Sample photography uses remote Unsplash URLs and needs network access. Native camera and picker behavior must be checked on a physical phone.

`src/game/engine.ts` contains the typed game model and reducer. `src/game/services.ts` defines the service interface and mock implementation; `src/game/context.tsx` runs the simulated opponents and deadlines. `src/ui` contains shared design tokens, typography, controls, vector illustrations, and photo frames. Routes live under `src/app`.

Production still needs permanent accounts, profiles/friends, stronger abuse controls, and real-device camera testing. Current photo challenges are deliberately automatic-success rather than AI judgments. Live Hunt requests camera capture but cannot prove freshness against a modified client. Push notifications and game sounds are unavailable. The app does not require any AI credentials.

## Verify

```sh
npm run typecheck
npm run lint
npm test
npm run test:visual
node tests/battle-visual.cjs
```

Visual checks require the Expo server on port 8081 and Chrome. Set `CHROME_PATH` for another Chrome installation. Browser screenshots are saved in `preview/`. The reducer tests cover submission locking, deadline enforcement, one-time life deductions, delayed review completion, review deduplication, review failure, self-vote prevention, scoring, draws, and rematch reset.
