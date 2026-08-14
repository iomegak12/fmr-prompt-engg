# PortGate R1 — front end

Angular 17 SPA for the customer portfolio holdings dashboard, served by NGINX and
reverse-proxied to the API on the same origin.

## Running it

```bash
# whole stack, from the repository root
docker compose up -d
# then open http://localhost:8080
```

```bash
# front end alone, against a backend on :8787
npm install
npm start          # ng serve with proxy.conf.json, on http://localhost:4200
```

`npm start` proxies `/api` to `localhost:8787`, which is the same same-origin
arrangement `nginx.conf` provides in the container — so a developer and a
container see identical request paths, and CORS never enters the picture.

Pilot logins are printed by `backend/scripts/generate-sample-data.js`.

## Configuration

There are **no build-time environment files**. `docker-entrypoint.sh` writes
`assets/config.json` from container environment variables before NGINX starts,
and `APP_INITIALIZER` reads it before the first component renders (decision
D-04). One image runs in every environment; the artefact that passed testing is
the artefact that ships.

| Variable | Default | Meaning |
|---|---|---|
| `API_BASE_URL` | `/api/v1` | API path **as the browser sees it** |
| `ENVIRONMENT_LABEL` | `development` | Shown as a chip in the top bar unless it is `production` |
| `SERVICE_NAME` | `PortGate R1` | Product name in the top bar and login card |
| `IDLE_WARNING_SECONDS` | `30` | Notice given before the session idles out |

The idle window **itself** is owned by the server (`SESSION_IDLE_MINUTES`) and
arrives in every response as `idleTimeoutSeconds`. The client never hardcodes it.

## Structure

```
src/app/
  core/          api models + service, runtime config, auth, guards,
                 interceptors, PortfolioStore (Signals)
  features/      login, dashboard (+ region components), security-detail
  shared/        formatting utilities, layout chrome, reusable components
  styles/        _tokens.scss — the DESIGN.md token block
```

## Three rules worth knowing before editing

1. **Money is a `string`, never a `number`.** Every monetary field in
   `core/api/models.ts` is typed `string`, so `a - b` on two of them is a
   compile error. Values arrive pre-rounded from the server; this application
   formats them and never computes with them. The only exception is chart
   geometry, which is commented where it occurs.

2. **`null` renders as `—`, never as `0.00`.** A price-unavailable holding has
   no value, and printing a zero would assert one the system does not have.

3. **Gain and loss are never colour alone.** `signedValue` emits an explicit
   `+`/`−` and a directional arrow next to the colour class, because the same
   figures reach the CSV export where colour does not exist (LLD 33.5).

## Testing

```bash
npm test           # Jasmine + Karma, headless Chrome
```

Component tests are not a coverage target in R1 (LLD 34.3); UI verification is
manual, and the calculation assurance that matters lives in the backend suite.
