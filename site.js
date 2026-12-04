/* ============================================================================
   CSI Sydney Youth: site.js

   Loaded last on every page (after events-data.js and events.js).
   Plain script, no modules, no libraries. If anything in here fails, the page
   stays a readable static page and Events keeps working.

   SECTIONS
     1  Timeline maths and easing           (pure, runs under Node for testing)
     2  Scene timeline: the one-take film   (pure)
     3  Setup, preferences, frame loop
     4  Film engine: stage, scenes, words, lantern
     5  Embers (canvas) and film grain
     6  Cursor ring and magnetic buttons
     7  Navigation: chapters, progress, glide, hash, motion switch
     8  Map (click to load)
     9  Page transitions
    10  Start-up

   HOW THE FILM WORKS
   Scrolling is the playhead. The page is a tall "runway" with one sticky stage.
   A damped follower chases the real scroll position (native scroll is never
   taken over), and once per frame the playhead is turned into CSS variables
   that styles.css reads. The cold open is time-based and plays once per
   session; scrolling or "Skip intro" ends it at once.

   DEBUG
     ?t=0.42    jump the playhead to 42 percent and skip the cold open
     ?debug     show playhead, screens, frame rate and embers quality
   ========================================================================== */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : globalThis;
  var hasDOM = (typeof document !== 'undefined');
  root.CSI = root.CSI || {};
  var CSI = root.CSI;


  /* ==========================================================================
     1  TIMELINE MATHS AND EASING
     Same three curves as styles.css, plus a straight line for scrubbing.
     ========================================================================== */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function ramp(s, a, b) { return clamp((s - a) / (b - a), 0, 1); }
  function n(x) { return String(Math.round(x * 10000) / 10000); }

  function bezier(x1, y1, x2, y2) {
    var cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    var cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    function X(t) { return ((ax * t + bx) * t + cx) * t; }
    function Y(t) { return ((ay * t + by) * t + cy) * t; }
    function dX(t) { return (3 * ax * t + 2 * bx) * t + cx; }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var t = x, i, d, s;
      for (i = 0; i < 8; i++) {
        d = X(t) - x;
        if (Math.abs(d) < 1e-6) return Y(t);
        s = dX(t);
        if (Math.abs(s) < 1e-6) break;
        t -= d / s;
      }
      var lo = 0, hi = 1; t = x;
      for (i = 0; i < 40; i++) {
        d = X(t) - x;
        if (Math.abs(d) < 1e-6) break;
        if (d > 0) hi = t; else lo = t;
        t = (lo + hi) / 2;
      }
      return Y(t);
    };
  }

  var EASE = {
    lin: function (t) { return t; },
    inout: bezier(0.7, 0, 0.3, 1),
    out: bezier(0.16, 1, 0.3, 1),
    outq: bezier(0.165, 0.84, 0.44, 1)
  };

  // A track is a list of [screen, value, easeName] keyframes. Numbers or arrays
  // of numbers (colours) are blended; the ease belongs to the segment that
  // ARRIVES at that keyframe. Before the first and after the last it holds.
  function track(points) {
    return function (s) {
      var first = points[0], last = points[points.length - 1];
      if (s <= first[0]) return first[1];
      if (s >= last[0]) return last[1];
      for (var i = 0; i < points.length - 1; i++) {
        var a = points[i], b = points[i + 1];
        if (s >= a[0] && s <= b[0]) {
          var u = (s - a[0]) / (b[0] - a[0]);
          var e = (EASE[b[2] || 'inout'] || EASE.inout)(u);
          if (typeof a[1] === 'number') return lerp(a[1], b[1], e);
          return a[1].map(function (v, k) { return lerp(v, b[1][k], e); });
        }
      }
      return last[1];
    };
  }


  /* ==========================================================================
     2  SCENE TIMELINE: THE ONE-TAKE FILM
     Units are "screens" of scrolling (1 screen = one window height).
     ========================================================================== */
  var TOTAL = 10;                          // screens of scrolling after the cold open
  var IDS = ['open', 'threshold', 'gather', 'room', 'dates', 'visit', 'recently', 'face', 'contact'];
  // The crossfade between scene i and i+1 is centred on BOUNDS[i], +/- HALF.
  var BOUNDS = [0.22, 1.15, 3.45, 5.15, 6.05, 6.95, 7.65, 8.95];
  var HALF = 0.1;
  // Where a chapter link takes you: the scene fully formed and readable.
  var STOPS = { open: 0, threshold: 0.75, gather: 2.9, room: 4.7, dates: 5.6, visit: 6.5, recently: 7.3, face: 8.4, contact: 9.4 };
  var CHAPTER_OF = { open: 'open', threshold: 'open', gather: 'gather', room: 'room', dates: 'dates', visit: 'visit', recently: 'visit', face: 'face', contact: 'contact' };
  // Word-by-word reveal windows (screens) for [data-reveal] blocks, by scene.
  var REVEAL = { threshold: [0.35, 0.95], gather: [1.4, 2.4] };

  var TR = {
    // camera: the arch is the only thing that moves
    archX:  track([[0, 23], [0.6, 0, 'inout']]),
    archY:  track([[0, 0], [9.2, 0], [10, -8, 'inout']]),
    archS:  track([[0, 1], [0.6, 3.8, 'inout'], [1.25, 1.9, 'inout']]),
    archOy: track([[0, 60], [0.6, 60], [1.25, 85, 'inout']]),
    archO:  track([[0, 1], [0.4, 1], [0.75, 0.18, 'inout'], [1.35, 0.95, 'out'], [9.3, 0.95], [10, 0.7, 'inout']]),
    crestO: track([[0, 1], [0.12, 1], [0.5, 0, 'inout']]),
    emberO: track([[9.3, 0], [10, 1, 'inout']]),
    lb:     track([[9.3, 0], [9.9, 6, 'inout']]),
    // people: two, then three, then all five
    sil1: track([[3.9, 0], [4.4, 1, 'out']]),
    sil2: track([[1.6, 0], [2.0, 1, 'out']]),
    sil3: track([[1.85, 0], [2.25, 1, 'out']]),
    sil4: track([[1.6, 0], [2.0, 1, 'out']]),
    sil5: track([[4.1, 0], [4.6, 1, 'out']]),
    // light: rises like a Sunday morning, settles back to one ember
    lightI:   track([[0, 0.22], [0.3, 0.9, 'out'], [0.9, 0.5], [1.6, 0.34], [3.6, 0.42], [5.3, 0.5], [6.5, 0.55], [8, 0.48], [9.2, 0.4], [10, 0.16, 'inout']]),
    lightRgb: track([[0, [254, 169, 69]], [0.9, [254, 169, 69]], [3.6, [254, 146, 92]], [5.3, [254, 169, 69]], [6.5, [254, 190, 112]], [9.2, [250, 106, 58]], [10, [232, 47, 42]]]),
    lightX: track([[0, 73], [0.8, 50], [1.4, 50], [3.6, 50], [5.3, 35], [6.5, 60], [8, 50]]),
    lightY: track([[0, 55], [0.8, 48], [1.4, 88], [3.6, 75], [5.3, 45], [6.5, 50], [8, 45], [10, 88]]),
    lightS: track([[0, 1], [0.6, 1.6], [1.4, 1.1]]),
    emberRate: track([[0, 0.3], [0.4, 1], [1.4, 0.55], [3.6, 0.6], [6, 0.5], [8, 0.35], [10, 0.5]]),
    // scene extras
    openX:    track([[0, 0], [0.4, 10, 'inout']]),
    creditsY: track([[9.15, 0], [10, -24, 'inout']]),
    faceR:    track([[7.7, 0], [8.3, 1, 'out']]),
    // room: which line is in focus (the cursor can add to this)
    lit1: track([[3.6, 0.4], [3.9, 0.95, 'out'], [4.4, 0.95], [4.65, 0.55, 'inout']]),
    lit2: track([[4.2, 0.4], [4.5, 0.95, 'out'], [5.05, 0.95]]),
    lit3: track([[4.5, 0.4], [4.8, 0.95, 'out']])
  };

  // The cold open: time in seconds, not scroll.
  var COLD_DURATION = 3.4;
  function coldOpen(t) {
    var emberIn = smooth(ramp(t, 0.2, 0.7));
    var draw = EASE.out(ramp(t, 0.5, 1.9));
    var rise = EASE.inout(ramp(t, 1.7, 2.4));
    var cross = smooth(ramp(t, 2.15, 2.55));
    var pulse = t < 1.7 ? 1 + 0.12 * Math.sin(t * 7) : 1;
    var done = t >= COLD_DURATION;
    return {
      t: t, done: done, p: clamp(t / COLD_DURATION, 0, 1),
      draw: done ? 1 : draw,
      emberO: done ? 0 : emberIn * (1 - smooth(ramp(t, 2.1, 2.45))),
      emberS: done ? 1 : lerp(0.3, 1, emberIn) * pulse,
      emberTy: done ? 0 : -1190 * rise,
      crestO: done ? 1 : smooth(ramp(t, 2.0, 2.7)),
      crossO: done ? 1 : lerp(0.12, 1, cross),
      crossGlow: done ? 0.55 : cross * (0.55 + 0.45 * (1 - ramp(t, 2.5, 3.2))),
      lb: done ? 0 : 10 * (1 - EASE.inout(ramp(t, 2.3, 3.2))),
      lightMul: done ? 1 : smooth(ramp(t, 0.3, 2.4))
    };
  }
  var COLD_DONE = coldOpen(COLD_DURATION + 1);
  var COLD_START = coldOpen(0);

  // Visibility (0 to 1) and local progress (0 to 1) of every scene at screen s.
  function sceneState(s, co) {
    var out = {};
    for (var i = 0; i < IDS.length; i++) {
      var a = i === 0 ? 0 : BOUNDS[i - 1];
      var b = i === IDS.length - 1 ? TOTAL : BOUNDS[i];
      var vin = i === 0 ? 1 : smooth(ramp(s, a - HALF, a + HALF));
      var vout = i === IDS.length - 1 ? 1 : 1 - smooth(ramp(s, b - HALF, b + HALF));
      out[IDS[i]] = { v: vin * vout, p: i === 0 ? (co ? co.p : 1) : ramp(s, a, b) };
    }
    return out;
  }

  function dominant(states) {
    var best = IDS[0], bv = -1;
    IDS.forEach(function (id) { if (states[id].v > bv + 1e-9) { bv = states[id].v; best = id; } });
    return best;
  }

  // Everything the page needs at playhead s (in screens) and cold-open state co.
  function evalFrame(s, co) {
    co = co || COLD_DONE;
    var rgb = TR.lightRgb(s);
    var st = {
      '--arch-draw': n(co.draw),
      '--arch-s': n(TR.archS(s)),
      '--arch-x': n(TR.archX(s)),
      '--arch-y': n(TR.archY(s)),
      '--arch-ox': '50%',
      '--arch-oy': n(TR.archOy(s)) + '%',
      '--arch-o': n(TR.archO(s)),
      '--cross-o': n(co.crossO),
      '--cross-glow': n(co.crossGlow),
      '--crest-o': n(co.crestO * TR.crestO(s)),
      '--ember-o': n(Math.max(co.emberO, TR.emberO(s))),
      '--ember-s': n(co.emberS),
      '--ember-ty': n(co.emberTy),
      '--sil-1': n(TR.sil1(s)), '--sil-2': n(TR.sil2(s)), '--sil-3': n(TR.sil3(s)),
      '--sil-4': n(TR.sil4(s)), '--sil-5': n(TR.sil5(s)),
      '--light-rgb': Math.round(rgb[0]) + ' ' + Math.round(rgb[1]) + ' ' + Math.round(rgb[2]),
      '--light-i': n(TR.lightI(s) * co.lightMul),
      '--light-x': n(TR.lightX(s)) + '%',
      '--light-y': n(TR.lightY(s)) + '%',
      '--light-s': n(TR.lightS(s)),
      '--vig': '0.75',
      '--lb': n(Math.max(co.lb, TR.lb(s)))
    };
    var scenes = sceneState(s, co);
    var rp = {};
    Object.keys(REVEAL).forEach(function (id) { rp[id] = ramp(s, REVEAL[id][0], REVEAL[id][1]); });
    return {
      s: s, stage: st, scenes: scenes, dominant: dominant(scenes), chapter: CHAPTER_OF[dominant(scenes)],
      openX: n(TR.openX(s)), creditsY: n(TR.creditsY(s)), faceR: n(TR.faceR(s)),
      rp: rp, rack: [TR.lit1(s), TR.lit2(s), TR.lit3(s)],
      embers: { rate: TR.emberRate(s), x: TR.lightX(s), y: TR.lightY(s), rgb: rgb }
    };
  }

  CSI.timeline = {
    TOTAL: TOTAL, IDS: IDS, BOUNDS: BOUNDS, HALF: HALF, STOPS: STOPS, CHAPTER_OF: CHAPTER_OF, REVEAL: REVEAL,
    COLD_DURATION: COLD_DURATION, TR: TR, EASE: EASE, track: track, clamp: clamp, ramp: ramp, smooth: smooth,
    coldOpen: coldOpen, sceneState: sceneState, evalFrame: evalFrame, dominant: dominant
  };

  if (!hasDOM) {
    if (typeof module !== 'undefined' && module.exports) module.exports = CSI.timeline;
    return;
  }


  /* ==========================================================================
     3  SETUP, PREFERENCES, FRAME LOOP
     ========================================================================== */
  var doc = document;
  var html = doc.documentElement;
  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function safe(name, fn) {
    try { return fn(); } catch (err) { if (root.console && console.warn) console.warn('site.js: ' + name + ' failed', err); }
  }

  var mqReduce = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var mqFine = root.matchMedia ? root.matchMedia('(hover: hover) and (pointer: fine)') : { matches: false };
  function onChange(mq, fn) {
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }

  function getPref() { try { return root.localStorage.getItem('csi-motion'); } catch (e) { return null; } }
  function setPref(v) { try { root.localStorage.setItem('csi-motion', v); } catch (e) { /* storage blocked */ } }
  function introSeen() { try { return root.sessionStorage.getItem('csi-intro') === '1'; } catch (e) { return false; } }
  function markIntro() { try { root.sessionStorage.setItem('csi-intro', '1'); } catch (e) { /* storage blocked */ } }
  function motionOn() { return !mqReduce.matches && getPref() !== 'off'; }

  function param(name) {
    var m = new RegExp('[?&]' + name + '(?:=([^&#]*))?(?=[&#]|$)').exec(root.location ? root.location.search : '');
    return m ? (m[1] === undefined ? '' : decodeURIComponent(m[1])) : null;
  }

  // One shared requestAnimationFrame loop. Tasks return true to keep running.
  var tasks = [], rafId = 0, lastTs = 0;
  function tick(ts) {
    rafId = 0;
    var dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 1 / 60;
    lastTs = ts;
    var keep = false;
    for (var i = 0; i < tasks.length; i++) { if (tasks[i](dt, ts)) keep = true; }
    if (keep) rafId = root.requestAnimationFrame(tick); else lastTs = 0;
  }
  function wake() { if (!rafId && !doc.hidden) rafId = root.requestAnimationFrame(tick); }
  function addTask(fn) { if (tasks.indexOf(fn) === -1) tasks.push(fn); wake(); }
  doc.addEventListener('visibilitychange', function () { lastTs = 0; if (!doc.hidden) wake(); });


  /* ==========================================================================
     4  FILM ENGINE
     ========================================================================== */
  var TAU = 0.18;                                // seconds: how quickly the follower catches the scroll
  var film = {
    running: false, cur: 0, target: 0, co: COLD_START, coT: 0,
    el: null, M: { vh: 0, D: 0, top: 0 }, last: {}, sceneLast: {}, words: [],
    lit: [0, 0, 0], pointer: null, fps: 60, frame: null, embers: null
  };

  function collect() {
    var e = {};
    e.runway = $('[data-runway]'); e.stage = $('[data-stage]');
    if (!e.runway || !e.stage) return null;
    e.scenes = {};
    IDS.forEach(function (id) { e.scenes[id] = doc.getElementById(id); });
    e.reveal = $$('[data-reveal]', e.stage);
    e.lits = $$('[data-lit]', e.stage);
    e.face = $('.portrait-frame', e.stage);
    e.canvas = $('[data-embers]', e.stage);
    e.skip = $('[data-skip-intro]', e.stage);
    return e;
  }

  function measure() {
    var M = film.M;
    M.vh = root.innerHeight || 800;
    M.D = TOTAL * M.vh;
    var r = film.el.runway.getBoundingClientRect();
    M.top = r.top + (root.scrollY || 0);
    film.el.runway.style.setProperty('--runway-h', Math.round(M.D + M.vh) + 'px');
  }
  function scrollToPlayhead(t) { root.scrollTo(0, film.M.top + clamp(t, 0, 1) * film.M.D); }
  function readTarget() { return clamp(((root.scrollY || 0) - film.M.top) / film.M.D, 0, 1); }

  // Words: wrap each word of [data-reveal] blocks so CSS can reveal them one by one.
  function splitWords(node) {
    if (node.__csiOriginal !== undefined) return;
    var text = node.textContent;
    node.__csiOriginal = text;
    var words = text.trim().split(/\s+/);
    while (node.firstChild) node.removeChild(node.firstChild);
    words.forEach(function (w, i) {
      var sp = doc.createElement('span');
      sp.className = 'w';
      sp.style.setProperty('--i', String(i));
      sp.textContent = w;
      node.appendChild(sp);
      if (i < words.length - 1) node.appendChild(doc.createTextNode(' '));
    });
    node.style.setProperty('--n', String(words.length));
    node.style.setProperty('--rp', '0');
  }
  function joinWords(node) {
    if (node.__csiOriginal === undefined) return;
    node.textContent = node.__csiOriginal;
    delete node.__csiOriginal;
    node.style.removeProperty('--n');
    node.style.removeProperty('--rp');
  }

  function put(node, key, name, value) {
    // Only touch the page when a value really changed.
    var store = node.__csiLast || (node.__csiLast = {});
    if (store[name] === value) return;
    store[name] = value;
    node.style.setProperty(name, value);
  }

  function applyFrame(f, dt) {
    var e = film.el;
    var names = Object.keys(f.stage);
    for (var i = 0; i < names.length; i++) put(e.stage, 'stage', names[i], f.stage[names[i]]);
    IDS.forEach(function (id) {
      var node = e.scenes[id]; if (!node) return;
      var st = f.scenes[id];
      put(node, id, '--v', n(st.v));
      put(node, id, '--p', n(st.p));
      var active = st.v > 0.5;
      if (node.classList.contains('is-active') !== active) node.classList.toggle('is-active', active);
    });
    if (e.scenes.open) put(e.scenes.open, 'open', '--open-x', f.openX);
    if (e.scenes.contact) put(e.scenes.contact, 'contact', '--credits-y', f.creditsY);
    if (e.face) put(e.face, 'face', '--face-r', f.faceR);
    e.reveal.forEach(function (node) {
      var sc = node.closest ? node.closest('.scene') : null;
      var id = sc ? sc.id : '';
      if (f.rp[id] !== undefined) put(node, 'rp', '--rp', n(f.rp[id]));
    });
    // The room: the line in focus follows the timeline, and the cursor (or keyboard focus) adds to it.
    var roomOn = f.scenes.room.v > 0.2;
    var k = 1 - Math.exp(-dt / 0.12);
    e.lits.forEach(function (node, i) {
      var want = 0;
      if (roomOn && film.pointer) {
        var r = node.getBoundingClientRect();
        var dx = film.pointer.x - clamp(film.pointer.x, r.left, r.right);
        var dy = film.pointer.y - clamp(film.pointer.y, r.top, r.bottom);
        var reach = Math.max(film.M.vh, root.innerWidth || 1000) * 0.28;
        want = clamp(1 - Math.sqrt(dx * dx + dy * dy) / reach, 0, 1);
      }
      if (doc.activeElement && node.contains(doc.activeElement)) want = 1;
      film.lit[i] += (want - film.lit[i]) * k;
      put(node, 'lit' + i, '--lit', n(Math.max(f.rack[i] === undefined ? 0 : f.rack[i], film.lit[i])));
    });
    if (e.scenes.room && film.pointer) {
      put(e.scenes.room, 'room', '--mx', Math.round(film.pointer.x) + 'px');
      put(e.scenes.room, 'room', '--my', Math.round(film.pointer.y) + 'px');
    }
  }

  function filmTask(dt) {
    if (!film.running) return false;
    var M = film.M;
    // cold open: real time, ends at once if the visitor scrolls
    if (!film.co.done) {
      if ((root.scrollY || 0) > 4 && film.coT < COLD_DURATION) film.coT = COLD_DURATION;
      film.coT += dt;
      film.co = coldOpen(film.coT);
      if (film.co.done) markIntro();
    }
    film.target = readTarget();
    film.cur += (film.target - film.cur) * (1 - Math.exp(-dt / TAU));
    if (Math.abs(film.target - film.cur) < 0.00004) film.cur = film.target;
    var s = film.cur * TOTAL;
    var vel = (film.target - film.cur) * TOTAL / TAU;       // screens per second, signed
    var f = evalFrame(s, film.co);
    film.frame = f;
    applyFrame(f, dt);
    if (film.embers) film.embers.step(dt, vel, f.embers);
    film.fps += ((dt > 0 ? 1 / dt : 60) - film.fps) * 0.05;
    CSI.nav && CSI.nav.update(film.cur, f.chapter);
    updateDebug(f);
    return true;
  }

  film.start = function () {
    if (film.running) return;
    var e = collect();
    if (!e) return;
    film.el = e;
    measure();
    html.classList.add('is-cinematic');
    html.classList.remove('is-booting');
    e.reveal.forEach(splitWords);
    film.words = e.reveal;
    var grain = makeGrain();
    if (grain) e.stage.style.setProperty('--grain-url', grain);
    film.embers = e.canvas ? createEmbers(e.canvas, e.stage) : null;

    // where to begin: ?t=, a #hash, the place the visitor already was, or the very start
    var t0 = param('t');
    var hashId = (root.location.hash || '').replace('#', '');
    var staticId = film.pendingId || null;
    film.pendingId = null;
    var begin = 0, skipIntro = introSeen();
    if (t0 !== null && !isNaN(parseFloat(t0))) { begin = clamp(parseFloat(t0), 0, 1); skipIntro = true; }
    else if (hashId && STOPS[hashId] !== undefined) { begin = STOPS[hashId] / TOTAL; skipIntro = true; }
    else if (staticId && staticId !== 'open' && STOPS[staticId] !== undefined) { begin = STOPS[staticId] / TOTAL; skipIntro = true; }
    else if ((root.scrollY || 0) > 4) { begin = readTarget(); skipIntro = true; }
    film.coT = skipIntro ? COLD_DURATION + 1 : 0;
    film.co = skipIntro ? COLD_DONE : COLD_START;
    scrollToPlayhead(begin);
    film.cur = film.target = begin;

    if (e.skip) {
      film.skipHandler = function () { film.coT = COLD_DURATION; };
      e.skip.addEventListener('click', film.skipHandler);
    }
    film.running = true;
    addTask(filmTask);
    if (CSI.nav) CSI.nav.refresh();
  };

  film.stop = function () {
    if (!film.running) return;
    var id = film.frame ? film.frame.dominant : 'open';
    film.running = false;
    var e = film.el;
    e.reveal.forEach(joinWords);
    [e.stage, e.runway].concat(IDS.map(function (i) { return e.scenes[i]; })).concat(e.lits).concat([e.face]).forEach(function (node) {
      if (!node) return;
      node.removeAttribute('style');
      node.__csiLast = {};
      node.classList.remove('is-active');
    });
    if (film.embers) { film.embers.destroy(); film.embers = null; }
    if (e.skip && film.skipHandler) e.skip.removeEventListener('click', film.skipHandler);
    html.classList.remove('is-cinematic');
    var target = e.scenes[id];
    if (target && target.scrollIntoView) target.scrollIntoView();
    if (CSI.nav) CSI.nav.refresh();
  };

  film.rememberScene = function () {
    // Called before starting from the static page: which scene is in view now?
    var best = 'open';
    IDS.forEach(function (id) {
      var node = doc.getElementById(id);
      if (node && node.getBoundingClientRect().top <= (root.innerHeight || 800) * 0.4) best = id;
    });
    film.pendingId = best;
  };

  film.refresh = function () {
    if (!film.running) return;
    var t = film.cur;
    measure();
    scrollToPlayhead(t);
    if (film.embers) film.embers.resize();
  };

  var resizePending = false;
  root.addEventListener('resize', function () {
    if (!film.running || resizePending) return;
    resizePending = true;
    root.requestAnimationFrame(function () { resizePending = false; film.refresh(); });
  });
  doc.addEventListener('csi:events-ready', function () { film.refresh(); });

  root.addEventListener('pointermove', function (ev) { film.pointer = { x: ev.clientX, y: ev.clientY }; }, { passive: true });
  doc.addEventListener('mouseleave', function () { film.pointer = null; });
  root.addEventListener('scroll', function () { wake(); }, { passive: true });

  // Keyboard users tabbing into a scene that is not showing: bring that scene in.
  doc.addEventListener('focusin', function (ev) {
    if (!film.running) return;
    var scene = ev.target && ev.target.closest ? ev.target.closest('.scene') : null;
    if (!scene || scene.classList.contains('is-active')) return;
    if (STOPS[scene.id] !== undefined) CSI.nav && CSI.nav.glideTo(STOPS[scene.id]);
  });


  /* ==========================================================================
     5  EMBERS (CANVAS) AND FILM GRAIN
     ========================================================================== */
  function makeGrain() {
    try {
      var c = doc.createElement('canvas');
      c.width = 128; c.height = 128;
      var ctx = c.getContext('2d');
      var img = ctx.createImageData(128, 128);
      for (var i = 0; i < img.data.length; i += 4) {
        var v = 90 + Math.floor(Math.random() * 165);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = Math.floor(Math.random() * 70);
      }
      ctx.putImageData(img, 0, 0);
      return 'url("' + c.toDataURL('image/png') + '")';
    } catch (e) { return ''; }
  }

  function createEmbers(canvas, stage) {
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    var MAX = [0, 50, 120];
    var q = 2, badTime = 0, warm = 1.5, w = 0, h = 0, dpr = 1;
    var parts = [], acc = 0;
    var PALETTE = [[254, 169, 69], [250, 106, 58], [254, 107, 97]];

    function resize() {
      w = root.innerWidth || 1000; h = root.innerHeight || 700;
      dpr = Math.min(root.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawn(x, y, rgb) {
      var base = PALETTE[Math.floor(Math.random() * PALETTE.length)];
      var mix = Math.random() < 0.35 ? rgb : base;
      var life = 3.5 + Math.random() * 3.5;
      parts.push({
        x: x + (Math.random() + Math.random() + Math.random() - 1.5) * w * 0.18,
        y: y + Math.random() * h * 0.08,
        vx: (Math.random() - 0.5) * 26, vy: -(34 + Math.random() * 70),
        life: life, age: 0, size: 0.7 + Math.random() * 1.9, ph: Math.random() * 6.28,
        r: Math.round(mix[0]), g: Math.round(mix[1]), b: Math.round(mix[2])
      });
    }
    function step(dt, vel, info) {
      if (!w) resize();
      // adapt: if frames stay slow, thin the embers, then drop them and the grain
      if (warm > 0) warm -= dt;
      else {
        var avg = dt;
        if (avg > 1 / 45) badTime += dt; else badTime = Math.max(0, badTime - dt * 0.5);
        if (badTime > 2 && q > 0) {
          q--; badTime = 0;
          if (q === 0) stage.style.setProperty('--grain-o', '0');
          film.quality = q;
        }
      }
      var max = MAX[q];
      var boost = 1 + clamp(Math.abs(vel) * 1.2, 0, 3);
      acc += info.rate * 22 * dt * (q === 2 ? 1 : 0.5);
      while (acc >= 1) {
        acc -= 1;
        if (parts.length < max) spawn(w * info.x / 100, h * (0.8 + Math.random() * 0.25), info.rgb);
      }
      ctx.clearRect(0, 0, w, h);
      if (!max) { parts.length = 0; return; }
      ctx.globalCompositeOperation = 'lighter';
      for (var i = parts.length - 1; i >= 0; i--) {
        var p = parts[i];
        p.age += dt;
        if (p.age >= p.life) { parts.splice(i, 1); continue; }
        p.x += (p.vx + Math.sin(p.age * 1.7 + p.ph) * 14) * dt;
        p.y += p.vy * boost * dt;
        var u = p.age / p.life;
        var a = (u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85) * (0.55 + 0.45 * Math.sin(p.age * 9 + p.ph));
        if (a <= 0.01) continue;
        ctx.fillStyle = 'rgba(' + p.r + ',' + p.g + ',' + p.b + ',' + (a * 0.16).toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 3.4, 0, 6.283); ctx.fill();
        ctx.fillStyle = 'rgba(' + p.r + ',' + p.g + ',' + p.b + ',' + Math.min(1, a).toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.283); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    function destroy() { ctx.clearRect(0, 0, w, h); parts.length = 0; }
    film.quality = 2;
    resize();
    return { step: step, resize: resize, destroy: destroy, count: function () { return parts.length; } };
  }


  /* ==========================================================================
     6  CURSOR RING AND MAGNETIC BUTTONS
     The native cursor always stays; the ring is drawn around it.
     ========================================================================== */
  var cursor = { on: false, ring: null, label: null, x: -100, y: -100, tx: -100, ty: -100, cs: 1, tcs: 1, shown: 0 };

  function labelFor(node) {
    if (!node) return '';
    if (node.matches('[data-skip-intro]')) return 'Skip';
    if (node.matches('[data-chapter], [data-chapter-link]')) return 'Go';
    if (node.matches('[data-map-load]')) return 'Load';
    if (node.matches('a[target="_blank"]')) return 'Open';
    return '';
  }

  function cursorTask(dt) {
    if (!cursor.on) return false;
    var k = 1 - Math.exp(-dt / 0.07);
    cursor.x += (cursor.tx - cursor.x) * k;
    cursor.y += (cursor.ty - cursor.y) * k;
    cursor.cs += (cursor.tcs - cursor.cs) * (1 - Math.exp(-dt / 0.09));
    var r = cursor.ring;
    r.style.setProperty('--cx', cursor.x.toFixed(1) + 'px');
    r.style.setProperty('--cy', cursor.y.toFixed(1) + 'px');
    r.style.setProperty('--cs', cursor.cs.toFixed(3));
    var moving = Math.abs(cursor.tx - cursor.x) > 0.2 || Math.abs(cursor.ty - cursor.y) > 0.2 || Math.abs(cursor.tcs - cursor.cs) > 0.004;
    return moving;
  }

  function onPointerMove(ev) {
    if (!cursor.on) return;
    cursor.tx = ev.clientX; cursor.ty = ev.clientY;
    if (!cursor.shown) { cursor.x = cursor.tx; cursor.y = cursor.ty; cursor.shown = 1; cursor.ring.style.setProperty('--co', '1'); }
    var hit = ev.target && ev.target.closest ? ev.target.closest('a, button, [data-chapter]') : null;
    var label = labelFor(hit);
    cursor.tcs = hit ? 1.9 : 1;
    cursor.ring.classList.toggle('is-hot', !!hit);
    cursor.label.textContent = label;
    cursor.ring.style.setProperty('--cl', label ? '1' : '0');
    // magnetic pull: only the few marked buttons, only when close
    $$('[data-magnetic]').forEach(function (b) {
      var r = b.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var dx = ev.clientX - cx, dy = ev.clientY - cy;
      var near = Math.sqrt(dx * dx + dy * dy) < Math.max(r.width, r.height) * 0.9;
      b.style.setProperty('--bx', near ? clamp(dx * 0.22, -9, 9).toFixed(1) : '0');
      b.style.setProperty('--by', near ? clamp(dy * 0.22, -9, 9).toFixed(1) : '0');
    });
    addTask(cursorTask);
  }
  function onPointerLeave() {
    if (!cursor.on) return;
    cursor.shown = 0; cursor.ring.style.setProperty('--co', '0');
    $$('[data-magnetic]').forEach(function (b) { b.style.setProperty('--bx', '0'); b.style.setProperty('--by', '0'); });
  }

  cursor.enable = function () {
    if (cursor.on || !mqFine.matches || !motionOn()) return;
    if (!cursor.ring) {
      cursor.ring = doc.createElement('div');
      cursor.ring.className = 'cursor-ring';
      cursor.ring.setAttribute('aria-hidden', 'true');
      cursor.label = doc.createElement('span');
      cursor.label.className = 'cursor-label';
      cursor.ring.appendChild(cursor.label);
      doc.body.appendChild(cursor.ring);
      root.addEventListener('pointermove', onPointerMove, { passive: true });
      doc.addEventListener('mouseleave', onPointerLeave);
    }
    cursor.on = true;
    html.classList.add('has-cursor');
  };
  cursor.disable = function () {
    cursor.on = false; cursor.shown = 0;
    html.classList.remove('has-cursor');
    if (cursor.ring) cursor.ring.style.setProperty('--co', '0');
    $$('[data-magnetic]').forEach(function (b) { b.style.setProperty('--bx', '0'); b.style.setProperty('--by', '0'); });
  };


  /* ==========================================================================
     7  NAVIGATION: CHAPTERS, PROGRESS, GLIDE, HASH, MOTION SWITCH
     ========================================================================== */
  var nav = { current: '', percent: -1, glide: null };

  nav.setCurrent = function (chapter) {
    if (nav.current === chapter) return;
    nav.current = chapter;
    $$('[data-chapter]').forEach(function (a) {
      if (a.getAttribute('data-chapter') === chapter) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  };
  nav.setProgress = function (t) {
    var bar = nav.bar || (nav.bar = $('[data-progress]'));
    if (!bar) return;
    t = clamp(t, 0, 1);
    bar.style.setProperty('--progress', n(t));
    var pct = Math.round(t * 100);
    if (pct !== nav.percent) { nav.percent = pct; bar.setAttribute('aria-valuenow', String(pct)); }
  };
  nav.update = function (t, chapter) { nav.setProgress(t); nav.setCurrent(chapter); };

  // Static page (no film): work out progress and chapter from the real scroll.
  function staticUpdate() {
    if (film.running) return false;
    var vh = root.innerHeight || 800;
    var max = Math.max(1, (doc.documentElement.scrollHeight || 1) - vh);
    nav.setProgress((root.scrollY || 0) / max);
    var best = 'open';
    IDS.forEach(function (id) {
      var node = doc.getElementById(id);
      if (node && node.getBoundingClientRect().top <= vh * 0.4) best = id;
    });
    nav.setCurrent(CHAPTER_OF[best]);
    return false;
  }
  nav.refresh = function () { addTask(staticUpdate); };

  // Glide: our own tween, because native smooth scroll fights the follower.
  function glideTask(dt) {
    var g = nav.glide;
    if (!g) return false;
    g.t += dt;
    var u = clamp(g.t / g.dur, 0, 1);
    root.scrollTo(0, lerp(g.y0, g.y1, EASE.inout(u)));
    if (u >= 1) { nav.glide = null; return false; }
    return true;
  }
  nav.glideTo = function (screens, instant) {
    if (!film.running) return;
    var M = film.M;
    var y1 = M.top + clamp(screens / TOTAL, 0, 1) * M.D;
    var y0 = root.scrollY || 0;
    var dist = Math.abs(y1 - y0);
    if (dist < 2) return;
    if (instant) { root.scrollTo(0, y1); film.cur = film.target = readTarget(); return; }
    nav.glide = { y0: y0, y1: y1, t: 0, dur: clamp(0.7 + dist / (M.vh * 7), 0.7, 2.0) };
    addTask(glideTask);
  };
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) {
    doc.addEventListener(ev, function () { nav.glide = null; }, { passive: true });
  });

  function sceneIdFromHref(href) {
    var m = /#([\w-]+)$/.exec(href || '');
    return m ? m[1] : '';
  }

  function initLinks() {
    doc.addEventListener('click', function (ev) {
      if (!film.running || ev.defaultPrevented || ev.button) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) !== '#' && href.indexOf('index.html#') !== 0) return;
      var id = sceneIdFromHref(href);
      if (STOPS[id] === undefined) return;
      ev.preventDefault();
      nav.glideTo(STOPS[id]);
      try { root.history.replaceState(null, '', '#' + id); } catch (e) { /* file:// pages */ }
    });
    root.addEventListener('hashchange', function () {
      if (!film.running) return;
      var id = (root.location.hash || '').replace('#', '');
      if (STOPS[id] !== undefined) nav.glideTo(STOPS[id]);
    });
    root.addEventListener('scroll', function () { if (!film.running) addTask(staticUpdate); }, { passive: true });
    staticUpdate();
  }

  function applyMotion() {
    var on = motionOn();
    html.classList.toggle('motion-off', !on);
    if (on) { film.rememberScene(); film.start(); cursor.enable(); }
    else { film.stop(); cursor.disable(); }
    html.classList.remove('is-booting');
    var b = $('[data-motion-switch]');
    if (b) {
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = !!mqReduce.matches;
      if (mqReduce.matches) b.title = 'Your device is set to reduce motion';
    }
  }

  function initSwitch() {
    var b = $('[data-motion-switch]');
    if (b) b.addEventListener('click', function () {
      setPref(motionOn() ? 'off' : 'on');
      applyMotion();
    });
    onChange(mqReduce, applyMotion);
  }

  CSI.nav = nav;
  CSI.film = film;
  CSI.cursor = cursor;


  /* ==========================================================================
     8  MAP (CLICK TO LOAD)
     ========================================================================== */
  function initMap() {
    var box = $('[data-map]');
    if (!box) return;
    var btn = $('[data-map-load]', box), frame = $('[data-map-frame]', box);
    if (!btn || !frame) return;
    btn.addEventListener('click', function () {
      frame.src = box.getAttribute('data-embed') || '';
      frame.hidden = false;
      box.classList.add('is-loaded');
      box.setAttribute('aria-busy', 'false');
    });
  }


  /* ==========================================================================
     9  PAGE TRANSITIONS
     The browser does the work (see styles.css). One tweak: if Home is mid-film,
     the arch is scaled huge, so do not morph it into the Events page.
     ========================================================================== */
  function initTransitions() {
    if (!('onpageswap' in root)) return;
    root.addEventListener('pageswap', function () {
      var arch = $('[data-arch]');
      if (arch && film.running && film.cur > 0.04) arch.style.viewTransitionName = 'none';
    });
  }


  /* ==========================================================================
     Debug overlay (?debug)
     ========================================================================== */
  var dbg = null;
  function updateDebug(f) {
    if (dbg === null) {
      dbg = param('debug') !== null ? doc.createElement('div') : false;
      if (dbg) {
        dbg.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;padding:6px 9px;background:rgba(0,0,0,.75);color:#FEA945;font:12px/1.4 monospace;pointer-events:none;white-space:pre';
        doc.body.appendChild(dbg);
      }
    }
    if (!dbg) return;
    dbg.textContent = 'T ' + film.cur.toFixed(3) + '  screen ' + (film.cur * TOTAL).toFixed(2) + '\nscene ' + f.dominant +
      '  cold ' + (film.co.done ? 'done' : film.co.t.toFixed(1) + 's') + '\nfps ' + Math.round(film.fps) +
      '  embers q' + (film.quality === undefined ? '-' : film.quality) + ' n' + (film.embers ? film.embers.count() : 0);
  }


  /* ==========================================================================
     10  START-UP
     ========================================================================== */
  function init() {
    safe('links', initLinks);
    safe('switch', initSwitch);
    safe('map', initMap);
    safe('transitions', initTransitions);
    safe('motion', applyMotion);
    html.classList.remove('is-booting');
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})();
