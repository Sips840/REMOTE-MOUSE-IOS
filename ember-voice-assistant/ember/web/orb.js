/* Ember's neural orb: a rotating point-cloud sphere that reacts to state.
   States: idle, listening, thinking, tool, speaking, error. */
(function () {
  "use strict";

  const STATES = {
    idle:      { speed: 0.12, glow: 0.55, hue: 12, pulse: 0.02, rings: 0, waves: 0 },
    listening: { speed: 0.22, glow: 0.9,  hue: 18, pulse: 0.07, rings: 0, waves: 0 },
    thinking:  { speed: 0.6,  glow: 0.85, hue: 24, pulse: 0.03, rings: 0, waves: 0 },
    tool:      { speed: 0.35, glow: 0.95, hue: 28, pulse: 0.03, rings: 1, waves: 0 },
    speaking:  { speed: 0.25, glow: 1.0,  hue: 16, pulse: 0.05, rings: 0, waves: 1 },
    error:     { speed: 0.08, glow: 0.5,  hue: 0,  pulse: 0.01, rings: 0, waves: 0 },
  };
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function fibonacciSphere(n) {
    const pts = [];
    const phi = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const t = phi * i;
      pts.push([Math.cos(t) * r, y, Math.sin(t) * r]);
    }
    return pts;
  }

  function Orb(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.points = fibonacciSphere(170);
    this.edges = [];
    for (let i = 0; i < this.points.length; i++) {
      for (let j = i + 1; j < this.points.length; j++) {
        const a = this.points[i], b = this.points[j];
        const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
        if (d < 0.075) this.edges.push([i, j]);
      }
    }
    this.state = "idle";
    this.cur = Object.assign({}, STATES.idle);
    this.level = 0;
    this.angle = 0;
    this.t0 = performance.now();
    this.resize = this.resize.bind(this);
    this.frame = this.frame.bind(this);
    window.addEventListener("resize", this.resize);
    if (window.ResizeObserver) new ResizeObserver(this.resize).observe(canvas);
    this.resize();
    requestAnimationFrame(this.frame);
  }

  Orb.prototype.resize = function () {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(rect.width, 40);
    this.h = Math.max(rect.height, 40);
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  Orb.prototype.setState = function (state) {
    if (STATES[state]) this.state = state;
  };

  /* 0..1 microphone level when available */
  Orb.prototype.setLevel = function (v) {
    this.level = Math.max(0, Math.min(1, v || 0));
  };

  Orb.prototype.frame = function (now) {
    const target = STATES[this.state];
    for (const k in target) this.cur[k] += (target[k] - this.cur[k]) * 0.06;
    const t = (now - this.t0) / 1000;
    const c = this.cur;
    const ctx = this.ctx, w = this.w, h = this.h;
    const cx = w / 2, cy = h / 2;
    const simulated = this.state === "listening" ? 0.25 + 0.25 * Math.sin(t * 7) * Math.sin(t * 2.3) : 0;
    const lvl = Math.max(this.level, simulated);
    const breathe = 1 + Math.sin(t * 2.2) * c.pulse + lvl * 0.08;
    const R = Math.min(w, h) * 0.33 * breathe;
    if (!reduceMotion) this.angle += c.speed * 0.016;

    ctx.clearRect(0, 0, w, h);

    // outer glow
    const glow = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.6);
    glow.addColorStop(0, `hsla(${c.hue}, 100%, 55%, ${0.35 * c.glow})`);
    glow.addColorStop(0.5, `hsla(${c.hue}, 100%, 45%, ${0.12 * c.glow})`);
    glow.addColorStop(1, "hsla(0, 0%, 0%, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // core
    const core = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.1, cx, cy, R);
    core.addColorStop(0, `hsla(${c.hue + 20}, 100%, 70%, ${0.55 * c.glow})`);
    core.addColorStop(0.55, `hsla(${c.hue}, 95%, 42%, ${0.35 * c.glow})`);
    core.addColorStop(1, `hsla(${c.hue}, 90%, 20%, 0.05)`);
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();

    // rotate + project points
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const tilt = 0.35, ct = Math.cos(tilt), st = Math.sin(tilt);
    const proj = this.points.map((p) => {
      let x = p[0] * ca - p[2] * sa;
      let z = p[0] * sa + p[2] * ca;
      let y = p[1] * ct - z * st;
      z = p[1] * st + z * ct;
      const s = 1 / (1.9 - z * 0.6);
      return [cx + x * R * s * 1.15, cy + y * R * s * 1.15, z];
    });

    // synapse edges
    ctx.lineWidth = 0.8;
    for (const [i, j] of this.edges) {
      const a = proj[i], b = proj[j];
      const depth = (a[2] + b[2]) / 2;
      let alpha = (0.12 + 0.35 * (depth + 1) / 2) * c.glow;
      if (c.waves > 0.05) {
        const wave = Math.sin(t * 6 - (a[1] - cy) / R * 4);
        alpha += Math.max(0, wave) * 0.35 * c.waves;
      }
      ctx.strokeStyle = `hsla(${c.hue + 12}, 100%, 62%, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    // nodes
    for (const p of proj) {
      const a = (0.35 + 0.65 * (p[2] + 1) / 2) * c.glow;
      ctx.fillStyle = `hsla(${c.hue + 25}, 100%, 72%, ${a})`;
      ctx.beginPath();
      ctx.arc(p[0], p[1], 1.1 + (p[2] + 1) * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // tool mode: two counter-rotating rings
    if (c.rings > 0.05) {
      ctx.lineWidth = 1.4;
      for (let k = 0; k < 2; k++) {
        const dir = k === 0 ? 1 : -1;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(dir * t * 1.2 + k * 0.9);
        ctx.strokeStyle = `hsla(${c.hue + 30}, 100%, 65%, ${0.7 * c.rings})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, R * 1.32, R * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // listening: outer level ring
    if (this.state === "listening") {
      ctx.strokeStyle = `hsla(${c.hue + 20}, 100%, 65%, ${0.25 + lvl * 0.6})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.22 + lvl * 0.25), 0, Math.PI * 2);
      ctx.stroke();
    }
    requestAnimationFrame(this.frame);
  };

  window.EmberOrb = Orb;
})();
