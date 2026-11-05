# Multiplayer game implementation plan

Status: implementation added November 4, 2026. The repository now contains shared game rules, photo submission/validation, automatic-success challenges, Battle voting, results, rematches and queued cleanup. See [the deployment guide](../supabase/MULTIPLAYER_SETUP.md) for the required migrations, Edge Function and schedule. Physical-device camera verification remains separate. The document below records the intended rules and acceptance gates.

## 1. Target behavior and proposed defaults

Two to eight guests join one room. The host chooses a mode and settings. Once everyone is ready, the host starts a match. Everyone receives the same prompt and deadline, submits a photo, reviews or votes, and receives the same authoritative results. Refreshing restores that player's current match.

Use simultaneous rounds, matching `DESIGN.md` and the existing demo. The root README's original turn-based description is a previous proposal, not the model for this implementation.

| Rule | First implementation |
| --- | --- |
| Minimum players | Two; all current members, including the host, must be ready |
| Joining mid-match | No new players; existing identities can reconnect |
| Countdown | Three seconds before each submission phase |
| Submission time | Host's 15/30/60-second setting; default 30 for Album, 60 for Live/Battle |
| Album/Live review | Twenty-second challenge window; valid opponent challenges automatically succeed |
| Battle voting | Twenty seconds, or end early once every eligible voter has voted |
| Round summary | Eight seconds before the next countdown, unless the match is over |
| Survival lives | Host's 1/3/5 setting; default three |
| Battle rounds | Host's 1/3/5 setting; default five |
| Photo changes | Select/replace a local preview before submitting; one final submission per round |
| Unsubmitted photo | Does not count, even if upload was started before the deadline |
| Photo review | User-agreed temporary rule: a challenge rejects the photo; no AI or review vote required |
| Rematch | Host returns the room to the lobby; reset readiness and require everyone to ready again |

Changing lobby settings resets non-host readiness, so guests confirm the new rules. The host remains ready after choosing their settings.

## 2. State machine

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Countdown: Host starts; all ready
    Countdown --> Submission: Server start time reached
    Submission --> Review: Album/Live; all submitted or deadline
    Submission --> Voting: Battle; all submitted or deadline
    Review --> Summary: Challenge deadline or all submitted photos rejected; settle once
    Voting --> Summary: All eligible votes received or deadline; settle once
    Summary --> Countdown: More rounds needed
    Summary --> Finished: Winner/draw or final Battle round
    Finished --> Lobby: Host requests rematch
```

`party_rooms.status` becomes `lobby | playing | finished | closed`. The current round holds the finer phase. A room revision changes on each committed game event, just as it currently changes for lobby events.

The server chooses the prompt when creating the round. It avoids repeating prompts until the available pool is exhausted. The prompt becomes visible during countdown; future prompts and the random sequence are never sent to clients. Submission is accepted only after countdown completes.

## 3. Server authority and timers

The database is the authority for phase, deadlines, accepted photos, votes, lives, scores and winners. Clients request actions, not arbitrary state updates. Never upload a locally calculated `Game` object or score to replace server state.

Every mutating database function:

1. Derives the caller from `auth.uid()` and verifies membership/eligibility.
2. Locks the room, then the match and current round in a consistent order.
3. Uses `clock_timestamp()` **after acquiring the lock** for deadline checks.
4. Validates the supplied match/round ID so a delayed request cannot affect the next round.
5. Applies an allowed action, increments the room revision and returns an authorized snapshot.

Use unique keys and phase checks for idempotency. Double Start must return the existing match or a clear already-started result. Retrying a successful submission/vote must return its original result without inserting another one. A different vote after a confirmed vote is rejected. Settlement is one transaction with a recorded settlement marker; simultaneous clients cannot deduct lives or add points twice.

Snapshots include `server_now` and absolute phase times. The browser estimates its offset from server time using request timing and displays remaining time locally. It does not write countdown ticks to Supabase. Refresh/reconnect obtains a fresh snapshot and time estimate. The database never trusts the displayed timer.

Clients request `game_advance` when a deadline is reached, after a relevant action, and on recovery. Any room member can request it; only the database determines whether transition conditions are met. The host is not an always-running coordinator.

No always-running server or paid scheduler is required for the first version. If everyone goes offline, the stored phase remains until someone reconnects and requests advancement. An expired submission stays expired. Opening the next review/countdown uses a new server time, so a delayed request does not instantly skip an unseen phase or burn through multiple rounds. This behavior is intentional: the game does not continue unattended through every future round.

## 4. Mode rules and results

### Album Hunt / Live Hunt

- Album permits photo-library selection; Live presents camera capture only.
- Eligible players are non-forfeited players with lives remaining at round creation.
- One missing submission loses one life.
- A submitted photo is accepted unless an eligible opponent challenges it during the challenge window. No self-challenge, spectator challenge, or challenge after the deadline.
- **Agreed rule: a challenge automatically succeeds.** A valid challenge immediately marks the photo rejected. No majority vote, AI call, or host approval is needed. This is a temporary rule for trusted friends, not objective prompt validation.
- Show confirmation before sending a challenge. The database checks caller eligibility, current round/phase and deadline before accepting it.
- Deduct the owner's life exactly once during the authoritative round settlement. The UI can immediately show `Rejected — loses 1 life this round`. Repeated challenges or duplicate network requests cannot deduct additional lives.
- End the window early only when every committed photo is rejected; otherwise wait for its deadline. Unchallenged photos remain accepted.
- A missing or rejected submission loses exactly one life; never two for the same round.
- One remaining non-forfeited player with lives wins. If no one survives a simultaneous elimination, the match is a draw. Eliminated players may watch, but cannot submit or influence reviews.

Camera-only UI cannot prove a photo was freshly captured against a modified client. Do not promise verified capture provenance or automatic prompt recognition.

### Photo Battle

- All non-forfeited match players can submit each round; no life elimination.
- Reveal photos in a server-selected, stable shuffled order using opaque entry IDs, without author IDs or names during voting.
- Each eligible player gets one confirmed vote, cannot vote for their own photo, and cannot change it. Players may vote even if they missed submission.
- If fewer than two valid photos exist, skip voting and award zero points for that round.
- Each vote is one point for the photo's author. A missing vote awards nothing and does not block progression after the deadline.
- Publish authors and per-entry totals at summary, not during voting.
- After the configured number of rounds, highest cumulative score wins; equal highest scores produce shared winners. If all players forfeit, record an abandoned match rather than a fabricated winner.

Automatic challenge success is user-agreed. Other defaults, including timing and draw handling, remain proposed. Explain them in the mode instructions before implementation is considered ready.

## 5. Database changes

Keep the existing initial migration intact. Add new numbered migrations; do not ask the user to rerun or replace the lobby migration.

| Entity | Important fields / constraints |
| --- | --- |
| `party_rooms` additions | `current_match_id`; extended status; revision remains the public event signal |
| `game_matches` | Room ID, frozen mode/settings, status, creator, start/finish times, outcome/winner IDs |
| `game_players` | Match ID + user ID unique; display-name snapshot, lives, score, forfeited/eliminated state |
| `game_rounds` | Match ID + round number unique; current prompt, phase, start/deadline, settled timestamp |
| Private entry/upload records | Round ID + author unique; opaque entry ID/object path, reservation/commit timestamps, validation state |
| Private challenge records | Round + entry + challenger unique; server timestamp; one rejection effect per entry |
| Private vote records | Round + voter unique; target entry; server timestamp |
| Private operation records | Actor + request ID unique for retry-safe Start, submission and rematch operations |
| Private media cleanup queue | Object path, eligible deletion time, attempts and completion state |

Match players are separate from `party_members`. Leaving a party must not delete historical submissions, vote records or the roster needed to calculate its match result.

Only safe room metadata is directly readable. Keep ownership mappings, unrevealed entries, votes and hidden results out of `party_rooms`. Replace generic `to_jsonb(row)` projections in live snapshots with explicit allowed fields before adding sensitive game fields.

Update `party_snapshot`, `party_current`, join, leave and settings functions as part of the migration: they currently assume every readable room is a lobby. Restore active matches instead of raising a lobby-only error. New joiners are refused while playing. Lobby expiry must not silently abort an active match; handle match duration and media retention separately from the existing 24-hour lobby expiry.

## 6. Client-facing operations

Names below describe the intended API; implementation may combine related operations without changing the validation boundaries.

| Operation | Server checks and result |
| --- | --- |
| `game_start(room_id, expected_revision, request_id)` | Host, lobby, 2–8 members, all ready; freeze settings/roster and create countdown |
| `game_snapshot(room_id)` | Member; return phase-appropriate data and `server_now` |
| `game_advance(room_id, match_id, round_id)` | Member; transition only when server conditions/deadlines permit |
| `game_reserve_upload(round_id, request_id)` | Eligible player; submission phase before deadline; reserve one opaque upload path |
| `game_submit(round_id, entry_id, request_id)` | Correct owner/phase; uploaded object exists with allowed size/type; finalize once before deadline |
| `game_challenge(round_id, entry_id, request_id)` | Eligible non-author; challenge phase before deadline; reject photo once, never double-charge lives |
| `game_vote(round_id, entry_id, request_id)` | Eligible voter; voting phase; not self; one vote |
| `game_forfeit(match_id)` | Caller only; preserve history, remove future participation, transfer host if needed |
| `game_rematch(room_id, match_id, request_id)` | Host; finished match; reset lobby readiness, preserve completed match record |
| `game-media` Edge Function | Verify caller JWT and database authorization; return short-lived URLs for permitted entries |

All database mutation functions restrict execution to authenticated callers and use a fixed search path. Security-definer functions perform their own full authorization; they must not assume RLS will protect their privileged queries.

## 7. Photo upload, access and anonymity

Use a **private** Supabase Storage bucket, for example `game-photos`. Bucket limits: JPEG only, hard maximum 1 MB per file. Resize/compress on the device to a target around 200–300 KB, remove unnecessary metadata, and keep a local preview until submission succeeds. Verify the needed Expo image-processing API against the project's SDK documentation during implementation.

Upload sequence:

1. Reserve an entry with an opaque path such as `match_uuid/round_uuid/random_uuid.jpg`; never put a name or user ID in the filename.
2. Upload using the player's own authenticated client and a tightly scoped Storage insertion policy. The path must match their reserved entry. Disable overwrites/upserts of finalized uploads.
3. Call the authenticated media function to validate the uploaded bytes as a bounded-size JPEG, rather than trusting a filename or caller-supplied MIME type. It records a passed validation through a service-only database operation that players cannot invoke.
4. Finalize through `game_submit`. Upload completion alone is not a submission. The server requires passed validation and verifies object owner/path, stored size/type and deadline.
5. Once finalized, it is immutable. Failed or late uploads are not counted; orphaned objects enter cleanup. Retry a successful finalization using the same request/entry ID.

Storage and database writes are not one atomic transaction. Explicit reservation/finalization and reconciliation handle a network failure between them. An upload received before the deadline but finalized afterward is late; tell users to leave upload time.

Before reveal, each client can access only its own preview/submission plus aggregate progress. Do not expose another player's object path, author mapping, signed URL or raw entry record. Publish room revisions, not raw submission/vote events.

For shared images, use an authenticated Edge Function to verify membership and phase, authorize the requested entry and create short-lived download URLs server-side. This prevents granting broad client access to Storage metadata that could reveal Battle authors. A service-role key stays only in the Edge Function environment, never in Expo.

Battle responses reveal only opaque entry IDs, photos and `is_mine` until summary. Do not include author IDs in nested records, URLs, logs, realtime messages or accessible metadata. Photos themselves can identify a person; this is concealed authorship during voting, not a guarantee of personal anonymity. Validate against the actual Storage API, not merely the visible labels.

Signed URLs are bearer links and remain usable until they expire. Use short expirations, refresh on demand, and acknowledge that leaving a room cannot revoke an already issued link instantly. Downloaded images cannot be recalled.

## 8. Disconnects, departures and recovery

- Browser refresh/network loss does not forfeit. Persisted guest identity restores the current match snapshot.
- Closing a tab does not remove its member. Missing submissions lose lives according to normal deadlines; missing votes/reviews expire normally. Another member can request advancement.
- Presence indicators may be added for convenience but are not authority for score, membership or automatic forfeits.
- Explicit Leave during a match requires a forfeit confirmation. The player cannot rejoin that match to reset lives/score. They may join a later match after it finishes.
- A forfeiting player's current-round photo/vote is excluded from scoring while the round is unsettled. A challenge validly accepted before that player forfeits remains effective; forfeiting cannot undo it. Settled rounds remain immutable. Record the forfeit in the same transaction as any resulting settlement.
- Transfer host to the earliest-joined remaining non-forfeited member. No client-only host election.
- One remaining non-forfeited player wins by forfeit, irrespective of mode. No remaining players means abandoned. Survival simultaneous elimination still uses the draw rule above.
- Eliminated spectators retain read access while party members, but cannot submit, review or vote.
- Losing a guest token means losing that guest identity. Do not pretend an invite code alone proves ownership of an existing player.

## 9. Free-plan usage and retention

Use the current Supabase Free plan, not a billing upgrade. Its allowances include 1 GB Storage, a 500 MB database, 5 GB egress, 200 peak realtime connections and 2 million realtime messages monthly; check the current dashboard because quotas can change. This is suitable for a small class demonstration, not a promise of unlimited free play.

One eight-player, five-round match at 300 KB per photo stores roughly 12 MB. If every photo is downloaded once by seven opponents, image transfer alone is roughly 84 MB. Repeated games, retries and refreshes consume additional bandwidth. Compressing files and reusing cached images matters as much as limiting stored bytes.

Use the existing room-revision subscription and snapshot-on-event pattern. Keep local countdown ticks off the database and use conservative recovery polling only while the game is active.

Implemented retention policy (requires the deployed cleanup function and schedule):

| Photo category | Eligible for deletion |
| --- | --- |
| Finished match | Fifteen minutes after match completion, allowing time to view the results |
| Uploaded but never submitted | One hour after reservation/upload |
| Abandoned match | After 24 hours without a committed game action; server marks it abandoned first |
| Active match | Never delete committed photos merely because a browser closes |

When a match finishes, the database records a media-expiry time and adds its objects to a durable cleanup queue. The results screen shows that photos are temporary. A new rematch has a different match ID and separate files, so old-game cleanup cannot remove new-game photos.

Configure Supabase Cron to invoke a protected cleanup Edge Function every fifteen minutes. While the project is running and the job is healthy, finished-game photos are normally removed 15–30 minutes after completion. This is eventual cleanup, not a guaranteed exact deletion time; outages, paused projects and retries can delay it. Cleanup does not depend on anyone leaving a page open.

The function claims a bounded batch of due objects, rechecks eligibility and calls the **Storage API** to delete the actual files. Deleting only storage/database metadata with SQL can leave the file orphaned. Mark items complete only after successful removal (already-absent objects count as success); retain failed work for retries and record failures. Partial batch success must not cause undeleted files to be marked complete.

The implemented job token is generated inside the migration and stored in an RLS-protected `private.game_config` table. The cleanup SQL helper reads it server-side, and service-only database functions validate it for the Edge Function. It is never copied into Expo. Neither publishable-key possession nor a normal guest session authorizes bulk deletion. Keep names/scores without retaining photos indefinitely. Document manual cleanup as a fallback until the deployed schedule and an actual file-deletion test pass; do not label cleanup automatic before those checks.

No AI judging, SMS login, separate paid server, or paid Supabase feature is required by this plan. Web hosting remains separate from the game backend. Free project inactivity pauses remain a consideration for scheduled class demos.

## 10. File-level implementation

- `supabase/migrations/`: additive match schema, RPCs and policies; a later migration adds the private bucket and Storage permissions.
- `supabase/functions/game-media/`: media authorization, bounded image-content validation, and signing. Cleanup can use a separate function.
- `iHunt/src/multiplayer/`: new typed match snapshot, network service, provider and phase screens. Keep it separate from the local demo reducer.
- `iHunt/src/party/`: add real Start eligibility, active-match recovery and status-driven navigation; remove the lobby-only coming-next notice once the relevant game stage is functional.
- `iHunt/src/app/`: add an explicit Expo Router multiplayer route, e.g. `match.tsx`; it restores from the provider/server rather than accepting untrusted state in route parameters.
- `iHunt/src/game/engine.ts`: retain the solo demo. Reuse display components and rule examples, not the hardcoded player IDs or simulated opponent timers for network play.
- `iHunt/src/ui/`: extract shared prompt/countdown/photo/results presentation where practical.

## 11. Delivery stages and acceptance gates

| Stage | Scope | Must pass before calling it done |
| --- | --- | --- |
| 1. Shared match lifecycle | Start/readiness, roster, countdown, prompt, server clock, snapshot and reconnect | Two browsers enter the same round; double Start creates one match; guest cannot Start; refresh preserves deadline |
| 2. Real media and submissions | Private bucket, compression, reservation/upload/finalization, phase-filtered access, cleanup queue | Two devices submit real photos; no early access; late/duplicate/foreign submissions rejected; upload retry works |
| 3. Complete Album Hunt | Automatic-success challenges, one-time life settlement, summaries, elimination/draw, winners, rematch | A full two-player game finishes with identical results; repeated challenges/concurrent advances cannot double-charge lives |
| 4. Live Hunt | Reuse survival rules; camera-only UI and permission/error recovery | Real-phone camera flow tested; capture-only limitation described honestly |
| 5. Photo Battle | Anonymous entries, hidden votes, scoring, ties and final standings | API/Storage metadata cannot expose another author during voting; self/duplicate/late votes rejected; all clients agree on totals |
| 6. Reliability and handoff | Forfeits, host departure, recovery, retention job, usage checks and setup guide | Refresh/network interruption/host departure tests pass; cleanup actually removes files; setup is reproducible |

Stage 1 alone is a synchronized round demonstration, not a complete playable game. **Stage 3 is the first end-to-end playable multiplayer milestone.** Do not present a Start button that launches independent local demo games as multiplayer.

## 12. Verification and deployment

Extend the existing embedded PostgreSQL tests for phase transitions, membership, all-ready checks, valid settings, stale-round requests, late actions, retry IDs, simultaneous settlement, elimination/draw, host transfer and rematch history.

Add live Supabase checks for RLS, Storage access, upload finalization and Realtime. Test signed media access with owner, opponent and outsider identities. Probe author leakage through database reads, object metadata, response shapes and events. Embedded PostgreSQL cannot prove Storage/Edge behavior.

Use two isolated browser contexts for the full path: create/join → ready → host starts → matching prompt/deadline → each submits → review/vote → same summary → finish/rematch. Cover eight-player capacity, a missed submission, two simultaneous final votes, deadline-boundary actions, dropped/retried requests, refresh mid-round, host forfeit, all players offline and resume, and all players leaving. Use physical phones for camera/library behavior.

Run typecheck, lint, game/database tests and the applicable live/browser checks at each completed stage. Do not require screenshots or tests that merely repeat a simple UI implementation; focus on cross-client behavior and authorization.

Prepare and locally test each migration before giving the user exact SQL Editor steps. Reconcile the manually applied initial migration with remote migration history before enabling automatic GitHub deployment. Verify the actual repository connected to Supabase: the earlier dashboard showed a fork, while this checkout's origin pointed to the team repository. Use the connected Supabase plugin if available; otherwise guide the user through the SQL and Edge Function dashboard steps without requesting their database password or putting privileged keys in the app. No paid upgrade is part of the deployment.

## References

- [Supabase database functions](https://supabase.com/docs/guides/database/functions)
- [Supabase Storage buckets and restrictions](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Private downloads and signed URLs](https://supabase.com/docs/guides/storage/serving/downloads)
- [Current Supabase plan limits](https://supabase.com/pricing)
- [Delete actual Storage objects through the API](https://supabase.com/docs/guides/storage/management/delete-objects)
- [Schedule cleanup Edge Functions with Cron](https://supabase.com/docs/guides/functions/schedule-functions)
