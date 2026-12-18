# Notification worker deployment

## Architecture

Business writes and their outbox event commit together in PostgreSQL. The API scheduler dispatches outbox events into notification and delivery rows, then publishes delivery IDs to BullMQ as a best-effort accelerator. The dedicated worker consumes those IDs and uses the existing delivery processor and Nodemailer SMTP service. PostgreSQL delivery rows remain authoritative: the scheduler's sweeper retries due rows and recovers stale `PROCESSING` rows after Redis outages, worker restarts, or failed jobs.

Queue jobs use the delivery ID as their stable BullMQ job ID. A retained failed job is retried rather than duplicated; retained completed jobs are removed only if PostgreSQL says that delivery is pending again. Conditional database claims prevent concurrent workers from sending the same currently pending delivery. Email is at-least-once: if SMTP accepted a message but the process died before PostgreSQL recorded `SENT`, a retry may send it again.

## Render services

Create one **Web Service** and one **Background Worker** from the same repository and set the working directory to `Backend`.

| Service | Build command | Start command | Service settings |
| --- | --- | --- | --- |
| Web Service | `npm ci && npm run build` | `npm run start:prod` | Set `NOTIFICATIONS_QUEUE_DRIVER=bullmq`, `NOTIFICATIONS_WORKER_ENABLED=false`, `NOTIFICATIONS_SCHEDULER_ENABLED=true`; health check path `/` |
| Background Worker | `npm ci && npm run build` | `npm run start:worker` | Set `NOTIFICATIONS_QUEUE_DRIVER=bullmq`, `NOTIFICATIONS_WORKER_ENABLED=true`, `NOTIFICATIONS_SCHEDULER_ENABLED=true`; no HTTP health check or `PORT` needed |

The worker entry point creates a Nest application context, starts the existing BullMQ processor, and opens no HTTP server. Both services can run the scheduler safely: outbox and delivery work uses conditional PostgreSQL claims and dedupe keys. Keeping the worker scheduler enabled lets it recover database-backed work if the web service is restarting.

## Shared environment variables

Configure these on both Render services. Use Render environment groups if available.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon pooled PostgreSQL connection string (hostname contains `-pooler`) |
| `DATABASE_POOL_MAX` | Maximum PostgreSQL connections per API/worker process; start with `5` |
| `DATABASE_POOL_CONNECTION_TIMEOUT_MS` | Maximum wait to acquire a PostgreSQL connection; `5000` |
| `DATABASE_POOL_IDLE_TIMEOUT_MS` | Close idle connections after this many milliseconds; `30000` |
| `JWT_SECRET` | At least 32 random characters |
| `JWT_REFRESH_SECRET` | At least 32 random characters |
| `REDIS_HOST` | Upstash **TCP** host; never the REST endpoint |
| `REDIS_PORT` | Upstash TCP port, commonly `6379` or `6380` |
| `REDIS_USERNAME` | `default` for Upstash when provided |
| `REDIS_PASSWORD` | Upstash Redis password, not its REST token |
| `REDIS_TLS` | `true` for Upstash TLS |
| `NOTIFICATIONS_QUEUE_DRIVER` | `bullmq` |
| `NOTIFICATIONS_WORKER_CONCURRENCY` | Start with `5`; tune to SMTP limits and memory |
| `NOTIFICATIONS_ENQUEUE_TIMEOUT_MS` | `2000` (enqueue timeout; durable rows are swept again) |
| `NOTIFICATIONS_POLL_INTERVAL_MS` | `5000` |
| `NOTIFICATIONS_MAX_ATTEMPTS` | `5` |
| `NOTIFICATIONS_RETRY_BASE_DELAY_MS` | `30000` |
| `NOTIFICATIONS_SCHEDULER_ENABLED` | `true` on both services |
| `NOTIFICATIONS_DEADLINE_SCAN_INTERVAL_MS` | `600000` |
| `FRONTEND_URL` | Public FixTrack frontend origin, for email action links |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_SECURE` | `false` (STARTTLS on port 587) |
| `SMTP_CONNECTION_TIMEOUT_MS` | `8000` (maximum time to establish the SMTP connection) |
| `SMTP_GREETING_TIMEOUT_MS` | `8000` (maximum time to receive the SMTP greeting) |
| `SMTP_SOCKET_TIMEOUT_MS` | `10000` (maximum socket inactivity during a send) |
| `SMTP_USER` | Gmail mailbox address |
| `SMTP_PASSWORD` | Gmail app password stored as a secret |
| `MAIL_FROM` | Verified sender, e.g. `FixTrack <you@example.com>` |

`REDIS_URL` is also supported and takes precedence over split Redis settings. If the production service uses a Redis URL, provide the `rediss://` TCP URL from Upstash. The queue, rate limiter, and failed-login tracker share the normalized Redis connection setting.

Run `npm run prisma:migrate:deploy` as a one-off release step when migrations are pending. Do not run Prisma migrations independently from both services.

Set `DIRECT_URL` on the release/migration environment to the unpooled Neon connection string. Prisma CLI uses `DIRECT_URL` when present and falls back to `DATABASE_URL`; the API and worker always use `DATABASE_URL`. A direct URL is also recommended for `npm run prisma:seed`. Local development can point both URLs at the same database. Prisma Client's `pg` pool is created independently in every running process, so budget `DATABASE_POOL_MAX × (API instances + worker instances)` below the database connection limit, leaving headroom for migrations and administration. Neon pooled URLs route runtime connections through PgBouncer; keep session-dependent schema operations on the direct URL. See [Neon's pooling guidance](https://neon.com/docs/connect/connection-pooling) and [Prisma's PostgreSQL pool settings](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/connection-pool).

## Health and operational checks

- Configure the web service health check as `GET /`. This is a liveness check; successful application startup also requires a PostgreSQL connection.
- Background workers have no HTTP listener. Check Render worker logs for `BullMQ notification worker started` and the sanitized Redis ready/unavailable messages.
- API and worker Nest logs are JSON on stdout/stderr and are available in each Render service's **Logs** view independently of Observe. Search for `SmtpEmailService` and inspect `level: error` for SMTP failures. Nest's standard JSON `error` object includes sanitized SMTP diagnostic fields; passwords, message content, and full email addresses are never logged.
- Check durable outcomes directly in Neon. Example queries:

```sql
SELECT status, channel, count(*)
FROM notification_deliveries
GROUP BY status, channel
ORDER BY status, channel;

SELECT id, channel, status, attempts, max_attempts, next_attempt_at
FROM notification_deliveries
WHERE status IN ('PENDING', 'PROCESSING', 'FAILED')
ORDER BY next_attempt_at;
```

- To verify a delivery, trigger a notification in a non-production/test account and confirm the email delivery row reaches `SENT`. A missing SMTP configuration records `SKIPPED`; transient SMTP errors increment attempts and set `nextAttemptAt`; exhaustion records `FAILED`.
- For a controlled Gmail check, use a dedicated test mailbox and Gmail app password. Do not place real credentials in source control or automated test fixtures.
- Redis downtime does not delete delivery rows. Once connectivity returns, the sweeper republishes due rows. A worker restart resumes waiting jobs and the sweeper recovers deliveries left in `PROCESSING` for more than ten minutes.

Render currently documents Background Workers as a separate continuously running service type, and its free compute offerings do not include background workers. Use a paid, always-on worker for production notification delivery; Free services are described as unsuitable for production and may be suspended. Review the live [Background Workers documentation](https://render.com/docs/background-workers), [Free instance limitations](https://render.com/docs/free), and [pricing](https://render.com/pricing) before selecting instance sizes.
