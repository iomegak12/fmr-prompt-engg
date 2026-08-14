# PortGate R1 — Quickstart

Clean machine to everything green. PowerShell. Run every command from the
repository root; steps that `cd` elsewhere `cd` back.

---

### 1. Check prerequisites

```powershell
docker --version; node --version
```

→ Docker 24+ and Node 20+, and Docker Desktop is running

---

### 2. Create the env files

```powershell
Copy-Item .env.example .env; Copy-Item frontend\.env.example frontend\.env
```

→ two `.env` files exist; neither is version controlled

---

### 3. Install dependencies

```powershell
cd backend; npm ci; cd ..\frontend; npm ci; cd ..
```

→ needed for the test steps only — the containers build their own

---

### 4. Start the stack

```powershell
docker compose up -d
```

→ Postgres starts, migrations run to completion, then the API, SPA, Mailpit, OTLP collector, Prometheus and Grafana

---

### 5. Confirm it is up

```powershell
docker compose ps
curl.exe -s localhost:8787/health/ready
```

→ 7 services `healthy`; `200` with the migration ledger

---

### 6. Generate sample data

```powershell
cd backend; node scripts/generate-sample-data.js --profile uat --apply; cd ..
```

→ 3 customers, a security master, 60 days of price history and snapshots

---

### 7. Run the batch

```powershell
docker compose run --rm batch
```

→ exits `0`, ends with the publish stage, `freshness = CURRENT`

---

### 8. Sign in

http://localhost:8080

| Username | Password |
|---|---|
| `rohan.mehta` | `Portgate@123` |
| `ananya.iyer` | `Portgate@123` |
| `vikram.shah` | `Portgate@123` |

→ dashboard renders with figures; `vikram.shah` shows the price-unavailable treatment

Other surfaces: Swagger http://localhost:8787/docs · Mailpit http://localhost:8025 · Prometheus http://localhost:9090 · Grafana http://localhost:3000

---

### 9. Backend unit tests

```powershell
cd backend; npm test; cd ..
```

→ `112 passed`

---

### 10. Backend integration and batch tests

```powershell
cd backend; npm run test:integration; cd ..
```

→ `34 passed` — requires steps 4–7 first; it re-runs the batch and asserts against published data

---

### 11. Frontend tests

```powershell
cd frontend; npm test; cd ..
```

→ `45 SUCCESS`

If Karma cannot find a browser:

```powershell
$env:CHROME_BIN = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
```

---

### 12. Lint and typecheck

```powershell
cd backend; npm run lint; npm run typecheck; cd ..
```

→ no output is a pass

---

### 13. Stop

```powershell
docker compose down
```

→ containers removed, data kept. Add `-v` to drop the Postgres volume and start over from step 4.

---

Stale-data demo, alerts, dashboards, rebuilds and diagnosis: [RUNBOOK.md](RUNBOOK.md).
