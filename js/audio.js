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
  event(t) {
    if (t === 'prayer') A.choir();
    if (t === 'miracle') [0, 7, 12, 15].forEach((n, i) => A.tone(n + 12, i * .09, 1.4, .07));
    if (t === 'wrath') [0, -1, -6].forEach((n, i) => A.tone(n - 12, i * .15, 1.2, .12, 'triangle'));
    if (t === 'find') [0, 2, 7, 14, 19].forEach((n, i) => A.tone(n + 12, i * .22, 2.4, .08));
    if (t === 'schism' || t === 'war') [-12, -9].forEach((n, i) => A.tone(n, i * .2, 1, .13, 'sawtooth'));
    if (t === 'age') [0, 7, 12].forEach((n, i) => A.tone(n, i * .15, 1.6, .1, 'triangle'));
  },
  impact() { A.noise(1.2, 5200, .6, 'highpass'); A.noise(.9, 260, .9, 'lowpass', 50); [31, 34, 38, 43].forEach((n, i) => A.tone(n, .02 + i * .03, 2.6, .09)); }
};
}
