# FahimSMS

A Node.js + PostgreSQL bulk SMS management application.

## Included
- Admin sign-in with bcrypt password hashing and PostgreSQL-backed sessions
- Dashboard, contacts, contact groups, CSV import, campaign queue, message templates
- SMS activity reports and CSV export
- Provider adapter boundary and safe disabled-by-default sending state
- Render deployment blueprint

## Important SMS gateway limitation
This application does **not** send messages through a personal Brilliant mobile number. Live delivery remains disabled until you obtain an approved SMS API account and its official API documentation from Brilliant (or another licensed provider). Do not attempt to automate a consumer mobile app or bypass carrier/provider restrictions. The current campaign action only records recipients and creates queued logs; it does not transmit SMS.

## Run locally
1. Install Node.js 20+ and PostgreSQL.
2. Copy `.env.example` to `.env`.
3. Set `DATABASE_URL`, a long random `SESSION_SECRET`, `ADMIN_EMAIL`, and a strong `ADMIN_PASSWORD`.
4. Run `npm install`.
5. Run `npm start`, then open `http://localhost:3000`.

The database schema and first admin account are initialized on first startup. Change the initial admin password by setting `ADMIN_PASSWORD` before first run. Never commit `.env` or API credentials.

## Deploy on Render
- Create a PostgreSQL database on Render.
- Create a Web Service from this repository and use the included `render.yaml`.
- Set `DATABASE_URL` to the PostgreSQL **Internal Database URL** and set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD`.
- Deploy. Check `/api/health` after deployment.

## Brilliant integration checklist
Request from Brilliant:
- Whether your account/number is eligible for business bulk SMS API access
- Official API documentation and authentication method
- Approved sender ID / originating number policy
- Delivery receipt callback/webhook format
- Throughput, rate limits, pricing, and opt-out requirements

Only implement the provider adapter against the official documentation supplied by Brilliant. Keep all credentials in hosting environment variables, not source code.
