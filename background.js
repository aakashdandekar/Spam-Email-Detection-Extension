/* ============================================================
   Gmail Spam Detector — Service Worker (background.js)
   
   Handles:
   - CHECK_SPAM messages from content script → calls ML API
   - GET_STATS messages from popup → returns scan statistics  
   - Caches results in chrome.storage.local
   - All event listeners registered synchronously at top level
   - No global state variables
   ============================================================ */

const API_URL = 'https://spamemaildetector-extension-api.onrender.com/predict';
const CACHE_PREFIX = 'spam_cache_';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ---- Top-level event listener registration ----

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.local.set({
      stats: {
        totalScanned: 0,
        spamDetected: 0,
        lastScanTime: null,
        recentSpam: []
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'CHECK_SPAM') {
    handleCheckSpam(message.payload).then(sendResponse);
    return true; // Keep channel open for async response
  }

  if (message.type === 'CHECK_SPAM_BATCH') {
    handleCheckSpamBatch(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === 'GET_STATS') {
    handleGetStats().then(sendResponse);
    return true;
  }
});

// ---- CHECK_SPAM handler ----

async function handleCheckSpam({ emailText, emailHash, subject }) {
  try {
    // Check cache first
    const cacheKey = CACHE_PREFIX + emailHash;
    const cached = await chrome.storage.local.get(cacheKey);

    if (cached[cacheKey] && (Date.now() - cached[cacheKey].timestamp < CACHE_TTL_MS)) {
      return { success: true, result: cached[cacheKey].result, cached: true };
    }

    // Call ML API
    const result = await callSpamAPI(emailText);

    if (result === null) {
      return { success: false, error: 'API unreachable' };
    }

    // Cache the result
    await chrome.storage.local.set({
      [cacheKey]: { result, timestamp: Date.now() }
    });

    // Update stats
    await updateStats(result, subject);

    return { success: true, result, cached: false };
  } catch (err) {
    console.error('[SpamDetector] CHECK_SPAM error:', err.message);
    return { success: false, error: err.message };
  }
}

// ---- CHECK_SPAM_BATCH handler ----

async function handleCheckSpamBatch({ emails }) {
  const results = [];

  for (const email of emails) {
    const result = await handleCheckSpam(email);
    results.push({ emailHash: email.emailHash, ...result });
  }

  return { success: true, results };
}

// ---- GET_STATS handler ----

async function handleGetStats() {
  try {
    const { stats } = await chrome.storage.local.get('stats');
    return { success: true, stats: stats || { totalScanned: 0, spamDetected: 0, lastScanTime: null, recentSpam: [] } };
  } catch (err) {
    console.error('[SpamDetector] GET_STATS error:', err.message);
    return { success: false, error: err.message };
  }
}

// ---- ML API call ----

async function callSpamAPI(emailText) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailText }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    return {
      is_spam: Boolean(data.is_spam),
      confidence: Number(data.confidence)
    };
  } catch (err) {
    if (err instanceof TypeError) {
      console.error('[SpamDetector] Network error:', err.message);
    } else if (err.name === 'AbortError') {
      console.error('[SpamDetector] API request timed out');
    } else {
      console.error('[SpamDetector] API error:', err.message);
    }
    return null;
  }
}

// ---- Stats management ----

async function updateStats(result, subject) {
  const { stats = { totalScanned: 0, spamDetected: 0, lastScanTime: null, recentSpam: [] } } =
    await chrome.storage.local.get('stats');

  stats.totalScanned += 1;
  stats.lastScanTime = Date.now();

  if (result.is_spam) {
    stats.spamDetected += 1;

    // Keep last 10 recent spam entries
    stats.recentSpam.unshift({
      subject: subject || 'Unknown subject',
      confidence: result.confidence,
      time: Date.now()
    });
    if (stats.recentSpam.length > 10) {
      stats.recentSpam = stats.recentSpam.slice(0, 10);
    }
  }

  await chrome.storage.local.set({ stats });
}
