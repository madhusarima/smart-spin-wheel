(function () {
  'use strict';

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtPhone(p) {
    if (!p) return '—';
    return p.length === 10 ? p.slice(0, 5) + ' ' + p.slice(5) : p;
  }

  function fmtWait(iso, nowMs) {
    const diff = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
    if (diff < 60) return diff + 's';
    const m = Math.floor(diff / 60);
    const s = diff % 60;
    if (m < 60) return m + 'm ' + String(s).padStart(2, '0') + 's';
    return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  }

  const loginView = document.getElementById('counter-login-view');
  const appView = document.getElementById('counter-app-view');
  const pinForm = document.getElementById('counter-pin-form');
  const pinInput = document.getElementById('counter-pin-input');
  const pinError = document.getElementById('counter-pin-error');
  const waitingCountEl = document.getElementById('counter-waiting-count');
  const givenCountEl = document.getElementById('counter-given-count');
  const stockStripEl = document.getElementById('counter-stock-strip');
  const searchInput = document.getElementById('counter-search-input');
  const searchPanel = document.getElementById('counter-search-panel');
  const queueListEl = document.getElementById('counter-queue-list');
  const bannerEl = document.getElementById('counter-banner');

  const params = new URLSearchParams(window.location.search);
  let deepLinkToken = params.get('token') ? params.get('token').trim().toUpperCase() : null;
  if (deepLinkToken) searchInput.value = deepLinkToken;

  let authorized = false;
  let snapshot = null;
  let pollTimer = null;
  let tickTimer = null;
  let searchDebounce = null;
  let bannerTimer = null;
  const givingIds = {};

  function showBanner(kind, text) {
    const cls = kind === 'ok' ? 'alert-emerald' : kind === 'warn' ? 'alert-amber' : 'alert-rose';
    bannerEl.className = 'alert-box card-enter ' + cls;
    bannerEl.style.marginTop = '0';
    bannerEl.textContent = text;
    bannerEl.classList.remove('hidden');
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { bannerEl.classList.add('hidden'); }, 4500);
  }

  function showApp() {
    authorized = true;
    loginView.classList.add('hidden');
    appView.classList.remove('hidden');
    fetchSnapshot();
    if (deepLinkToken) runSearch(deepLinkToken);

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(fetchSnapshot, 1500);

    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(renderQueue, 1000);
  }

  function showLogin() {
    authorized = false;
    if (pollTimer) clearInterval(pollTimer);
    if (tickTimer) clearInterval(tickTimer);
    appView.classList.add('hidden');
    loginView.classList.remove('hidden');
    setTimeout(function () { pinInput.focus(); }, 50);
  }

  async function checkSession() {
    try {
      const r = await fetch('./api.php?action=auth_counter', { cache: 'no-store' });
      const d = await r.json();
      if (d.authorized) {
        showApp();
        return;
      }
    } catch (_) {}
    showLogin();
  }

  pinForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    const pin = pinInput.value.trim();
    if (!pin) return;
    pinError.classList.add('hidden');
    try {
      const res = await fetch('./api.php?action=auth_counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        pinError.textContent = data.error || 'Incorrect Counter PIN.';
        pinError.classList.remove('hidden');
        pinInput.value = '';
        return;
      }
      pinInput.value = '';
      showApp();
    } catch (_) {
      pinError.textContent = 'Could not reach server.';
      pinError.classList.remove('hidden');
    }
  });

  document.getElementById('counter-refresh-btn').addEventListener('click', fetchSnapshot);
  document.getElementById('counter-logout-btn').addEventListener('click', async function () {
    await fetch('./api.php?action=auth_counter', { method: 'DELETE' });
    showLogin();
  });

  async function fetchSnapshot() {
    if (!authorized) return;
    try {
      const res = await fetch('./api.php?action=counter_claims', { cache: 'no-store' });
      if (res.status === 401) {
        showLogin();
        return;
      }
      if (!res.ok) return;
      snapshot = await res.json();
      renderHeaderStats();
      renderQueue();
    } catch (_) {}
  }

  function renderHeaderStats() {
    if (!snapshot) return;
    waitingCountEl.textContent = snapshot.claims.length + ' waiting';
    givenCountEl.textContent = snapshot.givenTodayCount + ' given';

    if (!snapshot.stock || snapshot.stock.length === 0) {
      stockStripEl.innerHTML = '';
      return;
    }
    stockStripEl.innerHTML =
      '<span style="font-size:11px;font-weight:800;text-transform:uppercase;color:#94a3b8;flex-shrink:0;">Stock:</span>' +
      snapshot.stock.map(function (s) {
        const cls = s.stock === 0 ? 'zero' : s.stock <= 3 ? 'low' : '';
        return '<div class="stock-chip ' + cls + '">' +
          '<span class="stock-dot" style="background:' + esc(s.colour) + ';"></span>' +
          '<span>' + esc(s.label) + '</span>' +
          '<span class="tabular" style="background:#fff;padding:1px 7px;border-radius:999px;font-size:12px;">' + s.stock + '</span>' +
        '</div>';
      }).join('');
  }

  function renderQueue() {
    if (!snapshot) return;
    const nowMs = Date.now();
    let list = snapshot.claims.slice();

    if (deepLinkToken) {
      const idx = list.findIndex(function (c) { return c.tokenNumber.toUpperCase() === deepLinkToken; });
      if (idx > 0) {
        const found = list.splice(idx, 1)[0];
        list.unshift(found);
      }
    }

    if (list.length === 0) {
      queueListEl.innerHTML =
        '<div class="admin-card" style="text-align:center;padding:44px 20px;">' +
          '<div style="font-size:36px;margin-bottom:6px;">✅</div>' +
          '<div class="font-display" style="font-size:22px;">Queue is clear!</div>' +
          '<div style="font-size:14px;color:#64748b;margin-top:4px;">New visitor claims appear here automatically within 2 seconds.</div>' +
        '</div>';
      return;
    }

    queueListEl.innerHTML = list.map(function (row) {
      const highlighted = deepLinkToken && row.tokenNumber.toUpperCase() === deepLinkToken;
      const busy = Boolean(givingIds[row.id]);
      const cls = row.phoneAlreadyReceivedGift ? 'is-blocked' : highlighted ? 'is-highlighted' : '';
      return '<article class="claim-row ' + cls + '">' +
        '<div style="display:flex;flex-direction:column;gap:8px;min-width:0;">' +
          '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">' +
            '<span class="font-display tabular" style="font-size:28px;font-weight:700;color:#1a1d3b;">' + esc(row.tokenNumber) + '</span>' +
            (row.visitorName ? '<span class="font-display" style="font-size:20px;font-weight:700;color:#334155;">• ' + esc(row.visitorName) + '</span>' : '') +
            '<span class="prize-badge" style="background:' + esc(row.prizeColour) + ';">' + (row.prizeKind === 'special' ? '★ ' : '') + esc(row.prizeName) + '</span>' +
            (highlighted ? '<span class="status-pill" style="background:#e0e7ff;color:#3730a3;">From WhatsApp</span>' : '') +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px;font-size:17px;">' +
            (row.phoneNumber
              ? '<strong class="tabular" style="letter-spacing:0.03em;">' + esc(fmtPhone(row.phoneNumber)) + '</strong>'
              : '<span style="font-size:14px;font-weight:700;color:#0f766e;">📱 Verify sender on WhatsApp</span>') +
            '<span class="tabular" style="font-size:14px;color:#64748b;font-weight:600;">⏱ Waiting ' + esc(fmtWait(row.claimedAt, nowMs)) + '</span>' +
          '</div>' +
          (row.phoneAlreadyReceivedGift
            ? '<div style="font-size:13px;font-weight:800;color:#be123c;">⚠️ This phone number already received a gift — DO NOT GIVE!</div>'
            : '') +
        '</div>' +
        '<button type="button" class="btn give-btn btn-give-action ' + (row.phoneAlreadyReceivedGift ? 'is-refuse' : '') + '" data-id="' + esc(row.id) + '" data-num="' + esc(row.tokenNumber) + '"' + (busy ? ' disabled' : '') + '>' +
          (busy ? 'Saving...' : row.phoneAlreadyReceivedGift ? 'Refuse Check' : 'Given ✓') +
        '</button>' +
      '</article>';
    }).join('');

    queueListEl.querySelectorAll('.btn-give-action').forEach(function (btn) {
      btn.addEventListener('click', function () {
        handleGive(btn.getAttribute('data-id'), btn.getAttribute('data-num'));
      });
    });
  }

  async function handleGive(tokenId, tokenNumber) {
    if (givingIds[tokenId]) return;
    givingIds[tokenId] = true;
    renderQueue();
    try {
      const res = await fetch('./api.php?action=counter_give', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId: tokenId, tokenNumber: tokenNumber })
      });
      const r = await res.json();
      if (res.ok && r.ok) {
        showBanner('ok', '✅ ' + (r.message || 'Gift given for ' + tokenNumber));
        if (deepLinkToken === tokenNumber.toUpperCase()) deepLinkToken = null;
      } else if (r.code === 'ALREADY_GIVEN') {
        showBanner('warn', '⚠️ Already given! Another staff member already handed out ' + tokenNumber + '.');
      } else if (r.code === 'PHONE_ALREADY_GIVEN') {
        showBanner('err', '🚫 ' + (r.message || 'Refused: phone number already received a gift!'));
      } else {
        showBanner('err', '⚠️ ' + (r.message || 'Could not confirm gift.'));
      }
      await fetchSnapshot();
      if (searchInput.value.trim()) await runSearch(searchInput.value.trim());
    } catch (_) {
      showBanner('err', 'Network error — please tap Given again.');
    } finally {
      delete givingIds[tokenId];
      renderQueue();
    }
  }

  async function runSearch(q) {
    const trimmed = q.trim();
    if (!trimmed) {
      searchPanel.classList.add('hidden');
      searchPanel.innerHTML = '';
      return;
    }
    try {
      const res = await fetch('./api.php?action=counter_search&q=' + encodeURIComponent(trimmed), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const results = data.results || [];
      searchPanel.classList.remove('hidden');

      if (results.length === 0) {
        searchPanel.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
            '<strong style="font-size:13px;color:#3730a3;">TOKEN LOOKUP: &ldquo;' + esc(trimmed) + '&rdquo;</strong>' +
            '<button type="button" id="clear-search-btn" class="btn btn-secondary" style="padding:4px 10px;font-size:12px;">Clear</button>' +
          '</div>' +
          '<div style="text-align:center;color:#64748b;padding:12px;font-weight:600;">No matching token found in the system. Do not hand out a gift for an unlisted token!</div>';
      } else {
        searchPanel.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">' +
            '<strong style="font-size:13px;color:#3730a3;">TOKEN LOOKUP: &ldquo;' + esc(trimmed) + '&rdquo;</strong>' +
            '<button type="button" id="clear-search-btn" class="btn btn-secondary" style="padding:4px 10px;font-size:12px;">Clear</button>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px;">' +
          results.map(function (tok) {
            return '<div style="border:1px solid #e2e8f0;background:#f8fafc;border-radius:14px;padding:12px 14px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">' +
              '<div>' +
                '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">' +
                  '<strong class="font-display tabular" style="font-size:22px;">' + esc(tok.tokenNumber) + '</strong>' +
                  (tok.visitorName ? '<strong class="font-display" style="font-size:18px;color:#334155;">• ' + esc(tok.visitorName) + '</strong>' : '') +
                  '<span class="prize-badge" style="background:' + esc(tok.prizeColour) + ';font-size:13px;">' + esc(tok.prizeName) + '</span>' +
                  '<span class="status-pill st-' + esc(tok.status) + '">' + esc(tok.status) + '</span>' +
                '</div>' +
                (tok.phoneNumber
                  ? '<div class="tabular" style="font-size:14px;color:#475569;margin-top:4px;">Phone: <strong>' + esc(fmtPhone(tok.phoneNumber)) + '</strong></div>'
                  : '<div style="font-size:13px;color:#0f766e;font-weight:700;margin-top:4px;">📱 Verify sender on WhatsApp</div>') +
                (tok.status === 'issued' ? '<div style="font-size:12px;color:#b45309;font-weight:700;margin-top:2px;">Visitor has not scanned the QR code yet.</div>' : '') +
                (tok.status === 'claimed' && tok.phoneAlreadyReceivedGift ? '<div style="font-size:12px;color:#be123c;font-weight:800;margin-top:2px;">⚠️ Phone number already received a gift — REFUSE!</div>' : '') +
              '</div>' +
              (tok.status === 'claimed'
                ? '<button type="button" class="btn give-btn btn-search-give ' + (tok.phoneAlreadyReceivedGift ? 'is-refuse' : '') + '" data-id="' + esc(tok.id) + '" data-num="' + esc(tok.tokenNumber) + '" style="font-size:16px;padding:10px 18px;"' + (tok.phoneAlreadyReceivedGift ? ' disabled' : '') + '>' + (tok.phoneAlreadyReceivedGift ? 'Refused' : 'Given ✓') + '</button>'
                : '') +
            '</div>';
          }).join('') +
          '</div>';
      }

      const clr = document.getElementById('clear-search-btn');
      if (clr) {
        clr.addEventListener('click', function () {
          searchInput.value = '';
          deepLinkToken = null;
          searchPanel.classList.add('hidden');
          renderQueue();
        });
      }
      searchPanel.querySelectorAll('.btn-search-give').forEach(function (b) {
        b.addEventListener('click', function () {
          handleGive(b.getAttribute('data-id'), b.getAttribute('data-num'));
        });
      });
    } catch (_) {}
  }

  searchInput.addEventListener('input', function () {
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(function () {
      runSearch(searchInput.value);
    }, 220);
  });

  checkSession();
})();
