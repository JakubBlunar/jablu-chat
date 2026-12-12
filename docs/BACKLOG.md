# Scalability and reliability backlog

Part of the [Jablu documentation](./README.md).

For the delivered interactions, measurements and remaining device checks, see the [web, mobile and desktop UX backlog](./UX_BACKLOG.md).

These are planned initiatives, not implemented features or capacity guarantees.
The recommended order is measurement, durable delivery, then worker isolation.
Client efficiency can proceed independently once measurements are available.

## Completed foundation

Notification delivery already has batched permission and preference lookups,
bulk durable writes in batches of 100 recipients, atomic coalesced and mention
counters, batched retention cleanup, and push delivery limited to 20 concurrent
requests per API process. PostgreSQL regression tests cover 5,000 recipients.

See [notification fan-out and resource limits](./NOTIFICATIONS.md#fan-out-and-resource-limits).
These correctness tests are not a sustained-load benchmark. The push consumer
and message-notification fan-out still share the API process and database.

## Planned work

| ID | Priority | Status | Initiative |
| --- | --- | --- | --- |
| [SCAL-001](#scal-001-load-testing-and-observability) | P1 | Planned | Load testing and observability |
| [SCAL-002](#scal-002-durable-retry-safe-notification-jobs) | P1 | Planned | Durable, retry-safe notification jobs |
| [SCAL-003](#scal-003-separate-notification-worker) | P1 | Planned | Separate notification worker |
| [SCAL-004](#scal-004-live-update-and-client-refresh-efficiency) | P2 | Planned | Live-update and client refresh efficiency |
| [SCAL-005](#scal-005-operational-safeguards-and-overload-behavior) | P2 | Planned | Operational safeguards and overload behavior |

P1 establishes measurable, reliable delivery. P2 reduces amplification and
improves operations. No additional server, clustering or API replicas are
assumed; add infrastructure only when measurements justify it.

## Architecture review, 12 December 2026

Reviewed on `main` against the local dev stack (Postgres 16, Redis, Vite on
port 5173, Nest on the dev API port). The signed-in journeys used the admin
Playwright account. The database held 15 users, 4 servers, 18 channels, 20
memberships and 1,394 messages (47 MB). The busiest channel, `memes` on
`[Seed] Test Server`, had 203 messages.

These items are independent of SCAL-001. ARCH-001 and ARCH-002 are already
visible on this dataset. The later items are structural and should wait for a
larger server only where the acceptance criteria say so.

| ID | Priority | Status | Initiative |
| --- | --- | --- | --- |
| [ARCH-001](#arch-001-one-history-fetch-per-channel-open) | P1 | Planned | One history fetch per channel open |
| [ARCH-002](#arch-002-one-refresh-per-connect-and-channel-switch) | P1 | Planned | One refresh per connect and channel switch |
| [ARCH-003](#arch-003-shorter-plain-text-send) | P2 | Planned | Shorter plain-text send |
| [ARCH-004](#arch-004-roster-payloads-that-grow-with-membership) | P2 | Planned | Roster payloads that grow with membership |
| [ARCH-005](#arch-005-explicit-database-pool-budget) | P2 | Planned | Explicit database pool budget |
| [ARCH-006](#arch-006-one-authorization-pass-per-reaction) | P2 | Planned | One authorization pass per reaction |
| [ARCH-007](#arch-007-lighter-saved-messages) | P2 | Planned | Lighter saved messages |
| [ARCH-008](#arch-008-inbox-scan-bounded-by-the-page) | P2 | Planned | Inbox scan bounded by the page |
| [ARCH-009](#arch-009-uploads-leave-memory-after-they-hit-disk) | P2 | Planned | Uploads leave memory after they hit disk |

### Measured and left in place

- Opening `memes` rendered 50 message shells and mounted 15 of them. The 250-message window and parked rows are doing their job at this history size.
- A channel search for `the` used the content GIN index and the channel index together. Execution was 1.2 ms and the matching `count(*)` was 0.15 ms on 203 messages. Offset search and a full match count are the shape to revisit once a channel is large; they are not a current bottleneck.
- A short text insert executed in 4.2 ms. In-app notification writes ran after the insert and did not block the composer. Link previews and push are already off the acknowledgement.
- Presence, voice roster and socket rooms stay in the API process. That matches the assumption in SCAL-003. Connect still joins each visible channel and DM with its own awaited room join; at 18 channels and 25 conversations that cost did not show up in the session.
- Two local migrations were pending when the session started (`reaction` notification kind and the account notification switch). The unread-count request returned 500 until they were applied, because the count filters on `kind <> 'reaction'`. The migrations are in the repo; this was a stale local database, not a new code defect.

A second pass opened saved messages, the inbox, and `forum-mobile`. Friends, the leaderboard, and the events list are already paged or bounded. Two shapes are real but not worth scheduling on this dataset:

- Activity sharing loads every member of each shared server when a report changes, and again at least every 30 seconds while one is active. The desktop client is what sends those reports. The local servers have at most 13 members.
- The DM link panel scans message text with a regex and counts every match. That is the same shape as message search, and this pass did not open the panel.
- A forum list is already a keyset page. After that query, each post still loads every reaction user, and a separate grouped count supplies the reply total. `forum-mobile` has 8 posts and 3 reaction rows, so this sat inside the 48 ms first fetch. Revisit it when a post collects a long reaction list. The duplicate request is covered by ARCH-001.

## SCAL-001: Load testing and observability

The [Docker notification fan-out benchmark](../tests/performance/notification-fanout/README.md) measures unrelated chat reads, acknowledgements and live delivery during 5,000-member announcements. It includes the local baseline, workload and reproduction commands.

**Goal:** Measure the real cost of background work and verify that ordinary
requests stay responsive while notifications are being delivered.

**Scope**

- Build a repeatable load-test harness against an isolated test deployment.
- Combine normal browsing/history requests with steady text chat, large-group
  fan-out, mass mentions and reconnect bursts.
- Include a channel with 5,000 members while varying how many are connected:
  offline members still contribute durable-notification work.
- Record API p95/p99 latency, errors, message acknowledgement and live-delivery
  latency, queue depth and oldest-job age, database connection wait time and slow
  queries, event-loop delay, CPU and memory.
- Distinguish text/socket capacity from voice/video and media bandwidth.

**Acceptance criteria**

- Document workloads, dataset/group sizes, message rates, test duration,
  concurrent connections, hardware and software versions so runs are comparable.
- Save a baseline and define latency, error and queue-recovery budgets before
  using the harness to approve later optimizations.
- Measure normal API requests during fan-out, not just notification throughput.
- Verify whether queue depth and memory stabilize under sustained load and how
  long the backlog takes to drain after a burst.
- Do not include message content, push endpoints, credentials or unbounded
  per-user labels in metrics.

**Prerequisites:** None. This is the recommended next implementation.

## SCAL-002: Durable, retry-safe notification jobs

**Goal:** Survive restarts and partial failures without losing notification
work or incrementing counts twice.

**Scope**

- Replace fire-and-forget delivery with durable jobs for applicable message and
  non-message producers.
- Make job creation atomic with the originating database change, for example
  through a transactional outbox.
- Replace destructive dequeue-before-processing with claim/acknowledgement,
  recovery of interrupted jobs, retry backoff and visible failed-job handling.
- Define event-level deduplication and ordering for each recipient. A coalesced
  conversation/channel key alone is not sufficient to identify a retried event.
- Retain expiry handling for time-sensitive notifications such as calls.

**Acceptance criteria**

- A restart after message commit but before processing does not lose the job.
- A crash after a partial recipient batch can be retried without duplicating
  durable records or incrementing coalesced counters again.
- Test recovery after database, Redis and transport failures, including bounded
  retries and an inspectable terminal-failure state.
- Preserve permission checks, muting, quiet hours, read boundaries and delivery
  ordering; define push's at-least-once/duplicate-delivery expectations explicitly.
- Use the SCAL-001 workload to check delivery latency and queue recovery.

**Prerequisites:** Define delivery/idempotency semantics before worker extraction;
use the SCAL-001 baseline for performance validation.

## SCAL-003: Separate notification worker

**Goal:** Keep fan-out and push transport off the API's JavaScript event loop.

**Scope**

- Add a separately runnable worker, initially on the same VPS.
- Process durable notification jobs with bounded concurrency and a separate,
  explicitly budgeted database connection pool.
- Define how workers obtain current engagement, permissions and preferences;
  do not trust stale authorization information stored in queued payloads.
- Route committed badge/socket updates back to connected clients rather than
  relying on the API's in-process event bus.
- Support graceful shutdown and interrupted-job recovery.

**Acceptance criteria**

- No duplicate consumers or inline fan-out remain in the API accidentally.
- Worker restarts do not lose jobs or corrupt counts, including partial batches.
- Cross-device badges and push suppression still work across process boundaries.
- Worker saturation remains within the API latency/error budgets from SCAL-001.
- Document worker deployment, pool/concurrency limits, health checks and shutdown.
- Explain that process isolation does not isolate shared CPU, database, disk or
  bandwidth; do not present a same-VPS worker as a complete resource guarantee.

**Prerequisites:** SCAL-002 delivery guarantees and the SCAL-001 baseline.

## SCAL-004: Live-update and client refresh efficiency

**Goal:** Avoid turning one socket event into a burst of redundant API requests.

**Scope**

- Measure existing badge/read-state throttling and refresh behavior before
  adding more coalescing.
- Coalesce repeated invalidations and avoid refetching unchanged data.
- Audit recipient scope for message, mention and presence broadcasts.
- Smooth reconnect and presence bursts while retaining eventual consistency.

**Acceptance criteria**

- Measure socket traffic and follow-up HTTP requests per event before and after.
- Reduce amplification under the SCAL-001 scenarios without losing final state.
- Preserve unread counts, cross-device read cleanup, notification navigation,
  permission filtering and reconnect reconciliation.
- Check large mention lists and multiple sessions per user, not just one client.

**Prerequisites:** SCAL-001 measurements. Can proceed independently of SCAL-002
and SCAL-003.

## SCAL-005: Operational safeguards and overload behavior

**Goal:** Detect saturation early and let background work slow down before
ordinary requests become unusable.

**Scope**

- Alert on growing/aging queues, exhausted database pools, high error rates and
  event-loop delay using thresholds informed by SCAL-001.
- Monitor database, attachment and Redis disk/memory growth and document
  retention and backup/restore expectations.
- Define backpressure and failure reporting instead of silently dropping work.
- Document graceful shutdown, retry inspection and safe recovery procedures.

**Acceptance criteria**

- Alerts distinguish a temporary burst from a sustained, non-draining backlog.
- Deliberate overload and service interruptions produce visible, documented
  behavior with bounded concurrency and retry activity.
- Recovery follows SCAL-002 idempotency rules rather than blindly replaying
  partially completed fan-outs.
- Operational procedures include safe shutdown and recovery of the SCAL-003
  worker once it exists.
- Update the [deployment guide](./DEPLOYMENT.md) with delivered monitoring,
  limits and recovery instructions.

**Prerequisites:** SCAL-001 for thresholds; coordinate job recovery and worker
procedures with SCAL-002 and SCAL-003.

## ARCH-001: One history fetch per channel open

**Goal:** Opening a channel downloads its latest page once.

**Measured**

Switching into `memes` while the socket was already connected issued
`GET /api/channels/:id/messages?limit=50` twice, in 41 ms and 28 ms. The same
pair happened for the channel selected when the seed server was opened.
Navigation loads history in `loadHistory`. After that load finishes,
`useChannelSocketSync` receives the `channel:watch` acknowledgement and calls
`revalidate`, which requests the same 50-message page again.

Opening `forum-mobile` did the same thing to the post list:
`GET /posts?sort=latest_activity&limit=25` returned in 48 ms and then 19 ms.
The forum store loads the list from `init`, and the watch acknowledgement
calls `fetchPosts` again once `channelId` matches.

**Scope**

- Keep the watch acknowledgement. It is what repairs a stale cached page and a
  revoked channel.
- Skip the second fetch when the page just loaded for that channel and nothing
  has marked it stale.
- Apply the same rule to DM watch acknowledgements and to the forum post list.

**Acceptance criteria**

- On the local admin journey, opening a server and then switching to a second
  text channel produces one history request per channel.
- Opening `forum-mobile` produces one post-list request.
- A page marked stale, including after reconnect, still revalidates.
- Scrollback, jump-to-message and the 250-message cap keep their current tests.

**Prerequisites:** None.

## ARCH-002: One refresh per connect and channel switch

**Goal:** A connect or a channel switch refreshes each shared document once.
This is the client half of [SCAL-004](#scal-004-live-update-and-client-refresh-efficiency),
with a baseline already taken on the local app.

**Measured**

A cold load of `/channels/@me` made 16 API calls. These documents were fetched
twice:

- `GET /api/dm`, from the DM sidebar effect and again from the socket `connect` handler.
- `GET /api/read-states`, from `connect` and again from `presence:init`. The
  refresh scheduler starts the first call and then runs a trailing call because
  the second request arrives while the first is in flight.
- `GET /api/notifications/unread-count`, from the bell and again from `connect`.
  The in-flight guard only collapses calls that overlap.

Switching to `memes` then added a bot-command lookup, two history requests
(ARCH-001), one acknowledgement, another unread count, and two more read-state
documents. Acknowledging with a message boundary always calls `fetchAll()`.

Each read-state document resolves visible channels and then runs a lateral
unread count, capped at 100 messages, for every visible text and forum channel.
The Postgres log showed that permission lookup twice within about 1.5 s of one
short send. On this database each lookup was about a millisecond. The cost
grows with channel count and unread depth, and it runs on every switch.

**Scope**

- One DM list fetch per connect. Share an in-flight request the way the unread
  count already does.
- Treat connect and `presence:init` as one read-state refresh, not a leading
  call plus a trailing call.
- After a boundary acknowledgement, update the acknowledged channel locally
  unless another device or a missed event needs the full document.
- Keep the lateral cap and the permission filtering. This item reduces how
  often the query runs.

**Acceptance criteria**

- Repeat the cold `/channels/@me` load and the seed-server channel switch.
  DM list, read states and unread count each appear once per journey, plus a
  later call only after a real change.
- Unread badges, mention badges, cross-device read cleanup and inbox catch-up
  still match the current tests.
- Record the read-state query time on the same database before and after.

**Prerequisites:** None. Feed the before/after request counts into SCAL-004
when that measurement harness exists.

## ARCH-003: Shorter plain-text send

**Goal:** The sender's acknowledgement waits on the message insert and the
live emit, and on little else.

**Measured**

A short text insert executed in 4.2 ms. Notification rows were written after
that insert. Link previews and push are already detached from the
acknowledgement.

The acknowledgement still waits, in order, on channel and membership
authorization, an AutoMod rule query, mention parsing, the insert, and — when
the message has an `@` or is a reply — mention permissions and the reply
target. AutoMod loads every enabled rule for the server on every send,
including servers with no rules. The insert uses the full message include
inside the transaction: reactions, poll votes, the thread count and the latest
thread reply. A brand-new plain message has none of those.

**Scope**

- Cache AutoMod rules per server and drop the cache when a rule is saved.
- Return the created message without the empty relation queries. Keep the
  history include on reads, where those relations are real.
- Leave mention and reply checks on the acknowledgement. They decide the
  payload other clients receive.
- Leave notification fan-out, link previews, XP and push off the acknowledgement.

**Acceptance criteria**

- A plain send with no rules, mentions or reply issues no AutoMod table read
  and no reaction, poll or thread query.
- A server with a word filter still blocks and flags as it does today.
- Mention, reply, thread and link-preview delivery stay covered by the current
  gateway tests.
- Compare the statement list of one plain send before and after.

**Prerequisites:** None.

## ARCH-004: Roster payloads that grow with membership

**Goal:** Editing one server profile, and opening server settings, does not
download every member.

**Measured**

The signed-in servers have 1 to 13 members, so the session did not spend
noticeable time here. The code path is still unbounded:

- The sidebar loads `/roster` in pages of 500 and keeps requesting until
  `nextCursor` is null, then holds every member in the client store.
- If the selected server's store does not already contain the profile,
  `ServerProfileModal` calls `GET /api/servers/:id/members`. That handler loads
  every member with user fields and roles, then the dialog keeps one row.
- `GET /api/servers/:id` embeds the same full member list. The web navigation
  path does not call it; the response is still available to any client.

**Scope**

- Load the signed-in user's own member row for the profile dialog.
- Keep paged roster fetches for the member sidebar, and stop once the sidebar
  has the pages it can show. Mention autocomplete can request a filtered page
  instead of requiring the full list first.
- Remove the member collection from the single-server response, or replace it
  with the same paged roster.

**Acceptance criteria**

- Opening the server profile issues one member read for the current user.
- A server with more than 500 members does not fetch every later page during
  the initial sidebar paint.
- Role colors, presence groups, timeouts and the member settings tab still
  show the members they already show in tests.
- The 13-member seed server still lists every member it lists today, because
  they fit in one page.

**Prerequisites:** None. Validate the large-server case with a fixture or when
SCAL-001 has a 5,000-member dataset. Do not block the single-member profile
fix on that dataset.

## ARCH-005: Explicit database pool budget

**Goal:** Interactive queries and background fan-out share a pool whose size
and statement timeout are chosen, not inherited.

**Measured**

`PrismaService` builds `new Pool({ connectionString })`. node-pg then uses its
default maximum of 10 connections and no statement timeout. Sends, the
read-state query in ARCH-002, search, insights and notification writes all
take connections from that pool. Nothing in the local session exhausted it.

**Scope**

- Set the pool maximum, idle timeout and connection timeout in configuration,
  with defaults that fit the 2-vCPU deployment.
- Set a statement timeout that protects ordinary requests. Keep the
  5,000-recipient notification tests and the storage worker on a path that
  can use a longer limit.
- Document the numbers in the deployment guide next to the other resource
  limits.

**Acceptance criteria**

- The running API logs or exposes the configured pool maximum.
- A deliberately slow statement is cancelled with the configured timeout, and
  the connection returns to the pool.
- The notification fan-out regression and the cleanup safety tests still pass
  with the defaults.
- SCAL-005 uses these numbers when it defines alerts. Shipping the timeouts
  does not wait on the load harness.

**Prerequisites:** None. Coordinate the published numbers with SCAL-005.

## ARCH-006: One authorization pass per reaction

**Goal:** Adding or removing a reaction authorizes the channel once and writes
the reaction row.

**Measured**

The web client emits `reaction:toggle`. The gateway loads the message's
channel, checks that the channel is not archived, and checks send permission
and mute. That check loads the channel, the member, and the role overrides.
`toggleReaction` then loads the whole message row, checks membership and view
permission (channel, member, and role overrides again), looks up the existing
reaction, and writes it.

`setManyReactions` writes a batch in one transaction. A single click does not,
and the gateway still runs the send check before that batch as well.

**Scope**

- Collapse the click path to one message read, one permission decision
  (archive, send, mute, and membership), and one reaction write.
- Keep grouped reactions on the single transaction they already use.
- Keep reaction notifications and the socket emit on the add path.

**Acceptance criteria**

- A reaction click issues one message read, one permission decision, and one
  reaction write.
- Retrying the same emoji still toggles once.
- Permission denied, archived channels, timeouts, and DM membership keep their
  current tests.

**Prerequisites:** None.

## ARCH-007: Lighter saved messages

**Goal:** Opening saved messages costs about as much as one history page of
the same length.

**Measured**

The admin account has 2 bookmarks. `GET /api/bookmarks` took 41 ms, the same
range as a 50-message channel page on this database. The query loads the
author, content, attachments, channel name, and link previews, which the
panel renders. After that, each bookmark calls `getChannelPermissions`, which
reloads that member's roles and the channel overrides. A DM bookmark adds
another membership read.

Startup only fetches bookmark ids. This cost is the saved-messages panel.

**Scope**

- Resolve view permission for the distinct servers and conversations on the
  page in one batch.
- Keep the cursor, and keep omitting a bookmark from a channel the user can
  no longer see.

**Acceptance criteria**

- Two saved messages in one server produce one permission lookup.
- The panel still receives author, content, attachments, channel name, and
  link previews.
- Revoked channels and left DMs stay hidden, covered by the current bookmark
  tests.

**Prerequisites:** None.

## ARCH-008: Inbox scan bounded by the page

**Goal:** Opening the inbox reads the conversations on the requested page,
not every unmuted channel and DM.

**Measured**

`GET /api/inbox?view=unread&limit=30` took 47 ms. `page()` first loads every
text and forum channel the user belongs to, with notification and read-state
rows, and every DM with all of its members. `unread()` then runs two lateral
message scans for every unmuted channel and DM: one capped at 100 rows for
the count and the first ids, and one for the latest timestamp. The panel
returns at most 30 groups.

The inbox does not refetch this on every message. `bump()` only marks the
panel stale until it is opened.

**Scope**

- Keep the 100-message cap and the muted-channel exclusion.
- Ask the database for the first page of conversations ordered by latest
  unread activity, and stop once `limit` groups are filled.
- Load DM member names for the conversations on that page.
- Keep mention, reply, and later views correct, including a conversation that
  is marked unread and has no new messages.

**Acceptance criteria**

- On the local admin account, opening the unread inbox issues one inbox
  request and does not scan every DM twice.
- A fixture with more conversations than the page size returns the same first
  page as the current query, including marked-unread and muted exclusions.
- Catch-up, later, and the unread counts in the panel keep their current tests.

**Prerequisites:** None. The lateral cap can stay until the page-bounded query
replaces it.

## ARCH-009: Uploads leave memory after they hit disk

**Goal:** A large attachment does not occupy a full extra copy in the API
process while it is being saved.

**Measured**

This pass did not upload a file. The code path is visible without one.
Attachment uploads accept up to 50 MB. Multer keeps that body in memory, and
image processing runs `sharp` on the same buffer. Animated and still images
can decode far beyond the file size. Processing is already limited to 2 at a
time, and uploads to 4, which bounds the pile-up and does not bound the size
of one decoded image. The deployment target is a 4 GB VPS.

**Scope**

- Write the incoming file to disk as it arrives, and run image and video work
  from that file.
- Cap the decoded pixel count before `sharp` expands an image.
- Keep the existing admission limits, the allowed types, and thumbnail
  dimensions.
- Delete the partial file when processing fails or the client aborts, as the
  current path already tries to do.

**Acceptance criteria**

- An image at the size limit is stored and thumbnailed, and the API log shows
  the processing slots unchanged at 2.
- An image whose pixel count is above the cap is rejected without a
  multi-hundred-megabyte decode.
- The current upload tests for type, size, HEIC, GIF, and abort cleanup still
  pass.

**Prerequisites:** None.
