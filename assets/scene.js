/* Root 7 — the root scene, v2.
   Three giant trees of light (water, energy, health) on one ground plane,
   their root systems joined underground by a living network. Plain WebGL,
   no libraries, nothing loaded from elsewhere.

   The page is the shot list. Each section carries a camera keyframe:
     data-scene="cam:2,.4,8; look:0,3,0; fov:50; roll:-3; dof:1; warm:1;
                 canopy:1; roots:.3; links:0; strata:0; ground:.8;
                 shift:.25; alpha:1; dust:1; seed:0,.2,0; seedA:1"
   and the scene eases between keyframes as the visitor scrolls.

   It never sits still: pulses of light climb from root tips to canopy, the
   crowns sway, the camera drifts, dust floats, and the pointer shifts the view.

   Respects prefers-reduced-motion (one still frame), pauses when the tab is
   hidden, lowers resolution if frames run slow, steps aside without WebGL. */
(function () {
  'use strict';
  var canvas = document.getElementById('scene');
  if (!canvas) return;
  var gl = canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  if (!gl) { document.documentElement.classList.add('no-webgl'); return; }

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var small = window.matchMedia('(max-width: 760px)').matches;
  // test screenshots: ?shot=N shows section N; add &frame=M to pin camera keyframe M when they differ
  var shotM = /[?&]frame=(\d+)/.exec(location.search) || /[?&]shot=(\d+)/.exec(location.search), shot = !!shotM;
  var rootEl = document.documentElement;

  /* ---------------- Seeded random + vector helpers ---------------- */
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var R = rng(7);
  function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function add(a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function jitter(d, amt, bias) {
    return norm([d[0] + (R() - 0.5) * amt + bias[0], d[1] + (R() - 0.5) * amt + bias[1], d[2] + (R() - 0.5) * amt + bias[2]]);
  }
  function branchDir(d, spread) {
    var a = R() * Math.PI * 2;
    var u = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    var v = cross(d, u);
    var s = Math.sin(spread), c = Math.cos(spread);
    return norm([d[0] * c + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * s,
                 d[1] * c + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * s,
                 d[2] * c + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * s]);
  }

  /* ---------------- Three trees: canopy above, roots below ---------------- */
  // <canvas id="scene" data-trees="1"> gives one very large tree (the website). Without it: three trees (the film).
  var ONE = canvas.getAttribute('data-trees') === '1';
  var TREES = ONE ? [{ x: 0, z: 0 }] : [{ x: -8.5, z: -2.5 }, { x: 0, z: 0 }, { x: 8.5, z: -2.5 }];   // water, energy, health
  var DEPTH = small ? 6 : (ONE ? 8 : 7);
  var segs = [], tips = [[], [], []];
  function grow(p, dir, len, rad, depth, maxDepth, kind, dist, opt, tree) {
    var steps = 4, cur = p, d = dir, r = rad, dd = dist;
    for (var s = 0; s < steps; s++) {
      d = jitter(d, opt.wiggle, opt.bias);
      var next = add(cur, d, len / steps);
      if (kind === 1 && next[1] > -0.04) next[1] = -0.04;
      var r1 = rad * (1 - 0.32 * (s + 1) / steps);
      segs.push({ a: cur, b: next, r0: r, r1: r1, d0: dd, d1: dd + len / steps, kind: kind, tree: tree });
      cur = next; r = r1; dd += len / steps;
    }
    if (depth >= maxDepth) { if (kind === 1) tips[tree].push(cur); return; }
    var kids = depth < 1 ? 2 : (R() < opt.three ? 3 : 2);
    for (var k = 0; k < kids; k++) {
      grow(cur, branchDir(d, opt.spread * (0.7 + R() * 0.6)), len * (opt.decay + R() * 0.1), r * 0.72, depth + 1, maxDepth, kind, dd, opt, tree);
    }
  }
  /* One realistic tree (the website): a tapering trunk, limbs that keep a leader and throw
     side branches, twigs that end in leaf clusters, and roots that go deeper than the crown is tall. */
  var leaves = [];
  function limb(p, dir, len, rad, kind, dist, gen, o) {
    var steps = Math.max(2, Math.round(len / o.step)), cur = p, d = dir, r = rad, dd = dist, st = len / steps;
    for (var i = 0; i < steps; i++) {
      d = jitter(d, o.wiggle, o.bias);
      var next = add(cur, d, st);
      if (kind === 1 && next[1] > -0.06) { next[1] = -0.06; d = norm([d[0], -0.15, d[2]]); }
      var r1 = rad * (1 - 0.2 * (i + 1) / steps);
      segs.push({ a: cur, b: next, r0: r, r1: r1, d0: dd, d1: dd + st, kind: kind, tree: 0, tint: o.tint });
      if (kind === 0 && r1 < 0.075 && R() < 0.55) leaves.push({ p: next, d: dd + st });
      cur = next; r = r1; dd += st;
    }
    if (kind === 0 && r < 0.2) leaves.push({ p: cur, d: dd });
    if (r < o.minR || gen >= o.maxGen) { if (kind === 1) tips[0].push(cur); return; }
    limb(cur, branchDir(d, 0.14 + R() * 0.22), len * (o.lead + R() * 0.06), r * 0.82, kind, dd, gen + 1, o);   // the leader carries on
    var n = gen < 1 ? o.first : (R() < o.two ? 2 : 1);
    for (var k = 0; k < n; k++)                                                                                  // side branches
      limb(cur, branchDir(d, o.angle + R() * 0.4), len * (o.side + R() * 0.12), r * (0.5 + R() * 0.16), kind, dd, gen + 1, o);
  }
  if (ONE) {
    var S = 1.65, G = small ? 7 : 9;
    limb([0, 0, 0], norm([0.03, 1, 0.02]), 1.9 * S, 0.34 * S, 0, 0, 0,
         { step: 0.3, wiggle: 0.17, bias: [0, 0.03, 0], minR: 0.016, maxGen: G, lead: 0.72, side: 0.74, angle: 0.8, two: 0.85, first: 4, tint: 2 });
    limb([0, -0.06, 0], [0, -1, 0], 1.5 * S, 0.24 * S, 1, 0, 0,                                                   // the taproot
         { step: 0.32, wiggle: 0.16, bias: [0, -0.07, 0], minR: 0.014, maxGen: G, lead: 0.8, side: 0.62, angle: 0.75, two: 0.6, first: 2, tint: 2 });
    for (var lr = 0; lr < 9; lr++) {                                                                              // structural roots that spread, then dive
      var la = lr / 9 * Math.PI * 2 + R() * 0.4;
      limb([Math.cos(la) * 0.3, -0.06, Math.sin(la) * 0.3], norm([Math.cos(la), -0.16, Math.sin(la)]), 1.8 * S, (0.13 + R() * 0.05) * S, 1, 0.2, 1,
           { step: 0.32, wiggle: 0.2, bias: [0, -0.03, 0], minR: 0.014, maxGen: G - 1, lead: 0.82, side: 0.62, angle: 0.7, two: 0.6, first: 2, tint: lr % 3 });
    }
  }
  (ONE ? [] : TREES).forEach(function (t, i) {
    var s = ONE ? 1.65 : (i === 1 ? 1.15 : 0.95);   // the middle tree is the hero
    // One tree: a short, heavy trunk, a broad spreading crown and wide roots, so it fills a frame.
    var C = ONE ? { len: 1.45, rad: 0.36, wiggle: 0.46, up: 0.02, spread: 0.86, decay: 0.79, three: 0.38 }
                : { len: 2.0, rad: 0.26, wiggle: 0.4, up: 0.1, spread: 0.66, decay: 0.73, three: 0.2 };
    var Rt = ONE ? { len: 1.2, spread: 0.72, lat: 1.7, dip: -0.2, n: 8 } : { len: 1.4, spread: 0.6, lat: 1.35, dip: -0.32, n: 6 };
    grow([t.x, 0, t.z], [0, 1, 0], C.len * s, C.rad * s, 0, DEPTH, 0, 0,
         { wiggle: C.wiggle, bias: [0, C.up, 0], spread: C.spread, decay: C.decay, three: C.three }, i);
    grow([t.x, -0.04, t.z], [0, -1, 0], Rt.len * s, 0.2 * s, 0, DEPTH - 1, 1, 0,
         { wiggle: 0.5, bias: [0, -0.1, 0], spread: Rt.spread, decay: 0.74, three: 0.3 }, i);
    for (var k = 0; k < Rt.n; k++) {
      var a = (k / Rt.n) * Math.PI * 2 + R() * 0.5;
      grow([t.x, -0.08, t.z], norm([Math.cos(a), Rt.dip, Math.sin(a)]), Rt.lat * s, 0.12 * s, 1, DEPTH - 1, 1, 0.15,
           { wiggle: 0.55, bias: [0, -0.07, 0], spread: 0.6, decay: 0.75, three: 0.25 }, i);
    }
  });
  var maxD = {};
  segs.forEach(function (s) { var k = s.tree + '_' + s.kind; maxD[k] = Math.max(maxD[k] || 0, s.d1); });

  /* ---------------- Particles ---------------- */
  var PER_TREE = small ? 10000 : 34000, DUST = small ? 320 : 900, LINKS = small ? 8 : 16, LINK_PTS = small ? 160 : 300, SPARKS = 60;
  if (ONE) { PER_TREE = 0; DUST = small ? 200 : 460; LINKS = 0; }
  var TINT = ONE ? 2 : -1;   // one tree: the brand's mint; three trees: one colour each
  var pos = [], meta = [], shade = [];   // shade: 0..1 = wood lit from one side; 2..3 = a leaf
  if (ONE) {
    var LIGHT = norm([-0.55, 0.3, 0.78]);
    var WOOD = small ? 30000 : 60000, LEAF = small ? 70000 : 125000, wsum = 0;
    segs.forEach(function (s) { s.len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]); s.w = s.len * (0.03 + (s.r0 + s.r1)); wsum += s.w; });
    segs.forEach(function (s) {
      var n = s.w / wsum * WOOD; n = Math.floor(n) + (R() < n % 1 ? 1 : 0);
      if (!n) return;
      var ax = norm([s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]]);
      var u = norm(cross(ax, Math.abs(ax[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(ax, u), md = maxD['0_' + s.kind];
      for (var j = 0; j < n; j++) {
        var t = R(), th = R() * 6.283, c = Math.cos(th), sn = Math.sin(th), rr = (s.r0 + (s.r1 - s.r0) * t) * (0.82 + R() * 0.22);
        var nx = u[0] * c + v[0] * sn, ny = u[1] * c + v[1] * sn, nz = u[2] * c + v[2] * sn;
        pos.push(s.a[0] + (s.b[0] - s.a[0]) * t + nx * rr, s.a[1] + (s.b[1] - s.a[1]) * t + ny * rr, s.a[2] + (s.b[2] - s.a[2]) * t + nz * rr);
        meta.push((s.d0 + (s.d1 - s.d0) * t) / md, s.kind, R(), s.tint);
        shade.push(0.5 + 0.5 * (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]));
      }
    });
    var per = Math.max(4, Math.round(LEAF / Math.max(1, leaves.length))), LR = 0.62;
    leaves.forEach(function (lf) {
      for (var j = 0; j < per; j++) {
        var gx = (R() + R() + R() - 1.5) / 1.5, gy = (R() + R() + R() - 1.5) / 1.5, gz = (R() + R() + R() - 1.5) / 1.5, gl2 = Math.hypot(gx, gy, gz) || 1;
        pos.push(lf.p[0] + gx * LR, lf.p[1] + gy * LR * 0.7 + 0.1, lf.p[2] + gz * LR);
        meta.push(Math.min(1, lf.d / maxD['0_0']), 0, R(), 2);
        shade.push(2 + 0.5 + 0.5 * (gx * LIGHT[0] + gy * LIGHT[1] + gz * LIGHT[2]) / gl2);
      }
    });
  }
  var weight = [0, 0, 0];
  if (!ONE) segs.forEach(function (s) { s.len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]); s.w = s.len * (0.5 + s.r0 * 14); weight[s.tree] += s.w; });
  segs.forEach(function (s) {
    if (ONE) return;
    var n = Math.max(1, Math.round(PER_TREE * s.w / weight[s.tree]));
    var md = maxD[s.tree + '_' + s.kind];
    for (var j = 0; j < n; j++) {
      var t = R();
      var r = (s.r0 + (s.r1 - s.r0) * t) * (R() < 0.12 ? 2.6 : 0.9);
      pos.push(s.a[0] + (s.b[0] - s.a[0]) * t + (R() * 2 - 1) * r,
               s.a[1] + (s.b[1] - s.a[1]) * t + (R() * 2 - 1) * r,
               s.a[2] + (s.b[2] - s.a[2]) * t + (R() * 2 - 1) * r);
      meta.push((s.d0 + (s.d1 - s.d0) * t) / md, s.kind, R(), TINT < 0 ? s.tree : TINT);
    }
  });
  // The network: threads between neighbouring root systems, like the fungal web that joins a forest.
  for (var L = 0; L < LINKS; L++) {
    var i0 = L % 2, i1 = i0 + 1;
    var A = tips[i0].filter(function (p) { return p[0] > TREES[i0].x + 0.6; });
    var B = tips[i1].filter(function (p) { return p[0] < TREES[i1].x - 0.6; });
    if (!A.length || !B.length) continue;
    var a0 = A[Math.floor(R() * A.length)], b0 = B[Math.floor(R() * B.length)];
    var c0 = [(a0[0] + b0[0]) / 2 + (R() - 0.5) * 2, Math.min(a0[1], b0[1]) - 0.5 - R() * 1.4, (a0[2] + b0[2]) / 2 + (R() - 0.5) * 3];
    var phase = R();
    for (var q = 0; q < LINK_PTS; q++) {
      var u = R(), w = 1 - u, j2 = 0.025;
      pos.push(w * w * a0[0] + 2 * w * u * c0[0] + u * u * b0[0] + (R() - 0.5) * j2,
               w * w * a0[1] + 2 * w * u * c0[1] + u * u * b0[1] + (R() - 0.5) * j2,
               w * w * a0[2] + 2 * w * u * c0[2] + u * u * b0[2] + (R() - 0.5) * j2);
      meta.push(u, 3, R(), phase);
    }
  }
  for (var d = 0; d < DUST; d++) {
    pos.push((R() - 0.5) * 44, R() * 17 - 7, (R() - 0.5) * 26 - 3);
    meta.push(0, 2, R(), 0);
  }
  for (var sp = 0; sp < SPARKS; sp++) { pos.push(0, 0, 0); meta.push(0, 4, sp === 0 ? 0.01 : 0.05 + R() * 0.95, 0); }
  var COUNT = pos.length / 3;
  while (shade.length < COUNT) shade.push(1);

  /* ---------------- Ground grid + strata below it ---------------- */
  var grid = [];
  function plane(y, ext, step) { for (var g = -ext; g <= ext; g += step) grid.push(g, y, -ext, g, y, ext, -ext, y, g, ext, y, g); }
  plane(0, 16, 1);
  plane(-1.7, 14, 2); plane(-3.4, 14, 2); plane(-5.1, 14, 2);
  var GRIDN = grid.length / 3;

  /* ---------------- Shaders ---------------- */
  var VS_P = [
    'attribute vec3 aPos; attribute vec4 aMeta; attribute float aShade;',
    'uniform mat4 uProj, uView; uniform vec3 uSeed;',
    'uniform float uMono,uHue,uGain,uPulse,uBoost,uTime,uCanopy,uRoots,uLinks,uPR,uFocus,uAlpha,uDust,uShift,uH,uDof,uWarm,uZoom,uSeedA;',
    'varying float vA; varying float vSoft; varying vec3 vCol;',
    'vec3 tint(float t){ return t<0.5 ? vec3(0.48,0.76,1.0) : (t<1.5 ? vec3(1.0,0.76,0.42) : vec3(0.56,0.85,0.76)); }',
    'void main(){',
    '  float grow=aMeta.x, kind=aMeta.y, seed=aMeta.z, tree=aMeta.w; vec3 p=aPos; float a=0.0; float size=1.0; vSoft=0.0; float far=1.0;',
    '  vec3 base = mix(vec3(0.80,0.85,0.93), mix(vec3(1.0,0.88,0.72), vec3(0.74,0.93,0.88), uMono), uWarm);',
    '  if(kind<1.5){',
    '    float leaf = step(1.5, aShade); float sh = aShade - 2.0*leaf;',
    '    float rev = kind<0.5 ? uCanopy : uRoots;',
    '    float front = rev*1.04 - grow;',
    '    a = smoothstep(0.0, 0.025, front);',
    '    float tip = smoothstep(0.06,0.0,abs(front-0.02))*step(0.0,front)*step(rev,0.985);',
    '    float dir = kind<0.5 ? -1.0 : 1.0;',                       // light climbs: root tips -> trunk -> crown
    '    float ph = fract(grow*1.4 + dir*uTime*0.085 + tree*0.37);',
    '    float pulse = smoothstep(0.0,0.035,ph)*smoothstep(0.13,0.035,ph);',
    '    if(kind<0.5){ float h=max(0.0,p.y); p.x += sin(uTime*0.55+p.y*0.6+tree*2.0)*0.014*h; p.z += cos(uTime*0.41+p.x*0.5)*0.009*h; }',
    '    p += 0.006*vec3(sin(uTime*1.3+seed*40.0), cos(uTime*1.1+seed*30.0), sin(uTime*0.9+seed*20.0));',
    '    vCol = mix(base, mix(tint(2.0), tint(tree), uHue), clamp(kind*(0.3 + 0.6*uHue) + tip*0.7 + pulse*0.8*uPulse, 0.0, 1.0));',
    '    a *= (0.3 + 0.45*fract(seed*7.13)) * (1.0 + pulse*2.0*uPulse) * (0.25 + 0.75*sh) * uGain * (1.0 + kind*uHue*1.6); a += tip*0.8*uPulse;',
    '    size = 1.2 + fract(seed*5.0)*1.8 + tip*1.8 + pulse*1.3*uPulse;',
    '    if(uPulse>0.9 && fract(seed*91.7)<0.04){ size*=8.0; a*=0.07; vSoft=1.0; }',   // soft halo sprites: a cheap bloom
    '    if(leaf>0.5){ float lv = fract(seed*3.31); vec3 green = mix(vec3(0.30,0.62,0.57), vec3(0.62,0.92,0.83), lv); vCol = mix(green, vec3(0.88,0.99,0.95), step(0.94, fract(seed*13.7))*0.85); vCol = mix(vCol, base, 0.12 + 0.25*uWarm);',
    '      a = smoothstep(0.0,0.06,uCanopy*1.04-grow)*(0.2+0.3*fract(seed*7.13))*(0.3+0.9*sh); size = 2.0 + 3.2*fract(seed*5.0); vSoft = 0.0;',
    '      p.x += sin(uTime*0.9+seed*50.0)*0.03; p.y += cos(uTime*0.7+seed*31.0)*0.02; }',
    '  } else if(kind<2.5){',
    '    p.y = mod(p.y + uTime*(0.03+0.06*fract(seed*3.1)) + 7.0, 17.0) - 7.0;',
    '    p.x += sin(uTime*0.07 + seed*30.0)*0.6; p.z += cos(uTime*0.05 + seed*17.0)*0.4;',
    '    vCol = mix(vec3(0.72,0.78,0.88), mix(vec3(1.0,0.85,0.66), vec3(0.62,0.88,0.81), uMono), uWarm); a = uDust*(0.16+0.3*fract(seed*3.7));',
    '    size = 2.0 + fract(seed*13.0)*6.5; vSoft = 1.0; far=2.6;',
    '  } else if(kind<3.5){',
    '    float ph = fract(grow - uTime*0.16 + tree*7.0);',
    '    float pulse = smoothstep(0.0,0.03,ph)*smoothstep(0.1,0.03,ph);',
    '    p.y += sin(uTime*0.5 + grow*6.0 + tree*9.0)*0.03;',
    '    vCol = mix(base, vec3(0.62,0.92,0.82), 0.45 + pulse*0.55);',
    '    a = uLinks*smoothstep(0.0,0.1,uLinks*1.1-grow*0.5)*(0.10 + pulse*1.1 + 0.1*fract(seed*5.0));',
    '    size = 1.1 + pulse*2.4 + fract(seed*3.0);',
    '  } else {',
    '    vCol = mix(vec3(1.0,0.92,0.72), vec3(0.72,0.95,0.88), uMono);',
    '    if(seed<0.03){ p=uSeed; size=30.0+6.0*sin(uTime*2.1); a=0.5; vSoft=1.0; }',
    '    else { float ang=seed*6.283+uTime*(0.5+seed); float r=0.05+0.16*fract(seed*3.0);',
    '      p = uSeed + vec3(cos(ang)*r, sin(uTime*1.3+seed*9.0)*r*0.7, sin(ang)*r); size=1.6+2.4*fract(seed*7.0); a=0.85; }',
    '    a *= uSeedA;',
    '  }',
    '  vec4 mv = uView*vec4(p,1.0); vec4 clip = uProj*mv; clip.x += uShift*clip.w; gl_Position = clip;',
    '  float depth = max(0.1, -mv.z); float blur = abs(depth-uFocus)*0.22*uDof;',
    '  gl_PointSize = clamp(size*(kind<1.5?uBoost:1.0)*(1.0+blur*far)*uPR*uH*uZoom*(0.0085/depth), kind<1.5?0.5*uBoost:0.5, 110.0);',
    '  vA = a*uAlpha/(1.0+blur*(far>1.5?2.0:1.5));',
    '}'
  ].join('\n');
  var FS_P = [
    'precision mediump float; varying float vA; varying float vSoft; varying vec3 vCol;',
    'void main(){ float d=length(gl_PointCoord-0.5); float m = vSoft>0.5 ? smoothstep(0.5,0.05,d)*0.9 : smoothstep(0.5,0.0,d);',
    '  float o = vA*m; gl_FragColor = vec4(vCol*o, o); }'
  ].join('\n');
  var VS_L = [
    'attribute vec3 aPos; uniform mat4 uProj, uView; uniform float uShift; varying vec3 vW;',
    'void main(){ vW=aPos; vec4 c=uProj*uView*vec4(aPos,1.0); c.x += uShift*c.w; gl_Position=c; }'
  ].join('\n');
  var FS_L = [
    'precision mediump float; varying vec3 vW; uniform float uGround, uStrata, uWarm, uMono;',
    'void main(){ float f = smoothstep(15.0, 2.0, length(vW.xz)); float layer = step(vW.y, -0.5);',
    '  float o = f * mix(0.3*uGround, 0.16*uStrata, layer);',
    '  vec3 c = mix(vec3(0.62,0.70,0.80), mix(vec3(0.95,0.78,0.6), vec3(0.56,0.85,0.76), uMono), uWarm*(1.0-layer)); gl_FragColor = vec4(c*o, o); }'
  ].join('\n');

  function compile(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  var P, Lp;
  try { P = program(VS_P, FS_P); Lp = program(VS_L, FS_L); }
  catch (e) { if (window.console) console.error(e); rootEl.classList.add('no-webgl'); return; }

  function buffer(data) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return b; }
  var bPos = buffer(pos), bMeta = buffer(meta), bShade = buffer(shade), bGrid = buffer(grid);
  var UP = {}, UL = {};
  ['uProj', 'uView', 'uSeed', 'uTime', 'uCanopy', 'uRoots', 'uLinks', 'uPR', 'uFocus', 'uAlpha', 'uDust', 'uShift', 'uH', 'uDof', 'uWarm', 'uZoom', 'uSeedA', 'uBoost', 'uPulse', 'uGain', 'uHue', 'uMono'].forEach(function (n) { UP[n] = gl.getUniformLocation(P, n); });
  ['uProj', 'uView', 'uShift', 'uGround', 'uStrata', 'uWarm', 'uMono'].forEach(function (n) { UL[n] = gl.getUniformLocation(Lp, n); });
  var aPosP = gl.getAttribLocation(P, 'aPos'), aMetaP = gl.getAttribLocation(P, 'aMeta'), aShadeP = gl.getAttribLocation(P, 'aShade'), aPosL = gl.getAttribLocation(Lp, 'aPos');

  /* ---------------- Camera ---------------- */
  function perspective(fov, asp, n, f) {
    var t = 1 / Math.tan(fov / 2), nf = 1 / (n - f);
    return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0];
  }
  function basis(e, c, roll) {
    var z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]);
    var x = norm(cross(Math.abs(z[1]) > 0.985 ? [0, 0, -1] : [0, 1, 0], z));
    var y = cross(z, x);
    var cr = Math.cos(roll), sr = Math.sin(roll);
    return { x: [x[0] * cr + y[0] * sr, x[1] * cr + y[1] * sr, x[2] * cr + y[2] * sr],
             y: [y[0] * cr - x[0] * sr, y[1] * cr - x[1] * sr, y[2] * cr - x[2] * sr], z: z };
  }
  function viewMatrix(e, b) {
    var x = b.x, y = b.y, z = b.z;
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
            -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1];
  }

  /* ---------------- Keyframes from the page ---------------- */
  var DEFAULT = { cam: [0, 1, 9], look: [0, 2.2, 0], roll: 0, fov: 45, dof: 1, warm: 0, hue: 0, canopy: 1, roots: 1, links: 0, strata: 0,
                  ground: 0.6, shift: 0, alpha: 1, dust: 1, seed: [0, 0.2, 0], seedA: 0 };
  function parse(str) {
    var k = JSON.parse(JSON.stringify(DEFAULT));
    str.split(';').forEach(function (pair) {
      var kv = pair.split(':'); if (kv.length < 2) return;
      var key = kv[0].trim(), val = kv[1].split(',').map(Number);
      if (key in k) k[key] = val.length > 1 ? val : val[0];
    });
    if (small) {   // phones: centre the subject, step back far enough to fit a narrow screen, and stay visible behind the text
      var asp = window.innerWidth / Math.max(1, window.innerHeight), f = Math.min(2.4, Math.max(1.35, 0.95 / asp));
      k.shift = 0; k.alpha = Math.min(1, Math.max(0.42, k.alpha)); k.dof = Math.min(k.dof, 0.6);
      k.cam = [k.look[0] + (k.cam[0] - k.look[0]) * f, k.look[1] + (k.cam[1] - k.look[1]) * (1 + (f - 1) * 0.6), k.look[2] + (k.cam[2] - k.look[2]) * f];
    }
    return k;
  }
  var frames = Array.prototype.map.call(document.querySelectorAll('[data-scene]'), function (el) {
    return { el: el, k: parse(el.getAttribute('data-scene')) };
  });
  if (!frames.length) frames = [{ el: document.body, k: parse('') }];
  var anchors = [];
  function measure() {
    anchors = frames.map(function (f) {
      var r = f.el.getBoundingClientRect();
      return Math.max(0, r.top + window.scrollY - window.innerHeight * 0.35);
    });
    anchors[0] = 0;
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function mix(A, B, t) {
    var o = {};
    for (var key in A) o[key] = Array.isArray(A[key]) ? A[key].map(function (v, i) { return lerp(v, B[key][i], t); }) : lerp(A[key], B[key], t);
    return o;
  }
  function target() {
    var y = window.scrollY, i = 0;
    while (i < anchors.length - 1 && y >= anchors[i + 1]) i++;
    if (i >= frames.length - 1) return frames[frames.length - 1].k;
    var t = (y - anchors[i]) / Math.max(1, anchors[i + 1] - anchors[i]);
    t = t * t * (3 - 2 * t);
    return mix(frames[i].k, frames[i + 1].k, Math.min(1, Math.max(0, t)));
  }

  /* ---------------- Pointer: the view leans toward the cursor ---------------- */
  var mx = 0, my = 0, pmx = 0, pmy = 0;
  if (!reduce && window.matchMedia('(pointer: fine)').matches) {
    window.addEventListener('pointermove', function (e) {
      mx = e.clientX / window.innerWidth - 0.5; my = e.clientY / window.innerHeight - 0.5;
    }, { passive: true });
  }

  /* ---------------- Render ---------------- */
  var dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75);
  var W = 0, H = 0;
  function resize() {
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    measure();
  }
  var state = null, start = performance.now(), last = start, slow = 0, frameCount = 0, cssWarm = -1, cssDeep = -1;

  function draw(now) {
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    var still = reduce || shot;
    var time = still ? 20 : (now - start) / 1000;
    var tgt = shot ? frames[Math.min(+shotM[1], frames.length - 1)].k : reduce ? frames[0].k : target();
    if (!state) state = JSON.parse(JSON.stringify(tgt));
    else state = mix(state, tgt, still ? 1 : 1 - Math.exp(-dt * 2.6));
    var intro = still ? 1 : Math.min(1, time / 4.5); intro = 1 - Math.pow(1 - intro, 3);
    pmx += (mx - pmx) * Math.min(1, dt * 2.5); pmy += (my - pmy) * Math.min(1, dt * 2.5);

    // camera: keyframe + slow drift + pointer lean
    var roll = state.roll * Math.PI / 180 + (still ? 0 : Math.sin(time * 0.11) * 0.012);
    var b0 = basis(state.cam, state.look, 0);
    var dist = Math.hypot(state.cam[0] - state.look[0], state.cam[1] - state.look[1], state.cam[2] - state.look[2]);
    var sway = still ? 0 : 1;
    var ox = (Math.sin(time * 0.13) * 0.035 * sway - pmx * 0.07) * dist, oy = (Math.sin(time * 0.17 + 1.3) * 0.02 * sway + pmy * 0.04) * dist;
    var eye = [state.cam[0] + b0.x[0] * ox + b0.y[0] * oy, state.cam[1] + b0.x[1] * ox + b0.y[1] * oy, state.cam[2] + b0.x[2] * ox + b0.y[2] * oy];
    var b = basis(eye, state.look, roll);
    var fov = state.fov * Math.PI / 180;
    var proj = perspective(fov, W / Math.max(1, H), 0.1, 90);
    var view = viewMatrix(eye, b);

    // grade: tell the page how warm the light is and how deep we are
    var deep = Math.max(0, Math.min(1, -state.cam[1] / 3));
    if (Math.abs(state.warm - cssWarm) > 0.004) { cssWarm = state.warm; rootEl.style.setProperty('--warm', cssWarm.toFixed(3)); }
    if (Math.abs(deep - cssDeep) > 0.004) { cssDeep = deep; rootEl.style.setProperty('--deep', cssDeep.toFixed(3)); }

    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(Lp);
    gl.uniformMatrix4fv(UL.uProj, false, proj); gl.uniformMatrix4fv(UL.uView, false, view);
    gl.uniform1f(UL.uShift, state.shift); gl.uniform1f(UL.uGround, state.ground * state.alpha);
    gl.uniform1f(UL.uStrata, state.strata * state.alpha); gl.uniform1f(UL.uWarm, state.warm); gl.uniform1f(UL.uMono, ONE ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, bGrid); gl.enableVertexAttribArray(aPosL); gl.vertexAttribPointer(aPosL, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, GRIDN);
    gl.disableVertexAttribArray(aPosL);

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P);
    gl.uniformMatrix4fv(UP.uProj, false, proj); gl.uniformMatrix4fv(UP.uView, false, view);
    gl.uniform3fv(UP.uSeed, state.seed);
    gl.uniform1f(UP.uTime, time);
    gl.uniform1f(UP.uCanopy, state.canopy * intro);
    gl.uniform1f(UP.uRoots, state.roots * (0.25 + 0.75 * intro));
    gl.uniform1f(UP.uLinks, state.links);
    gl.uniform1f(UP.uPR, dpr); gl.uniform1f(UP.uH, H);
    gl.uniform1f(UP.uZoom, Math.tan(0.39) / Math.tan(fov / 2));
    gl.uniform1f(UP.uFocus, dist);
    gl.uniform1f(UP.uDof, state.dof);
    gl.uniform1f(UP.uBoost, ONE ? (small ? 2.6 : 1.8) : 1);
    gl.uniform1f(UP.uPulse, ONE ? 0.3 : 1);
    gl.uniform1f(UP.uGain, ONE ? (small ? 3.1 : 2.4) : 1);
    gl.uniform1f(UP.uHue, state.hue);
    gl.uniform1f(UP.uMono, ONE ? 1 : 0);
    gl.uniform1f(UP.uWarm, state.warm);
    gl.uniform1f(UP.uAlpha, state.alpha);
    gl.uniform1f(UP.uDust, state.dust);
    gl.uniform1f(UP.uShift, state.shift);
    gl.uniform1f(UP.uSeedA, state.seedA * intro);
    gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.enableVertexAttribArray(aPosP); gl.vertexAttribPointer(aPosP, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, bMeta); gl.enableVertexAttribArray(aMetaP); gl.vertexAttribPointer(aMetaP, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, bShade); gl.enableVertexAttribArray(aShadeP); gl.vertexAttribPointer(aShadeP, 1, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, COUNT);

    if (!still && ++frameCount > 30) {   // adaptive quality
      slow = dt > 0.034 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 45 && dpr > 1) { dpr = Math.max(1, dpr - 0.5); resize(); slow = 0; }
    }
  }

  var running = false;
  function loop(now) { if (!running) return; draw(now); requestAnimationFrame(loop); }
  function play() { if (running || reduce) return; running = true; last = performance.now(); requestAnimationFrame(loop); }
  function pause() { running = false; }

  resize();
  window.addEventListener('resize', function () { resize(); if (reduce) draw(performance.now()); });
  window.addEventListener('load', function () { measure(); if (reduce) draw(performance.now()); });
  document.addEventListener('visibilitychange', function () { document.hidden ? pause() : play(); });
  if (reduce) draw(performance.now()); else play();
  rootEl.classList.add('has-scene');
})();
