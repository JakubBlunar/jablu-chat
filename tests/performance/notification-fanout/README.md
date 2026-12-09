# Notification fan-out under ordinary chat traffic

This benchmark runs Jablu's production API image against isolated PostgreSQL and Redis containers. It measures how quickly someone can read or send in one server while someone else posts in a 5,000-member server. The production Compose configuration is independent of this stack.

## Workload

Seven accounts sign in through the API and connect through Socket.IO. The announcement server has one connected sender and 4,999 offline recipients with default notification preferences. In a separate six-member server, five writers take turns sending four messages per second in total. A sixth client watches that channel and requests 50 messages of history ten times per second. Sends and reads follow a fixed schedule, including when earlier requests are still in flight.

Each five-second trial uses one of four conditions. The announcement server stays quiet, receives one plain post, receives one `@everyone`, or receives three `@everyone` posts spaced 500 ms apart. A warm-up exercises both notification write paths. Each measured block runs all four conditions and rotates their order across blocks.

The driver measures HTTP time through receipt of the response body, send acknowledgement time, and time until the separate reader sees the matching message. It verifies the message IDs, the 50-message history response, all 4,999 durable notification rows for each announcement, and the final per-user mention counters. Errors and missing deliveries fail the run. The benchmark preload times the original in-app delivery method through its last committed batch and samples the API event loop every 500 ms. The driver samples the Redis push queue every 100 ms. Queue depth counts waiting jobs and excludes the job currently being processed.

## Reproduce

Run from the repository root with Docker running. The first two commands prepare the host-side driver.

```sh
pnpm install --frozen-lockfile
pnpm --filter @chat/shared build
docker compose -f tests/performance/notification-fanout/compose.yml up --build -d --wait
node tests/performance/notification-fanout/run.cjs
docker compose -f tests/performance/notification-fanout/compose.yml down --volumes
```

The API, PostgreSQL and Redis bind to loopback ports 33015, 55435 and 56385. The driver prints latency percentiles for the first two seconds, the remaining three seconds and the whole trial. Raw samples are written under `.tmp-tests/notification-fanout-*.json`. The final Compose command discards the benchmark database. Start each comparison with a fresh benchmark volume.

The default is eight measured blocks. Set `FANOUT_BLOCKS` for the driver to change this count. To run the diagnostic with web push disabled, set `BENCH_WEB_PUSH=off` in the environment before starting Compose. In PowerShell use `$env:BENCH_WEB_PUSH = 'off'`. Leave it unset or set it to `on` for the default. The enabled run generates temporary VAPID keys and exercises the real Redis push consumer. The fixture has zero browser push subscriptions, so outbound push-provider latency is outside this measurement.

## Local baseline

Measured on commit `3a0d19b` with Node 24.14.1, PostgreSQL 16.13 and Redis 7.4.8. Docker Desktop Engine 29.9.3 had four logical CPUs and 7.8 GiB of RAM on a Ryzen 9 9950X3D host. The API and PostgreSQL each had a one-CPU quota and a 768 MiB memory limit. Redis had 0.25 CPU and 128 MiB. The Node driver ran on the Windows host. Traffic went directly to the API on loopback.

The table shows nearest-rank p95 for unrelated chat operations started in the first two seconds. Eight trials per condition yielded 160 history requests, 64 sends and 64 matching deliveries in that window.

| Announcement traffic | History | Send acknowledgement | Reader delivery |
| --- | ---: | ---: | ---: |
| Quiet | 10.6 ms | 21.2 ms | 20.9 ms |
| One plain post | 54.2 ms | 111.0 ms | 110.9 ms |
| One `@everyone` | 53.9 ms | 81.1 ms | 80.9 ms |
| Three `@everyone` posts | 76.4 ms | 104.5 ms | 104.4 ms |

During seconds two through five, history/send p95 was 10.8/22.3 ms after one mention, versus 10.5/22.1 ms in quiet trials. Three mentions left a longer tail at 25.6/30.6 ms. All 1,600 measured history requests and 640 sends and deliveries succeeded. All expected announcement records and counters were present. The p95 duration of the in-app mention writer was 0.81 seconds for single mentions and 1.43 seconds per mention in a triple. With default preferences, even a plain post writes a coalesced notification for each eligible member.

These measurements cover brief bursts on one machine with a warm application, a small starting history and an almost entirely offline audience. Production network time, thousands of connected clients, provider retries and sustained announcements would add different costs.

### Push processing and the worker decision

Two fresh runs repeated four matched blocks each, first with the normal Redis push consumer enabled and then with web push disabled. Both retained all in-app writes, mention counters, real-time broadcasts and foreground traffic. Each p95 below uses 80 reads or 32 sends started in the first two seconds.

| Announcement traffic | History, push on / off | Send acknowledgement, push on / off |
| --- | ---: | ---: |
| Quiet | 10.8 / 11.0 ms | 20.7 / 24.1 ms |
| One plain post | 54.3 / 28.5 ms | 157.4 / 103.6 ms |
| One `@everyone` | 40.6 / 17.9 ms | 50.5 / 57.8 ms |
| Three `@everyone` posts | 104.8 / 43.7 ms | 169.1 / 61.4 ms |

With push enabled, the sampled queue peaked at 49 waiting jobs after one mention and 84 after a triple, despite zero subscribed devices. All four triple trials saw the queue empty by the 2.55-second sample and at subsequent samples. All three sets of in-app writes finished within 2.54 seconds of the first send. Disabling web push reduced burst contention, especially for triple mentions. Single-mention send p95 varied between runs and showed no improvement in the on/off comparison.

Keep the current Docker layout for this workload. Filter push candidates by registered subscriptions before building queued jobs, keep the delivery-time checks for eligibility, then repeat with a representative mix of subscribed devices. Today the consumer checks unread state and permissions before it discovers whether a recipient has a subscription. If unrelated chat still misses its latency target after that change, or the queue grows across successive bursts, compare a bounded worker against this same workload and resource budget. [Push enqueue and processing](../../../apps/server/src/push/push.service.ts)
