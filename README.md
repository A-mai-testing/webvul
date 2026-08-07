# CyberP

CyberP is a React + Node.js security scanner. You enter a target URL, the Express backend runs multiple reconnaissance checks in parallel, and the React frontend renders the normalized results as a unified tile grid. Authenticated users get persistent scan history via Supabase. After any scan, Groq AI can generate a quick executive summary or a full printable VAPT report.

## Features

- **Combined scan mode** — one button runs both regular and OWASP ZAP scans sequentially, or each can be triggered individually via a dropdown.
- **Security header analysis** — checks six headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy, X-Content-Type-Options) against the live HTTP response.
- **SSL/TLS certificate inspection** — issuer, TLS version, expiry date, and days remaining via a raw TLS socket.
- **WHOIS lookup** — registrar, organization, creation/expiry dates, name servers, with graceful handling of private records.
- **Nmap port scanning** — `nmap -sV -T4 --top-ports 100` spawned as a child process, XML output parsed to a structured port list.
- **OWASP ZAP integration** — spider scan via Docker ZAP, frontend polls progress to 100%, alerts grouped by risk level with expandable cards.
- **Groq AI ZAP overview** — backend calls Groq (Llama 3.3 70B) to generate a concise scan summary with impact, recommendations, and quick wins.
- **Quick AI Summary** — button proxies scan data through the backend to Groq and returns a short markdown executive summary.
- **VAPT Report generator** — button proxies scan data through the backend to Groq and returns a structured JSON report (VAPT-01, VAPT-02 … format) with OWASP references, risk levels, evidence, impact, and remediation per finding.
- **Authentication-protected API** — all scan, ZAP, and AI endpoints require a valid Supabase JWT; unauthenticated requests receive 401.
- **Groq key never leaves the server** — frontend AI calls go through `/ai/summary` and `/ai/vapt-report` backend proxy endpoints; no API keys in the browser bundle.
- **Print / Export PDF** — the VAPT report renders a fully isolated print-only HTML layout (no dark-theme classes) that prints cleanly as a white A4 PDF.
- **Auto-scroll + toast** — after VAPT report generation the page scrolls to the report and shows a dismissible toast notification.
- **Supabase authentication** — email/password login, signup, and session management.
- **Persistent scan history** — regular scan results saved to Supabase Postgres with Row Level Security, visible on the Dashboard.
- **Unified tile results** — all scan data displayed on a single page as responsive cards (SSL, WHOIS, Nmap, headers, ZAP alerts, AI reports).

## Tech Stack

### Frontend

- **React 19** + **TypeScript** — UI and component logic
- **Vite 8** — dev server and build tool
- **React Router v7** — client-side routing
- **Tailwind CSS v3** — utility-first styling with a custom dark cyber theme
- **Supabase JS** — authentication, database client, and JWT retrieval
- No external UI component library — all UI is hand-rolled with Tailwind

### Backend

- **Node.js (ESM)** + **Express 5** — API server
- **@supabase/supabase-js** — Supabase JWT verification via `supabase.auth.getUser(token)`
- **axios** — HTTP fetch of target page + ZAP REST API calls
- **whois-json** — WHOIS domain lookups
- **xml2js** — Nmap XML output parsing
- **tls** (Node built-in) — raw TLS socket for certificate inspection
- **child_process** (Node built-in) — spawning Nmap
- **dotenv** — environment variable loading
- **Groq API** (OpenAI-compatible, server-only) — ZAP overview, Quick AI Summary, VAPT report generation

### External Services and Tools

| Service | Purpose |
|---|---|
| Supabase | Postgres database + Row Level Security + Auth |
| OWASP ZAP | Spider scan and vulnerability discovery (Docker) |
| Nmap | Port scanning and service/version detection (host binary) |
| Groq (Llama 3.3 70B) | All AI calls — ZAP overview, Quick AI Summary, VAPT report (server-side only, key never in browser) |

## Project Structure

```
cyberp/
├── backend/
│   ├── src/
│   │   ├── server.js         # Express app — auth middleware, all scan/ZAP/AI endpoints
│   │   └── zapApi.js         # Thin ZAP REST API client (start, status, alerts)
│   ├── package.json
│   ├── .env                  # Backend environment variables (Groq key lives here only)
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── App.tsx            # BrowserRouter and route definitions
    │   ├── index.css          # Global styles, custom animations (animate-fade-in)
    │   ├── pages/
    │   │   ├── Scanner.tsx    # Main page — scan controls, results tiles, AI reports
    │   │   ├── Dashboard.tsx  # Authenticated scan history table
    │   │   ├── Login.tsx      # Email/password sign-in
    │   │   └── Signup.tsx     # New account registration
    │   ├── components/
    │   │   ├── Navbar.tsx     # Reactive nav — adapts to auth state
    │   │   ├── ZapAlerts.tsx  # ZAP results grouped by risk with expandable cards
    │   │   └── VaptReport.tsx # VAPT report — screen UI + buildPrintHtml for iframe PDF
    │   ├── lib/
    │   │   ├── scanApi.ts     # Typed fetch helpers — attaches JWT to every backend call
    │   │   └── supabaseClient.ts
    │   └── types/
    │       └── scan.ts        # Shared TypeScript interfaces for scan responses
    ├── tailwind.config.ts
    ├── vite.config.ts
    └── .env.local             # VITE_API_BASE_URL, VITE_SUPABASE_* only — no AI keys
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

Express Backend (port 3001)
  ├── GET  /health                 Public — health check
  │
  └── requireAuth middleware       Verifies Supabase JWT on every route below
       ├── POST /scan              Parallel: headers, TLS cert, WHOIS, Nmap
       ├── POST /zap/start         Starts ZAP spider scan
       ├── GET  /zap/status/:id    Polls ZAP spider progress
       ├── GET  /zap/alerts        Fetches ZAP alerts + Groq overview
       ├── POST /ai/summary        Proxies scan data → Groq → markdown summary
       └── POST /ai/vapt-report    Proxies scan data → Groq → structured JSON report

External
  ├── ZAP (Docker :8080)
  ├── Nmap (host binary)
  ├── Groq API — llama-3.3-70b-versatile  (called only from backend)
  └── Supabase (Postgres + Auth + JWT verification)
```

## How It Works

### 1. Scan type selection

The Scanner page has a dropdown with three modes:

| Mode | What runs |
|---|---|
| Combined (default) | Regular scan then ZAP scan sequentially |
| Regular Scan Only | Headers, SSL, WHOIS, Nmap |
| OWASP ZAP Only | ZAP spider scan |

One button triggers the selected mode. The button label and loading text update to reflect the active scan type and ZAP progress percentage.

### 2. Regular scan (`POST /scan`)

Four tasks run in `Promise.all`:

1. Axios fetches the target to read live HTTP response headers.
2. A raw TLS socket inspects the SSL certificate.
3. `whois-json` performs a WHOIS lookup, normalizing a dozen possible field variants.
4. Nmap is spawned as a child process; XML output is parsed with `xml2js`.

If the HTTP fetch fails but the other three succeed, the endpoint returns `status: "partial"` so partial data is still shown.

### 3. OWASP ZAP scan

1. `POST /zap/start` — backend starts a ZAP spider scan, returns `scanId`.
2. Frontend polls `GET /zap/status/:scanId` every 2 seconds with a progress bar.
3. At 100%, `GET /zap/alerts` fetches alerts, builds fallback insights from ZAP fields, then calls Groq to generate a concise overview summary.
4. Alerts are deduplicated by name, grouped by risk level (High → Informational), and rendered as expandable `<details>` cards.

### 4. AI-Powered Reports

All Groq calls go through the backend. The frontend gets the current session JWT from Supabase and sends it as `Authorization: Bearer <token>` with every request — the backend verifies it with `supabase.auth.getUser()` before forwarding to Groq.

Two report buttons appear after any scan completes:

**Quick AI Summary** (`POST /ai/summary`)
- Frontend sends `{ scanResult, zapAlerts, zapOverview }` to the backend.
- Backend builds a compact prompt and calls Groq.
- Returns a short markdown report rendered inline with a custom formatter.
- `max_tokens: 800`, `temperature: 0.3`.

**Generate VAPT Report** (`POST /ai/vapt-report`)
- Frontend sends `{ scanResult, zapAlerts }` to the backend.
- Backend builds a structured prompt and calls Groq with `response_format: json_object`.
- Returns numbered findings (VAPT-01 …) each with OWASP ref, risk level, description, evidence, impact, and remediation.
- Renders the `VaptReport` component; auto-scrolls and shows a toast on completion.
- `max_tokens: 2000`, `temperature: 0.2`.

### 5. Authentication flow

Every protected endpoint uses the `requireAuth` Express middleware:

1. Frontend calls `supabase.auth.getSession()` to get the current JWT.
2. Token is attached to the request as `Authorization: Bearer <token>`.
3. Backend calls `supabase.auth.getUser(token)` — Supabase validates the signature and expiry server-side.
4. If valid, `request.user` is populated and the handler runs. If not, `401` is returned immediately.

The only public endpoint is `GET /health`.

### 6. VAPT Report print layout

The `VaptReport` component contains two completely separate layouts:

- **Screen layout** — dark cyber-themed Tailwind cards, hidden on print via `print:hidden`.
- **Print layout** (`#vapt-print-doc`) — pure semantic HTML with `.rpt-*` CSS classes, zero Tailwind dark-theme classes, `display: none` on screen at all times.

When "Print / Export PDF" is clicked, `handlePrint()` in Scanner.tsx:
1. Sets `#vapt-print-doc` to `display: block`.
2. Calls `window.print()`.
3. Restores `display: none`.

The `@media print` block hides everything else (`body > * { display: none }`), leaving only the print doc in normal document flow — no `position: fixed`, no visibility tricks.

Print output: A4 portrait, 20mm margins, cover table, executive summary, severity count table, numbered finding blocks each with a flex header (ID + title + OWASP ref + severity badge), four-row body table (Description / Evidence / Impact / Remediation), and a confidential footer.

## Runtime Flow

```mermaid
flowchart TD
  A[User enters URL and selects scan type] --> B[Scanner.tsx]

  B --> C{Scan Type}
  C -- Regular --> D[POST /scan]
  C -- ZAP --> E[POST /zap/start]
  C -- Combined --> D & E

  D --> F[Promise.all]
  F --> G[Axios — HTTP headers]
  F --> H[TLS socket — SSL cert]
  F --> I[whois-json — WHOIS]
  F --> J[Nmap child process — ports]
  G & H & I & J --> K[Return combined JSON]
  K --> L[Render scan tiles]
  L --> M{User logged in?}
  M -- Yes --> N[Insert to Supabase scans table]
  M -- No --> O[End]

  E --> P[Poll /zap/status every 2s]
  P --> Q[100%? Fetch /zap/alerts]
  Q --> R[Groq — ZAP overview JSON]
  R --> S[Render ZAP alert cards]

  L & S --> T{AI report buttons visible}
  T --> U[POST /ai/summary → Groq markdown]
  T --> V[POST /ai/vapt-report → Groq JSON]
  V --> W[Auto-scroll + toast notification]
  V --> X[Print / Export PDF via iframe]
```

## API Reference

### `GET /health`

```json
{ "ok": true, "service": "cyberp-backend" }
```

### `POST /scan`

**Request body**

```json
{ "url": "https://example.com" }
```

**Response**

```json
{
  "status": "success" | "partial",
  "message": "Scan Completed",
  "targetUrl": "https://example.com",
  "upstreamStatus": 200,
  "headers": [
    { "header": "Content-Security-Policy", "status": "Missing", "severity": "high", "recommendation": "..." }
  ],
  "certificate": {
    "issuer": "Google Trust Services",
    "validFrom": "...",
    "expiryDate": "...",
    "daysRemaining": 64,
    "tlsVersion": "TLSv1.3",
    "expiryStatus": "valid",
    "note": "..."
  },
  "whois": {
    "registrar": "GoDaddy.com, LLC",
    "creationDate": "...",
    "expiryDate": "...",
    "updatedDate": "...",
    "nameServers": [],
    "organization": "...",
    "whoisStatus": "available",
    "note": "..."
  },
  "nmap": {
    "ports": [{ "port": 443, "protocol": "tcp", "state": "open", "service": "https", "version": "nginx 1.24" }],
    "nmapStatus": "success",
    "note": "..."
  }
}
```

### `POST /zap/start`

**Request body** `{ "url": "https://example.com" }`

**Response** `{ "success": true, "scanId": "0" }`

### `GET /zap/status/:scanId`

**Response** `{ "success": true, "status": 75 }`

### `POST /ai/summary` 🔒

Proxies scan data to Groq and returns a markdown executive summary.

**Request body**

```json
{
  "scanResult": { ... },
  "zapAlerts": [ ... ],
  "zapOverview": { ... }
}
```

**Response** `{ "success": true, "summary": "## Executive Summary\n..." }`

### `POST /ai/vapt-report` 🔒

Proxies scan data to Groq and returns a structured VAPT JSON report.

**Request body**

```json
{ "scanResult": { ... }, "zapAlerts": [ ... ] }
```

**Response**

```json
{
  "success": true,
  "report": {
    "executiveSummary": "...",
    "totalFindings": { "critical": 0, "high": 1, "medium": 2, "low": 0, "informational": 1 },
    "findings": [
      {
        "id": "VAPT-01",
        "title": "Missing Content Security Policy",
        "owasp": "A05:2021 – Security Misconfiguration",
        "riskLevel": "HIGH",
        "description": "...",
        "evidence": "...",
        "impact": "...",
        "remediation": "..."
      }
    ]
  }
}
```

> All endpoints marked 🔒 require `Authorization: Bearer <supabase_jwt>`.
```

## Authentication & Security

### How auth works

Every protected backend endpoint uses the `requireAuth` middleware:

1. The frontend calls `supabase.auth.getSession()` to retrieve the active JWT.
2. The token is sent as `Authorization: Bearer <token>` on every request.
3. The backend calls `supabase.auth.getUser(token)` — Supabase validates the signature and expiry server-side without any shared secret in the backend code.
4. On success `request.user` is populated. On failure `401` is returned immediately.

`GET /health` is the only public endpoint.

### Groq key isolation

The `GROQ_API_KEY` lives only in `backend/.env` and is never sent to the browser. The frontend calls `/ai/summary` and `/ai/vapt-report` on the Express backend; the backend makes the Groq request server-side and returns only the text response.

## Groq AI Integration

All three Groq calls run on the backend. No AI credentials exist in the frontend bundle.

| Endpoint | Trigger | Output | max_tokens |
|---|---|---|---|
| `GET /zap/alerts` | ZAP scan complete | JSON overview: title, summary, impact, riskLevel, recommendations, quickWins, nextStep | 500 |
| `POST /ai/summary` | Button click | Markdown: executive summary, critical findings, risk level, recommendations, next steps | 800 |
| `POST /ai/vapt-report` | Button click | JSON: executiveSummary, totalFindings, findings[] with id/title/owasp/riskLevel/description/evidence/impact/remediation | 2000 |

All three use:

```
POST https://api.groq.com/openai/v1/chat/completions
Authorization: Bearer <GROQ_API_KEY>   ← server-side only
```

If `GROQ_API_KEY` is not set, `/zap/alerts` returns a deterministic fallback; `/ai/*` endpoints return `503`.

### Rate limits (free tier)

- Llama 3.3 70B: 30 requests/minute, 6,000 requests/day
- Response time typically under 1 second

## VAPT Report Format

The generated report follows the structure of a standard VAPT document:

```
Cover
  Title, tagline, meta table (Target URL / Scan Date / Methodology / Classification)

Executive Summary
  Paragraph summary
  Severity count table (Total / Critical / High / Medium / Low / Informational)

Detailed Findings
  VAPT-01  Title                              [RISK LEVEL]
           OWASP reference
           ┌─────────────┬────────────────────────────────────┐
           │ Description │ ...                                │
           │ Evidence    │ (monospace) ...                    │
           │ Impact      │ ...                                │
           │ Remediation │ (bold) ...                         │
           └─────────────┴────────────────────────────────────┘
  VAPT-02  ...
  ...

Footer
  Generated by CyberP — <date> — <target> — Confidential
```

Risk level colours: Critical (red), High (orange), Medium (amber), Low (grey), Informational (blue).

## Graceful Degradation

Every module handles failures independently.

| Module | Failure behaviour |
|---|---|
| HTTP headers | Returns all headers as Missing, scan continues with `partial` status |
| SSL certificate | Returns `expiryStatus: "unavailable"` with a descriptive note |
| WHOIS | Returns `whoisStatus: "unavailable"` or `"private"` with a note |
| Nmap | Returns `nmapStatus: "unavailable"` if not in PATH, `"error"` on timeout |
| Groq (backend) | Falls back to deterministic overview built from ZAP alert data |
| Groq (frontend) | Displays inline error message; report is not rendered |

## Environment Variables

### Backend (`backend/.env`)

```env
PORT=3001
SCAN_TIMEOUT_MS=10000
NMAP_TIMEOUT_MS=60000
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=llama-3.3-70b-versatile
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
```

### Frontend (`frontend/.env.local`)

```env
VITE_API_BASE_URL=http://localhost:3001
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

The frontend has no AI or secret keys. All Groq calls go through the backend.

Get a free Groq API key at [console.groq.com](https://console.groq.com).

## Running the Project

Nmap must be installed and in your PATH for port scanning to work.

### Backend

```bash
cd backend
npm install
npm run dev
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### OWASP ZAP (Docker)

Required before using the ZAP scan feature.

```bash
docker run -d --name owasp-zap \
  -p 8080:8080 \
  zaproxy/zap-stable zap.sh \
  -daemon \
  -host 0.0.0.0 \
  -port 8080 \
  -config api.disablekey=true \
  -config api.addrs.addr.name=.* \
  -config api.addrs.addr.regex=true
```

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

- **CORS is fully open** — `cors()` has no origin allowlist. Restrict to your frontend domain for production.
- **ZAP polling has no timeout guard** — if ZAP stalls below 100%, the frontend polls indefinitely. Add a max-retry or wall-clock cap.
- **Dashboard shows list only** — full scan JSON (headers, WHOIS, cert, Nmap) is stored in Supabase but the Dashboard only shows target URL and status. A detail view is not implemented.
- **No protected route component** — Dashboard auth check runs in `useEffect`, causing a brief loading flash before redirect.
- **Signup uses `alert()`** — post-registration feedback uses a browser dialog, inconsistent with the inline state pattern used elsewhere.
