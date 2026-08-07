/**
 * Hugging Face Inference API client
 * Replaces Groq API calls with Hugging Face for AI-powered features
 */

import dotenv from 'dotenv';
dotenv.config();

const HUGGINGFACE_API_KEY = process.env.HUGGINGFACE_API_KEY?.trim() ?? '';
const HUGGINGFACE_MODEL = process.env.HUGGINGFACE_MODEL?.trim() || 'meta-llama/Llama-3.1-8B-Instruct';

/**
 * Call Hugging Face Inference API
 * @param {string} prompt - The prompt to send to the model
 * @param {object} options - Configuration options
 * @param {number} options.maxTokens - Maximum tokens to generate
 * @param {number} options.temperature - Sampling temperature (0-1)
 * @param {boolean} options.jsonMode - Whether to request JSON output
 * @returns {Promise<string>} Generated text
 */
export async function callHuggingFace(prompt, options = {}) {
  const {
    maxTokens = 500,
    temperature = 0.3,
    jsonMode = false,
  } = options;

  if (!HUGGINGFACE_API_KEY) {
    throw new Error('Hugging Face API key is not configured');
  }

  // Add JSON instruction if in JSON mode
  const finalPrompt = jsonMode
    ? `${prompt}\n\nIMPORTANT: Respond ONLY with valid JSON. Do not include any markdown formatting or explanations.`
    : prompt;

  try {
    const response = await fetch(
      `https://api-inference.huggingface.co/models/${HUGGINGFACE_MODEL}`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${HUGGINGFACE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: finalPrompt,
          parameters: {
            max_new_tokens: maxTokens,
            temperature: temperature,
            return_full_text: false,
            do_sample: temperature > 0,
          }
        }),
      }
    );

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      
      // Handle model loading state
      if (response.status === 503) {
        throw new Error('Model is loading. Please try again in a few moments.');
      }
      
      throw new Error(`Hugging Face API error (${response.status}): ${errorBody}`);
    }

    const data = await response.json();
    
    // Handle different response formats
    if (Array.isArray(data) && data.length > 0) {
      return data[0]?.generated_text || '';
    }
    
    if (data.generated_text) {
      return data.generated_text;
    }
    
    throw new Error('Unexpected response format from Hugging Face API');
  } catch (error) {
    console.error('Hugging Face API call failed:', error.message);
    throw error;
  }
}

/**
 * Generate ZAP scan overview using Hugging Face
 * @param {Array} alerts - ZAP alerts array
 * @param {string} targetUrl - Target URL that was scanned
 * @returns {Promise<object>} Overview object with title, summary, recommendations, etc.
 */
export async function generateZapOverview(alerts, targetUrl) {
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
    source: 'fallback',
  };

  if (!HUGGINGFACE_API_KEY) {
    return fallback;
  }

  const riskCounts = alerts.reduce(
    (acc, alert) => {
      const risk = alert?.risk ?? 'Informational';
      acc[risk] = (acc[risk] ?? 0) + 1;
      return acc;
    },
    {}
  );

  const topAlerts = alerts.slice(0, 5).map((alert) =>
    `- ${alert?.alert ?? 'Unknown'} (${alert?.risk ?? 'Unknown'} Risk)`
  ).join('\n');

  const prompt = `You are a security analyst. Provide a brief, concise summary of this OWASP ZAP scan.

Return ONLY valid JSON with these keys: title, summary, impact, riskLevel, recommendations, quickWins, nextStep.
Keep ALL text short and direct - max 1 sentence per field, max 3 items in arrays.

URL: ${targetUrl}
Risks: ${JSON.stringify(riskCounts)}
Top Issues: ${topAlerts || 'None'}

Respond with valid JSON only:`;

  try {
    const rawResponse = await callHuggingFace(prompt, {
      maxTokens: 500,
      temperature: 0.2,
      jsonMode: true,
    });

    // Strip markdown code fences if present
    const cleanedResponse = rawResponse
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const parsed = JSON.parse(cleanedResponse);

    return {
      title: parsed.title || fallback.title,
      summary: parsed.summary || fallback.summary,
      impact: parsed.impact || fallback.impact,
      riskLevel: parsed.riskLevel || fallback.riskLevel,
      recommendations: Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0
        ? parsed.recommendations
        : fallback.recommendations,
      quickWins: Array.isArray(parsed.quickWins) && parsed.quickWins.length > 0
        ? parsed.quickWins
        : fallback.quickWins,
      nextStep: parsed.nextStep || fallback.nextStep,
      source: 'huggingface',
    };
  } catch (error) {
    console.warn('Hugging Face overview generation failed:', error.message);
    return fallback;
  }
}

/**
 * Generate AI-powered security scan summary
 * @param {object} scanResult - Regular scan results
 * @param {Array} zapAlerts - ZAP alerts
 * @param {object} zapOverview - ZAP overview
 * @returns {Promise<string>} Markdown formatted summary
 */
export async function generateScanSummary(scanResult, zapAlerts, zapOverview) {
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

  try {
    const summary = await callHuggingFace(prompt, {
      maxTokens: 800,
      temperature: 0.3,
      jsonMode: false,
    });

    return summary;
  } catch (error) {
    console.error('Summary generation failed:', error.message);
    throw error;
  }
}

/**
 * Generate VAPT (Vulnerability Assessment and Penetration Testing) report
 * @param {object} scanResult - Regular scan results
 * @param {Array} zapAlerts - ZAP alerts
 * @returns {Promise<object>} Structured VAPT report
 */
export async function generateVaptReport(scanResult, zapAlerts) {
  const missingHeaders = (scanResult?.headers ?? []).filter(h => h.status === 'Missing');
  const highHeaders = missingHeaders.filter(h => h.severity === 'high');
  const medHeaders = missingHeaders.filter(h => h.severity === 'medium');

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
    if (medHeaders.length) facts.push(`Missing MEDIUM-severity headers: ${medHeaders.map(h => h.header).join(', ')}`);
  }

  ['High', 'Medium', 'Low', 'Informational'].forEach(risk => {
    const group = zapGrouped[risk];
    if (group?.length) {
      const names = group.slice(0, 3).map(a => `${a.alert}(CWE-${a.cweid})`).join(', ');
      const extra = group.length > 3 ? ` +${group.length - 3} more` : '';
      facts.push(`ZAP ${risk} (${group.length}): ${names}${extra}`);
    }
  });

  const prompt = `You are a security analyst writing a VAPT report.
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
${facts.join('\n')}

Respond with valid JSON only:`;

  try {
    const rawResponse = await callHuggingFace(prompt, {
      maxTokens: 2000,
      temperature: 0.2,
      jsonMode: true,
    });

    // Strip markdown code fences if present
    const cleanedResponse = rawResponse
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const parsed = JSON.parse(cleanedResponse);

    return parsed;
  } catch (error) {
    console.error('VAPT report generation failed:', error.message);
    throw error;
  }
}

export default {
  callHuggingFace,
  generateZapOverview,
  generateScanSummary,
  generateVaptReport,
};
