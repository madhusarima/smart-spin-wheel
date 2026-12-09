(function () {
  let audioCtx = null;

  function getCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  // Light, funny, bouncy background tune (synthesised; no audio files, no copyright).
  let music = null;
  const TUNE = [ // [semitones above C5, beats]  — a cheeky "tip-toe" march
    [0,.5],[4,.5],[7,.5],[4,.5],[0,.5],[4,.5],[7,1],
    [9,.5],[7,.5],[5,.5],[4,.5],[2,.5],[4,.5],[0,1],
    [7,.5],[7,.25],[7,.25],[9,.5],[7,.5],[4,.5],[0,.5],[2,1],
    [4,.5],[2,.5],[0,.5],[-1,.5],[0,1.5],[null,.5]
  ];
  function note(ctx, out, t, semis, dur) {
    const f = 523.25 * Math.pow(2, semis / 12);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * 1.012, t + dur * 0.9); // tiny wobble = silly
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.85);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur);
  }
  function boing(ctx, out, t) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.18);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.45);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.9, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + 0.55);
  }

  window.SSWSound = {
    // volume ~0.06 keeps it a gentle background; stops by itself after maxSeconds
    startFunnyMusic: function (maxSeconds) {
      const ctx = getCtx();
      if (!ctx) return;
      this.stopFunnyMusic();
      try {
        const master = ctx.createGain();
        master.gain.value = 0.06;
        master.connect(ctx.destination);
        const beat = 0.30; // seconds per beat (~200bpm: playful)
        const state = { master: master, stopped: false, timer: null };
        let t = ctx.currentTime + 0.9; // wait for the character to land
        boing(ctx, master, ctx.currentTime + 0.85);
        const startAt = ctx.currentTime;
        function schedule() {
          if (state.stopped) return;
          while (t < ctx.currentTime + 1.5) {
            for (let i = 0; i < TUNE.length; i++) {
              const n = TUNE[i], d = n[1] * beat;
              if (n[0] !== null) note(ctx, master, t, n[0], d);
              t += d;
            }
          }
          if (ctx.currentTime - startAt > (maxSeconds || 12)) { window.SSWSound.stopFunnyMusic(); return; }
          state.timer = setTimeout(schedule, 400);
        }
        schedule();
        music = state;
      } catch (_) {}
    },
    stopFunnyMusic: function () {
      if (!music) return;
      const m = music; music = null;
      m.stopped = true;
      clearTimeout(m.timer);
      try {
        const ctx = getCtx();
        m.master.gain.cancelScheduledValues(ctx.currentTime);
        m.master.gain.setValueAtTime(m.master.gain.value, ctx.currentTime);
        m.master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
        setTimeout(function () { try { m.master.disconnect(); } catch (_) {} }, 600);
      } catch (_) {}
    },
    unlock: function () {
      getCtx();
    },
    playTick: function (speedRatio) {
      const ctx = getCtx();
      if (!ctx) return;
      try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const freq = 520 + Math.min(1, Math.max(0, speedRatio || 0)) * 260;
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(190, now + 0.032);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.04);
      } catch (_) {}
    },
    playWin: function (isSpecial) {
      const ctx = getCtx();
      if (!ctx) return;
      try {
        const now = ctx.currentTime;
        const notes = isSpecial
          ? [523.25, 659.25, 783.99, 1046.5]
          : [523.25, 659.25, 783.99];
        notes.forEach(function (freq, idx) {
          const start = now + idx * (isSpecial ? 0.095 : 0.085);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = isSpecial ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.linearRampToValueAtTime(0.14, start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.45);
        });
      } catch (_) {}
    },
  };
})();
