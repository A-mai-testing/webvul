# CyberP

An AI-powered web vulnerability scanner. Enter a target URL, and the Express backend runs multiple reconnaissance checks in parallel. The React frontend renders the results as a unified tile grid. Authenticated users get persistent scan history via Supabase. After any scan, Groq AI can generate a quick executive summary or a full printable VAPT report.

## Live Demo

- **Web App:** [https://web-vulnerability-platform.vercel.app](https://web-vulnerability-platform.vercel.app)
- **Credentials:** ID- admin@abc.com | Pass- 123456

## Features

- **Combined scan mode** — one button runs both a regular scan and an OWASP ZAP scan sequentially, or each can be triggered individually
- **Security header analysis** — checks six headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy, X-Content-Type-Options) against the live HTTP response
- **SSL/TLS certificate inspection** — issuer, TLS version, expiry date, and days remaining via a raw TLS socket
- **WHOIS lookup** — registrar, organization, creation/expiry dates, name servers, with graceful handling of private records
- **Nmap port scanning** — unprivileged TCP connect scan (`--unprivileged -sT`) spawned as a child process, XML output parsed to a structured port list
- **OWASP ZAP integration** — spider scan via ZAP, frontend polls progress to 100%, alerts grouped by risk level with expandable cards
- **Groq AI ZAP overview** — backend calls Groq (Llama 3.3 70B) to generate a concise scan summary with impact, recommendations, and quick wins
- **Quick AI Summary** — proxies scan data through the backend to Groq and returns a short markdown executive summary
- **VAPT Report generator** — proxies scan data through the backend to Groq and returns a structured JSON report (VAPT-01, VAPT-02 … format) with OWASP references, risk levels, evidence, impact, and remediation per finding
- **Authentication-protected API** — all scan, ZAP, and AI endpoints require a valid Supabase JWT; unauthenticated requests receive 401
- **Groq key never leaves the server** — frontend AI calls go through `/ai/summary` and `/ai/vapt-report` backend proxy endpoints; no API keys in the browser bundle
- **Print / Export PDF** — the VAPT report renders a fully isolated print-only HTML layout that prints cleanly as a white A4 PDF
- **Supabase authentication** — email/password login, signup, and session management
- **Persistent scan history** — regular scan results saved to Supabase Postgres with Row Level Security, visible on the Dashboard

## Tech Stack

### Frontend

| Technology | Version | Purpose |
|---|---|---|
| React | 19 | UI and component logic |
| TypeScript | 6 | Type safety |
| Vite | 8 | Dev server and build tool |
| React Router | v7 | Client-side routing |
| Tailwind CSS | v3 | Utility-first styling with custom dark cyber theme |
| Supabase JS | v2 | Authentication, database client, and JWT retrieval |

### Backend

| Technology | Version | Purpose |
|---|---|---|
| Node.js (ESM) | 20 | Runtime |
| Express | 5 | API server |
| @supabase/supabase-js | v2 | JWT verification |
| axios | v1 | HTTP fetch of target page and ZAP REST API calls |
| whois-json | v2 | WHOIS domain lookups |
| xml2js | v0.6 | Nmap XML output parsing |
| ws | v8 | WebSocket polyfill for Supabase on Node.js 20 |
| dotenv | v17 | Environment variable loading |

### External Services

| Service | Purpose |
|---|---|
| Supabase | Postgres database + Row Level Security + Auth |
| OWASP ZAP | Spider scan and vulnerability discovery |
| Nmap | Port scanning (TCP connect, unprivileged) |
| Groq (Llama 3.3 70B) | ZAP overview, Quick AI Summary, VAPT report (server-side only) |

## Deployment Architecture

```
┌─────────────────────────────────────────┐
│  Vercel (Frontend)                      │
│  React + Vite static build              │
│  web-vulnerability-platform.vercel.app  │
└─────────────┬───────────────────────────┘
              │ HTTPS API calls
              ▼
┌─────────────────────────────────────────┐       ┌──────────────────────────┐
│  Railway (Backend)                      │──────▶│  Railway (ZAP)           │
│  Express + nmap (Dockerfile)            │       │  ghcr.io/zaproxy/zaproxy │
│  webvulnerabilityplatform-production    │       │  zaproxy.railway.internal│
│  .up.railway.app                        │       │  :8080 (private only)    │
└─────────────┬───────────────────────────┘       └──────────────────────────┘
              │
              ▼
┌─────────────────────────────────────────┐
│  Supabase                               │
│  Postgres + Auth + JWT verification     │
└─────────────────────────────────────────┘
```

The backend and ZAP communicate over Railway's **private internal network** (`zaproxy.railway.internal:8080`). ZAP has no public domain — it is not reachable from the internet.

## Project Structure

```
cyberp/
├── backend/
│   ├── src/
│   │   ├── server.js         # Express app — auth middleware, all scan/ZAP/AI endpoints
│   │   └── zapApi.js         # ZAP REST API client (start, status, alerts)
│   ├── Dockerfile            # node:20-bookworm-slim + nmap
│   ├── .dockerignore
│   ├── package.json
│   ├── .env                  # Local secrets — never committed
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── App.tsx            # BrowserRouter and route definitions
    │   ├── index.css          # Global styles and custom animations
    │   ├── pages/
    │   │   ├── Scanner.tsx    # Main page — scan controls, results tiles, AI reports
    │   │   ├── Dashboard.tsx  # Authenticated scan history table
    │   │   ├── Login.tsx      # Email/password sign-in
    │   │   └── Signup.tsx     # New account registration
    │   ├── components/
    │   │   ├── Navbar.tsx     # Reactive nav — adapts to auth state
    │   │   ├── ZapAlerts.tsx  # ZAP results grouped by risk with expandable cards
    │   │   └── VaptReport.tsx # VAPT report — screen UI + print layout for PDF export
    │   ├── lib/
    │   │   ├── scanApi.ts     # Typed fetch helpers — attaches JWT to every backend call
    │   │   └── supabaseClient.ts
    │   └── types/
    │       └── scan.ts        # Shared TypeScript interfaces for scan responses
    ├── tailwind.config.ts
    ├── vite.config.ts
    ├── .env.local             # Local env vars — never committed
    └── .env.example
```

## Architecture

```
Browser (React)
  └── Scanner.tsx
       └── scanApi.ts              All requests carry Authorization: Bearer <jwt>
            ├── POST /scan
            ├── POST /zap/start
            ├── GET  /zap/status/:id  (polled every 2s)
            ├── GET  /zap/alerts
            ├── POST /ai/summary
            └── POST /ai/vapt-report

Express Backend
  ├── GET  /health                 Public — health check
  └── requireAuth middleware       Verifies Supabase JWT on every route below
       ├── POST /scan              Parallel: headers, TLS cert, WHOIS, Nmap
       ├── POST /zap/start         Starts ZAP spider scan
       ├── GET  /zap/status/:id    Polls ZAP spider progress
       ├── GET  /zap/alerts        Fetches ZAP alerts + Groq overview
       ├── POST /ai/summary        Proxies scan data → Groq → markdown summary
       └── POST /ai/vapt-report    Proxies scan data → Groq → structured JSON report

External
  ├── ZAP (Railway private :8080)
  ├── Nmap (baked into Docker image via apt)
  ├── Groq API — llama-3.3-70b-versatile (called only from backend)
  └── Supabase (Postgres + Auth + JWT verification)
```

## Running Locally

### Prerequisites

- Node.js 20+
- nmap installed and in PATH (`winget install nmap` / `brew install nmap` / `apt install nmap`)
- Docker (for OWASP ZAP)

### 1. Clone and install

```bash
git clone https://github.com/adityamaitreya/webVulnerabilityPlatform.git
cd webVulnerabilityPlatform
```

### 2. Backend

```bash
cd backend
cp .env.example .env
# Edit .env with your keys
npm install
npm run dev
```

### 3. Frontend

```bash
cd frontend
cp .env.example .env.local
# Edit .env.local — set VITE_API_BASE_URL=http://localhost:3001
npm install
npm run dev
```

### 4. OWASP ZAP (Docker)

Required before using the ZAP scan feature:

```bash
docker run -d --name owasp-zap \
  -p 8080:8080 \
  ghcr.io/zaproxy/zaproxy:stable \
  zap.sh -daemon \
  -host 0.0.0.0 \
  -port 8080 \
  -config api.disablekey=true \
  -config api.addrs.addr.name=.* \
  -config api.addrs.addr.regex=true
```

## Environment Variables

### Backend (`backend/.env`)

```env
PORT=3001
SCAN_TIMEOUT_MS=10000
NMAP_TIMEOUT_MS=30000
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=llama-3.3-70b-versatile
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
ALLOWED_ORIGINS=http://localhost:5173
ZAP_API_URL=http://localhost:8080
```

In production (Railway), set:
- `ALLOWED_ORIGINS` → your Vercel frontend URL
- `ZAP_API_URL` → `http://zaproxy.railway.internal:8080`

### Frontend (`frontend/.env.local`)

```env
VITE_API_BASE_URL=http://localhost:3001
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

In production (Vercel), set `VITE_API_BASE_URL` to the Railway backend URL.

Get a free Groq API key at [console.groq.com](https://console.groq.com).

## API Reference

### `GET /health`

Public. Returns service status.

```json
{ "ok": true, "service": "cyberp-backend" }
```

### `POST /scan` 🔒

Runs security header analysis, SSL cert inspection, WHOIS lookup, and nmap scan in parallel.

**Request:** `{ "url": "https://example.com" }`

**Response:**
```json
{
  "status": "success",
  "targetUrl": "https://example.com",
  "upstreamStatus": 200,
  "headers": [{ "header": "Content-Security-Policy", "status": "Missing", "severity": "high", "recommendation": "..." }],
  "certificate": { "issuer": "...", "tlsVersion": "TLSv1.3", "daysRemaining": 64, "expiryStatus": "valid" },
  "whois": { "registrar": "...", "creationDate": "...", "nameServers": [], "whoisStatus": "available" },
  "nmap": { "ports": [{ "port": 443, "protocol": "tcp", "state": "open", "service": "https" }], "nmapStatus": "success" }
}
```

### `POST /zap/start` 🔒

Starts a ZAP spider scan. Returns a `scanId` to poll for status.

**Request:** `{ "url": "https://example.com" }`  
**Response:** `{ "success": true, "scanId": "0" }`

### `GET /zap/status/:scanId` 🔒

Returns spider progress (0–100).

**Response:** `{ "success": true, "status": 75 }`

### `GET /zap/alerts?url=...` 🔒

Returns ZAP alerts grouped by risk level plus a Groq-generated overview.

**Response:** `{ "success": true, "alerts": [...], "overview": { "title": "...", "summary": "...", "riskLevel": "Medium", ... } }`

### `POST /ai/summary` 🔒

Proxies scan data to Groq and returns a markdown executive summary.

**Request:** `{ "scanResult": {...}, "zapAlerts": [...], "zapOverview": {...} }`  
**Response:** `{ "success": true, "summary": "## Executive Summary\n..." }`

### `POST /ai/vapt-report` 🔒

Proxies scan data to Groq and returns a structured VAPT JSON report.

**Request:** `{ "scanResult": {...}, "zapAlerts": [...] }`  
**Response:**
```json
{
  "success": true,
  "report": {
    "executiveSummary": "...",
    "totalFindings": { "critical": 0, "high": 1, "medium": 2, "low": 0, "informational": 1 },
    "findings": [{
      "id": "VAPT-01",
      "title": "Missing Content Security Policy",
      "owasp": "A05:2021 – Security Misconfiguration",
      "riskLevel": "HIGH",
      "description": "...",
      "evidence": "...",
      "impact": "...",
      "remediation": "..."
    }]
  }
}
```

> All endpoints marked 🔒 require `Authorization: Bearer <supabase_jwt>`.

## How It Works

### Regular scan

Four tasks run in `Promise.all`:
1. Axios fetches the target to read live HTTP response headers
2. A raw TLS socket inspects the SSL certificate
3. `whois-json` performs a WHOIS lookup
4. Nmap is spawned as a child process with `--unprivileged -sT` (works without `CAP_NET_RAW`)

If the HTTP fetch fails but the other three succeed, the endpoint returns `status: "partial"` so partial data is still shown.

### ZAP scan

1. `POST /zap/start` — backend starts a ZAP spider scan, returns `scanId`
2. Frontend polls `GET /zap/status/:scanId` every 2 seconds with a progress bar
3. At 100%, `GET /zap/alerts` fetches alerts and calls Groq to generate a concise overview
4. Alerts are grouped by risk level (High → Informational) and rendered as expandable cards

### Authentication

Every protected endpoint uses `requireAuth` middleware:
1. Frontend calls `supabase.auth.getSession()` to get the current JWT
2. Token is sent as `Authorization: Bearer <token>` on every request
3. Backend calls `supabase.auth.getUser(token)` — Supabase validates the signature server-side
4. On success `request.user` is populated. On failure `401` is returned

### AI reports

All Groq calls go through the backend. The `GROQ_API_KEY` never reaches the browser.

| Endpoint | Output | max_tokens |
|---|---|---|
| `GET /zap/alerts` | JSON overview (title, summary, impact, riskLevel, recommendations) | 500 |
| `POST /ai/summary` | Markdown executive summary | 800 |
| `POST /ai/vapt-report` | JSON VAPT report with numbered findings | 2000 |

If `GROQ_API_KEY` is not set, `/zap/alerts` returns a deterministic fallback built from ZAP alert data. The `/ai/*` endpoints return `503`.

## Graceful Degradation

Every module handles failures independently:

| Module | Failure behaviour |
|---|---|
| HTTP headers | Returns all headers as Missing, scan continues with `partial` status |
| SSL certificate | Returns `expiryStatus: "unavailable"` with a descriptive note |
| WHOIS | Returns `whoisStatus: "unavailable"` or `"private"` with a note |
| Nmap | Returns `nmapStatus: "unavailable"` if not installed, `"error"` on failure |
| Groq | Falls back to deterministic overview built from ZAP alert data |

## Database Schema (Supabase)

```sql
CREATE TABLE scans (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users NOT NULL,
  target_url TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  upstream_status INT,
  headers JSONB,
  whois JSONB,
  certificate JSONB,
  nmap JSONB
);

ALTER TABLE scans ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can insert their own scans"
  ON scans FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can view their own scans"
  ON scans FOR SELECT USING (auth.uid() = user_id);
```

## Known Limitations

- **ZAP polling has no timeout guard** — if ZAP stalls below 100%, the frontend polls indefinitely
- **Dashboard shows list only** — full scan JSON is stored in Supabase but the Dashboard only shows target URL and status; a detail view is not implemented
- **No protected route component** — Dashboard auth check runs in `useEffect`, causing a brief loading flash before redirect
- **Nmap service versions unavailable** — `-sV` requires `CAP_NET_RAW` which Railway containers don't allow; TCP connect scan (`-sT`) works but doesn't return version strings
