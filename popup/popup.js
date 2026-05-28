/* ============================================================
   Gmail Spam Detector — Popup Script (popup.js)
   
   Fetches scan statistics from the service worker and
   renders them in the popup UI.
   ============================================================ */

document.addEventListener('DOMContentLoaded', async () => {
  const statusDot = document.getElementById('status-dot');
  const statusLabel = document.getElementById('status-label');


  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATS' });

    if (!response || !response.success) {
      showError('Could not fetch stats');
      return;
    }

    const stats = response.stats;


    // ---- Status ----
    statusDot.classList.remove('status-inactive', 'status-error');
    statusLabel.textContent = 'Active — monitoring Gmail';

  } catch (err) {
    console.error('[SpamDetector Popup] Error:', err);
    showError('Extension error');
  }

  // ---- Helper functions ----


  function showError(msg) {
    statusDot.classList.add('status-error');
    statusLabel.textContent = msg;
  }

  function animateNumber(el, target, decimals = 0) {
    const duration = 600;
    const start = performance.now();

    function tick(now) {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = eased * target;

      el.textContent = decimals > 0
        ? current.toFixed(decimals)
        : Math.round(current).toLocaleString();

      if (progress < 1) {
        requestAnimationFrame(tick);
      }
    }

    requestAnimationFrame(tick);
  }

  function formatTimeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);

    if (seconds < 5) return 'Just now';
    if (seconds < 60) return `${seconds}s ago`;

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;

    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  }

});
