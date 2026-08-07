import axios from 'axios';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import tls from 'node:tls';
import whois from 'whois-json';
import { parseStringPromise } from 'xml2js';

// Polyfill WebSocket for Node.js < 21 (required by @supabase/supabase-js v2.110+)
if (!globalThis.WebSocket) {
  const require = createRequire(import.meta.url);
  globalThis.WebSocket = require('ws');
}

import { createClient } from '@supabase/supabase-js';
import { startZapScan, getZapScanStatus, getZapAlerts } from './zapApi.js';

dotenv.config();

const app = express();
const port = Number(process.env.PORT ?? 3001);
const GROQ_API_KEY = process.env.GROQ_API_KEY?.trim() ?? '';
const GROQ_MODEL = process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile';

// ── Supabase client (used only for JWT verification) ─────────────────────────
const supabaseUrl = process.env.SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY?.trim() ?? '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
  : null; // null = allow all origins when env var is not set

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, Postman, server-to-server)
    if (!origin) return callback(null, true);
    // If ALLOWED_ORIGINS is not configured, allow all origins
    if (!allowedOrigins) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    // Return a proper 403 response instead of throwing, which avoids a 500
    return callback(null, false);
  },
}));
app.use(express.json({ limit: '5mb' }));

// ── Auth middleware ───────────────────────────────────────────────────────────
// Verifies the Supabase JWT sent by the frontend as "Authorization: Bearer <token>".
// Attaches the decoded user to request.user on success.
// Returns 401 if the token is missing, malformed, or expired.
async function requireAuth(request, response, next) {
  const authHeader = request.headers['authorization'] ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    response.status(401).json({ success: false, error: 'Authentication required.' });
    return;
  }

  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data?.user) {
    response.status(401).json({ success: false, error: 'Invalid or expired session.' });
    return;
  }

  request.user = data.user;
  next();
}

const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    severity: 'high',
    recommendation:
      'Set a restrictive Content-Security-Policy to limit script, style, and resource loading.',
  },
  {
    key: 'Strict-Transport-Security',
    severity: 'high',
    recommendation:
      'Enable HSTS so browsers always use HTTPS for future requests to this site.',
  },
  {
    key: 'X-Frame-Options',
    severity: 'medium',
    recommendation:
      'Set X-Frame-Options to DENY or SAMEORIGIN to reduce clickjacking risk.',
  },
  {
    key: 'Referrer-Policy',
    severity: 'medium',
    recommendation:
      'Use a strict Referrer-Policy such as strict-origin-when-cross-origin to limit leakage.',
  },
  {
    key: 'Permissions-Policy',
    severity: 'medium',
    recommendation:
      'Set Permissions-Policy to disable browser features your application does not need.',
  },
  {
    key: 'X-Content-Type-Options',
    severity: 'medium',
    recommendation:
      'Set X-Content-Type-Options to nosniff to prevent MIME type sniffing.',
  },
];

function normalizeHeaderName(name) {
  return name.toLowerCase();
}

function checkHeaderPresence(headers, headerName) {
  return Object.prototype.hasOwnProperty.call(headers, normalizeHeaderName(headerName));
}

function buildHeaderAnalysis(headers) {
  return securityHeaders.map((header) => {
    const present = checkHeaderPresence(headers, header.key);

    return {
      header: header.key,
      status: present ? 'Present' : 'Missing',
      severity: present ? 'low' : header.severity,
      recommendation: present
        ? 'Header is present. Confirm the configured value matches the application’s security policy.'
        : header.recommendation,
    };
  });
}

function collectWhoisValues(...candidates) {
  return candidates.flatMap((candidate) => {
    if (Array.isArray(candidate)) {
      return candidate;
    }

    if (typeof candidate === 'string' && candidate.trim()) {
      return [candidate.trim()];
    }

    return [];
  });
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function formatDateValue(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function normalizeWhoisData(whoisData, targetUrl) {
  const nameServers = Array.from(
    new Set(
      collectWhoisValues(
        whoisData?.nameServer,
        whoisData?.nameserver,
        whoisData?.name_servers,
        whoisData?.nserver,
      ),
    ),
  );

  const organization = firstNonEmpty([
    whoisData?.organization,
    whoisData?.org,
    whoisData?.registrantOrganization,
    whoisData?.registrantOrganizationName,
    whoisData?.registrant?.organization,
    whoisData?.registrant?.org,
  ]);

  const registrar = firstNonEmpty([
    whoisData?.registrar,
    whoisData?.registrarName,
    whoisData?.sponsoringRegistrar,
  ]);

  const creationDate = formatDateValue(
    firstNonEmpty([
      whoisData?.creationDate,
      whoisData?.createdDate,
      whoisData?.created,
      whoisData?.registrationDate,
    ]),
  );

  const expiryDate = formatDateValue(
    firstNonEmpty([
      whoisData?.expiryDate,
      whoisData?.expires,
      whoisData?.expirationDate,
      whoisData?.registryExpiryDate,
      whoisData?.registrarRegistrationExpirationDate,
    ]),
  );

  const updatedDate = formatDateValue(
    firstNonEmpty([
      whoisData?.updatedDate,
      whoisData?.updated,
      whoisData?.dateUpdated,
      whoisData?.lastChangedDate,
    ]),
  );

  const privateDataDetected =
    !registrar &&
    !creationDate &&
    !expiryDate &&
    !updatedDate &&
    nameServers.length === 0 &&
    !organization;

  return {
    registrar: registrar ?? 'Unavailable',
    creationDate,
    expiryDate,
    updatedDate,
    nameServers,
    organization: organization ?? 'Unavailable',
    whoisStatus: privateDataDetected ? 'private' : 'available',
    note: privateDataDetected
      ? 'WHOIS data appears to be private or unavailable for this domain.'
      : `WHOIS data retrieved from ${new URL(targetUrl).hostname}`,
  };
}

async function fetchWhois(targetUrl) {
  const parsedUrl = new URL(targetUrl);
  const domain = parsedUrl.hostname.replace(/^www\./i, '');

  try {
    const whoisData = await whois(domain);
    return normalizeWhoisData(whoisData, targetUrl);
  } catch (error) {
    return {
      registrar: 'Unavailable',
      creationDate: null,
      expiryDate: null,
      updatedDate: null,
      nameServers: [],
      organization: 'Unavailable',
      whoisStatus: 'unavailable',
      note: error instanceof Error ? error.message : 'WHOIS lookup failed.',
    };
  }
}

function getDaysRemaining(expiryDate) {
  const expiryTime = new Date(expiryDate).getTime();
  const now = Date.now();
  return Math.ceil((expiryTime - now) / (1000 * 60 * 60 * 24));
}

function getCertificateExpiryStatus(daysRemaining) {
  if (daysRemaining < 0) {
    return 'expired';
  }

  if (daysRemaining <= 14) {
    return 'expiring-soon';
  }

  return 'valid';
}

function formatCertificateDetails(peerCertificate, protocol, targetUrl) {
  const certificatePresent = peerCertificate && Object.keys(peerCertificate).length > 0;

  if (!certificatePresent) {
    return {
      issuer: 'Unavailable',
      validFrom: null,
      expiryDate: null,
      daysRemaining: null,
      tlsVersion: protocol ?? null,
      expiryStatus: 'unavailable',
      note: 'No certificate data was returned for this target.',
    };
  }

  const validFrom = peerCertificate.valid_from ?? null;
  const expiryDate = peerCertificate.valid_to ?? null;
  const daysRemaining = expiryDate ? getDaysRemaining(expiryDate) : null;

  return {
    issuer: peerCertificate.issuer?.O || peerCertificate.issuer?.CN || 'Unknown issuer',
    validFrom,
    expiryDate,
    daysRemaining,
    tlsVersion: protocol ?? 'Unknown',
    expiryStatus: daysRemaining === null ? 'unavailable' : getCertificateExpiryStatus(daysRemaining),
    note: `Certificate retrieved from ${targetUrl}`,
  };
}

function fetchCertificate(targetUrl) {
  const parsedUrl = new URL(targetUrl);

  if (parsedUrl.protocol !== 'https:') {
    return Promise.resolve({
      issuer: 'Unavailable',
      validFrom: null,
      expiryDate: null,
      daysRemaining: null,
      tlsVersion: null,
      expiryStatus: 'unavailable',
      note: 'Certificate inspection requires an HTTPS URL.',
    });
  }

  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: parsedUrl.hostname,
        port: Number(parsedUrl.port || 443),
        servername: parsedUrl.hostname,
        rejectUnauthorized: true,
      },
      () => {
        try {
          const peerCertificate = socket.getPeerCertificate(true);
          resolve(formatCertificateDetails(peerCertificate, socket.getProtocol(), targetUrl));
        } catch (error) {
          reject(error);
        } finally {
          socket.end();
        }
      },
    );

    socket.setTimeout(Number(process.env.SCAN_TIMEOUT_MS ?? 10000), () => {
      socket.destroy(new Error('Certificate scan timed out.'));
    });

    socket.on('error', (error) => {
      reject(error);
    });
  });
}

const NMAP_TIMEOUT_MS = Number(process.env.NMAP_TIMEOUT_MS ?? 60000);

function runNmapScan(hostname) {
  return new Promise((resolve) => {
    // --unprivileged: tells nmap it cannot use raw sockets (required on Railway/Docker)
    // -sT: TCP connect scan (the only scan type that works without CAP_NET_RAW)
    // -T4: aggressive timing (faster)
    // --top-ports 100: scan only the top 100 most common ports
    const args = ['--unprivileged', '-sT', '-T4', '--top-ports', '100', '-oX', '-', hostname];

    const child = execFile('nmap', args, { timeout: NMAP_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 }, async (error, stdout) => {
      if (error) {
        if (error.code === 'ENOENT') {
          resolve({
            ports: [],
            nmapStatus: 'unavailable',
            note: 'Nmap is not installed or not in PATH.',
          });
          return;
        }

        resolve({
          ports: [],
          nmapStatus: 'error',
          note: error.killed
            ? `Nmap scan timed out after ${NMAP_TIMEOUT_MS / 1000}s.`
            : `Nmap scan failed: ${error.message}`,
        });
        return;
      }

      try {
        const parsed = await parseStringPromise(stdout, { explicitArray: false });
        const hosts = parsed?.nmaprun?.host;

        if (!hosts) {
          resolve({
            ports: [],
            nmapStatus: 'success',
            note: `Nmap scan completed for ${hostname} — no hosts found.`,
          });
          return;
        }

        const host = Array.isArray(hosts) ? hosts[0] : hosts;
        const portsNode = host?.ports?.port;

        if (!portsNode) {
          resolve({
            ports: [],
            nmapStatus: 'success',
            note: `Nmap scan completed for ${hostname} — no open ports found.`,
          });
          return;
        }

        const portList = Array.isArray(portsNode) ? portsNode : [portsNode];

        const ports = portList.map((p) => ({
          port: Number(p?.$?.portid ?? 0),
          protocol: p?.$?.protocol ?? 'unknown',
          state: p?.state?.$?.state ?? 'unknown',
          service: p?.service?.$?.name ?? 'unknown',
          version: [
            p?.service?.$?.product,
            p?.service?.$?.version,
          ]
            .filter(Boolean)
            .join(' ') || 'unknown',
        }));

        resolve({
          ports,
          nmapStatus: 'success',
          note: `Nmap scan completed for ${hostname} — ${ports.length} port(s) found.`,
        });
      } catch (parseError) {
        resolve({
          ports: [],
          nmapStatus: 'error',
          note: `Failed to parse Nmap XML output: ${parseError instanceof Error ? parseError.message : 'Unknown error'}`,
        });
      }
    });
  });
}

function validateTargetUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return 'URL is required.';
  }

  try {
    const parsedUrl = new URL(value.trim());

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return 'URL must use http or https.';
    }

    return null;
  } catch {
    return 'URL must be a valid absolute URL.';
  }
}

function stripCodeFences(value) {
  return value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function toSingleLine(value, fallback) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  return fallback;
}

function buildZapFallbackInsight(alert) {
  const name = toSingleLine(alert?.alert, 'Unknown vulnerability');
  const description = toSingleLine(alert?.description, 'ZAP did not provide a detailed description for this finding.');
  const solution = toSingleLine(alert?.solution, 'Apply the remediation recommended by OWASP ZAP and verify the fix with a rescan.');

  return {
    whatItIs: `${name} is a weakness that ZAP detected while testing the target application.`,
    whyDangerous: description,
    exampleAttack: `An attacker could probe the application endpoints associated with ${name} and try to trigger the weakness for data exposure or unwanted behavior.`,
    fix: solution,
    secureCodeExample: 'Apply the recommended control at the affected endpoint, then retest to confirm the issue is gone.',
    codeLanguage: 'text',
    source: 'fallback',
  };
}

function normalizeZapInsight(rawInsight, alert) {
  const fallback = buildZapFallbackInsight(alert);

  if (!rawInsight || typeof rawInsight !== 'object') {
    return fallback;
  }

  return {
    whatItIs: toSingleLine(rawInsight.whatItIs, fallback.whatItIs),
    whyDangerous: toSingleLine(rawInsight.whyDangerous, fallback.whyDangerous),
    exampleAttack: toSingleLine(rawInsight.exampleAttack, fallback.exampleAttack),
    fix: toSingleLine(rawInsight.fix, fallback.fix),
    secureCodeExample: toSingleLine(rawInsight.secureCodeExample, fallback.secureCodeExample),
    codeLanguage: toSingleLine(rawInsight.codeLanguage, fallback.codeLanguage),
    source: 'gemini',
  };
}

function buildZapInsightPrompt(alert, targetUrl) {
  return [
    'You are a senior web application security analyst.',
    'Explain this OWASP ZAP finding in plain language for a beginner.',
    'Return only valid JSON with these exact keys: whatItIs, whyDangerous, exampleAttack, fix, secureCodeExample, codeLanguage.',
    'Keep the response concise, specific, and practical.',
    'Do not use markdown fences or extra commentary.',
    'The secureCodeExample should be a short secure snippet or configuration example.',
    '',
    `Target URL: ${targetUrl}`,
    `Alert name: ${alert?.alert ?? 'Unknown'}`,
    `Risk: ${alert?.risk ?? 'Unknown'}`,
    `Confidence: ${alert?.confidence ?? 'Unknown'}`,
    `CWE: ${alert?.cweid ?? 'Unknown'}`,
    `Affected URL: ${alert?.url ?? 'Unknown'}`,
    `Description: ${alert?.description ?? 'Unavailable'}`,
    `ZAP solution: ${alert?.solution ?? 'Unavailable'}`,
  ].join('\n');
}

function buildZapOverviewPrompt(alerts, targetUrl) {
  const riskCounts = alerts.reduce(
    (acc, alert) => {
      const risk = alert?.risk ?? 'Informational';
      acc[risk] = (acc[risk] ?? 0) + 1;
      return acc;
    },
    {},
  );

  const topAlerts = alerts.slice(0, 5).map((alert) => [
    `- ${alert?.alert ?? 'Unknown'} (${alert?.risk ?? 'Unknown'} Risk)`,
  ].join('\n')).join('\n');

  return [
    'You are a security analyst. Provide a brief, concise summary of this OWASP ZAP scan.',
    'Return ONLY valid JSON with these keys: title, summary, impact, riskLevel, recommendations, quickWins, nextStep.',
    'Keep ALL text short and direct - max 1 sentence per field, max 3 items in arrays.',
    'No markdown, no extra commentary.',
    '',
    `URL: ${targetUrl}`,
    `Risks: ${JSON.stringify(riskCounts)}`,
    `Top Issues: ${topAlerts || 'None'}`,
  ].join('\n');
}

async function generateZapInsight(alert, targetUrl) {
  if (!GEMINI_API_KEY) {
    return buildZapFallbackInsight(alert);
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: buildZapInsightPrompt(alert, targetUrl) }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
          },
        }),
      },
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Gemini request failed with status ${response.status}: ${errBody}`);
    }

    const payload = await response.json();
    const text = payload?.candidates?.[0]?.content?.parts
      ?.map((part) => part?.text ?? '')
      .join('');

    if (!text) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsed = JSON.parse(stripCodeFences(text));
    return normalizeZapInsight(parsed, alert);
  } catch (error) {
    console.warn('Gemini enrichment failed:', error instanceof Error ? error.message : error);
    return buildZapFallbackInsight(alert);
  }
}

async function enrichZapAlerts(alerts, targetUrl) {
  // Return alerts without individual AI insights — only the overview will use Gemini
  return alerts.map((alert) => ({
    ...alert,
    insight: buildZapFallbackInsight(alert),
  }));
}

async function generateZapOverview(alerts, targetUrl) {
  const fallback = {
    title: 'ZAP scan summary',
    summary: alerts.length
      ? `ZAP found ${alerts.length} issue${alerts.length === 1 ? '' : 's'} across the application.`
      : 'ZAP did not return any findings for this scan.',
    impact: alerts.length
      ? 'The findings should be prioritized because they may expose sensitive data, weaken defenses, or make exploitation easier.'
      : 'No immediate ZAP findings were reported, but the target should still be retested after changes.',
    riskLevel: alerts.some((alert) => alert.risk === 'High')
      ? 'High'
      : alerts.some((alert) => alert.risk === 'Medium')
        ? 'Medium'
        : alerts.length
          ? 'Low'
          : 'Informational',
    recommendations: alerts.length
      ? [
          'Fix all High-risk findings first, then work through Medium and Low issues.',
          'Apply the specific mitigation in each ZAP card and verify the fix with a rescan.',
          'Review security headers, input validation, authentication, and access control around the affected paths.',
        ]
      : ['Keep scanning after major application changes and review security headers regularly.'],
    quickWins: alerts.length
      ? [
          'Patch the most severe issue first.',
          'Remove unnecessary exposed endpoints or test pages.',
          'Re-run ZAP after each fix to confirm the result.'
        ]
      : ['No quick wins were necessary from this scan.'],
    nextStep: alerts.length
      ? 'Start with the highest-risk issue and validate each fix with a fresh ZAP scan.'
      : 'Schedule another scan after deployment or configuration changes.',
  };

  if (!GROQ_API_KEY) {
    return fallback;
  }

  try {
    const response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: GROQ_MODEL,
          messages: [
            {
              role: 'user',
              content: buildZapOverviewPrompt(alerts, targetUrl),
            },
          ],
          temperature: 0.2,
          max_tokens: 500,
          response_format: { type: 'json_object' },
        }),
      },
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Groq request failed with status ${response.status}: ${errBody}`);
    }

    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content;

    if (!text) {
      throw new Error('Groq returned an empty overview response.');
    }

    const parsed = JSON.parse(stripCodeFences(text));

    return {
      title: toSingleLine(parsed.title, fallback.title),
      summary: toSingleLine(parsed.summary, fallback.summary),
      impact: toSingleLine(parsed.impact, fallback.impact),
      riskLevel: toSingleLine(parsed.riskLevel, fallback.riskLevel),
      recommendations: Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0
        ? parsed.recommendations.map((item) => toSingleLine(item, '')).filter(Boolean)
        : fallback.recommendations,
      quickWins: Array.isArray(parsed.quickWins) && parsed.quickWins.length > 0
        ? parsed.quickWins.map((item) => toSingleLine(item, '')).filter(Boolean)
        : fallback.quickWins,
      nextStep: toSingleLine(parsed.nextStep, fallback.nextStep),
      source: 'groq',
    };
  } catch (error) {
    console.warn('Groq overview generation failed:', error instanceof Error ? error.message : error);
    return {
      ...fallback,
      source: 'fallback',
    };
  }
}

app.get('/health', (_request, response) => {
  response.json({ ok: true, service: 'cyberp-backend' });
});

// ── Protected routes (require valid Supabase JWT) ─────────────────────────────

app.post('/scan', requireAuth, async (request, response) => {
  const validationError = validateTargetUrl(request.body?.url);

  if (validationError) {
    response.status(400).json({ success: false, error: validationError });
    return;
  }

  const targetUrl = request.body.url.trim();
  console.log('Scan request received:', { url: targetUrl });

  try {
    const parsedTarget = new URL(targetUrl);

    const [upstreamResponse, whoisData, certificate, nmap] = await Promise.all([
      axios
        .get(targetUrl, {
          timeout: Number(process.env.SCAN_TIMEOUT_MS ?? 10000),
          maxRedirects: 5,
          validateStatus: () => true,
        })
        .catch((err) => {
          console.warn('Upstream fetch failed:', err.message);
          return null;
        }),
      fetchWhois(targetUrl),
      fetchCertificate(targetUrl),
      runNmapScan(parsedTarget.hostname),
    ]);

    const httpFailed = upstreamResponse === null;

    const scanResponse = {
      status: httpFailed ? 'partial' : 'success',
      message: httpFailed
        ? 'HTTP fetch failed but other scans completed.'
        : 'Scan Completed',
      targetUrl,
      upstreamStatus: httpFailed ? null : upstreamResponse.status,
      headers: httpFailed
        ? securityHeaders.map((header) => ({
            header: header.key,
            status: 'Missing',
            severity: header.severity,
            recommendation: header.recommendation,
          }))
        : buildHeaderAnalysis(upstreamResponse.headers),
      whois: whoisData,
      certificate,
      nmap,
    };

    console.log('Scan response:', scanResponse);
    response.json(scanResponse);
  } catch (error) {
    const scanResponse = {
      status: 'error',
      message: error instanceof Error ? error.message : 'Unable to fetch target URL.',
      targetUrl,
      upstreamStatus: null,
      headers: securityHeaders.map((header) => ({
        header: header.key,
        status: 'Missing',
        severity: header.severity,
        recommendation: header.recommendation,
      })),
      whois: {
        registrar: 'Unavailable',
        creationDate: null,
        expiryDate: null,
        updatedDate: null,
        nameServers: [],
        organization: 'Unavailable',
        whoisStatus: 'unavailable',
        note: 'WHOIS lookup failed.',
      },
      certificate: {
        issuer: 'Unavailable',
        validFrom: null,
        expiryDate: null,
        daysRemaining: null,
        tlsVersion: null,
        expiryStatus: 'unavailable',
        note: 'Certificate scan failed.',
      },
      nmap: {
        ports: [],
        nmapStatus: 'unavailable',
        note: 'Nmap scan was skipped because the overall scan failed.',
      },
    };

    console.log('Scan error:', scanResponse);
    response.status(502).json(scanResponse);
  }
});

// ZAP API Endpoints
app.post('/zap/start', requireAuth, async (request, response) => {
  const validationError = validateTargetUrl(request.body?.url);
  if (validationError) {
    response.status(400).json({ success: false, error: validationError });
    return;
  }

  try {
    const scanId = await startZapScan(request.body.url);
    response.json({ success: true, scanId });
  } catch (error) {
    console.error('ZAP Start Error:', error.message);
    response.status(502).json({ success: false, error: 'Could not communicate with OWASP ZAP. Is the Docker container running?' });
  }
});

app.get('/zap/status/:scanId', requireAuth, async (request, response) => {
  try {
    const status = await getZapScanStatus(request.params.scanId);
    response.json({ success: true, status });
  } catch (error) {
    console.error('ZAP Status Error:', error.message);
    response.status(502).json({ success: false, error: error.message });
  }
});

app.get('/zap/alerts', requireAuth, async (request, response) => {
  const targetUrl = request.query.url;
  if (!targetUrl || typeof targetUrl !== 'string') {
    response.status(400).json({ success: false, error: 'Target URL is required as a query parameter.' });
    return;
  }

  try {
    const alerts = await getZapAlerts(targetUrl);
    const enrichedAlerts = await enrichZapAlerts(alerts, targetUrl);
    const overview = await generateZapOverview(enrichedAlerts, targetUrl);
    response.json({ success: true, alerts: enrichedAlerts, overview });
  } catch (error) {
    console.error('ZAP Alerts Error:', error.message);
    response.status(502).json({ success: false, error: error.message });
  }
});

// ── AI Prompt Builders ────────────────────────────────────────────────────────

function buildAiSummaryPrompt(scanResult, zapAlerts, zapOverview) {
  let prompt = `Security Scan Analysis - Provide a BRIEF executive summary.

Format: Use markdown headers (##) and bullet points. Keep it SHORT and ACTIONABLE.

Required sections:
## Executive Summary (2-3 sentences max)
## Critical Findings (top 3 only)
## Risk Level (one word: Critical/High/Medium/Low)
## Recommendations (max 3 bullet points)
## Next Steps (1 sentence)

---

`;

  if (scanResult) {
    const missingHeaders = (scanResult.headers ?? []).filter(h => h.status === 'Missing').length;
    prompt += `**Target:** ${scanResult.targetUrl}
**Status:** ${scanResult.status} (HTTP ${scanResult.upstreamStatus ?? 'N/A'})
**Security Headers:** ${missingHeaders} missing
**SSL:** ${scanResult.certificate?.expiryStatus} (${scanResult.certificate?.daysRemaining ?? 'N/A'} days)
**Open Ports:** ${scanResult.nmap?.ports?.length ?? 0}
`;
  }

  if (zapAlerts && zapAlerts.length > 0) {
    const grouped = zapAlerts.reduce((acc, alert) => {
      if (!acc[alert.risk]) acc[alert.risk] = [];
      acc[alert.risk].push(alert);
      return acc;
    }, {});

    prompt += `\n**Vulnerabilities:** ${zapAlerts.length} total`;
    ['High', 'Medium', 'Low'].forEach((risk) => {
      if (grouped[risk]?.length > 0) {
        prompt += `\n- ${risk}: ${grouped[risk].length} (${grouped[risk].slice(0, 2).map(a => a.alert).join(', ')})`;
      }
    });
  }

  prompt += `\n\n---\n\nProvide your CONCISE analysis now:`;
  return prompt;
}

function buildVaptPrompt(scanResult, zapAlerts) {
  const missingHeaders = (scanResult?.headers ?? []).filter(h => h.status === 'Missing');
  const highHeaders = missingHeaders.filter(h => h.severity === 'high');
  const medHeaders  = missingHeaders.filter(h => h.severity === 'medium');

  const zapGrouped = (zapAlerts ?? []).reduce((acc, a) => {
    if (!acc[a.risk]) acc[a.risk] = [];
    acc[a.risk].push(a);
    return acc;
  }, {});

  const facts = [];

  if (scanResult) {
    facts.push(`Target: ${scanResult.targetUrl}`);
    facts.push(`HTTP status: ${scanResult.upstreamStatus ?? 'N/A'}`);
    facts.push(`SSL: ${scanResult.certificate?.expiryStatus}, issuer=${scanResult.certificate?.issuer}, TLS=${scanResult.certificate?.tlsVersion ?? 'N/A'}, days=${scanResult.certificate?.daysRemaining ?? 'N/A'}`);
    facts.push(`WHOIS: registrar=${scanResult.whois?.registrar}, org=${scanResult.whois?.organization}, status=${scanResult.whois?.whoisStatus}`);
    const ports = (scanResult.nmap?.ports ?? []).map(p => `${p.port}/${p.protocol}(${p.service})`).join(', ') || 'none';
    facts.push(`Open ports (${scanResult.nmap?.ports?.length ?? 0}): ${ports}`);
    if (highHeaders.length) facts.push(`Missing HIGH-severity headers: ${highHeaders.map(h => h.header).join(', ')}`);
    if (medHeaders.length)  facts.push(`Missing MEDIUM-severity headers: ${medHeaders.map(h => h.header).join(', ')}`);
  }

  ['High', 'Medium', 'Low', 'Informational'].forEach(risk => {
    const group = zapGrouped[risk];
    if (group?.length) {
      const names = group.slice(0, 3).map(a => `${a.alert}(CWE-${a.cweid})`).join(', ');
      const extra = group.length > 3 ? ` +${group.length - 3} more` : '';
      facts.push(`ZAP ${risk} (${group.length}): ${names}${extra}`);
    }
  });

  return `You are a security analyst writing a VAPT report.
Return ONLY a valid JSON object — no markdown fences, no extra text.

JSON schema (all fields required):
{
  "executiveSummary": "<2-3 sentence overview>",
  "totalFindings": { "critical": 0, "high": 0, "medium": 0, "low": 0, "informational": 0 },
  "findings": [
    {
      "id": "VAPT-01",
      "title": "<short title>",
      "owasp": "<e.g. A05:2021 – Security Misconfiguration>",
      "riskLevel": "<CRITICAL|HIGH|MEDIUM|LOW|INFORMATIONAL>",
      "description": "<1-2 sentences>",
      "evidence": "<observed data: headers/ports/domains/alerts>",
      "impact": "<1 sentence on consequence>",
      "remediation": "<1-2 concrete fix steps>"
    }
  ]
}

Rules:
- One finding per distinct issue.
- Keep every string short — max 2 sentences.
- riskLevel MUST be one of: CRITICAL, HIGH, MEDIUM, LOW, INFORMATIONAL.
- totalFindings counts must match the actual findings array.
- Do NOT include findings you have no data for.

Scan data:
${facts.join('\n')}`;
}

// ── AI Proxy Endpoints ────────────────────────────────────────────────────────
// These endpoints proxy Groq calls from the frontend so the API key never
// leaves the server. Both require a valid Supabase session.

app.post('/ai/summary', requireAuth, async (request, response) => {
  const { scanResult, zapAlerts, zapOverview } = request.body ?? {};

  const prompt = buildAiSummaryPrompt(scanResult ?? null, zapAlerts ?? null, zapOverview ?? null);

  if (!GROQ_API_KEY) {
    response.status(503).json({ success: false, error: 'AI service is not configured on this server.' });
    return;
  }

  try {
    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
        max_tokens: 800,
      }),
    });

    if (!groqRes.ok) {
      const errBody = await groqRes.text().catch(() => '');
      throw new Error(`Groq request failed with status ${groqRes.status}: ${errBody}`);
    }

    const data = await groqRes.json();
    const text = data?.choices?.[0]?.message?.content;

    if (!text) throw new Error('Groq returned an empty response.');

    response.json({ success: true, summary: text });
  } catch (error) {
    console.error('AI Summary Error:', error instanceof Error ? error.message : error);
    response.status(502).json({ success: false, error: error instanceof Error ? error.message : 'AI summary failed.' });
  }
});

app.post('/ai/vapt-report', requireAuth, async (request, response) => {
  const { scanResult, zapAlerts } = request.body ?? {};

  const prompt = buildVaptPrompt(scanResult ?? null, zapAlerts ?? null);

  if (!GROQ_API_KEY) {
    response.status(503).json({ success: false, error: 'AI service is not configured on this server.' });
    return;
  }

  try {
    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        max_tokens: 2000,
        response_format: { type: 'json_object' },
      }),
    });

    if (!groqRes.ok) {
      const errBody = await groqRes.text().catch(() => '');
      throw new Error(`Groq request failed with status ${groqRes.status}: ${errBody}`);
    }

    const data = await groqRes.json();
    const text = data?.choices?.[0]?.message?.content;

    if (!text) throw new Error('Groq returned an empty response.');

    const parsed = JSON.parse(stripCodeFences(text));
    response.json({ success: true, report: parsed });
  } catch (error) {
    console.error('AI VAPT Report Error:', error instanceof Error ? error.message : error);
    response.status(502).json({ success: false, error: error instanceof Error ? error.message : 'VAPT report generation failed.' });
  }
});

app.listen(port, () => {
  console.log(`CyberP backend listening on http://localhost:${port}`);
});