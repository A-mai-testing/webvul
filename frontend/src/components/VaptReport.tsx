import { useRef, useEffect } from 'react';

// ─── Public types ─────────────────────────────────────────────────────────────

export interface VaptFinding {
  id: string;
  title: string;
  owasp: string;
  riskLevel: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';
  description: string;
  evidence: string;
  impact: string;
  remediation: string;
}

export interface VaptReportData {
  targetUrl: string;
  scanDate: string;
  methodology: string;
  executiveSummary: string;
  totalFindings: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    informational: number;
  };
  findings: VaptFinding[];
}

interface VaptReportProps {
  report: VaptReportData;
  onPrint: () => void;
  autoScroll?: boolean;
}

// ─── Risk config ──────────────────────────────────────────────────────────────

const RISK_CFG: Record<
  VaptFinding['riskLevel'],
  { screenBadge: string; screenBorder: string; printBg: string; printColor: string }
> = {
  CRITICAL:      { screenBadge: 'bg-red-600 text-white',    screenBorder: 'border-l-red-500',    printBg: '#c0392b', printColor: '#fff' },
  HIGH:          { screenBadge: 'bg-orange-500 text-white', screenBorder: 'border-l-orange-500', printBg: '#e67e22', printColor: '#fff' },
  MEDIUM:        { screenBadge: 'bg-amber-400 text-black',  screenBorder: 'border-l-amber-400',  printBg: '#f39c12', printColor: '#000' },
  LOW:           { screenBadge: 'bg-yellow-300 text-black', screenBorder: 'border-l-yellow-300', printBg: '#95a5a6', printColor: '#fff' },
  INFORMATIONAL: { screenBadge: 'bg-blue-500 text-white',   screenBorder: 'border-l-blue-400',   printBg: '#2980b9', printColor: '#fff' },
};

const BORDER_COLOR: Record<VaptFinding['riskLevel'], string> = {
  CRITICAL:      '#c0392b',
  HIGH:          '#e67e22',
  MEDIUM:        '#f39c12',
  LOW:           '#95a5a6',
  INFORMATIONAL: '#2980b9',
};

// ─────────────────────────────────────────────────────────────────────────────
// buildPrintHtml
// Builds a fully self-contained HTML string for printing.
// Called by Scanner.tsx handlePrint(), written into an iframe, then
// iframe.contentWindow.print() is called — no timing issues, no blank pages.
// ─────────────────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPrintHtml(report: VaptReportData): string {
  const total =
    report.totalFindings.critical +
    report.totalFindings.high +
    report.totalFindings.medium +
    report.totalFindings.low +
    report.totalFindings.informational;

  const findingsHtml = report.findings.map((f) => {
    const borderColor = BORDER_COLOR[f.riskLevel];
    const cfg = RISK_CFG[f.riskLevel];
    return `
      <div class="finding" style="border-left:4px solid ${borderColor}">
        <div class="fhdr">
          <div class="fhdr-left">
            <span class="fid">${esc(f.id)}</span>
            <span class="ftitle">${esc(f.title)}</span>
            <span class="fowasp">${esc(f.owasp)}</span>
          </div>
          <span class="badge" style="background:${cfg.printBg};color:${cfg.printColor}">${esc(f.riskLevel)}</span>
        </div>
        <table class="fbody">
          <tbody>
            <tr><th>Description</th><td>${esc(f.description)}</td></tr>
            <tr><th>Evidence</th><td class="mono">${esc(f.evidence)}</td></tr>
            <tr><th>Impact</th><td>${esc(f.impact)}</td></tr>
            <tr><th>Remediation</th><td><strong>${esc(f.remediation)}</strong></td></tr>
          </tbody>
        </table>
      </div>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>VAPT Report — ${esc(report.targetUrl)}</title>
  <style>
    @page { size: A4 portrait; margin: 20mm 16mm 16mm 16mm; }

    *, *::before, *::after { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.55;
    }

    /* ── Cover ── */
    h1 { font-size: 18pt; font-weight: 900; margin: 0 0 3pt; line-height: 1.2; color: #000; }
    .tagline { font-size: 9pt; color: #555; margin: 0 0 14pt; }

    /* ── Section headings ── */
    h2 {
      font-size: 12pt;
      font-weight: 800;
      color: #000;
      border-bottom: 2px solid #222;
      padding-bottom: 3pt;
      margin: 16pt 0 8pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    /* ── Para ── */
    p { font-size: 10pt; line-height: 1.6; margin: 0 0 10pt; color: #222; }

    /* ── Meta table ── */
    table.meta {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18pt;
      font-size: 9.5pt;
    }
    table.meta th {
      background: #f0f0f0;
      border: 1px solid #bbb;
      padding: 5px 9px;
      font-weight: 700;
      width: 22%;
      text-align: left;
      vertical-align: top;
      color: #333;
    }
    table.meta td {
      border: 1px solid #bbb;
      padding: 5px 9px;
      vertical-align: top;
      color: #111;
      word-break: break-all;
    }
    .mono-cell { font-family: 'Courier New', monospace; }

    /* ── Severity count table ── */
    table.counts {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18pt;
    }
    table.counts th {
      border: 1px solid #bbb;
      padding: 5px 8px;
      background: #f0f0f0;
      font-size: 8.5pt;
      font-weight: 700;
      text-align: center;
      color: #333;
    }
    table.counts td {
      border: 1px solid #bbb;
      padding: 8px;
      font-size: 16pt;
      font-weight: 900;
      text-align: center;
      color: #111;
    }

    /* ── Finding block ── */
    .finding {
      border: 1px solid #ccc;
      margin-bottom: 14pt;
      page-break-inside: avoid;
      border-radius: 2px;
    }

    /* Header row — flexbox, no float */
    .fhdr {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8pt;
      padding: 6pt 8pt;
      background: #f7f7f7;
      border-bottom: 1px solid #ddd;
    }
    .fhdr-left { flex: 1; min-width: 0; }
    .fid {
      font-family: 'Courier New', monospace;
      font-size: 8.5pt;
      font-weight: 700;
      color: #444;
      display: block;
      margin-bottom: 2pt;
    }
    .ftitle {
      font-size: 10.5pt;
      font-weight: 800;
      color: #000;
      display: block;
      margin-bottom: 2pt;
      line-height: 1.3;
    }
    .fowasp { font-size: 8pt; color: #666; display: block; }
    .badge {
      flex-shrink: 0;
      font-size: 7.5pt;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      padding: 2pt 7pt;
      border-radius: 2px;
      white-space: nowrap;
      margin-top: 2pt;
    }

    /* Body table */
    table.fbody { width: 100%; border-collapse: collapse; }
    table.fbody th {
      width: 17%;
      background: #fafafa;
      border: 1px solid #e0e0e0;
      padding: 5px 8px;
      font-size: 8pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      vertical-align: top;
      color: #555;
      white-space: nowrap;
    }
    table.fbody td {
      border: 1px solid #e0e0e0;
      padding: 5px 8px;
      font-size: 9.5pt;
      vertical-align: top;
      color: #111;
      line-height: 1.5;
    }
    .mono { font-family: 'Courier New', monospace; font-size: 8.5pt; word-break: break-all; color: #1a1a1a; }

    /* Footer */
    .footer {
      margin-top: 20pt;
      padding-top: 5pt;
      border-top: 1px solid #ccc;
      font-size: 7.5pt;
      color: #888;
      text-align: center;
    }
  </style>
</head>
<body>
  <h1>Vulnerability Assessment &amp; Penetration Testing Report</h1>
  <p class="tagline">CyberP Automated Security Assessment — Passive black-box reconnaissance only</p>

  <table class="meta">
    <tbody>
      <tr><th>Target URL</th><td class="mono-cell">${esc(report.targetUrl)}</td></tr>
      <tr><th>Scan Date</th><td>${esc(report.scanDate)}</td></tr>
      <tr><th>Methodology</th><td>${esc(report.methodology)}</td></tr>
      <tr><th>Classification</th><td>Confidential — For authorised personnel only</td></tr>
    </tbody>
  </table>

  <h2>Executive Summary</h2>
  <p>${esc(report.executiveSummary)}</p>

  <table class="counts">
    <thead>
      <tr>
        <th>Total</th><th>Critical</th><th>High</th>
        <th>Medium</th><th>Low</th><th>Informational</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${total}</td>
        <td>${report.totalFindings.critical}</td>
        <td>${report.totalFindings.high}</td>
        <td>${report.totalFindings.medium}</td>
        <td>${report.totalFindings.low}</td>
        <td>${report.totalFindings.informational}</td>
      </tr>
    </tbody>
  </table>

  <h2>Detailed Findings</h2>
  ${findingsHtml}

  <div class="footer">
    Generated by CyberP &mdash; ${esc(report.scanDate)} &mdash; ${esc(report.targetUrl)} &mdash; Confidential
  </div>
</body>
</html>`;
}

// ─── Screen component ─────────────────────────────────────────────────────────

export default function VaptReport({ report, onPrint, autoScroll = true }: VaptReportProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoScroll) return;
    const el = rootRef.current;
    if (!el) return;
    const t = setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    return () => clearTimeout(t);
  }, [autoScroll]);

  const total =
    report.totalFindings.critical +
    report.totalFindings.high +
    report.totalFindings.medium +
    report.totalFindings.low +
    report.totalFindings.informational;

  return (
    <div ref={rootRef} id="vapt-report-root" className="space-y-8">

      {/* Cover */}
      <div className="rounded-[2rem] border border-cyber-accent/40 bg-gradient-to-br from-cyber-panel via-cyber-panelAlt/80 to-cyber-bg p-8 shadow-glow">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-[0.4em] text-cyber-accent">CyberP — Automated Assessment</p>
            <h1 className="text-3xl font-black tracking-tight text-cyber-text sm:text-4xl">VAPT Report</h1>
            <p className="text-sm text-cyber-muted">Vulnerability Assessment &amp; Penetration Testing</p>
          </div>
          <button
            onClick={onPrint}
            className="inline-flex items-center gap-2 rounded-full border border-cyber-accent/50 bg-cyber-bg/60 px-5 py-2.5 text-sm font-semibold text-cyber-accent transition hover:bg-cyber-accent/10 hover:shadow-glow"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            Print / Export PDF
          </button>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3 rounded-2xl border border-white/10 bg-black/20 p-4 text-sm">
          {[
            { label: 'Target',      value: report.targetUrl,   mono: true },
            { label: 'Date',        value: report.scanDate,    mono: false },
            { label: 'Methodology', value: report.methodology, mono: false },
          ].map(({ label, value, mono }) => (
            <div key={label}>
              <p className="text-xs uppercase tracking-widest text-cyber-muted">{label}</p>
              <p className={`mt-1 break-all text-cyber-text ${mono ? 'font-mono' : ''}`}>{value}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Executive Summary */}
      <div className="rounded-[2rem] border border-cyber-line bg-cyber-panel/90 p-6 shadow-glow lg:p-8">
        <h2 className="text-xl font-black text-cyber-text">Executive Summary</h2>
        <p className="mt-4 text-sm leading-7 text-cyber-muted">{report.executiveSummary}</p>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-6">
          <div className="rounded-2xl border border-cyber-line bg-black/20 p-4 text-center">
            <p className="text-2xl font-black text-cyber-text">{total}</p>
            <p className="mt-1 text-[0.6rem] uppercase tracking-widest text-cyber-muted">Total</p>
          </div>
          {(
            [
              { key: 'critical',      label: 'Critical', cls: 'text-red-400' },
              { key: 'high',          label: 'High',     cls: 'text-orange-400' },
              { key: 'medium',        label: 'Medium',   cls: 'text-amber-400' },
              { key: 'low',           label: 'Low',      cls: 'text-yellow-300' },
              { key: 'informational', label: 'Info',     cls: 'text-blue-400' },
            ] as const
          ).map(({ key, label, cls }) => (
            <div key={key} className="rounded-2xl border border-cyber-line bg-black/20 p-4 text-center">
              <p className={`text-2xl font-black ${cls}`}>{report.totalFindings[key]}</p>
              <p className="mt-1 text-[0.6rem] uppercase tracking-widest text-cyber-muted">{label}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Detailed Findings */}
      <div className="rounded-[2rem] border border-cyber-line bg-cyber-panel/90 p-6 shadow-glow lg:p-8">
        <h2 className="text-xl font-black text-cyber-text mb-6">Detailed Findings</h2>
        <div className="space-y-5">
          {report.findings.map((f) => {
            const cfg = RISK_CFG[f.riskLevel];
            return (
              <article key={f.id} className={`overflow-hidden rounded-2xl border border-cyber-line border-l-4 ${cfg.screenBorder} bg-cyber-bg/60`}>
                <div className="flex flex-wrap items-start justify-between gap-3 bg-black/20 px-5 py-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-cyber-accent">{f.id}</span>
                      <span className="h-1 w-1 rounded-full bg-cyber-muted" />
                      <h3 className="text-sm font-bold text-cyber-text">{f.title}</h3>
                    </div>
                    <p className="text-xs text-cyber-muted">{f.owasp}</p>
                  </div>
                  <span className={`shrink-0 inline-block rounded px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-widest ${cfg.screenBadge}`}>
                    {f.riskLevel}
                  </span>
                </div>
                <div className="grid gap-px bg-white/5 sm:grid-cols-2">
                  {(
                    [
                      { label: 'Description', content: f.description, mono: false, accent: false },
                      { label: 'Evidence',    content: f.evidence,    mono: true,  accent: false },
                      { label: 'Impact',      content: f.impact,      mono: false, accent: false },
                      { label: 'Remediation', content: f.remediation, mono: false, accent: true  },
                    ] as const
                  ).map(({ label, content, mono, accent }) => (
                    <div key={label} className={`p-5 ${accent ? 'bg-cyber-accent/5' : 'bg-cyber-bg/40'}`}>
                      <p className="mb-2 text-xs font-bold uppercase tracking-widest text-cyber-accent">{label}</p>
                      <p className={`text-sm leading-6 ${mono ? 'font-mono text-emerald-300 break-all' : 'text-cyber-muted'}`}>{content}</p>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
