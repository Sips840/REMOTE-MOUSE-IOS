// All sound is made here, live. No recordings.
{
const T = globalThis.T;
let ac, out, bed, on = true;
const SCALE = [0, 2, 3, 7, 9, 12, 14, 15, 19];
const hz = n => 196 * Math.pow(2, n / 12);
const A = T.audio = {
  get on() { return on; }, set on(v) { on = v; if (out) out.gain.setTargetAtTime(v ? .55 : 0, ac.currentTime, .1); },
  start() {
    try {
      if (!ac) {
        const C = globalThis.AudioContext || globalThis.webkitAudioContext; if (!C) return;
        ac = new C(); out = ac.createGain(); out.gain.value = on ? .55 : 0;
        const c = ac.createDynamicsCompressor(); out.connect(c); c.connect(ac.destination);
        bed = ac.createGain(); bed.gain.value = .035; const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.connect(bed); bed.connect(out);
        [-24, -17, -12, -5].forEach((n, i) => { const o = ac.createOscillator(), l = ac.createOscillator(), g = ac.createGain(), lg = ac.createGain(); o.type = i % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = hz(n) * (1 + i * .0015); g.gain.value = .5; l.frequency.value = .05 + i * .023; lg.gain.value = .35; l.connect(lg); lg.connect(g.gain); o.connect(g); g.connect(f); o.start(); l.start(); });
      }
      if (ac.state !== 'running') ac.resume().catch(() => {});
    } catch { ac = null; }
  },
  sleep() { if (ac && ac.state === 'running') ac.suspend().catch(() => {}); },
  tone(n, t = 0, d = 1.2, v = .16, type = 'sine') { if (!ac || !on) return; const at = ac.currentTime + t, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = hz(n); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + .012); g.gain.exponentialRampToValueAtTime(.0001, at + d); o.connect(g); g.connect(out); o.start(at); o.stop(at + d + .05); },
  noise(d, freq, v, type = 'bandpass', to) { if (!ac || !on) return; const n = Math.floor(ac.sampleRate * d), b = ac.createBuffer(1, n, ac.sampleRate), a = b.getChannelData(0); for (let i = 0; i < n; i++) a[i] = Math.random() * 2 - 1; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime; s.buffer = b; f.type = type; f.frequency.setValueAtTime(freq, t); if (to) f.frequency.exponentialRampToValueAtTime(to, t + d); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .03); g.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(f); f.connect(g); g.connect(out); s.start(); },
  act(k) {
    if (k === 'rain') { A.noise(.35, 3800, .09, 'highpass'); if (Math.random() < .5) A.tone(SCALE[Math.floor(Math.random() * 9)] + 12, 0, .5, .05); }
    if (k === 'life') A.tone(SCALE[Math.floor(Math.random() * 9)] + 12, 0, .9, .1, 'triangle');
    if (k === 'fire') { A.noise(.5, 1800, .3, 'lowpass', 90); A.tone(-29, 0, .5, .25, 'square'); }
    if (k === 'land') { A.noise(.3, 170, .5, 'lowpass', 70); }
    if (k === 'sea') A.noise(.45, 700, .18, 'lowpass', 240);
    if (k === 'mark') A.tone(SCALE[Math.floor(Math.random() * 6)], 0, .35, .07, 'triangle');
  },
  // Villagers hum when they pray: a small vowel choir.
  choir() { if (!ac || !on) return; [0, 3, 7].forEach((n, i) => { const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime + i * .12; o.type = 'sawtooth'; o.frequency.value = hz(n + 12) * (1 + (Math.random() - .5) * .008); f.type = 'bandpass'; f.frequency.value = 640 + i * 180; f.Q.value = 5; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.11, t + .5); g.gain.linearRampToValueAtTime(0, t + 2.2); o.connect(f); f.connect(g); g.connect(out); o.start(t); o.stop(t + 2.3); }); },
  // Sing words. Each vowel is shaped by the two resonances a mouth would give it; each hiss or stop is a breath of noise.
  sing(words, notes, lead = .1, vol = 1) {
    if (!ac || !on) return 0;
    const F = { a: [800, 1250], e: [430, 2050], i: [300, 2350], o: [460, 850], u: [330, 720] }, syl = words.toLowerCase().match(/[^aeiou]*[aeiou]+[^aeiou\s]*(?=\s|$)|[^aeiou]*[aeiou]+/g) || ['a']; let t = ac.currentTime + lead;
    const bus = ac.createGain(), echo = ac.createDelay(1), fb = ac.createGain(); bus.gain.value = vol; echo.delayTime.value = .27; fb.gain.value = .33; bus.connect(out); bus.connect(echo); echo.connect(fb); fb.connect(echo); fb.connect(out);
    syl.forEach((raw, i) => {
      const s = raw.trim(), last = i === syl.length - 1, d = last ? 1.5 : .3 + (s.length % 3) * .09, n = notes[Math.floor(i * notes.length / syl.length)], vs = s.match(/[aeiou]/g), a = F[vs[0]], b = F[vs[vs.length - 1]];
      if (/^(s|z|f|h|v|ch|th|ts)/.test(s)) { const L = Math.floor(ac.sampleRate * .09), bf = ac.createBuffer(1, L, ac.sampleRate), x = bf.getChannelData(0); for (let k = 0; k < L; k++) x[k] = (Math.random() * 2 - 1) * (1 - k / L); const q = ac.createBufferSource(), hp = ac.createBiquadFilter(), g = ac.createGain(); hp.type = 'highpass'; hp.frequency.value = 3200; g.gain.value = .09; q.buffer = bf; q.connect(hp); hp.connect(g); g.connect(bus); q.start(Math.max(ac.currentTime, t - .06)); }
      const hold = /^[ptkbdg]/.test(s) ? .045 : .01;
      for (const [oct, det, amp] of [[0, 0, 1], [0, 9, .7], [-12, -6, .8], [7, 4, last ? .55 : .25]]) {
        const o = ac.createOscillator(), vib = ac.createOscillator(), vg = ac.createGain(), g = ac.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(hz(n + oct), t); o.detune.value = det; vib.frequency.value = 5.1 + det * .03; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(last ? 16 : 6, t + d); vib.connect(vg); vg.connect(o.detune);
        g.gain.setValueAtTime(0, t); g.gain.setValueAtTime(0, t + hold); g.gain.linearRampToValueAtTime(.2 * amp, t + hold + .05); g.gain.setValueAtTime(.2 * amp, t + d * .75); g.gain.linearRampToValueAtTime(0, t + d + .06);
        a.forEach((f0, k) => { const f = ac.createBiquadFilter(), m = ac.createGain(); f.type = 'bandpass'; f.Q.value = 7; f.frequency.setValueAtTime(f0, t); f.frequency.linearRampToValueAtTime(b[k], t + d); m.gain.value = k ? .55 : 1; o.connect(f); f.connect(m); m.connect(g); }); g.connect(bus); o.start(t); vib.start(t); o.stop(t + d + .1); vib.stop(t + d + .1);
      }
      t += d;
    });
    const total = t - ac.currentTime; setTimeout(() => { bus.disconnect(); fb.disconnect(); echo.disconnect(); }, (total + 4) * 1000); return total;
  },
  // Your drawing is their tune: high on the glass is high in the voice.
  tune(glyph, n = 12) { const g = glyph && glyph.length > 2 ? glyph : [[0, .7], [0, .45], [0, .3], [0, .5], [0, .2], [0, .6], [0, .7]]; return Array.from({ length: n }, (_, i) => SCALE[Math.max(0, Math.min(8, Math.round((1 - g[Math.floor(i * g.length / n)][1]) * 8)))]); },
  crickets() { const f = 4300 + Math.random() * 500; if (!ac || !on) return; for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + k * .42 + i * .055; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.012, t + .012); g.gain.linearRampToValueAtTime(0, t + .04); o.connect(g); g.connect(out); o.start(t); o.stop(t + .06); } },
  step(size = 1) { A.noise(.22, 130, .32 * Math.min(1.4, size), 'lowpass', 45); },
  dread() { if (!ac || !on) return; [-36, -35, -29].forEach((n, i) => { A.tone(n, i * .4, 6, .3, 'sawtooth'); A.tone(n + 12, i * .4, 6, .12, 'triangle'); }); A.noise(4, 90, .8, 'lowpass', 40); },
  dive(down) { A.noise(1.6, down ? 300 : 5000, .3, 'bandpass', down ? 5000 : 300); for (let i = 0; i < 9; i++) A.tone(down ? i * 3 - 5 : 19 - i * 3, i * .11, .7, .07); },
  event(t, sung) {
    if (t === 'prayer') sung ? A.sing(sung.words, sung.notes, .05, .55) : A.choir();
    if (t === 'miracle') [0, 7, 12, 15].forEach((n, i) => A.tone(n + 12, i * .09, 1.4, .07));
    if (t === 'wrath') [0, -1, -6].forEach((n, i) => A.tone(n - 12, i * .15, 1.2, .12, 'triangle'));
    if (t === 'find') [0, 2, 7, 14, 19].forEach((n, i) => A.tone(n + 12, i * .22, 2.4, .08));
    if (t === 'schism' || t === 'war') [-12, -9].forEach((n, i) => A.tone(n, i * .2, 1, .13, 'sawtooth'));
    if (t === 'age') [0, 7, 12].forEach((n, i) => A.tone(n, i * .15, 1.6, .1, 'triangle'));
  },
  impact() { A.noise(1.2, 5200, .6, 'highpass'); A.noise(.9, 260, .9, 'lowpass', 50); [31, 34, 38, 43].forEach((n, i) => A.tone(n, .02 + i * .03, 2.6, .09)); }
};
}
