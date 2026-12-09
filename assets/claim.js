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

  const root = document.getElementById('claim-root');
  const titleEl = document.getElementById('claim-event-title');
  const params = new URLSearchParams(window.location.search);
  const claimKey = (params.get('key') || '').trim();

  let claimData = null;
  let redirected = false;

  function articleFor(prizeName) {
    return /^[aeiou]/i.test(String(prizeName || '').trim()) ? 'an' : 'a';
  }

  function buildGreetingHtml(d) {
    const name = d.visitorName ? String(d.visitorName).trim() : '';
    const art = articleFor(d.prizeName);
    const prefix = name ? 'Hi <strong>' + esc(name) + '</strong>, you won ' : 'You won ';
    return prefix + art + ' <strong style="color:' + esc(d.prizeColour || '#1A1D3B') + ';">' + esc(d.prizeName) + '</strong>, with coupon number <strong class="tabular">' + esc(d.tokenNumber) + '</strong>. Collect it from the counter by sending this message to them on WhatsApp!';
  }

  async function init() {
    try {
      const res = await fetch('./api.php?action=claim&key=' + encodeURIComponent(claimKey), { cache: 'no-store' });
      claimData = await res.json();
      if (claimData.eventTitle) {
        titleEl.textContent = claimData.eventTitle;
        document.title = 'Claim Your Gift — ' + claimData.eventTitle;
      }
      render();
    } catch (_) {
      root.innerHTML =
        '<div class="card-panel" style="text-align:center;">' +
          '<h1 class="font-display">Connection Error</h1>' +
          '<p style="color:#64748b;">Could not reach the gift server. Please refresh this page.</p>' +
        '</div>';
    }
  }

  function statusCard(emoji, title, teTitle, desc, token, prize, borderColor) {
    return '<div class="card-panel card-enter" style="text-align:center;border-color:' + borderColor + ';">' +
      '<div style="font-size:52px;margin-bottom:8px;">' + emoji + '</div>' +
      '<h1 class="font-display" style="margin:0 0 4px;font-size:28px;">' + esc(title) + '</h1>' +
      (teTitle ? '<div style="font-size:14px;font-weight:700;color:#475569;margin-bottom:8px;">' + esc(teTitle) + '</div>' : '') +
      '<p style="color:#475569;font-size:16px;margin:8px 0 14px;">' + esc(desc) + '</p>' +
      ((token || prize)
        ? '<div style="display:inline-flex;gap:8px;background:#f1f5f9;border-radius:12px;padding:8px 14px;font-weight:800;font-size:14px;color:#334155;">' +
            (token ? '<span class="tabular">' + esc(token) + '</span>' : '') +
            (token && prize ? '<span>•</span>' : '') +
            (prize ? '<span>' + esc(prize) + '</span>' : '') +
          '</div>'
        : '') +
    '</div>';
  }

  function render() {
    const d = claimData;
    const te = Boolean(d.bilingualTelugu);

    if (d.state === 'not_found') {
      root.innerHTML = statusCard(
        '❌', 'Invalid Link', te ? 'చెల్లని లింక్' : null,
        'This claim link was not found. Please scan the QR code on the wheel screen.',
        null, null, '#fecdd3'
      );
      return;
    }

    if (d.state === 'expired') {
      root.innerHTML = statusCard(
        '⏳', 'Token Expired', te ? 'టోకెన్ గడువు ముగిసింది — మళ్ళీ తిప్పండి!' : null,
        'This token is no longer valid. Please spin the wheel again!',
        d.tokenNumber, null, '#fde68a'
      );
      return;
    }

    if (d.state === 'already_given') {
      root.innerHTML = statusCard(
        '✅', 'Gift Already Collected', te ? 'బహుమతి ఇప్పటికే తీసుకోబడింది' : null,
        'This prize has already been handed over at the gift counter.',
        d.tokenNumber, d.prizeName, '#a7f3d0'
      );
      return;
    }

    // Valid / Claimed state — Immediately redirect to Counter WhatsApp (with 1-tap fallback button)
    root.innerHTML =
      '<div class="card-panel card-enter" style="text-align:center;">' +
        '<span class="pill-tag pill-amber">✨ ' + (d.visitorName ? 'Hi ' + esc(d.visitorName) + '!' : 'Your Exhibition Gift') + '</span>' +
        '<h1 class="win-prize" style="color:' + esc(d.prizeColour || '#1A1D3B') + ';">' + esc(d.prizeName) + '</h1>' +
        '<div class="token-box"><div class="token-box-label">Coupon / Token Number</div><div class="token-box-num tabular">' + esc(d.tokenNumber) + '</div></div>' +
        '<div style="background:#fffbf2;border:1.5px solid #fde68a;border-radius:16px;padding:14px 16px;font-size:16px;line-height:1.5;color:#1a1d3b;margin-bottom:14px;">' +
          buildGreetingHtml(d) +
        '</div>' +
        '<div class="alert-box alert-emerald" style="margin-top:0;">' +
          '<div id="wa-redirect-heading" class="font-display" style="font-size:20px;margin-bottom:4px;">🚀 Opening WhatsApp...</div>' +
          '<div style="font-weight:500;">Tap <strong>Send</strong> in WhatsApp, then show your message at the gift counter.</div>' +
          (te ? '<div style="font-size:13px;font-weight:700;margin-top:4px;">వాట్సాప్‌లో సందేశం పంపి, గిఫ్ట్ కౌంటర్ వద్ద చూపించండి.</div>' : '') +
        '</div>' +
        (d.whatsappUrl
          ? '<a id="wa-open-link" href="' + esc(d.whatsappUrl) + '" class="btn wa-btn">' +
              '<span>💬 Open WhatsApp &amp; Send Now</span>' +
              (te ? '<span class="telugu-sub">వాట్సాప్ తెరిచి పంపండి</span>' : '') +
            '</a>'
          : '') +
        '<p style="font-size:12px;color:#64748b;margin:14px 0 0;">If WhatsApp does not open automatically, tap the green button above. One gift per WhatsApp number.</p>' +
      '</div>';

    if (d.whatsappUrl && !redirected) {
      redirected = true;
      setTimeout(function () {
        window.location.href = d.whatsappUrl;
      }, 300);
      setTimeout(function () {
        const heading = document.getElementById('wa-redirect-heading');
        if (heading) {
          heading.textContent = '✅ Ready to Send on WhatsApp!';
        }
      }, 2200);
    }
  }

  init();
})();
