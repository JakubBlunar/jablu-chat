# Backlog

Part of the [Jablu documentation](./README.md).

Jablu is a chat for small communities. Switching servers and channels now
paints the last known sidebar, roster, and forum page, then refreshes them.
Scale work is [parked](#parked-scale) until one community outgrows a single
server.

Delivered interaction work lives in the [UX backlog](./UX_BACKLOG.md).

## Instant switches

A switch shows the last known sidebar, member list, and forum page immediately,
then refreshes them. This stays on the existing memory and IndexedDB cache.
TanStack Query and SWR were not added: messages are a live log with socket
reconciliation, and a second cache would be a second source of truth.

What a switch keeps:

- The newest 50 messages of up to 30 conversations stay in memory. IndexedDB
  keeps 100 of those pages for 7 days, bound to the signed-in account.
- A previously opened server paints its sidebar from memory or disk, then
  refreshes it. A channel the cached permissions hide stays hidden.
- Each server keeps its own first roster page. Presence comes from the socket.
- After the open channel is settled, the other sidebar servers are refreshed
  in the background. Hovering a server starts the same work and does not
  change the open channel.
- A forum reopens on its last unfiltered page. Search, tags, and another
  filter wait for the network.

## Completed in December 2026

Shipped work is listed here. The long specs are removed. CACHE-001 through
CACHE-004 are in the working tree and are not committed yet.

| ID | What shipped | Commit |
| --- | --- | --- |
| ARCH-001 | Opening a channel fetches its latest page once | `4b19215` |
| ARCH-002 | A connect or channel switch refreshes each shared document once | `aac5066` |
| ARCH-003 | A plain send skips empty AutoMod and relation reads | `4d2f875` |
| ARCH-004 | A profile edit and server settings load one member row, not the whole roster | `21037a3` |
| ARCH-005 | The database pool has an explicit size and statement timeout | `38ad551` |
| ARCH-006 | A reaction click authorizes once and writes once | `5406921` |
| ARCH-007 | Saved messages resolve permissions once per server and conversation | `9304573` |
| ARCH-008 | The inbox ranks the requested page, then scans only that page | `8cbabef` |
| ARCH-009 | Uploads stream to disk, and images over the pixel cap are rejected | `278132e` |
| COMM-002 | Saved replies insert into the unsent draft | `eea5c47` |
| COMM-003 | A personal reminder fires once for the person who set it | `eea5c47` |
| COMM-004 | A server profile can hold a note, timezone, sentence, and picture | `eea5c47` |
| COMM-006 | A text or forum channel can show one short note | `eea5c47` |
| COMM-007 | A forum post can mark one reply as the answer | `eea5c47` |
| CACHE-001 | A known server paints its sidebar before the channel request finishes | working tree |
| CACHE-002 | Each server keeps its own first roster page | working tree |
| CACHE-003 | Idle and hover warm the other servers without changing the open channel | working tree |
| CACHE-004 | A forum reopens on its last unfiltered page | working tree |

The three reads left after the architecture review were measured on 12 December
2026 and left in place. On the local database the largest server has 13
members, the largest direct conversation has 21 messages, and a forum page has
6 posts. Activity membership and recipient lookups took 0.03 ms and 0.01 ms.
The direct-message link page and its count took 0.08 ms and 0.05 ms. Forum
reply counts and reaction rows took 0.07 ms and 0.04 ms. A rolled-back fixture
of 5,000 direct messages made the link page 1.7 ms and the count 1.5 ms. Two
thousand replies on one post counted in 0.25 ms. The fixture was rolled back.

## Parked: scale

Do not start these unless a community outgrows one server. The specs stay so
the acceptance criteria are not rewritten later. Notification delivery already
batches permission lookups, writes recipients in batches of 100, and limits
push to 20 concurrent requests per API process. PostgreSQL regression tests
cover 5,000 recipients. Those tests are not a sustained-load benchmark, and
fan-out still shares the API process. See
[notification fan-out](./NOTIFICATIONS.md#fan-out-and-resource-limits).

| ID | Initiative |
| --- | --- |
| [SCAL-001](#scal-001-load-testing-and-observability) | Load testing and observability |
| [SCAL-002](#scal-002-durable-retry-safe-notification-jobs) | Durable, retry-safe notification jobs |
| [SCAL-003](#scal-003-separate-notification-worker) | Separate notification worker |
| [SCAL-004](#scal-004-live-update-and-client-refresh-efficiency) | Live-update and client refresh efficiency |
| [SCAL-005](#scal-005-operational-safeguards-and-overload-behavior) | Operational safeguards and overload behavior |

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

**Prerequisites:** None. Parked until a community outgrows one server.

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
