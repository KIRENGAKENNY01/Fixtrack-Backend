# FixTrack data import and deployment

This repository has a Next.js frontend in `Frontend` and a NestJS API in `Backend`. PostgreSQL is the source of truth. Uploaded files are stored outside PostgreSQL by the configured storage provider, so a database dump does not contain uploaded images.

## 1. Back up and import PostgreSQL data into Neon

1. Create a Neon project in the region nearest the Render API. Create a fresh branch/database for FixTrack. In Neon, copy both connection strings from **Connect**: the pooled URL (hostname includes `-pooler`) and the direct URL. Keep both secret.
2. Install PostgreSQL client tools (`pg_dump`, `pg_restore`, and `psql`) at a version compatible with or newer than the source PostgreSQL server. Set these variables in the PowerShell session; do not put real connection strings in source control:

   ```powershell
   $env:SOURCE_DATABASE_URL = 'postgresql://...'
   $env:NEON_DIRECT_URL = 'postgresql://...'
   ```

3. Create a compressed, complete PostgreSQL archive from the existing database:

   ```powershell
   pg_dump --format=custom --no-owner --no-acl --file=fixtrack.dump "$env:SOURCE_DATABASE_URL"
   ```

4. Restore it into the empty Neon database, including the schema and Prisma migration history:

   ```powershell
   pg_restore --exit-on-error --verbose --no-owner --no-acl --dbname "$env:NEON_DIRECT_URL" .\fixtrack.dump
   ```

   Do not restore into a database that already has FixTrack tables; this is intended for a fresh Neon database. For a very large or continuously changing source database, use Neon's Import Data Assistant and follow its generated dump/restore and verification commands instead.

5. Verify key counts and migration history using `psql "$env:NEON_DIRECT_URL"`, then run:

   ```sql
   SELECT count(*) FROM users;
   SELECT count(*) FROM buildings;
   SELECT count(*) FROM maintenance_requests;
   SELECT count(*) FROM work_orders;
   SELECT migration_name, finished_at
   FROM _prisma_migrations
   ORDER BY started_at DESC
   LIMIT 5;
   ```

   Compare the counts with the source database before switching the app over. Keep the source database and `fixtrack.dump` until the deployed app has been checked.

6. Uploaded images/files are outside the SQL archive. If the current local storage provider is in use, copy its storage directory to durable object storage or another persistent volume and configure the production storage provider before switching users over. Do not assume Render's service filesystem is a backup.

The new migration updates the four existing user email values in place, preserving user IDs, password hashes, and their request/work-order relationships. It fails if one of the replacement addresses already exists as a different user. Resolve such a collision on the source or destination before applying migrations. Existing password hashes do not change.

## 2. Deploy the API to Render

1. Push the repository to a Git provider accessible to Render.
2. Create a **Web Service**, select the repository and branch, and set **Root Directory** to `Backend`.
3. Use **Build Command** `npm ci && npm run build` and **Start Command** `npm run start:prod`. Use Node.js 22 or newer.
4. Add these API environment variables in Render. Store secrets in Render, not in the repository:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | Neon pooled URL (with `-pooler`) |
   | `DIRECT_URL` | Neon direct URL (migration/release only; can also be set on API service) |
   | `DATABASE_POOL_MAX` | `5` to start; adjust for all Render instances and Neon limits |
   | `JWT_SECRET` | A unique random secret of at least 32 characters |
   | `JWT_REFRESH_SECRET` | A separate unique random secret of at least 32 characters |
   | `FRONTEND_URL` | Production Vercel origin, such as `https://fixtrack.example.com` (a trailing slash is normalized away) |
   | `CSRF_TRUSTED_ORIGINS` | Optional comma-separated additional exact browser origins; no paths or wildcards |

Render injects environment variables from the service settings; it does not need a checked-in `.env` file. The production start scripts run the compiled `dist/main.js` directly. If the logs still show `nest start --env-file .env`, Render is deploying a revision with the older start script: push this change and trigger a deploy of the branch containing it. Keep secrets in Render's environment settings, not in Git.

   Add the notification/Redis/SMTP settings from [NOTIFICATIONS_DEPLOYMENT.md](./NOTIFICATIONS_DEPLOYMENT.md) if background email delivery is enabled. Use the API's assigned Render hostname as `API_PROXY_TARGET` in the next section.

5. Apply database migrations once, before switching traffic. If the Render plan supports a pre-deploy command, set it to `npm run prisma:migrate:deploy`; otherwise run that command once from a Render shell or a trusted local checkout with the production `DIRECT_URL` loaded. Do not run it separately from both the web and worker service. It applies the account-email migration after the imported migration history.
6. Deploy the Web Service and check its logs and `GET /` health check. Nest logs are emitted as JSON to stdout/stderr and appear in Render's service **Logs** view independently of Observe. Search for `SmtpEmailService` and inspect `level: error` for SMTP failures; the standard JSON `error` object includes the SMTP code, command, response code and sanitized provider response. Search for `HttpRequest` to see request method/path/status/duration. Do **not** run `npm run prisma:seed` against an imported production database: the seed is for local development and creates/repairs accounts and sample buildings.
7. If using the notification worker, create the Background Worker with root `Backend`, build `npm ci && npm run build`, start `npm run start:worker`; share the database and queue environment settings as described in the notification deployment guide.

## 3. Deploy the frontend to Vercel

1. Import the same Git repository into Vercel. Set the project **Root Directory** to `Frontend`, leave the framework as Next.js, and use `npm run build` (the default Next.js build is also fine).
2. Add `API_PROXY_TARGET=https://<your-render-api-host>` to the Vercel Production environment. Add it to Preview too if preview deployments should call the API, then redeploy. The browser uses the same-origin `/fixtrack-api/*` path; do not set `NEXT_PUBLIC_API_BASE_URL` to the Render URL. The separate prefix avoids Vercel's reserved `/api/auth/*` paths.
3. Deploy, assign the production domain, then set Render's `FRONTEND_URL` to that exact origin. If you use an additional production alias, add that origin to `CSRF_TRUSTED_ORIGINS` and add it to the API CORS allowlist before using it. Redeploy the API after environment changes.
4. Open the site and verify sign-in, a read request, and one authorized state-changing request. Confirm that an untrusted browser origin cannot call the API. The login page now requires an account email and password; it no longer offers demo quick sign-in.

## Account email changes

| Role | New email |
| --- | --- |
| Facility manager | `kennykirenga72@gmail.com` |
| Admin | `kennykirenga77@gmail.com` |
| Technician | `kirengakenny10@gmail.com` |
| Requester | `kennykirenga70@gmail.com` |

The migration updates these records after data import. It does not reset passwords or send email. Use the existing password for each account, then change any development/default password before real users access the deployed system.

## CSRF and browser API requests

The API uses NestJS's built-in origin and Fetch Metadata CSRF check. It trusts the exact `FRONTEND_URL` and optional origins in `CSRF_TRUSTED_ORIGINS`. CORS uses that same allowlist and enables credentials. The browser calls the same-origin `/fixtrack-api/*` Next.js proxy and includes the API's `HttpOnly` auth cookies; set Vercel's `API_PROXY_TARGET` to the Render API origin. For direct cross-origin API calls, the browser origin must be in the API allowlist. Keep production origins exact (scheme and host only), use HTTPS, and never use wildcards. The API rejects untrusted state-changing requests with 403.
