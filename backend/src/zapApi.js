import axios from 'axios';

const ZAP_API_BASE = `${(process.env.ZAP_API_URL ?? 'http://localhost:8080').replace(/\/$/, '')}/JSON`;

/**
 * Starts a ZAP Spider scan on the target URL.
 * @param {string} targetUrl The URL to scan
 * @returns {Promise<string>} The scan ID
 */
export async function startZapScan(targetUrl) {
  try {
    const response = await axios.get(`${ZAP_API_BASE}/spider/action/scan/`, {
      params: { url: targetUrl },
    });
    return response.data.scan;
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
    const response = await axios.get(`${ZAP_API_BASE}/spider/view/status/`, {
      params: { scanId },
    });
    return Number(response.data.status);
  } catch (error) {
    throw new Error(`Failed to get ZAP scan status: ${error.message}`);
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
    });
    return response.data.alerts || [];
  } catch (error) {
    throw new Error(`Failed to get ZAP alerts: ${error.message}`);
  }
}
