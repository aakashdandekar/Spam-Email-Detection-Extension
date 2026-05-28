/* ============================================================
   Gmail Spam Detector — Content Script (content.js)
   
   Observes Gmail DOM for email rows and opened emails.
   Extracts email text, sends to service worker for ML analysis,
   and marks spam emails with visual indicators.
   
   Gmail DOM strategy:
   - Inbox/list view: email rows are <tr> elements in tables
   - Email detail view: body is in a container with role or class
   - Uses MutationObserver for SPA navigation detection
   ============================================================ */

(function () {
  'use strict';

  // ---- In-memory dedup (per page-load, fine for content scripts) ----
  const processedHashes = new Set();
  const pendingHashes = new Set();
  let mutationsPaused = false;

  // ---- Guard: check if extension context is still valid ----
  function isExtensionValid() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // ---- Simple hash for email text dedup ----
  function hashText(text) {
    let hash = 0;
    const str = text.substring(0, 500); // First 500 chars is enough for uniqueness
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return 'h' + Math.abs(hash).toString(36);
  }

  // ---- Extract text from an element, cleaned ----
  function extractText(el) {
    if (!el) return '';
    const text = el.innerText || el.textContent || '';
    return text.replace(/\s+/g, ' ').trim();
  }

  // ---- Extract subject from email row ----
  function extractSubject(row) {
    // Gmail subject is often in a <span> with data-thread-id or in bold text
    const subjectSpans = row.querySelectorAll('.bog, .bqe, [data-thread-id]');
    for (const span of subjectSpans) {
      const text = extractText(span);
      if (text.length > 0) return text.substring(0, 100);
    }
    // Fallback: first significant text
    const allSpans = row.querySelectorAll('span');
    for (const span of allSpans) {
      const text = extractText(span);
      if (text.length > 10 && text.length < 200) return text.substring(0, 100);
    }
    return 'Email';
  }

  // ---- Inject spam badge into an inbox row ----
  function markRowAsSpam(row, confidence) {
    if (row.querySelector('.spam-detector-badge')) return; // Already marked

    mutationsPaused = true;
    row.classList.add('spam-detector-row-flagged');

    const badge = document.createElement('span');
    badge.className = 'spam-detector-badge';
    badge.title = `Spam confidence: ${(confidence * 100).toFixed(1)}%`;
    badge.innerHTML = `<span class="spam-detector-badge-icon">⚠️</span>SPAM`;

    // Insert badge near the subject/snippet area
    const subjectContainer = row.querySelector('.y6, .xT, .a4W') || row.querySelector('td:nth-child(5)') || row.firstElementChild;
    if (subjectContainer) {
      subjectContainer.style.position = 'relative';
      subjectContainer.appendChild(badge);
    } else {
      row.appendChild(badge);
    }
    mutationsPaused = false;
  }

  // ---- Inject spam banner into email detail view ----
  function markEmailAsSpam(container, confidence) {
    if (container.querySelector('.spam-detector-banner')) return;

    mutationsPaused = true;
    const banner = document.createElement('div');
    banner.className = 'spam-detector-banner';
    banner.innerHTML = `
      <span class="spam-detector-banner-icon">🛡️</span>
      <span class="spam-detector-banner-text">
        <strong>Spam Detected</strong> — This email has been flagged as potential spam by our ML model.
        <span class="spam-detector-banner-confidence">(${(confidence * 100).toFixed(1)}% confidence)</span>
      </span>
    `;

    container.insertBefore(banner, container.firstChild);
    mutationsPaused = false;
  }

  // ---- Show toast notification ----
  function showToast(count) {
    // Remove existing toasts
    const existing = document.querySelector('.spam-detector-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'spam-detector-toast';
    toast.innerHTML = `
      <span class="spam-detector-toast-icon">🛡️</span>
      <span>Detected <span class="spam-detector-toast-count">${count}</span> spam email${count > 1 ? 's' : ''}</span>
    `;

    document.body.appendChild(toast);

    // Auto-remove after 4 seconds
    setTimeout(() => {
      toast.classList.add('spam-detector-toast-out');
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }

  // ---- Send email to service worker for analysis ----
  async function analyzeEmail(emailText, emailHash, subject) {
    if (processedHashes.has(emailHash) || pendingHashes.has(emailHash)) return null;
    if (emailText.length < 10) return null; // Too short to analyze
    if (!isExtensionValid()) return null; // Extension context died — do nothing

    pendingHashes.add(emailHash);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CHECK_SPAM',
        payload: { emailText, emailHash, subject }
      });

      processedHashes.add(emailHash);
      pendingHashes.delete(emailHash);

      return response;
    } catch (err) {
      pendingHashes.delete(emailHash);
      console.error('[SpamDetector] Analysis failed:', err.message);
      return null;
    }
  }

  // ---- Scan inbox email rows ----
  async function scanInboxRows() {
    // Gmail inbox rows are <tr> elements within the main table
    const rows = document.querySelectorAll('tr.zA, tr[draggable="true"]');
    if (rows.length === 0) return;

    let spamCount = 0;
    const BATCH_SIZE = 5;

    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = Array.from(rows).slice(i, i + BATCH_SIZE);

      const promises = batch.map(async (row) => {
        // Extract snippet text from the row
        const snippetEl = row.querySelector('.y2, .xT .y2, .Zt') || row;
        const subjectEl = row.querySelector('.bog, .bqe, .xT');
        const snippet = extractText(snippetEl);
        const subject = subjectEl ? extractText(subjectEl) : extractSubject(row);

        // Combine subject + snippet for better detection
        const emailText = (subject + ' ' + snippet).trim();
        if (emailText.length < 10) return;

        const emailHash = hashText(emailText);
        if (processedHashes.has(emailHash)) {
          // Already processed — re-apply visual if needed
          return;
        }

        const response = await analyzeEmail(emailText, emailHash, subject);
        if (response && response.success && response.result && response.result.is_spam) {
          await new Promise(r => requestAnimationFrame(() => {
            markRowAsSpam(row, response.result.confidence);
            r();
          }));
          spamCount++;
        }
      });

      await Promise.all(promises);

      // Yield to the main thread between batches
      if (typeof scheduler !== 'undefined' && scheduler.yield) {
        await scheduler.yield();
      }
    }

    if (spamCount > 0) {
      showToast(spamCount);
    }
  }

  // ---- Scan opened email detail view ----
  async function scanEmailDetail() {
    // Gmail email body containers
    const emailBodies = document.querySelectorAll('.a3s.aiL, .a3s, .ii.gt');
    if (emailBodies.length === 0) return;

    for (const body of emailBodies) {
      const emailText = extractText(body);
      if (emailText.length < 20) continue;

      const emailHash = hashText(emailText);
      if (processedHashes.has(emailHash)) continue;

      // Get subject from the email header
      const subjectEl = document.querySelector('h2.hP, .ha h2');
      const subject = subjectEl ? extractText(subjectEl) : 'Email';

      const response = await analyzeEmail(emailText, emailHash, subject);
      if (response && response.success && response.result && response.result.is_spam) {
        // Find the message container to inject the banner
        const messageContainer = body.closest('.gs') || body.closest('.h7') || body.parentElement;
        if (messageContainer) {
          requestAnimationFrame(() => {
            markEmailAsSpam(messageContainer, response.result.confidence);
          });
          showToast(1);
        }
      }
    }
  }

  // ---- Main scanning orchestrator ----
  async function runScan() {
    try {
      await scanInboxRows();
      await scanEmailDetail();
    } catch (err) {
      console.error('[SpamDetector] Scan error:', err.message);
    }
  }

  // ---- MutationObserver for Gmail SPA navigation ----
  let scanTimeout = null;

  function debouncedScan() {
    if (scanTimeout) clearTimeout(scanTimeout);
    scanTimeout = setTimeout(() => {
      runScan();
    }, 1500); // Wait for Gmail to finish rendering
  }

  const observer = new MutationObserver((mutations) => {
    if (mutationsPaused) return; // Skip mutations caused by our own DOM writes
    if (!isExtensionValid()) { observer.disconnect(); return; } // Extension died

    let shouldScan = false;

    for (const mutation of mutations) {
      if (mutation.addedNodes.length > 0) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            // Skip nodes we injected ourselves
            if (node.classList && (
              node.classList.contains('spam-detector-badge') ||
              node.classList.contains('spam-detector-banner') ||
              node.classList.contains('spam-detector-toast')
            )) continue;

            // Check if this looks like email content being loaded
            if (node.querySelector && (
              node.querySelector('tr.zA') ||       // Inbox rows
              node.querySelector('tr[draggable]') || // Inbox rows (alt)
              node.querySelector('.a3s') ||          // Email body
              node.querySelector('.ii.gt') ||        // Email body (alt)
              node.matches && (node.matches('tr.zA') || node.matches('.a3s'))
            )) {
              shouldScan = true;
              break;
            }
          }
        }
      }
      if (shouldScan) break;
    }

    if (shouldScan) {
      debouncedScan();
    }
  });

  // ---- Initialize ----
  function init() {
    // Start observing the DOM for changes
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    // Run initial scan after Gmail finishes loading
    setTimeout(() => runScan(), 3000);

    // Re-scan on URL hash changes (Gmail uses hash-based routing)
    window.addEventListener('hashchange', () => {
      if (isExtensionValid()) debouncedScan();
    });

    console.log('[SpamDetector] Content script initialized');
  }

  // Wait for Gmail to be reasonably loaded
  if (document.readyState === 'complete') {
    init();
  } else {
    window.addEventListener('load', init);
  }

})();
