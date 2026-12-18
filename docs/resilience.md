# Delivery resilience

The Node job collects and enriches the digest. One small Cloudflare Worker with SQLite Durable Objects stores editions and private subscription caches, sends frozen emails, checks provider receipts, and monitors the daily deadline. There is no second generator, queue service, database server, or new Platform package. It reuses the pinned Worker Core response readers, email headers, Resend error classification and outbox retry helpers.

## Failure policy

| Failure | Result |
| --- | --- |
| One or a few ordinary feeds fail | Send useful coverage with a notice naming missing sources. At least half of active feeds must load, and a partial edition must contain articles. |
| Fewer than half load, or a partial edition is empty | Save a diagnostic preview, hold delivery and let the monitor report/retry the edition. |
| All feeds load but publish nothing | Send an explicit no-new-articles edition. |
| Optional subscriptions cannot refresh | Use the last validated private cache, up to seven days old, and show its age. Without a valid cache, omit that source with an explicit notice. |
| Feedbin maintenance fails | Continue with direct RSS and any existing Feedbin subscriptions. |
| AI is missing, slow, or unavailable | Keep headlines and original source links. Three systemic provider errors open a circuit; authentication errors stop new calls immediately. |
| Runner dies after collection | A saved headline/link edition is sent when its 12-minute generation lease expires. |
| Provider response is lost or temporary failure occurs | Retry the same frozen payload and idempotency key from durable storage. |
| Already accepted, permanent error, six failed attempts, or uncertainty older than 23 hours | Never automatically resend. Accepted editions retain a permanent receipt; uncertain editions require reconciliation. |

`ALLOW_PARTIAL_DIGEST_SEND=false` restores strict handling of ordinary feed failures. The explicit `--allow-feed-failures` flag enables partial coverage, but never bypasses the minimum-coverage/empty-partial guard. `YOUTUBE_SYNC_REQUIRED=true` intentionally blocks when enabled YouTube refresh fails, including when cached data exists.

## Deadlines and checkpoints

Generation has a nine-minute budget after the process begins: subscription refreshes are bounded child processes (45 seconds per source; Overcast decryption at most 10 seconds), Feedbin maintenance at most 30 seconds, collection at most three minutes, image hydration 20 seconds, embeddings 30 seconds and summaries four minutes. Enrichment deadlines are capped by the remaining overall budget. SDK retries are disabled; summary retries are explicitly bounded. Body reads stay inside request timeouts and size caps.

After collection, heuristic grouping produces a usable headline/link edition saved both locally and remotely. Optional enrichment may replace it only before any send attempt. The final edition is marked ready and delivered immediately. If the generator stalls, a Durable Object alarm promotes the saved draft after its lease expires. If the runner never collected anything, recovery must still wait for a GitHub runner; a schedule cannot manufacture a missing edition during a full GitHub outage.

A production workflow step has a 12-minute limit and a separate concurrency group with a preserved pending queue. Previews/comparisons cannot evict pending production runs. Local dates define adjacent 7 AM cutoffs, giving 23- or 25-hour windows at DST transitions without gaps or overlaps.

## Frozen editions and recovery

A standard daily edition uses `daily-digest/YYYY-MM-DD`; explicitly supplied standard windows use the same key. Nonstandard windows add a hash of both endpoints. A transaction claims the edition before generation. Before contacting Resend, another transaction records the attempt and retains the complete envelope, its SHA-256 hash, window, first attempt time and a short sending lease. The entire envelope, including recipients, subject, HTML, text, reply-to and headers, is immutable after the first attempt.

A provider ID means accepted, not delivered. An alarm checks Resend after five minutes and then every 30 minutes until a terminal delivery result or seven days. Accepted payloads are removed after seven days; small receipt records remain to prevent duplicates beyond Resend's [24-hour idempotency retention](https://resend.com/docs/dashboard/emails/idempotency-keys). Unresolved payloads remain for reconciliation. Payloads are private, capped at 1.5 MB (below the [SQLite Durable Object value limit](https://developers.cloudflare.com/durable-objects/platform/limits/)); a larger edition is held rather than truncated.

With `DIGEST_STATE_URL` and `DIGEST_STATE_TOKEN` exported, inspect a daily edition:

```bash
node scripts/delivery-status.js --date 2026-10-05
node scripts/delivery-status.js --date 2026-10-05 --refresh
```

Retry the normal send command with the same window. It either resumes the saved email, reports that another owner is working, or returns the existing acceptance receipt. It does not regenerate an attempted edition. A 409 changed-payload conflict is permanent; a concurrent-request conflict can be retried. Retry-After is respected within the retry window.

For `review`, inspect Resend's email history. If the provider accepted the frozen email, record the verified receipt:

```bash
node scripts/delivery-status.js --date 2026-10-05 --reconcile VERIFIED_PROVIDER_ID
```

Reconciliation fetches that provider email and checks sender, recipients, subject and HTML against the saved envelope. A mismatch or provider lookup failure leaves the hold intact. This command never sends. If no matching acceptance can be established, keep the edition held; a deliberate replacement is an operator decision, not an automatic retry. Never delete the receipt or change the idempotency key to force recovery.

## Independent scheduling and monitoring

The Worker checks every 15 minutes between 7 AM and 10:59 AM Denver time. At 7 AM it dispatches the GitHub generator if needed, while the original GitHub schedule remains a fallback. It checks today and the preceding two days, never before `START_DATE`, with at most three dispatch attempts per edition per day. Existing drafts, active claims, accepted editions and review holds prevent unnecessary dispatches. Durable alarms send ready/checkpointed emails independently of GitHub.

A failed or timed-out GitHub dispatch response does not prove that the workflow failed to start. The monitor logs a warning and reads the edition state again. Before the 15-minute generation deadline, that dispatch error alone does not create a Cloudflare issue or use the day's attention email. At the deadline, a still-unaccepted edition alerts with its current status and dispatch failure context. An accepted edition uses the normal receipt checks. Retries remain limited to subsequent scheduled checks; an uncertain response never causes an immediate second dispatch. State-service failures are still reported with the operation that failed.

From 7:15 AM, a missing/unaccepted edition produces a deduplicated daily attention email and an error in Worker logs. Bounces, complaints, failures, suppressed mail, missing delivery confirmation and unavailable provider lookups are also reported. Alerts use the same durable sender and are sent only once per day. During a Resend outage, the alert email may also be delayed. Cloudflare [Issues](https://developers.cloudflare.com/workers/observability/issues/) is enabled in the Worker configuration; its separate notification policy sends production errors through Cloudflare. When provisioning another environment, scope the Issues automation to that Worker and trigger on the first occurrence of each issue. Repeated occurrences do not each generate another notification. A single-provider digest sender cannot promise delivery during every provider outage.

7 AM is the generation target, followed by bounded collection/enrichment. It is not a guaranteed exact inbox-arrival time. The independent trigger avoids relying only on GitHub's cron dispatcher, while the checkpoint permits recovery once collection has completed.

## Provisioning and cutover

The [Deploy Delivery Worker workflow](../.github/workflows/deploy-delivery.yml) deploys only `rss-digest-delivery`. Run it manually from `main`. A push runs tests without deploying.

1. Run `npm ci && npm run check` on Node 22. The tests use local workerd and SQLite with external requests intercepted. Merge the reviewed change and check the Test run on `main`.
2. Set the repository variable `CLOUDFLARE_ACCOUNT_ID` and Actions secret `CLOUDFLARE_API_TOKEN`. Grant **Individual Workers Editor** for `rss-digest-delivery` only. In a new account, provision the Worker once with creation access before switching to this scoped token.
3. Configure the repository secrets `DIGEST_STATE_TOKEN`, `RESEND_API_KEY` (send and receipt read), `DIGEST_FROM_EMAIL`, `DIGEST_TO_EMAIL` and `DIGEST_DISPATCH_TOKEN` (Actions write on this repository only). The workflow passes these to Wrangler through a private temporary file. It maps the dispatch token to `GITHUB_DISPATCH_TOKEN` in the Worker. Keep the existing production start date of October 6, 2026 to avoid replaying legacy editions.
4. Record the active version with `npx wrangler deployments list`. Run `gh workflow run deploy-delivery.yml --ref main`. The job runs `npm run check` before exposing credentials to the deploy step. Verify the new version, the existing Durable Object namespace and the 15-minute monitor. The workflow checks receipt access, authentication, durable writes and duplicate claim rejection without sending mail.
5. Set `DIGEST_STATE_URL` to the verified Worker origin. Keep the same `DIGEST_STATE_TOKEN` for the generator and Worker. Run Daily Digest with `dry_run=true` to check generation. Use an ignored `.env.delivery` for [local status checks](operations.md). Only an accepted receipt and provider delivery status establish a live send.

### Exceptional changes and rollback

For changes to storage migrations or delivery guarantees that local tests cannot cover, rehearse in a disposable Worker with its own namespace, synthetic data, test credentials and no cron. Keep production credentials out of it. Remove the temporary resources after verification.

For a code regression, review `npx wrangler deployments list` and run `npx wrangler rollback <known-good-version-id>` only if the earlier version is compatible with the current schema and bindings. Rollback does not restore data. Verify the active version and delivery state before resuming normal operations.

If delivery is in doubt, pause the Worker cron and GitHub schedule first. Check in-flight editions and alarms, which can still run while cron is paused. Reconcile outstanding sends before restoring either trigger. Never replay a frozen edition using the former raw sender.

## Verification

`npm run check` builds the Worker without deploying, runs Node tests (including the actual local Worker runtime), validates the feed manifest and runs offline Jev. Failure coverage includes partial/all-feed outages, hanging and oversized bodies, systemic AI failures, expired budgets, DST boundaries, strict YouTube failures, cached subscriptions, concurrent claims/sends, lost responses, immutable retries, retry limits, provider rejection, malformed success, receipt checks, reconciliation, and persisted receipts across runtime restart. No test sends email or calls an inference provider.
