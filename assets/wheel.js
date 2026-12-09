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

  function contrastText(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '#FFFFFF';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.67 ? '#1A1D3B' : '#FFFFFF';
  }

  function easeOutQuint(t) {
    return 1 - Math.pow(1 - t, 5);
  }

  const COLOR_SWATCHES = [
    '#E63946', '#F59E0B', '#2563EB', '#10B981', '#8B5CF6',
    '#EC4899', '#0EA5E9', '#EA580C', '#14B8A6', '#6366F1'
  ];

  // =========================================================================
  // Kiosk State
  // =========================================================================
  let config = {
    eventTitle: 'Abhyasa Vidyalayam Book Exhibition',
    spinLockSeconds: 25,
    bilingualTelugu: false,
    soundEnabled: true,
    segments: []
  };

  let phase = 'ready'; // 'ready' | 'spinning' | 'result'
  let rotation = -Math.PI / 2;
  let bulbPhase = 0;
  let animFrame = null;
  let resetTimer = null;

  const canvas = document.getElementById('wheel-canvas');
  const pointerEl = document.getElementById('wheel-pointer');
  const visitorNameInput = document.getElementById('visitor-name-input');
  const spinBtn = document.getElementById('spin-btn');
  const spinBtnLabel = document.getElementById('spin-btn-label');
  const spinBtnTe = document.getElementById('spin-btn-te');
  const spinError = document.getElementById('spin-error');
  const eventTitleEl = document.getElementById('event-title');
  const welcomeCard = document.getElementById('welcome-card');
  const welcomeHeading = document.getElementById('welcome-heading');
  const welcomeDesc = document.getElementById('welcome-desc');
  const resultCard = document.getElementById('result-card');
  const winPill = document.getElementById('win-pill');
  const winPrizeName = document.getElementById('win-prize-name');
  const winTokenLabel = document.getElementById('win-token-label');
  const winTokenNumber = document.getElementById('win-token-number');
  const winQrHolder = document.getElementById('win-qr-holder');
  const winQrPromptTe = document.getElementById('win-qr-prompt-te');

  // ---- Prize celebration characters: add a line here for each new animated prize ----
  // 'match' is tested against the prize id + name. Put the image in assets/chars/.
  const CELEBRATIONS = [
    // gif: your animated file (used if present, it keeps its own motion); src: still-image fallback (gets the code dance)
    // NOTE: more specific names must come BEFORE general ones ("ring puppet" before "puppet")
    { match: /ring\s*puppet/i, gif: './assets/chars/ringpuppet.webp', src: './assets/chars/ringpuppet.webp', caption: 'You won a Ring Puppet! 🦁' },
    { match: /puppet/i, gif: './assets/chars/puppet.webp', src: './assets/chars/puppet.webp', caption: 'You won a Finger Puppet! 🧸' },
    { match: /\bcap\b/i, gif: './assets/chars/cap.webp', src: './assets/chars/cap.webp', caption: 'You won a Cap! 🎉' },
    { match: /crown/i, gif: './assets/chars/crown.webp', src: './assets/chars/crown.webp', caption: 'You won a Crown! 👑' },
    { match: /monkey/i, gif: './assets/chars/monkeymask.webp', src: './assets/chars/monkeymask.webp', caption: 'You won a Monkey Mask! 🐵' },
    { match: /rabbit|prize_mask\b|fun mask/i, gif: './assets/chars/mask.gif', src: './assets/chars/mask.webp', caption: 'You won a Rabbit Mask! 🐰' }
  ];
  const CELEBRATE_MS = 5000; // how long the animated character stays (milliseconds)
  const celebrateEl = document.getElementById('celebrate');
  const celebrateImg = document.getElementById('celebrate-img');
  const celebrateCaption = document.getElementById('celebrate-caption');
  let celebrateTimer = null;
  const nextTurnBtn = document.getElementById('next-turn-btn');

  // Preload every character once, so wins show instantly from the browser cache (no download, no flash).
  CELEBRATIONS.forEach(function (c) {
    [c.gif, c.src].forEach(function (u) { if (u) { const im = new Image(); im.src = u; } });
  });

  let celebrateToken = 0;

  function hideCelebration() {
    clearTimeout(celebrateTimer);
    celebrateToken++; // cancels any character still loading
    if (window.SSWSound) window.SSWSound.stopFunnyMusic();
    if (!celebrateEl || celebrateEl.classList.contains('hidden')) return;
    celebrateEl.classList.add('leaving');
    const myToken = celebrateToken;
    setTimeout(function () {
      if (myToken !== celebrateToken) return; // a new celebration already started
      celebrateEl.classList.add('hidden');
      celebrateEl.classList.remove('leaving');
      const old = document.getElementById('celebrate-img');
      if (old) old.removeAttribute('src'); // never leave the last prize's animation behind
    }, 500);
  }

  function showCelebration(prize) {
    if (!celebrateEl) return false;
    const key = (prize.id || '') + ' ' + (prize.name || '');
    const hit = CELEBRATIONS.find(function (c) { return c.match.test(key); });
    if (!hit) return false;

    const myToken = ++celebrateToken;
    clearTimeout(celebrateTimer);

    // Always use a FRESH <img>: it starts the animation from frame 1 and can never show the previous prize.
    function reveal(img, isGif) {
      if (myToken !== celebrateToken) return;
      const old = document.getElementById('celebrate-img');
      img.id = 'celebrate-img';
      img.alt = '';
      img.draggable = false;
      old.parentNode.replaceChild(img, old);
      celebrateEl.classList.toggle('is-gif', isGif);
      celebrateCaption.textContent = hit.caption;
      celebrateEl.classList.remove('hidden', 'leaving');
      // restart CSS animations on every win
      celebrateEl.style.animation = 'none';
      void celebrateEl.offsetWidth;
      celebrateEl.style.animation = '';
      if (config.soundEnabled && window.SSWSound) window.SSWSound.startFunnyMusic(CELEBRATE_MS / 1000 + 1);
      celebrateTimer = setTimeout(hideCelebration, CELEBRATE_MS);
    }

    function giveUp() { // character could not load: still celebrate with the normal win chime
      if (myToken === celebrateToken && config.soundEnabled && window.SSWSound) window.SSWSound.playWin(true);
    }

    function load(url, isGif, onFail) {
      const img = new Image();
      img.onload = function () { reveal(img, isGif); };
      img.onerror = onFail || giveUp;
      img.src = url;
    }

    // animated file first; if it is missing fall back to the still image (gets the code dance)
    if (hit.gif) {
      load(hit.gif, true, function () { if (hit.src && hit.src !== hit.gif) load(hit.src, false); else giveUp(); });
    } else {
      load(hit.src, false);
    }
    return true;
  }
  if (celebrateEl) celebrateEl.addEventListener('click', hideCelebration);

  if (nextTurnBtn) {
    nextTurnBtn.addEventListener('click', async function () {
      if (phase !== 'result') return;
      nextTurnBtn.disabled = true;
      hideCelebration();
      if (resetTimer) clearTimeout(resetTimer);
      try { await fetch('./api.php?action=next_turn', { method: 'POST' }); } catch (_) {}
      if (visitorNameInput) visitorNameInput.value = '';
      phase = 'ready';
      loadWheelConfig();
    });
  }

  // =========================================================================
  // High-DPI Prize Wheel Renderer
  // =========================================================================
  function drawWheel(rot, spinning) {
    const segs = config.segments;
    if (!canvas || !segs || segs.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displaySize = canvas.clientWidth || 460;
    const targetPx = Math.round(displaySize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    const size = displaySize;
    const cx = size / 2;
    const cy = size / 2;
    const outerRim = size * 0.482;
    const wheelR = size * 0.432;
    const hubR = size * 0.115;

    ctx.clearRect(0, 0, size, size);

    // Drop shadow
    ctx.beginPath();
    ctx.arc(cx, cy + 4, outerRim, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(26, 29, 59, 0.14)';
    ctx.fill();

    // Outer navy rim
    const rimGrad = ctx.createLinearGradient(0, 0, size, size);
    rimGrad.addColorStop(0, '#2B2F5E');
    rimGrad.addColorStop(0.5, '#1A1D3B');
    rimGrad.addColorStop(1, '#2A2E5C');
    ctx.beginPath();
    ctx.arc(cx, cy, outerRim, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, outerRim - 2, 0, Math.PI * 2);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();

    // Marquee bulbs
    const bulbs = 24;
    const bulbOrbit = (outerRim + wheelR) / 2;
    for (let i = 0; i < bulbs; i++) {
      const a = (i / bulbs) * Math.PI * 2 - Math.PI / 2;
      const bx = cx + Math.cos(a) * bulbOrbit;
      const by = cy + Math.sin(a) * bulbOrbit;
      const lit = spinning ? (i + Math.floor(bulbPhase)) % 2 === 0 : i % 2 === 0;
      ctx.beginPath();
      ctx.arc(bx, by, size * 0.0095, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#FDE68A' : '#926B24';
      ctx.fill();
      if (lit) {
        ctx.beginPath();
        ctx.arc(bx, by, size * 0.015, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(253, 230, 138, 0.28)';
        ctx.fill();
      }
    }

    // Segments
    const count = segs.length;
    const slice = (Math.PI * 2) / count;
    for (let i = 0; i < count; i++) {
      const seg = segs[i];
      const start = rot + i * slice;
      const end = start + slice;
      const mid = start + slice / 2;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, wheelR, start, end);
      ctx.closePath();
      ctx.fillStyle = seg.colour;
      ctx.fill();

      const wGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, wheelR);
      wGrad.addColorStop(0, 'rgba(0,0,0,0.08)');
      wGrad.addColorStop(0.55, 'rgba(255,255,255,0.06)');
      wGrad.addColorStop(1, 'rgba(255,255,255,0.16)');
      ctx.fillStyle = wGrad;
      ctx.fill();

      ctx.lineWidth = Math.max(2, size * 0.005);
      ctx.strokeStyle = '#FFFBF2';
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(mid);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const txtCol = contrastText(seg.colour);
      ctx.fillStyle = txtCol;
      const fontSize = Math.max(13, Math.min(46, Math.round(size * (count <= 8 ? 0.044 : count <= 10 ? 0.038 : 0.033))));
      ctx.font = '700 ' + fontSize + 'px Fredoka, system-ui, sans-serif';
      if (txtCol === '#FFFFFF') {
        ctx.shadowColor = 'rgba(15, 23, 42, 0.28)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;
      }

      const maxW = wheelR - hubR - size * 0.075;
      let label = seg.label;
      while (label.length > 3 && ctx.measureText(label).width > maxW) {
        label = label.slice(0, -1);
      }
      if (label !== seg.label) label = label.trimEnd() + '…';
      ctx.fillText(label, wheelR - size * 0.042, 0);

      if (seg.kind === 'special') {
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(wheelR - size * 0.018, 0, size * 0.007, 0, Math.PI * 2);
        ctx.fillStyle = txtCol === '#FFFFFF' ? 'rgba(255,255,255,0.72)' : 'rgba(26,29,59,0.45)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Inner gold ring & pegs
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#F59E0B';
    ctx.stroke();

    for (let i = 0; i < count; i++) {
      const a = rot + i * slice;
      const px = cx + Math.cos(a) * (wheelR - 2);
      const py = cy + Math.sin(a) * (wheelR - 2);
      ctx.beginPath();
      ctx.arc(px, py, size * 0.011, 0, Math.PI * 2);
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#B45309';
      ctx.stroke();
    }

    // Center medallion
    ctx.beginPath();
    ctx.arc(cx, cy, hubR + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();

    const hGrad = ctx.createRadialGradient(cx - hubR * 0.3, cy - hubR * 0.3, 2, cx, cy, hubR);
    hGrad.addColorStop(0, '#FFFDF7');
    hGrad.addColorStop(1, '#FDE68A');
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.fillStyle = hGrad;
    ctx.fill();

    ctx.fillStyle = '#1A1D3B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + Math.max(11, Math.round(size * 0.026)) + 'px Fredoka, system-ui, sans-serif';
    ctx.fillText('SPIN', cx, cy - size * 0.008);
    ctx.font = '700 ' + Math.max(9, Math.round(size * 0.017)) + 'px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = '#B45309';
    ctx.fillText('ABHYASA', cx, cy + size * 0.02);

    ctx.restore();
  }

  function launchConfetti(isSpecial) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.getElementById('confetti-canvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    c.width = window.innerWidth;
    c.height = window.innerHeight;
    const palette = isSpecial
      ? ['#E63946', '#F59E0B', '#2563EB', '#10B981', '#8B5CF6', '#FDE047']
      : ['#10B981', '#34D399', '#F59E0B', '#38BDF8', '#FDE68A'];
    const count = isSpecial ? 90 : 42;
    const ox = c.width * 0.5;
    const oy = c.height * 0.36;
    const parts = Array.from({ length: count }, function () {
      const ang = Math.random() * Math.PI * 2;
      const spd = 3 + Math.random() * (isSpecial ? 9 : 6);
      return {
        x: ox, y: oy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - (isSpecial ? 5 : 3.5),
        size: 6 + Math.random() * 6, color: palette[Math.floor(Math.random() * palette.length)],
        rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 0.25,
        life: 0, maxLife: 70 + Math.random() * 45
      };
    });
    function step() {
      ctx.clearRect(0, 0, c.width, c.height);
      let alive = 0;
      for (const p of parts) {
        p.life++;
        if (p.life > p.maxLife) continue;
        alive++;
        p.x += p.vx; p.y += p.vy; p.vy += 0.19; p.vx *= 0.99; p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (alive > 0) requestAnimationFrame(step);
      else ctx.clearRect(0, 0, c.width, c.height);
    }
    requestAnimationFrame(step);
  }

  function updatePhaseUi() {
    const te = config.bilingualTelugu;
    const kioskMain = document.getElementById('kiosk-main');
    if (kioskMain) kioskMain.dataset.phase = phase; // lets CSS compact the right panel during results
    // header title is fixed: "Abhyasa Vidyalayam Fun Spin Wheel" (the Admin event title is still used in WhatsApp messages)
    document.title = 'Vijayawada Book Festival 2026 — Abhyasa Vidyalayam';

    spinBtn.classList.remove('is-spinning', 'is-locked');
    if (visitorNameInput) {
      visitorNameInput.disabled = phase !== 'ready';
    }
    if (phase === 'ready') {
      spinBtn.disabled = false;
      spinBtnLabel.textContent = 'SPIN THE WHEEL!';
      spinBtnTe.classList.toggle('hidden', !te);
      welcomeCard.classList.remove('hidden');
      resultCard.classList.add('hidden');
      welcomeHeading.textContent = 'Spin & Win Your Book Festival Gift!';
      welcomeDesc.textContent = 'Tap the big red button to spin the wheel. Every child walks away with a gift!';
    } else if (phase === 'spinning') {
      spinBtn.disabled = true;
      spinBtn.classList.add('is-spinning');
      spinBtnLabel.textContent = 'Spinning...';
      spinBtnTe.classList.add('hidden');
      welcomeCard.classList.remove('hidden');
      resultCard.classList.add('hidden');
      welcomeHeading.textContent = 'Round and round it goes...';
      welcomeDesc.textContent = 'Get your phone camera ready to scan your winning QR code!';
    } else {
      spinBtn.disabled = true;
      spinBtn.classList.add('is-locked');
      spinBtnLabel.textContent = 'Scan the QR code to claim!';
      spinBtnTe.classList.add('hidden');
      welcomeCard.classList.add('hidden');
      resultCard.classList.remove('hidden');
    }
  }

  async function loadWheelConfig() {
    try {
      const res = await fetch('./api.php?action=wheel', { cache: 'no-store' });
      if (!res.ok) return;
      config = await res.json();
      updatePhaseUi();
      drawWheel(rotation, false);
    } catch (_) {}
  }

  function renderQr(container, text) {
    container.innerHTML = '';
    if (window.QRCode) {
      new window.QRCode(container, { text: text });
    }
  }

  function animateWheelTo(targetIdx, onDone) {
    const count = config.segments.length;
    if (!count) { onDone(); return; }
    if (animFrame) cancelAnimationFrame(animFrame);

    const slice = (Math.PI * 2) / count;
    const clampedIdx = Math.max(0, Math.min(count - 1, targetIdx));
    const startRot = rotation;
    const jitter = (Math.random() - 0.5) * slice * 0.48;
    const desiredMod = -Math.PI / 2 - (clampedIdx + 0.5) * slice + jitter;
    const twoPi = Math.PI * 2;
    const delta = (((desiredMod - startRot) % twoPi) + twoPi) % twoPi;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const totalRot = (reduced ? 1 : 6) * twoPi + delta;
    const duration = reduced ? 450 : 4400;
    const startTime = performance.now();
    let prevPeg = Math.floor((startRot + Math.PI / 2) / slice);
    let pointerAngle = 0;

    function tick(now) {
      const elapsed = now - startTime;
      const p = Math.min(1, elapsed / duration);
      rotation = startRot + totalRot * easeOutQuint(p);
      bulbPhase = elapsed / 110;

      const curPeg = Math.floor((rotation + Math.PI / 2) / slice);
      if (curPeg !== prevPeg) {
        prevPeg = curPeg;
        const speed = 1 - p;
        if (config.soundEnabled && window.SSWSound) {
          window.SSWSound.playTick(speed);
        }
        pointerAngle = -22 - speed * 10;
      }

      pointerAngle *= 0.78;
      if (Math.abs(pointerAngle) < 0.25) pointerAngle = 0;
      pointerEl.style.transform = 'translateX(-50%) rotate(' + pointerAngle.toFixed(1) + 'deg)';

      drawWheel(rotation, p < 1);
      if (p < 1) {
        animFrame = requestAnimationFrame(tick);
      } else {
        pointerEl.style.transform = 'translateX(-50%) rotate(0deg)';
        drawWheel(rotation, false);
        onDone();
      }
    }
    animFrame = requestAnimationFrame(tick);
  }

  spinBtn.addEventListener('click', async function () {
    if (phase !== 'ready') return;
    if (window.SSWSound) window.SSWSound.unlock();
    spinError.classList.add('hidden');
    phase = 'spinning';
    updatePhaseUi();

    try {
      const visitorName = visitorNameInput ? visitorNameInput.value.trim() : '';
      const res = await fetch('./api.php?action=spin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visitorName: visitorName || undefined })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        phase = 'ready';
        updatePhaseUi();
        spinError.textContent = data.error || 'Please wait a moment before spinning again.';
        spinError.classList.remove('hidden');
        return;
      }

      // Refresh wheel config in case prizes changed right before this spin
      const wRes = await fetch('./api.php?action=wheel', { cache: 'no-store' });
      if (wRes.ok) {
        config = await wRes.json();
      }

      animateWheelTo(data.segmentIndex, function () {
        const te = config.bilingualTelugu;
        const winnerName = data.visitorName ? String(data.visitorName).trim() : '';
        if (winnerName) {
          winPill.textContent = te
            ? '✨ Hi ' + winnerName + ', You Won! • ' + winnerName + ', మీరు గెలుచుకున్నారు!'
            : '✨ Hi ' + winnerName + ', You Won!';
        } else {
          winPill.textContent = te ? '✨ You Won! • మీరు గెలుచుకున్నారు!' : '✨ You Won!';
        }
        winPrizeName.textContent = data.prize.name;
        winPrizeName.style.color = data.prize.colour;
        winTokenLabel.textContent = te ? 'Coupon / Token Number • టోకెన్ నంబర్' : 'Coupon / Token Number';
        winTokenNumber.textContent = data.tokenNumber;
        winQrPromptTe.classList.toggle('hidden', !te);
        renderQr(winQrHolder, data.claimUrl);

        phase = 'result';
        updatePhaseUi();
        launchConfetti(data.prize.kind === 'special');
        if (!showCelebration(data.prize)) {
          if (config.soundEnabled && window.SSWSound) {
            window.SSWSound.playWin(data.prize.kind === 'special');
          }
        }

        // Silent lock period (never shown as countdown!)
        const lockMs = Math.max(3, data.spinLockSeconds || config.spinLockSeconds || 25) * 1000;
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(function () {
          if (visitorNameInput) visitorNameInput.value = '';
          phase = 'ready';
          loadWheelConfig();
        }, lockMs);

        // NEXT TURN button: enabled after 2s so an accidental double-tap can't hide the QR at once
        if (nextTurnBtn) {
          nextTurnBtn.disabled = true;
          setTimeout(function () { if (phase === 'result') nextTurnBtn.disabled = false; }, 2000);
        }
      });
    } catch (_) {
      phase = 'ready';
      updatePhaseUi();
      spinError.textContent = 'Connection hiccup — please tap Spin again!';
      spinError.classList.remove('hidden');
    }
  });

  window.addEventListener('resize', function () {
    drawWheel(rotation, phase === 'spinning');
  });

  // =========================================================================
  // Hidden Organiser Admin Panel (5 rapid taps on header badge OR Ctrl+Shift+A)
  // =========================================================================
  const secretTrigger = document.getElementById('secret-admin-trigger');
  const adminModal = document.getElementById('admin-modal');
  const adminPinBox = document.getElementById('admin-pin-box');
  const adminDashboard = document.getElementById('admin-dashboard');
  const adminPinForm = document.getElementById('admin-pin-form');
  const adminPinInput = document.getElementById('admin-pin-input');
  const adminPinError = document.getElementById('admin-pin-error');
  const adminContent = document.getElementById('admin-content');
  const adminToast = document.getElementById('admin-toast');
  const adminSubtitle = document.getElementById('admin-subtitle');

  let secretTaps = [];
  let adminSummary = null;
  let activeTab = 'summary';
  let editingPrize = null;
  let confirmReset = false;

  function showAdminToast(kind, text) {
    adminToast.className = 'alert-box ' + (kind === 'ok' ? 'alert-emerald' : 'alert-rose');
    adminToast.style.marginTop = '12px';
    adminToast.textContent = text;
    adminToast.classList.remove('hidden');
    setTimeout(function () { adminToast.classList.add('hidden'); }, 3400);
  }

  async function openAdminModal() {
    adminModal.classList.remove('hidden');
    adminPinError.classList.add('hidden');
    adminPinInput.value = '';
    confirmReset = false;
    editingPrize = null;

    try {
      const r = await fetch('./api.php?action=auth_admin', { cache: 'no-store' });
      const d = await r.json();
      if (d.authorized) {
        adminPinBox.classList.add('hidden');
        adminDashboard.classList.remove('hidden');
        await loadAdminSummary();
        return;
      }
    } catch (_) {}

    adminDashboard.classList.add('hidden');
    adminPinBox.classList.remove('hidden');
    setTimeout(function () { adminPinInput.focus(); }, 60);
  }

  function closeAdminModal() {
    adminModal.classList.add('hidden');
  }

  secretTrigger.addEventListener('click', function () {
    const now = Date.now();
    secretTaps = secretTaps.filter(function (t) { return now - t < 3000; });
    secretTaps.push(now);
    if (secretTaps.length >= 5) {
      secretTaps = [];
      openAdminModal();
    }
  });

  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      openAdminModal();
    }
  });

  document.getElementById('admin-pin-close').addEventListener('click', closeAdminModal);
  document.getElementById('admin-close-btn').addEventListener('click', closeAdminModal);
  document.getElementById('admin-refresh-btn').addEventListener('click', loadAdminSummary);
  document.getElementById('admin-logout-btn').addEventListener('click', async function () {
    await fetch('./api.php?action=auth_admin', { method: 'DELETE' });
    closeAdminModal();
  });

  adminPinForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    const pin = adminPinInput.value.trim();
    if (!pin) return;
    adminPinError.classList.add('hidden');
    try {
      const res = await fetch('./api.php?action=auth_admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        adminPinError.textContent = data.error || 'Incorrect Admin PIN.';
        adminPinError.classList.remove('hidden');
        adminPinInput.value = '';
        return;
      }
      adminPinBox.classList.add('hidden');
      adminDashboard.classList.remove('hidden');
      await loadAdminSummary();
    } catch (_) {
      adminPinError.textContent = 'Network error verifying PIN.';
      adminPinError.classList.remove('hidden');
    }
  });

  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeTab = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      renderAdminTab();
    });
  });

  async function loadAdminSummary() {
    adminContent.innerHTML = '<div style="text-align:center;padding:40px;color:#64748b;">Loading organiser data...</div>';
    try {
      const res = await fetch('./api.php?action=admin_summary', { cache: 'no-store' });
      if (res.status === 401) {
        adminDashboard.classList.add('hidden');
        adminPinBox.classList.remove('hidden');
        return;
      }
      adminSummary = await res.json();
      adminSubtitle.textContent = adminSummary.settings.eventTitle + ' • Hostinger SQLite';
      renderAdminTab();
    } catch (_) {
      showAdminToast('err', 'Could not load admin summary.');
    }
  }

  function fmtSecs(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? m + 'm ' + s + 's' : s + 's';
  }

  function renderAdminTab() {
    if (!adminSummary) return;
    const d = adminSummary;

    if (activeTab === 'summary') {
      const gapText = d.gapStatus.isOpen
        ? '<span style="color:#059669;">OPEN — Eligible on next spin</span>'
        : '<span style="color:#d97706;">Cooling down (' + fmtSecs(d.gapStatus.secondsRemaining) + ' left)</span>';

      adminContent.innerHTML =
        '<div class="kpi-grid">' +
          kpiTile('Total Spins', d.totalSpins) +
          kpiTile('Special Wins', d.specialSpins) +
          kpiTile('Gifts Given', d.totalGiven) +
          kpiTile('Waiting Queue', d.pendingClaims) +
          kpiTile('Expired', d.expiredCount) +
        '</div>' +
        '<div class="admin-card" style="background:#eef2ff;border-color:#c7d2fe;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">' +
          '<div>' +
            '<div style="font-weight:800;font-size:14px;color:#1e1b4b;">Shared Special Prize Gap (' + d.gapStatus.gapMinutes + ' min): ' + gapText + '</div>' +
            '<div style="font-size:12px;color:#4338ca;">Hidden from visitors. Unclaimed expired tokens return stock without resetting this timer.</div>' +
          '</div>' +
          (!d.gapStatus.isOpen ? '<button type="button" id="btn-open-gap" class="btn btn-primary">Open Gap Now</button>' : '') +
        '</div>' +
        '<div class="admin-card" style="overflow-x:auto;">' +
          '<div style="font-weight:800;margin-bottom:10px;">Gifts &amp; Stock Summary</div>' +
          '<table class="admin-table"><thead><tr><th>Prize</th><th>Type</th><th>Weight</th><th>Won</th><th>Given</th><th>Stock Left</th><th>Quick Stock</th></tr></thead><tbody>' +
          d.prizes.map(function (p) {
            const stockText = p.kind === 'fallback'
              ? '<span style="color:#059669;font-weight:800;">Unlimited</span>'
              : '<strong class="tabular" style="color:' + ((p.stock || 0) === 0 ? '#e11d48' : (p.stock || 0) <= 3 ? '#d97706' : '#0f172a') + ';">' + (p.stock || 0) + '</strong>';
            const restock = p.kind === 'special'
              ? '<button type="button" class="btn btn-secondary btn-restock" data-id="' + esc(p.id) + '" data-delta="5" style="padding:4px 8px;font-size:12px;">+5</button> ' +
                '<button type="button" class="btn btn-secondary btn-restock" data-id="' + esc(p.id) + '" data-delta="10" style="padding:4px 8px;font-size:12px;">+10</button>'
              : '—';
            return '<tr>' +
              '<td><span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;"><span class="stock-dot" style="background:' + esc(p.colour) + ';"></span>' + esc(p.name) + '</span></td>' +
              '<td>' + (p.kind === 'special' ? 'Special' : 'Sticker Fallback') + '</td>' +
              '<td class="tabular">' + (p.kind === 'special' ? p.weight : '—') + '</td>' +
              '<td class="tabular" style="font-weight:700;">' + p.totalSpins + '</td>' +
              '<td class="tabular" style="font-weight:700;color:#059669;">' + p.givenCount + '</td>' +
              '<td>' + stockText + '</td>' +
              '<td>' + restock + '</td>' +
            '</tr>';
          }).join('') +
          '</tbody></table>' +
        '</div>' +
        '<div class="admin-card" style="overflow-x:auto;">' +
          '<div style="font-weight:800;margin-bottom:10px;">Recent Tokens (Latest 25)</div>' +
          (d.recentTokens.length === 0
            ? '<div style="text-align:center;color:#64748b;padding:18px;">No spins recorded yet.</div>'
            : '<table class="admin-table"><thead><tr><th>Token</th><th>Name</th><th>Prize</th><th>Status</th><th>Phone</th><th>Claim Page</th></tr></thead><tbody>' +
              d.recentTokens.map(function (t) {
                return '<tr>' +
                  '<td class="tabular" style="font-weight:800;">' + esc(t.tokenNumber) + '</td>' +
                  '<td style="font-weight:600;">' + esc(t.visitorName || '—') + '</td>' +
                  '<td><span style="display:inline-flex;align-items:center;gap:6px;"><span class="stock-dot" style="background:' + esc(t.prizeColour) + ';"></span>' + esc(t.prizeName) + '</span></td>' +
                  '<td><span class="status-pill st-' + esc(t.status) + '">' + esc(t.status) + '</span></td>' +
                  '<td class="tabular">' + esc(t.phoneNumber || '—') + '</td>' +
                  '<td><a href="./claim.html?key=' + encodeURIComponent(t.claimKey) + '" target="_blank" style="color:#4338ca;font-weight:700;">Open ↗</a></td>' +
                '</tr>';
              }).join('') +
              '</tbody></table>') +
        '</div>';

      const openGapBtn = document.getElementById('btn-open-gap');
      if (openGapBtn) {
        openGapBtn.addEventListener('click', async function () {
          await fetch('./api.php?action=admin_settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resetGapTimer: true })
          });
          showAdminToast('ok', 'Gap timer opened — next spin can award a special prize.');
          await loadAdminSummary();
        });
      }

      adminContent.querySelectorAll('.btn-restock').forEach(function (b) {
        b.addEventListener('click', async function () {
          const id = b.getAttribute('data-id');
          const delta = Number(b.getAttribute('data-delta'));
          const p = d.prizes.find(function (x) { return x.id === id; });
          if (!p) return;
          await fetch('./api.php?action=admin_prize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: p.id, name: p.name, label: p.label, colour: p.colour,
              weight: p.weight, stock: Math.max(0, (p.stock || 0) + delta),
              kind: p.kind, segments: p.segments, sortOrder: p.sortOrder, active: p.active
            })
          });
          showAdminToast('ok', p.name + ' stock updated.');
          await loadWheelConfig();
          await loadAdminSummary();
        });
      });
    }

    else if (activeTab === 'prizes') {
      let formHtml = '';
      if (editingPrize) {
        const ep = editingPrize;
        formHtml =
          '<form id="prize-form" class="admin-card" style="border:2px solid #a5b4fc;display:flex;flex-direction:column;gap:14px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;">' +
              '<strong>' + (ep.id ? 'Edit Prize' : 'Add New Prize') + '</strong>' +
              '<button type="button" id="cancel-prize-btn" class="btn btn-secondary" style="padding:4px 10px;">Cancel</button>' +
            '</div>' +
            '<div class="field-grid">' +
              '<div><label class="field-label">Prize Name</label><input id="pf-name" required class="field-input" value="' + esc(ep.name) + '" placeholder="e.g. Big Story Book" /></div>' +
              '<div><label class="field-label">Short Wheel Label</label><input id="pf-label" required class="field-input" value="' + esc(ep.label) + '" placeholder="e.g. Big Book" /></div>' +
              '<div><label class="field-label">Prize Type</label><select id="pf-kind" class="field-input"><option value="special"' + (ep.kind === 'special' ? ' selected' : '') + '>Special Prize (limited stock + gap)</option><option value="fallback"' + (ep.kind === 'fallback' ? ' selected' : '') + '>Sticker Fallback (unlimited)</option></select></div>' +
              '<div><label class="field-label">Wheel Segments (1–8)</label><input id="pf-segments" type="number" min="1" max="8" class="field-input" value="' + esc(ep.segments) + '" /></div>' +
              '<div id="pf-weight-wrap"><label class="field-label">Chance Weight (higher = wins more often)</label><input id="pf-weight" type="number" min="0" class="field-input" value="' + esc(ep.weight) + '" /></div>' +
              '<div id="pf-stock-wrap"' + (ep.kind === 'fallback' ? ' class="hidden"' : '') + '><label class="field-label">Stock Count</label><input id="pf-stock" type="number" min="0" class="field-input" value="' + esc(ep.stock ?? 0) + '" /></div>' +
            '</div>' +
            '<div>' +
              '<label class="field-label">Segment Colour</label>' +
              '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">' +
                COLOR_SWATCHES.map(function (c) {
                  return '<button type="button" class="swatch-btn" data-color="' + c + '" style="width:30px;height:30px;border-radius:50%;border:2px solid ' + (ep.colour.toLowerCase() === c.toLowerCase() ? '#0f172a' : 'transparent') + ';background:' + c + ';cursor:pointer;"></button>';
                }).join('') +
                '<input id="pf-colour" type="color" value="' + esc(ep.colour) + '" style="width:44px;height:34px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;" />' +
              '</div>' +
            '</div>' +
            '<label style="display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;"><input id="pf-active" type="checkbox"' + (ep.active ? ' checked' : '') + ' /> Active on wheel</label>' +
            '<div style="display:flex;justify-content:flex-end;gap:8px;"><button type="submit" class="btn btn-primary">Save Prize</button></div>' +
          '</form>';
      }

      adminContent.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">' +
          '<div><div style="font-weight:800;">Wheel Prizes, Odds &amp; Stock</div><div style="font-size:12px;color:#64748b;">Wheel now has <strong>' + d.prizes.filter(function (x) { return x.active; }).reduce(function (n, x) { return n + (x.segments || 1); }, 0) + ' slices</strong>. Use − / + to add or remove slices, Hide to take a prize off the wheel, ✕ to delete it.</div></div>' +
          '<button type="button" id="add-prize-btn" class="btn btn-primary">+ Add Prize</button>' +
        '</div>' +
        formHtml +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:12px;">' +
        d.prizes.map(function (p) {
          return '<div class="admin-card" style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;' + (!p.active ? 'opacity:0.6;' : '') + '">' +
            '<div>' +
              '<div style="display:flex;align-items:center;gap:8px;font-weight:800;"><span style="width:18px;height:18px;border-radius:6px;background:' + esc(p.colour) + ';display:inline-block;"></span>' + esc(p.name) + '</div>' +
              '<div style="font-size:12px;color:#64748b;margin-top:4px;">Label: <strong>' + esc(p.label) + '</strong>' + (!p.active ? ' • <strong style="color:#b45309;">Hidden from wheel</strong>' : '') + '</div>' +
              '<div style="display:flex;align-items:center;gap:6px;margin-top:8px;">' +
                '<span style="font-size:12px;font-weight:700;color:#334155;">Wheel slices:</span>' +
                '<button type="button" class="btn btn-secondary btn-seg" data-id="' + esc(p.id) + '" data-delta="-1" style="padding:2px 10px;font-size:16px;line-height:1.2;"' + (p.segments <= 1 ? ' disabled' : '') + ' aria-label="Remove one slice">−</button>' +
                '<strong style="min-width:18px;text-align:center;">' + p.segments + '</strong>' +
                '<button type="button" class="btn btn-secondary btn-seg" data-id="' + esc(p.id) + '" data-delta="1" style="padding:2px 10px;font-size:16px;line-height:1.2;"' + (p.segments >= 8 ? ' disabled' : '') + ' aria-label="Add one slice">+</button>' +
              '</div>' +
              '<div style="font-size:12px;font-weight:700;margin-top:6px;">' +
                (p.kind === 'special' ? 'Weight: ' + p.weight + ' • Stock: ' + (p.stock ?? 0) : '<span style="color:#059669;">Sticker Fallback • Unlimited</span>') +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">' +
              '<button type="button" class="btn btn-secondary btn-toggle-prize" data-id="' + esc(p.id) + '" style="padding:6px 10px;font-size:12px;">' + (p.active ? 'Hide' : 'Show') + '</button>' +
              '<button type="button" class="btn btn-secondary btn-edit-prize" data-id="' + esc(p.id) + '" style="padding:6px 10px;font-size:12px;">Edit</button>' +
              '<button type="button" class="btn btn-danger btn-del-prize" data-id="' + esc(p.id) + '" style="padding:6px 10px;font-size:12px;">✕</button>' +
            '</div>' +
          '</div>';
        }).join('') +
        '</div>';

      // Quick wheel-slice controls: + / − slices per prize, and Hide/Show a prize on the wheel
      async function savePrizeChange(p, changes) {
        const m = Object.assign({}, p, changes);
        const res = await fetch('./api.php?action=admin_prize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: m.id, name: m.name, label: m.label, colour: m.colour, weight: m.weight, stock: m.stock,
            kind: m.kind, segments: m.segments, sortOrder: m.sortOrder, active: m.active
          })
        });
        const r = await res.json().catch(function () { return {}; });
        if (!res.ok || !r.ok) { showAdminToast('err', r.error || 'Could not update the wheel.'); return false; }
        await loadWheelConfig();
        await loadAdminSummary();
        return true;
      }
      adminContent.querySelectorAll('.btn-seg').forEach(function (b) {
        b.addEventListener('click', async function () {
          const p = d.prizes.find(function (x) { return x.id === b.getAttribute('data-id'); });
          if (!p) return;
          const next = Math.max(1, Math.min(8, p.segments + Number(b.getAttribute('data-delta'))));
          if (next === p.segments) return;
          if (await savePrizeChange(p, { segments: next })) showAdminToast('ok', p.name + ': ' + next + ' slice' + (next > 1 ? 's' : '') + ' on the wheel.');
        });
      });
      adminContent.querySelectorAll('.btn-toggle-prize').forEach(function (b) {
        b.addEventListener('click', async function () {
          const p = d.prizes.find(function (x) { return x.id === b.getAttribute('data-id'); });
          if (!p) return;
          if (await savePrizeChange(p, { active: !p.active })) showAdminToast('ok', p.name + (p.active ? ' hidden from the wheel.' : ' is back on the wheel.'));
        });
      });

      document.getElementById('add-prize-btn').addEventListener('click', function () {
        editingPrize = {
          name: '', label: '', colour: COLOR_SWATCHES[d.prizes.length % COLOR_SWATCHES.length],
          weight: 20, stock: 15, kind: 'special', segments: 1, sortOrder: d.prizes.length + 1, active: true
        };
        renderAdminTab();
      });

      adminContent.querySelectorAll('.btn-edit-prize').forEach(function (b) {
        b.addEventListener('click', function () {
          const p = d.prizes.find(function (x) { return x.id === b.getAttribute('data-id'); });
          if (p) { editingPrize = Object.assign({}, p); renderAdminTab(); }
        });
      });

      adminContent.querySelectorAll('.btn-del-prize').forEach(function (b) {
        b.addEventListener('click', async function () {
          const id = b.getAttribute('data-id');
          const res = await fetch('./api.php?action=admin_delete_prize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id })
          });
          const r = await res.json();
          if (!res.ok || !r.ok) { showAdminToast('err', r.error || 'Cannot delete prize.'); return; }
          showAdminToast('ok', 'Prize deleted.');
          await loadWheelConfig();
          await loadAdminSummary();
        });
      });

      const prizeForm = document.getElementById('prize-form');
      if (prizeForm) {
        document.getElementById('cancel-prize-btn').addEventListener('click', function () {
          editingPrize = null;
          renderAdminTab();
        });
        const kindSel = document.getElementById('pf-kind');
        kindSel.addEventListener('change', function () {
          const isFb = kindSel.value === 'fallback';
          
          document.getElementById('pf-stock-wrap').classList.toggle('hidden', isFb);
        });
        const colInp = document.getElementById('pf-colour');
        prizeForm.querySelectorAll('.swatch-btn').forEach(function (sw) {
          sw.addEventListener('click', function () { colInp.value = sw.getAttribute('data-color'); });
        });
        prizeForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          const kind = kindSel.value;
          const payload = {
            id: editingPrize.id,
            name: document.getElementById('pf-name').value.trim(),
            label: document.getElementById('pf-label').value.trim(),
            colour: colInp.value,
            kind: kind,
            segments: Number(document.getElementById('pf-segments').value || 1),
            weight: Number(document.getElementById('pf-weight').value || 0),
            stock: kind === 'fallback' ? null : Number(document.getElementById('pf-stock').value || 0),
            sortOrder: editingPrize.sortOrder || 0,
            active: document.getElementById('pf-active').checked
          };
          const res = await fetch('./api.php?action=admin_prize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const r = await res.json();
          if (!res.ok || !r.ok) { showAdminToast('err', r.error || 'Save failed.'); return; }
          editingPrize = null;
          showAdminToast('ok', 'Prize saved! Wheel updated.');
          await loadWheelConfig();
          await loadAdminSummary();
        });
      }
    }

    else if (activeTab === 'settings') {
      const s = d.settings;
      adminContent.innerHTML =
        '<form id="settings-form" style="display:flex;flex-direction:column;gap:14px;">' +
          '<div class="admin-card" style="display:flex;flex-direction:column;gap:14px;">' +
            '<strong>Timing, WhatsApp &amp; Display Rules</strong>' +
            '<div class="field-grid">' +
              '<div style="grid-column:1/-1;"><label class="field-label">Exhibition Title</label><input id="sf-title" class="field-input" value="' + esc(s.eventTitle) + '" /></div>' +
              '<div><label class="field-label">Gap Between Special Prizes (minutes)</label><input id="sf-gap" type="number" min="0" max="240" class="field-input" value="' + s.gapMinutes + '" /></div>' +
              '<div><label class="field-label">Spin Lock Duration (seconds)</label><input id="sf-lock" type="number" min="0" max="180" class="field-input" value="' + s.spinLockSeconds + '" /></div>' +
              '<div><label class="field-label">Token Expiry (minutes)</label><input id="sf-expiry" type="number" min="1" max="240" class="field-input" value="' + s.tokenExpiryMinutes + '" /></div>' +
              '<div><label class="field-label">Counter WhatsApp Number (with 91)</label><input id="sf-wa" class="field-input" value="' + esc(s.counterWhatsappNumber) + '" placeholder="919876543210" /></div>' +
              '<div style="grid-column:1/-1;"><label class="field-label">Public Base URL Override (optional — auto-detected: ' + esc(d.detectedBaseUrl) + ')</label><input id="sf-baseurl" class="field-input" value="' + esc(s.publicBaseUrl) + '" placeholder="Leave blank to auto-detect your Hostinger domain" /></div>' +
            '</div>' +
            '<div class="field-grid">' +
              '<label style="display:flex;align-items:center;gap:10px;border:1px solid #e2e8f0;border-radius:12px;padding:10px;cursor:pointer;"><input id="sf-te" type="checkbox"' + (s.bilingualTelugu ? ' checked' : '') + ' /><span><strong>Bilingual English + Telugu</strong><br><small style="color:#64748b;">Telugu subtitles on visitor screens</small></span></label>' +
              '<label style="display:flex;align-items:center;gap:10px;border:1px solid #e2e8f0;border-radius:12px;padding:10px;cursor:pointer;"><input id="sf-sound" type="checkbox"' + (s.soundEnabled ? ' checked' : '') + ' /><span><strong>Wheel Tick &amp; Win Sounds</strong><br><small style="color:#64748b;">Play sounds on the exhibition display</small></span></label>' +
            '</div>' +
          '</div>' +
          '<div class="admin-card" style="display:flex;flex-direction:column;gap:12px;">' +
            '<strong>Change Sign-In PINs (Stored Hashed on Server)</strong>' +
            '<div class="field-grid">' +
              '<div><label class="field-label">New Counter Staff PIN (4+ digits)</label><input id="sf-cpin" type="password" inputmode="numeric" class="field-input" placeholder="Leave blank to keep current" /></div>' +
              '<div><label class="field-label">New Admin PIN (4+ digits)</label><input id="sf-apin" type="password" inputmode="numeric" class="field-input" placeholder="Leave blank to keep current" /></div>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">' +
            (!confirmReset
              ? '<button type="button" id="sf-reset-ask" class="btn btn-danger">↺ Clear Test Spins &amp; Tokens</button>'
              : '<div style="display:flex;align-items:center;gap:8px;background:#fff1f2;border:1px solid #fecdd3;border-radius:12px;padding:8px 12px;"><strong style="font-size:13px;color:#9f1239;">Erase all tokens?</strong><button type="button" id="sf-reset-yes" class="btn btn-danger" style="background:#e11d48;color:#fff;border:0;">Yes, Reset</button><button type="button" id="sf-reset-no" class="btn btn-secondary">Cancel</button></div>') +
            '<button type="submit" class="btn btn-primary" style="padding:12px 24px;">Save All Settings</button>' +
          '</div>' +
        '</form>';

      const askBtn = document.getElementById('sf-reset-ask');
      if (askBtn) askBtn.addEventListener('click', function () { confirmReset = true; renderAdminTab(); });
      const noBtn = document.getElementById('sf-reset-no');
      if (noBtn) noBtn.addEventListener('click', function () { confirmReset = false; renderAdminTab(); });
      const yesBtn = document.getElementById('sf-reset-yes');
      if (yesBtn) yesBtn.addEventListener('click', async function () {
        await fetch('./api.php?action=admin_reset', { method: 'POST' });
        confirmReset = false;
        showAdminToast('ok', 'All test tokens cleared and gap timer reset.');
        await loadWheelConfig();
        await loadAdminSummary();
      });

      document.getElementById('settings-form').addEventListener('submit', async function (e) {
        e.preventDefault();
        const res = await fetch('./api.php?action=admin_settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventTitle: document.getElementById('sf-title').value,
            gapMinutes: Number(document.getElementById('sf-gap').value),
            spinLockSeconds: Number(document.getElementById('sf-lock').value),
            tokenExpiryMinutes: Number(document.getElementById('sf-expiry').value),
            counterWhatsappNumber: document.getElementById('sf-wa').value,
            publicBaseUrl: document.getElementById('sf-baseurl').value,
            bilingualTelugu: document.getElementById('sf-te').checked,
            soundEnabled: document.getElementById('sf-sound').checked,
            newCounterPin: document.getElementById('sf-cpin').value.trim() || undefined,
            newAdminPin: document.getElementById('sf-apin').value.trim() || undefined
          })
        });
        const r = await res.json();
        if (!res.ok || !r.ok) { showAdminToast('err', r.error || 'Could not save settings.'); return; }
        showAdminToast('ok', 'Settings saved! Changes take effect on the next spin.');
        await loadWheelConfig();
        await loadAdminSummary();
      });
    }

    else if (activeTab === 'staff') {
      const counterUrl = d.detectedBaseUrl + '/counter.html';
      adminContent.innerHTML =
        '<div class="field-grid">' +
          '<div class="admin-card" style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">' +
            '<strong>Open Counter Page on Staff Phones</strong>' +
            '<div style="font-size:13px;color:#64748b;">Have counter staff scan this QR and sign in with the Counter PIN.</div>' +
            '<div id="staff-qr-holder" class="qr-frame"></div>' +
            '<a href="./counter.html" target="_blank" class="btn give-btn" style="font-size:15px;padding:11px 20px;">Open Counter Page ↗</a>' +
            '<div style="font-size:12px;font-family:monospace;color:#64748b;word-break:break-all;">' + esc(counterUrl) + '</div>' +
          '</div>' +
          '<div class="admin-card">' +
            '<strong>Counter Staff Checklist</strong>' +
            '<ol style="padding-left:20px;line-height:1.65;font-size:14px;color:#334155;">' +
              '<li>Open <strong>counter.html</strong> on each staff phone and enter the Counter PIN.</li>' +
              '<li>Claims appear live in the exact order visitors tap Send.</li>' +
              '<li>Compare the <strong>visitor phone number on the row</strong> with the <strong>WhatsApp sender</strong>. Refuse if different.</li>' +
              '<li>Always hand out the <strong>prize shown on the counter screen</strong>, never edited WhatsApp text.</li>' +
              '<li>Tap <strong>Given</strong> — the row clears across all staff phones within ~1.5 seconds.</li>' +
            '</ol>' +
          '</div>' +
        '</div>';
      renderQr(document.getElementById('staff-qr-holder'), counterUrl);
    }
  }

  function kpiTile(label, val) {
    return '<div class="kpi-tile"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-val tabular">' + esc(val) + '</div></div>';
  }

  // Boot
  loadWheelConfig();
})();
