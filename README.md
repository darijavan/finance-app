# Finance App

Personal finance tracker — expenses, monthly allowances, and subscriptions
(monthly **and** yearly), with accounts & transfers, per-category budgets
(with optional rollover), savings goals, trend charts, CSV import/export,
and a full activity history with undo.

This is a personal project, built for my own use.

![Dashboard with sample data](docs/dashboard.png)
![Transactions with sample data](docs/transactions.png)

## Stack
- **Next.js 16** (App Router) + **TypeScript**
- **Node 24** (see `.nvmrc`) via **nvm**
- **pnpm** package manager
- Storage: **`node:sqlite`** (the built-in SQLite module in Node 24) — no native build step
- Data file: `data/finance.db` (gitignored)

## Run locally
```bash
nvm use            # picks Node 24 from .nvmrc
pnpm install
# Configure the passphrase below before opening the app.
pnpm dev           # http://localhost:3000
pnpm test          # Vitest unit, route, and component tests
pnpm test:watch    # Vitest watch mode
pnpm test:coverage # V8 coverage report
# production:
pnpm build && pnpm start
```

## Project layout
- `app/api/*` — JSON API (transactions, subscriptions + charge, accounts,
  transfers, budgets, categories, goals, summary, trends, activity + undo,
  settings, fx, months)
- `app/(finance)/*` — one route per tab (Dashboard / Transactions /
  Subscriptions / Accounts / Budgets / Activity)
- `lib/db.ts` — SQLite schema, additive migrations, seed data
- `lib/validate.ts` — shared request validation used by all POST/PUT routes
- `lib/subscription-due.ts`, `lib/balances.ts`, `lib/csv.ts` — pure logic
  (due dates, balance aggregation, CSV) covered by `tests/`

## Money & FX semantics
Every entry keeps its own currency. When an entry touches an account in a
different currency, the converted value is **snapshotted** at the historical
rate for that date (Frankfurter) and never rewritten. Display totals
(summary, trends, net worth) convert native balances at current rates
(open.er-api.com) into the base currency chosen in the top bar.

## Automatic subscription charging
The systemd user timer `finance-subscriptions-charge.timer` POSTs
`/api/subscriptions/charge` nightly (23:55, `Persistent=true`). Charging is
idempotent (a unique index on `(subscription_id, date)`) and never books a
charge ahead of its due day, in a future month, or before the subscription's
start date. The "Charge now" button on the Subscriptions tab only backfills
the selected month.

For an unattended job, generate a **different** 64-character hex secret with
`openssl rand -hex 32`. Put its SHA-256 hash (computed the same way as the
passphrase below) in `FINANCE_CHARGE_TOKEN_SHA256` for the app service. Put the
original token in a private file (mode `0600`) readable by the job's user, as a
single HTTP `Authorization` header line: write `Authorization: Bearer`, one
space, then the token. Update the timer's **service**
command to read that file (systemd supports `%h` for the home directory):

```ini
ExecStart=/usr/bin/curl --fail --silent --show-error --request POST --header @%h/.config/finance/charge.header http://127.0.0.1:3000/api/subscriptions/charge
```

If modifying an existing service via a drop-in, clear the old `ExecStart=` first.
Reload systemd after editing. The token can only charge the current month via
this POST endpoint; it cannot read ledger data or sign in. Never put either
secret in URLs, shell history, or the unit file.

## Built-in authentication

Generate a single-user passphrase with `openssl rand -hex 32` and save it in a
password manager. Only the SHA-256 hash of the exact 64 lowercase hex
characters belongs in `.env.local` or the service environment. In Bash, compute
it without pasting the passphrase into shell history:

```bash
read -rsp 'Generated passphrase: ' passphrase; printf '\n'
printf '%s' "$passphrase" | sha256sum
unset passphrase
```

Set `FINANCE_PASSPHRASE_SHA256` to the first field printed by that command.
Without a valid hash, browser sign-in is disabled. Do not use a human-chosen
phrase: this configuration expects a high-entropy generated credential.

The default browser URL is `http://localhost:3000`. For reverse-proxy hosting,
set `FINANCE_ORIGIN` to the exact external HTTPS origin (no path or trailing
slash) and terminate TLS at the proxy. Leave the Next server bound to loopback;
HTTP origins are allowed only for local development on loopback. Cloudflare
Access can remain enabled as a second layer, but is not required. Do not cache
private pages or API responses at the proxy. When upgrading an existing
installation, configure the passphrase, origin, and the scheduler's scoped
credential before restarting the app. Any other existing API integration will
need an authenticated session; the scheduler token is not a general API key.

Browser sessions last seven days. SQLite stores only token hashes and expiry
metadata. Signing out revokes that browser's session; changing the configured
passphrase hash and restarting the app invalidates all existing sessions.

## Known dependency advisories
Run `pnpm audit` to check the locked dependency tree against current advisories.
