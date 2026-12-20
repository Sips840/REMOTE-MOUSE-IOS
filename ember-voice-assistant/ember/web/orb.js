/* Ember's HUD globe: a rotating dotted planet with glowing arcs from a hub.
   It reacts to state:
     idle       slow spin, calm arcs
     listening  pulses flow inward to the hub, rings follow your mic level
     thinking   faster spin, more arcs in flight
     tool       arcs light up amber (Ember is acting on your PC)
     speaking   waves ripple out from the hub
     error      red tint
   Public API (unchanged from the old orb): new EmberOrb(canvas), setState(name), setLevel(0..1). */
(function () {
  "use strict";

  const STATES = {
    idle:      { spin: 0.05, flow: 0.18, active: 0.45, hue: 190, head: 190, glow: 0.8 },
    listening: { spin: 0.04, flow: 0.32, active: 0.6,  hue: 188, head: 175, glow: 1.0 },
    thinking:  { spin: 0.16, flow: 0.55, active: 0.95, hue: 196, head: 186, glow: 1.0 },
    tool:      { spin: 0.1,  flow: 0.5,  active: 0.9,  hue: 196, head: 40,  glow: 1.05 },
    speaking:  { spin: 0.06, flow: 0.3,  active: 0.7,  hue: 190, head: 185, glow: 1.05 },
    error:     { spin: 0.03, flow: 0.12, active: 0.35, hue: 355, head: 355, glow: 0.8 },
  };
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;

  function toXYZ(lat, lon) {
    return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
  }

  // Deterministic "continents": smooth noise from a few waves.
  function land(lat, lon) {
    const v = Math.sin(3 * lon + 1.3) * Math.cos(2 * lat)
      + 0.6 * Math.sin(5 * lon - 2 * lat + 0.7)
      + 0.45 * Math.cos(7 * lon + 3 * lat + 2.1)
      + 0.3 * Math.sin(11 * lat + lon);
    return v > 0.32 && Math.abs(lat) < 1.32;
  }

  function slerp(a, b, t) {
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const om = Math.acos(dot);
    if (om < 1e-4) return a.slice();
    const s = Math.sin(om);
    const k1 = Math.sin((1 - t) * om) / s, k2 = Math.sin(t * om) / s;
    return [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2];
  }

  function seeded(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }

  function Orb(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = "idle";
    this.cur = Object.assign({}, STATES.idle);
    this.level = 0;
    this.spin = 0.6;
    this.t0 = performance.now();
    this.last = this.t0;

    // land dots on a dense Fibonacci sphere
    this.dots = [];
    const n = 4200, phi = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2;
      const lat = Math.asin(y);
      const lon = (phi * i) % TAU;
      if (land(lat, lon)) this.dots.push(toXYZ(lat, lon));
    }

    // arcs from a hub to destinations, each lifted above the surface
    const rnd = seeded(7);
    this.hub = toXYZ(0.42, 1.95);
    this.arcs = [];
    for (let i = 0; i < 42; i++) {
      const dest = toXYZ((rnd() - 0.5) * 2.4, rnd() * TAU);
      const dot = this.hub[0] * dest[0] + this.hub[1] * dest[1] + this.hub[2] * dest[2];
      const dist = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (dist < 0.25) continue;
      const pts = [];
      const steps = 40;
      const lift = 0.08 + dist * 0.16;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p = slerp(this.hub, dest, t);
        const h = 1 + lift * Math.sin(Math.PI * t);
        pts.push([p[0] * h, p[1] * h, p[2] * h]);
      }
      this.arcs.push({ pts, dest, phase: rnd(), speed: 0.6 + rnd() * 0.8, rank: rnd() });
    }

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

  Orb.prototype.setState = function (state) { if (STATES[state]) this.state = state; };
  Orb.prototype.setLevel = function (v) { this.level = Math.max(0, Math.min(1, v || 0)); };

  Orb.prototype.frame = function (now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const target = STATES[this.state];
    for (const k in target) this.cur[k] += (target[k] - this.cur[k]) * Math.min(1, dt * 3);
    const c = this.cur, t = (now - this.t0) / 1000;
    if (!reduceMotion) this.spin += c.spin * dt;

    const ctx = this.ctx, w = this.w, h = this.h;
    const cx = w / 2, cy = h / 2;
    const R = Math.min(w * 0.42, h * 0.4);
    const yaw = this.spin, tilt = -0.32;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const project = (p) => {
      const x1 = p[0] * cyw + p[2] * syw;
      const z1 = -p[0] * syw + p[2] * cyw;
      const y2 = p[1] * ct - z1 * st;
      const z2 = p[1] * st + z1 * ct;
      return [cx + x1 * R, cy - y2 * R, z2];
    };
    ctx.clearRect(0, 0, w, h);

    // halo behind the planet
    const halo = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.55);
    halo.addColorStop(0, `hsla(${c.hue + 20}, 100%, 55%, ${0.28 * c.glow})`);
    halo.addColorStop(0.4, `hsla(${c.hue + 25}, 100%, 45%, ${0.08 * c.glow})`);
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // planet body
    const body = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    body.addColorStop(0, `hsla(${c.hue + 28}, 75%, 30%, 1)`);
    body.addColorStop(0.55, `hsla(${c.hue + 32}, 80%, 14%, 1)`);
    body.addColorStop(1, `hsla(${c.hue + 35}, 85%, 6%, 1)`);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fill();

    // land dots (front side only)
    for (const d of this.dots) {
      const p = project(d);
      if (p[2] <= 0) continue;
      const a = 0.12 + 0.6 * p[2];
      ctx.fillStyle = `hsla(${c.hue + 10}, 90%, ${55 + p[2] * 20}%, ${a * c.glow})`;
      ctx.fillRect(p[0] - 0.8, p[1] - 0.8, 1.6, 1.6);
    }

    // atmosphere rim
    ctx.save();
    ctx.shadowColor = `hsla(${c.hue}, 100%, 60%, 0.9)`;
    ctx.shadowBlur = 24;
    ctx.strokeStyle = `hsla(${c.hue}, 100%, 70%, ${0.55 * c.glow})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // arcs
    const inbound = this.state === "listening";
    const activeCount = Math.round(this.arcs.length * c.active);
    ctx.lineCap = "round";
    for (const arc of this.arcs) {
      const on = arc.rank * this.arcs.length < activeCount;
      const pts = arc.pts.map(project);
      // base trail
      ctx.lineWidth = 1;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const hidden = (a[2] < 0 && Math.hypot(a[0] - cx, a[1] - cy) < R);
        const alpha = hidden ? 0.03 : (on ? 0.22 : 0.08);
        ctx.strokeStyle = `hsla(${c.hue + (i / pts.length) * 25}, 100%, 62%, ${alpha * c.glow})`;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      if (!on) continue;
      // travelling pulse
      let head = ((t * c.flow * arc.speed + arc.phase) % 1.25);
      if (inbound) head = 1.25 - head;
      const tail = 0.16;
      ctx.lineWidth = 2;
      for (let i = 1; i < pts.length; i++) {
        const f = i / (pts.length - 1);
        const k = inbound ? (f - head) : (head - f);
        if (k < 0 || k > tail) continue;
        const a = pts[i - 1], b = pts[i];
        if (a[2] < 0 && Math.hypot(a[0] - cx, a[1] - cy) < R) continue;
        const strength = 1 - k / tail;
        ctx.strokeStyle = `hsla(${c.head}, 100%, ${65 + strength * 20}%, ${strength * 0.95})`;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      // landing spark
      const end = pts[pts.length - 1];
      if (end[2] > 0) {
        ctx.fillStyle = `hsla(${c.head}, 100%, 70%, 0.7)`;
        ctx.beginPath();
        ctx.arc(end[0], end[1], 1.6, 0, TAU);
        ctx.fill();
      }
    }

    // hub and its rings
    const hub = project(this.hub);
    if (hub[2] > -0.2) {
      const lvl = this.level;
      const g = ctx.createRadialGradient(hub[0], hub[1], 0, hub[0], hub[1], 18 + lvl * 26);
      g.addColorStop(0, `hsla(${c.head}, 100%, 85%, 0.95)`);
      g.addColorStop(1, `hsla(${c.head}, 100%, 60%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(hub[0], hub[1], 18 + lvl * 26, 0, TAU);
      ctx.fill();
      const rings = this.state === "speaking" ? 3 : (this.state === "listening" ? 2 : 1);
      for (let r = 0; r < rings; r++) {
        const p = ((t * (this.state === "speaking" ? 0.9 : 0.5)) + r / rings) % 1;
        ctx.strokeStyle = `hsla(${c.head}, 100%, 70%, ${(1 - p) * 0.6})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(hub[0], hub[1], 6 + p * (R * 0.35 + lvl * 30), (6 + p * (R * 0.35 + lvl * 30)) * 0.55, 0, 0, TAU);
        ctx.stroke();
      }
    }

    // outer orbit ticks (HUD frame)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.05);
    ctx.strokeStyle = `hsla(${c.hue}, 100%, 70%, 0.18)`;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.16, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = `hsla(${c.hue}, 100%, 70%, 0.45)`;
    ctx.lineWidth = 2;
    for (let q = 0; q < 4; q++) {
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.22, q * Math.PI / 2, q * Math.PI / 2 + 0.35);
      ctx.stroke();
    }
    ctx.restore();

    requestAnimationFrame(this.frame);
  };

  window.EmberOrb = Orb;
})();
