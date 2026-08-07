import axios from 'axios';

const ZAP_API_BASE = `${(process.env.ZAP_API_URL ?? 'http://localhost:8080').replace(/\/$/, '')}/JSON`;

// ZAP takes 60–90 s to boot — use a generous timeout so the first request
// doesn't fail before ZAP is ready to accept connections.
const ZAP_TIMEOUT_MS = Number(process.env.ZAP_TIMEOUT_MS ?? 120_000);

/**
 * Starts a ZAP Spider scan on the target URL.
 * @param {string} targetUrl The URL to scan
 * @returns {Promise<string>} The scan ID
 */
export async function startZapScan(targetUrl) {
  try {
    const response = await axios.get(`${ZAP_API_BASE}/spider/action/scan/`, {
      params: { url: targetUrl },
      timeout: ZAP_TIMEOUT_MS,
    });
    // ZAP returns { scan: "0" } — the value is the scanId
    const scanId = response.data.scan;
    console.log('ZAP scan started, scanId:', scanId, 'raw response:', JSON.stringify(response.data));
    return scanId;
  } catch (error) {
    throw new Error(`Failed to start ZAP scan: ${error.message}`);
  }
}

/**
 * Retrieves the progress of a ZAP Spider scan.
 * @param {string} scanId The scan ID
 * @returns {Promise<number>} Progress percentage (0-100)
 */
export async function getZapScanStatus(scanId) {
  try {
    console.log('Polling ZAP status for scanId:', scanId);
    // ZAP spider status API accepts the parameter as just 'scanId'
    const response = await axios.get(`${ZAP_API_BASE}/spider/view/status/`, {
      params: { scanId: String(scanId) },
      timeout: ZAP_TIMEOUT_MS,
    });
    console.log('ZAP status response:', JSON.stringify(response.data));
    return Number(response.data.status);
  } catch (error) {
    // Log the full error response body for debugging
    const detail = error.response?.data ? JSON.stringify(error.response.data) : error.message;
    throw new Error(`Failed to get ZAP scan status: ${detail}`);
  }
}

/**
 * Retrieves the alerts for a specific URL from ZAP.
 * @param {string} targetUrl The target URL
 * @returns {Promise<Array>} Array of alerts
 */
export async function getZapAlerts(targetUrl) {
  try {
    const response = await axios.get(`${ZAP_API_BASE}/core/view/alerts/`, {
      params: { baseurl: targetUrl },
      timeout: ZAP_TIMEOUT_MS,
    });
    return response.data.alerts || [];
  } catch (error) {
    throw new Error(`Failed to get ZAP alerts: ${error.message}`);
  }
}
