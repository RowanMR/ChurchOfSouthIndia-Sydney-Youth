/* ============================================================================
   CSI Sydney Youth: events.js

   Loaded on every page, after events-data.js and before site.js.
   Plain script (no modules). Works from a folder and on GitHub Pages.

   SECTIONS
     1  Setup and Sydney time
     2  Calendar arithmetic and the third-Sunday rule
     3  Formatting
     4  Validation (events-data.js and the add-event form)
     5  Next service, next Youth Connect, calendar entries
     6  Calendar files (.ics)
     7  DOM helpers
     8  Home page rendering
     9  Events page rendering
    10  Add-event helper
    11  Start-up and exports

   Sections 1 to 6 touch no page elements, so they run under Node for testing.

   DEBUG: add ?today=2027-02-21 to any page address to pretend it is that day
   (08:00 Sydney time). Nothing is stored; it only changes what is shown.
   ========================================================================== */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : globalThis;
  var hasDOM = (typeof document !== 'undefined');


  /* ==========================================================================
     1  SETUP AND SYDNEY TIME
     ========================================================================== */
  var TZ = 'Australia/Sydney';
  var INSTAGRAM_URL = 'https://www.instagram.com/csichurchsydneyyouth/';
  var SERVICE_START = '09:00';
  var DEFAULT_MINUTES = 180;     // how long an event counts as "today" before it becomes past
  var ICS_DEFAULT_MINUTES = 120; // calendar-file length when an event has no end time
  var BREAK_MONTHS = [12, 1];    // Youth Connect usually pauses in December and January
  var YOUTH_CONNECT_START = '12:00';

  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                'August', 'September', 'October', 'November', 'December'];

  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }

  var dtf = null;
  try {
    dtf = new Intl.DateTimeFormat('en-AU', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
  } catch (e) { dtf = null; }

  // Wall-clock parts in Sydney for a UTC instant (milliseconds).
  function wallParts(ms) {
    var o = {};
    dtf.formatToParts(new Date(ms)).forEach(function (p) {
      if (p.type !== 'literal') o[p.type] = parseInt(p.value, 10);
    });
    if (o.hour === 24) o.hour = 0;
    return o;
  }

  // Minutes that Sydney is ahead of UTC at a UTC instant (600 or 660).
  function offsetMinutes(ms) {
    if (!dtf) return 600;
    var p = wallParts(ms);
    var asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  }

  // "Now" as {y, m, d, ymd, minutes}. Optional date argument for testing.
  function makeNow(ymd, minutes) {
    var a = ymd.split('-');
    return { y: +a[0], m: +a[1], d: +a[2], ymd: ymd, minutes: minutes };
  }
  function sydneyNow(date) {
    var ms = (date || new Date()).getTime();
    var off = offsetMinutes(ms);
    var local = new Date(ms + off * 60000);   // read with the UTC getters
    var ymd = local.getUTCFullYear() + '-' + pad(local.getUTCMonth() + 1) + '-' + pad(local.getUTCDate());
    return makeNow(ymd, local.getUTCHours() * 60 + local.getUTCMinutes());
  }

  // Sydney wall-clock date and time to a UTC instant (milliseconds).
  function sydneyToUtc(ymd, hhmm) {
    var a = ymd.split('-'), t = hhmm.split(':');
    var asUtc = Date.UTC(+a[0], +a[1] - 1, +a[2], +t[0], +t[1]);
    var off1 = offsetMinutes(asUtc);
    var guess = asUtc - off1 * 60000;
    var off2 = offsetMinutes(guess);
    if (off2 !== off1) guess = asUtc - off2 * 60000;
    return guess;
  }


  /* ==========================================================================
     2  CALENDAR ARITHMETIC AND THE THIRD-SUNDAY RULE
     Dates are plain "YYYY-MM-DD" strings; arithmetic uses UTC so it never
     shifts with the viewer's own time zone.
     ========================================================================== */
  function ymdToUtc(ymd) { var a = ymd.split('-'); return Date.UTC(+a[0], +a[1] - 1, +a[2]); }
  function utcToYmd(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function addDays(ymd, n) { return utcToYmd(ymdToUtc(ymd) + n * 86400000); }
  function dayOfWeek(ymd) { return new Date(ymdToUtc(ymd)).getUTCDay(); }   // 0 = Sunday
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function ymdOf(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function isRealDate(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && utcToYmd(ymdToUtc(s)) === s;
  }
  function isTime(s) { return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s); }
  function timeToMinutes(s) { var t = s.split(':'); return (+t[0]) * 60 + (+t[1]); }

  // Month arithmetic on {y, m}
  function monthIndex(y, m) { return y * 12 + (m - 1); }
  function fromMonthIndex(i) { return { y: Math.floor(i / 12), m: (i % 12) + 1 }; }

  // The third Sunday of a month.
  function thirdSunday(y, m) {
    var first = ymdOf(y, m, 1);
    var w = dayOfWeek(first);                  // 0 = Sunday
    var firstSunday = 1 + ((7 - w) % 7);
    return ymdOf(y, m, firstSunday + 14);
  }

  function isBreakMonth(m) { return BREAK_MONTHS.indexOf(m) !== -1; }

  // Expected Youth Connect dates on or after fromYmd, skipping December and January.
  function expectedYouthConnects(fromYmd, count) {
    var a = fromYmd.split('-');
    var idx = monthIndex(+a[0], +a[1]);
    var out = [];
    for (var guard = 0; out.length < count && guard < 48; guard++, idx++) {
      var mm = fromMonthIndex(idx);
      if (isBreakMonth(mm.m)) continue;
      var ts = thirdSunday(mm.y, mm.m);
      if (ts >= fromYmd) out.push(ts);
    }
    return out;
  }

  // Service dates (every month, December and January included) on or after fromYmd.
  function serviceDates(fromYmd, count) {
    var a = fromYmd.split('-');
    var idx = monthIndex(+a[0], +a[1]);
    var out = [];
    for (var guard = 0; out.length < count && guard < 48; guard++, idx++) {
      var mm = fromMonthIndex(idx);
      var ts = thirdSunday(mm.y, mm.m);
      if (ts >= fromYmd) out.push(ts);
    }
    return out;
  }


  /* ==========================================================================
     3  FORMATTING (fixed English wording, no dependence on browser locale)
     ========================================================================== */
  function parts(ymd) {
    var a = ymd.split('-');
    return { y: +a[0], m: +a[1], d: +a[2], dow: WEEKDAYS[dayOfWeek(ymd)], month: MONTHS[+a[1] - 1] };
  }
  function fmtDate(ymd, withYear) {
    var p = parts(ymd);
    return p.dow + ' ' + p.d + ' ' + p.month + (withYear === false ? '' : ' ' + p.y);
  }
  function fmtTime(hhmm) {
    var t = hhmm.split(':'), h = +t[0], m = +t[1];
    var suffix = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + (m ? ':' + pad(m) : '') + ' ' + suffix;
  }
  function fmtTimeRange(start, end) {
    return end ? fmtTime(start) + ' to ' + fmtTime(end) : fmtTime(start);
  }
  function placeLine(ev) {
    var bits = [];
    if (ev.venue) bits.push(ev.venue);
    if (ev.address && ev.address !== ev.venue) bits.push(ev.address);
    return bits.join(', ');
  }
  function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  }


  /* ==========================================================================
     4  VALIDATION
     ========================================================================== */
  function clean(s) { return String(s).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function isHttp(s) { return /^https?:\/\/\S+$/i.test(s); }

  // Checks one set of field values (from the data file or the helper form).
  // Returns { values, errors } where errors maps a field name to a plain message.
  function validateFields(raw) {
    var errors = {};
    var v = {};
    function str(name, max) {
      var x = raw[name];
      if (x === undefined || x === null) { v[name] = ''; return; }
      if (typeof x !== 'string') { errors[name] = 'This should be text, written inside quotation marks.'; v[name] = ''; return; }
      v[name] = clean(x);
      if (v[name].length > max) errors[name] = 'This is too long. Keep it under ' + max + ' characters.';
    }
    str('id', 80); str('title', 80); str('date', 20); str('start', 20); str('end', 20);
    str('venue', 120); str('address', 160); str('note', 300); str('link', 300);

    if (!v.title && !errors.title) errors.title = 'Add a title.';
    if (!v.date && !errors.date) errors.date = 'Add a date.';
    else if (!errors.date && !isRealDate(v.date)) errors.date = 'This is not a real date. Use the form 2027-02-21.';
    if (!v.start && !errors.start) errors.start = 'Add a start time.';
    else if (!errors.start && !isTime(v.start)) errors.start = 'Use the 24-hour clock, like 12:00 or 09:30.';
    if (v.end && !errors.end) {
      if (!isTime(v.end)) errors.end = 'Use the 24-hour clock, like 14:00, or leave it empty.';
      else if (!errors.start && timeToMinutes(v.end) <= timeToMinutes(v.start)) errors.end = 'The end time must be after the start time.';
    }
    if (v.link && !errors.link && !isHttp(v.link)) errors.link = 'A link must start with https:// or leave it empty.';
    v.cancelled = raw.cancelled === true;
    return { values: v, errors: errors };
  }

  var FIELD_WORDS = { id: 'id', title: 'title', date: 'date', start: 'start time', end: 'end time',
                      venue: 'venue', address: 'address', note: 'note', link: 'link' };

  // Turns the raw list from events-data.js into clean events plus plain-English problems.
  function normalise(data) {
    var problems = [];
    var events = [];
    if (data === undefined || data === null) {
      return { events: [], problems: ['The events list (events-data.js) did not load.'] };
    }
    if (!Array.isArray(data)) {
      return { events: [], problems: ['The events list is not a list. Check the square brackets in events-data.js.'] };
    }
    var seen = {};
    data.forEach(function (raw, i) {
      var label = 'Event number ' + (i + 1);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        problems.push(label + ' is not written as { ... } with fields inside.');
        return;
      }
      var r = validateFields(raw);
      var v = r.values;
      if (v.title) label = 'Event "' + v.title + '"' + (v.date ? ' on ' + v.date : '');
      var keys = Object.keys(r.errors);
      var fatal = keys.filter(function (k) { return k === 'title' || k === 'date' || k === 'start' || k === 'end'; });
      keys.forEach(function (k) {
        problems.push(label + ', ' + FIELD_WORDS[k] + ': ' + r.errors[k]);
      });
      if (fatal.length) return;                  // cannot show it without a title, date and start
      if (r.errors.link) v.link = '';            // drop a bad link, keep the event
      if (!v.id) v.id = v.date + '-' + (slugify(v.title) || 'event');
      if (seen[v.id]) {
        problems.push(label + ': the id "' + v.id + '" is used twice. Give each event its own id.');
        return;
      }
      seen[v.id] = true;
      events.push(v);
    });
    events.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
    });
    return { events: events, problems: problems };
  }


  /* ==========================================================================
     5  NEXT SERVICE, NEXT YOUTH CONNECT, CALENDAR ENTRIES
     ========================================================================== */
  function endMinutes(startHHMM, endHHMM) {
    return endHHMM ? timeToMinutes(endHHMM) : timeToMinutes(startHHMM) + DEFAULT_MINUTES;
  }
  // Has this date and time window finished, as of "now"?
  function isPastAt(ymd, start, end, now) {
    if (ymd < now.ymd) return true;
    if (ymd > now.ymd) return false;
    return now.minutes >= endMinutes(start, end);
  }
  function isPast(ev, now) { return isPastAt(ev.date, ev.start, ev.end, now); }

  function nextService(now) {
    var list = serviceDates(now.ymd, 3);
    for (var i = 0; i < list.length; i++) {
      if (!isPastAt(list[i], SERVICE_START, '', now)) {
        return { date: list[i], start: SERVICE_START, isToday: list[i] === now.ymd };
      }
    }
    return null;
  }

  function eventsOnDate(events, ymd) {
    return events.filter(function (e) { return e.date === ymd; });
  }

  // Is there a break month (December or January) between now and the target date?
  function breakBetween(now, targetYmd) {
    var t = targetYmd.split('-');
    var endIdx = monthIndex(+t[0], +t[1]);
    for (var i = monthIndex(now.y, now.m); i < endIdx; i++) {
      if (isBreakMonth(fromMonthIndex(i).m)) return true;
    }
    return false;
  }

  // The next Youth Connect: a confirmed event if there is one, otherwise the expected date.
  function nextYouthConnect(events, now) {
    var best = null;
    events.forEach(function (e) {
      if (e.cancelled || isPast(e, now)) return;
      if (!best || e.date < best.date || (e.date === best.date && e.start < best.start)) best = e;
    });
    var expected = null;
    var candidates = expectedYouthConnects(now.ymd, 6);
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (eventsOnDate(events, c).length) continue;                       // confirmed or cancelled replaces it
      if (isPastAt(c, YOUTH_CONNECT_START, '', now)) continue;
      expected = c; break;
    }
    if (best && (!expected || best.date <= expected)) {
      return { kind: 'confirmed', event: best, date: best.date, afterBreak: false };
    }
    if (expected) {
      return { kind: 'expected', date: expected, afterBreak: breakBetween(now, expected) };
    }
    return null;
  }

  // Entries for one calendar date: confirmed and cancelled events, or an expected Youth Connect.
  function entriesForDate(events, ymd, now) {
    var list = eventsOnDate(events, ymd).map(function (e) {
      return { kind: e.cancelled ? 'cancelled' : 'confirmed', event: e };
    });
    if (!list.length) {
      var p = parts(ymd);
      if (ymd >= now.ymd && !isBreakMonth(p.m) && ymd === thirdSunday(p.y, p.m)) {
        list.push({ kind: 'expected', date: ymd });
      }
    }
    return list;
  }

  // The weeks of a month, Monday first. Each cell: { ymd, inMonth }.
  function monthGrid(y, m) {
    var first = ymdOf(y, m, 1);
    var lead = (dayOfWeek(first) + 6) % 7;     // Monday = 0
    var total = Math.ceil((lead + daysInMonth(y, m)) / 7) * 7;
    var start = addDays(first, -lead);
    var weeks = [];
    for (var i = 0; i < total; i++) {
      var ymd = addDays(start, i);
      var p = parts(ymd);
      if (i % 7 === 0) weeks.push([]);
      weeks[weeks.length - 1].push({ ymd: ymd, inMonth: p.m === m && p.y === y });
    }
    return weeks;
  }

  // The first expected Youth Connect on or after a date, for break messages.
  function returnDate(afterYmd) {
    var l = expectedYouthConnects(afterYmd, 1);
    return l.length ? l[0] : null;
  }


  /* ==========================================================================
     6  CALENDAR FILES (.ics)
     ========================================================================== */
  function icsEscape(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }
  function utf8len(ch) {
    var c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  // Lines may be at most 75 bytes; longer lines continue on the next line after a space.
  function foldLine(line) {
    var out = [], cur = '', bytes = 0;
    for (var ch of line) {
      var b = utf8len(ch);
      if (bytes + b > 75) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; }
      else { cur += ch; bytes += b; }
    }
    out.push(cur);
    return out.join('\r\n');
  }
  function icsStamp(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
           pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }
  function icsEventLines(ev, stampMs) {
    var startMs = sydneyToUtc(ev.date, ev.start);
    var endMs = ev.end ? sydneyToUtc(ev.date, ev.end) : startMs + ICS_DEFAULT_MINUTES * 60000;
    var lines = [
      'BEGIN:VEVENT',
      'UID:' + icsEscape(ev.id) + '@csi-sydney-youth',
      'DTSTAMP:' + icsStamp(stampMs),
      'DTSTART:' + icsStamp(startMs),
      'DTEND:' + icsStamp(endMs),
      'SUMMARY:' + icsEscape(ev.title)
    ];
    var place = placeLine(ev);
    if (place) lines.push('LOCATION:' + icsEscape(place));
    var desc = [];
    if (ev.note) desc.push(ev.note);
    if (ev.link) desc.push(ev.link);
    if (desc.length) lines.push('DESCRIPTION:' + icsEscape(desc.join('\n')));
    if (ev.link) lines.push('URL:' + ev.link);
    lines.push('STATUS:CONFIRMED', 'END:VEVENT');
    return lines;
  }
  function buildICS(evs, stampMs) {
    var stamp = (stampMs === undefined) ? Date.now() : stampMs;
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CSI Sydney Youth//Events//EN',
                 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:CSI Sydney Youth'];
    evs.forEach(function (ev) { lines = lines.concat(icsEventLines(ev, stamp)); });
    lines.push('END:VCALENDAR');
    return lines.map(foldLine).join('\r\n') + '\r\n';
  }
  function icsFilename(ev) { return 'csi-sydney-youth-' + ev.date + '.ics'; }

  // The block the helper gives the committee to paste into events-data.js.
  function buildBlock(values, existingIds) {
    function q(s) { return '"' + String(s || '').replace(/\\/g, '/').replace(/"/g, "'") + '"'; }
    var base = values.date + '-' + (slugify(values.title) || 'event');
    var id = base, n = 2;
    while (existingIds && existingIds.indexOf(id) !== -1) { id = base + '-' + n; n++; }
    return [
      '  {',
      '    id: ' + q(id) + ',',
      '    title: ' + q(values.title) + ',',
      '    date: ' + q(values.date) + ',',
      '    start: ' + q(values.start) + ',',
      '    end: ' + q(values.end) + ',',
      '    venue: ' + q(values.venue) + ',',
      '    address: ' + q(values.address) + ',',
      '    note: ' + q(values.note) + ',',
      '    link: ' + q(values.link),
      '  },'
    ].join('\n');
  }


  /* ==========================================================================
     State shared by the page code
     ========================================================================== */
  function readOverride() {
    if (!hasDOM || !root.location) return null;
    var m = /[?&]today=(\d{4}-\d{2}-\d{2})/.exec(root.location.search || '');
    return (m && isRealDate(m[1])) ? makeNow(m[1], 8 * 60) : null;
  }
  function getNow() { return readOverride() || sydneyNow(); }

  var state = { events: [], problems: [], now: null };
  function loadState() {
    var r = normalise(root.CSI_EVENTS);
    state.events = r.events;
    state.problems = r.problems;
    state.now = getNow();
    return state;
  }


  /* ==========================================================================
     7  DOM HELPERS (text is always set with textContent, never as HTML)
     ========================================================================== */
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function hidden(text) { return el('span', 'visually-hidden', text); }

  // Big date: weekday, number, month (and the year when it is not this year).
  function fillDate(node, ymd, now, label) {
    var p = parts(ymd);
    clear(node);
    node.classList.add('is-date');
    node.classList.remove('is-note');
    node.appendChild(el('span', 'date-dow', label || p.dow));
    node.appendChild(el('span', 'date-num', String(p.d)));
    node.appendChild(el('span', 'date-month', p.month + (p.y !== now.y ? ' ' + p.y : '')));
    node.setAttribute('aria-label', fmtDate(ymd));
  }

  function connectNote(next) {
    if (next.kind === 'confirmed') {
      var e = next.event, bits = [fmtTimeRange(e.start, e.end)];
      var place = placeLine(e);
      var s = 'Confirmed. ' + bits[0] + (place ? ' at ' + place : '') + '.';
      return e.note ? s + ' ' + e.note : s;
    }
    if (next.afterBreak) return 'Back after the usual December and January break. Date to be confirmed.';
    return 'Expected date, to be confirmed. Usually from 12 PM.';
  }

  function pastEvents(events, now) {
    return events.filter(function (e) { return !e.cancelled && isPast(e, now); })
                 .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.start < b.start ? 1 : -1); });
  }

  function download(text, filename) {
    var blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = el('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }


  /* ==========================================================================
     8  HOME PAGE RENDERING
     ========================================================================== */
  function renderHome() {
    var svc = $('[data-next-service]');
    var con = $('[data-next-connect]');
    var rec = $('[data-recent]');
    if (!svc && !con && !rec) return;
    var now = state.now;

    if (svc) {
      var s = nextService(now);
      if (s) fillDate(svc, s.date, now, s.isToday ? 'Today' : null);
    }
    if (con) {
      var next = nextYouthConnect(state.events, now);
      if (next) {
        fillDate(con, next.date, now, next.isToday ? 'Today' : null);
        var note = $('[data-connect-note]');
        if (note) note.textContent = connectNote(next);
      }
    }
    if (rec && !state.problems.some(function (p) { return /did not load|not a list/.test(p); })) {
      var past = pastEvents(state.events, now).slice(0, 3);
      clear(rec);
      if (!past.length) {
        var li0 = el('li', 'recent-item');
        li0.appendChild(el('span', 'recent-name', 'Past events will appear here.'));
        rec.appendChild(li0);
      }
      past.forEach(function (e) {
        var li = el('li', 'recent-item');
        var t = el('time', 'recent-date', fmtDate(e.date));
        t.setAttribute('datetime', e.date);
        li.appendChild(t);
        li.appendChild(el('span', 'recent-name', e.title));
        var place = placeLine(e);
        li.appendChild(el('span', 'recent-place', fmtTime(e.start) + (place ? ', ' + place : '')));
        rec.appendChild(li);
      });
    }
  }


  /* ==========================================================================
     9  EVENTS PAGE RENDERING
     ========================================================================== */
  var cal = { y: 0, m: 0, minIdx: 0, maxIdx: 0 };

  function renderProblems() {
    var main = $('.events-main');
    if (!main) return;
    var old = $('.events-error', main);
    if (old) old.parentNode.removeChild(old);
    if (!state.problems.length) return;
    var shown = state.problems.slice(0, 3).join(' ');
    var more = state.problems.length > 3 ? ' And ' + (state.problems.length - 3) + ' more.' : '';
    var p = el('p', 'events-error', 'Some events could not be shown. ' + shown + more);
    p.setAttribute('role', 'alert');
    var hero = $('.events-hero', main);
    if (hero && hero.nextSibling) main.insertBefore(p, hero.nextSibling); else main.appendChild(p);
  }

  function renderNextUp() {
    var card = $('[data-next-card]');
    if (!card) return;
    var now = state.now;
    var next = nextYouthConnect(state.events, now);
    clear(card);
    if (!next) {
      card.appendChild(el('p', 'events-empty', 'No upcoming Youth Connect is listed yet. Message us on Instagram and we will tell you the next date.'));
      return;
    }
    card.appendChild(el('p', 'next-status', next.kind === 'confirmed' ? 'Confirmed' : 'Expected, date to be confirmed'));

    var date = el('p', 'next-date');
    var p = parts(next.date);
    date.appendChild(el('span', 'date-dow', p.dow));
    date.appendChild(el('span', 'date-num', String(p.d)));
    date.appendChild(el('span', 'date-month', p.month + (p.y !== now.y ? ' ' + p.y : '')));
    date.setAttribute('aria-label', fmtDate(next.date));
    card.appendChild(date);

    var body = el('div', 'next-body');
    if (next.kind === 'confirmed') {
      var e = next.event;
      body.appendChild(el('h3', 'next-name', e.title));
      var bits = [fmtTimeRange(e.start, e.end)];
      var place = placeLine(e);
      body.appendChild(el('p', 'next-meta', bits[0] + (place ? ' at ' + place + '.' : '.') + (e.note ? ' ' + e.note : '')));
      var actions = el('div', 'next-actions');
      var add = el('button', 'btn btn-primary', 'Add to my calendar');
      add.type = 'button';
      add.addEventListener('click', function () { download(buildICS([e]), icsFilename(e)); });
      actions.appendChild(add);
      if (e.link) {
        var more = el('a', 'btn', 'More details');
        more.href = e.link; more.target = '_blank'; more.rel = 'noopener';
        more.appendChild(hidden(' (opens in a new tab)'));
        actions.appendChild(more);
      }
      body.appendChild(actions);
    } else {
      body.appendChild(el('h3', 'next-name', 'Youth Connect'));
      var msg = next.afterBreak
        ? 'Back after the usual December and January break. It is usually on the third Sunday, after the service, from about 12 PM. The venue changes, so message us before you come.'
        : 'Usually on the third Sunday, after the service, from about 12 PM. The venue changes, so message us before you come.';
      body.appendChild(el('p', 'next-meta', msg));
      var act2 = el('div', 'next-actions');
      var ig = el('a', 'btn btn-primary', 'Message us on Instagram');
      ig.href = INSTAGRAM_URL; ig.target = '_blank'; ig.rel = 'noopener';
      ig.appendChild(hidden(' (opens in a new tab)'));
      act2.appendChild(ig);
      body.appendChild(act2);
    }
    card.appendChild(body);
  }

  function calendarBounds() {
    var now = state.now;
    var min = monthIndex(now.y, now.m);
    state.events.forEach(function (e) {
      var p = parts(e.date); var i = monthIndex(p.y, p.m);
      if (i < min) min = i;
    });
    return { min: min, max: monthIndex(now.y, now.m) + 12 };
  }

  function renderCalendar() {
    var root_ = $('[data-calendar]');
    if (!root_) return;
    var grid = $('[data-cal-grid]', root_);
    var label = $('[data-cal-month]', root_);
    var prev = $('[data-cal-prev]', root_);
    var next = $('[data-cal-next]', root_);
    var brk = $('[data-cal-break]', root_);
    var now = state.now;

    var title = MONTHS[cal.m - 1] + ' ' + cal.y;
    if (label) label.textContent = title;
    if (prev) prev.disabled = monthIndex(cal.y, cal.m) <= cal.minIdx;
    if (next) next.disabled = monthIndex(cal.y, cal.m) >= cal.maxIdx;

    clear(grid);
    grid.appendChild(el('caption', 'visually-hidden', 'Calendar for ' + title));
    var thead = el('thead'); var hr = el('tr');
    WEEKDAYS_SHORT.forEach(function (d) { var th = el('th', '', d); th.scope = 'col'; hr.appendChild(th); });
    thead.appendChild(hr); grid.appendChild(thead);

    var tbody = el('tbody');
    var monthHasEvent = false;
    monthGrid(cal.y, cal.m).forEach(function (week) {
      var tr = el('tr');
      week.forEach(function (cell) {
        var td = el('td', 'cal-day' + (cell.inMonth ? '' : ' is-out') + (cell.ymd === now.ymd ? ' is-today' : ''));
        var num = el('span', 'cal-num', String(parts(cell.ymd).d));
        if (cell.ymd === now.ymd) num.appendChild(hidden(' today'));
        td.appendChild(num);
        if (cell.inMonth) {
          entriesForDate(state.events, cell.ymd, now).forEach(function (en) {
            var node;
            if (en.kind === 'expected') {
              node = el('span', 'cal-event is-expected', 'Youth Connect (expected)');
              node.appendChild(hidden(', date to be confirmed'));
            } else {
              monthHasEvent = true;
              var e = en.event;
              var text = fmtTime(e.start) + ' ' + e.title;
              if (en.kind === 'confirmed' && e.link) {
                node = el('a', 'cal-event is-confirmed', text);
                node.href = e.link; node.target = '_blank'; node.rel = 'noopener';
                node.appendChild(hidden(' (opens in a new tab)'));
              } else {
                node = el('span', 'cal-event ' + (en.kind === 'cancelled' ? 'is-cancelled' : 'is-confirmed'), text);
                if (en.kind === 'cancelled') node.appendChild(hidden(', cancelled'));
              }
            }
            td.appendChild(node);
          });
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    grid.appendChild(tbody);

    if (brk) {
      var inBreak = isBreakMonth(cal.m) && !monthHasEvent;
      if (inBreak) {
        var back = returnDate(ymdOf(cal.y, cal.m, 1));
        brk.textContent = 'Youth Connect usually takes a break in December and January.' +
          (back ? ' The next one is expected on ' + fmtDate(back) + ', date to be confirmed.' : '');
        brk.hidden = false;
      } else {
        brk.hidden = true;
      }
    }
  }

  function initCalendar() {
    var root_ = $('[data-calendar]');
    if (!root_) return;
    var now = state.now;
    var b = calendarBounds();
    cal.y = now.y; cal.m = now.m; cal.minIdx = b.min; cal.maxIdx = b.max;
    function go(delta) {
      var idx = monthIndex(cal.y, cal.m) + delta;
      if (idx < cal.minIdx || idx > cal.maxIdx) return;
      var mm = fromMonthIndex(idx); cal.y = mm.y; cal.m = mm.m;
      renderCalendar();
    }
    var prev = $('[data-cal-prev]', root_), next = $('[data-cal-next]', root_);
    if (prev) prev.addEventListener('click', function () { go(-1); });
    if (next) next.addEventListener('click', function () { go(1); });
    renderCalendar();
  }

  function renderPast() {
    var list = $('[data-past-list]');
    if (!list) return;
    var past = pastEvents(state.events, state.now);
    clear(list);
    if (!past.length) {
      list.appendChild(el('p', 'events-empty', 'Past events will appear here.'));
      return;
    }
    var years = [];
    past.forEach(function (e) {
      var y = parts(e.date).y;
      if (years.indexOf(y) === -1) years.push(y);
    });
    years.forEach(function (y) {
      var sec = el('section', 'past-year');
      var h = el('h3', 'past-year-title', String(y));
      sec.appendChild(h);
      var ul = el('ul', 'past-list');
      past.filter(function (e) { return parts(e.date).y === y; }).forEach(function (e) {
        var li = el('li', 'past-card');
        var t = el('time', 'past-date', fmtDate(e.date, false));
        t.setAttribute('datetime', e.date);
        li.appendChild(t);
        li.appendChild(el('p', 'past-name', e.title));
        var place = placeLine(e);
        li.appendChild(el('p', 'past-place', fmtTimeRange(e.start, e.end) + (place ? ' at ' + place : '')));
        if (e.note) li.appendChild(el('p', 'past-note', e.note));
        ul.appendChild(li);
      });
      sec.appendChild(ul);
      list.appendChild(sec);
    });
  }

  function renderEvents() {
    renderProblems();
    renderNextUp();
    initCalendar();
    renderPast();
  }


  /* ==========================================================================
     10  ADD-EVENT HELPER (events.html#add)
     ========================================================================== */
  var FIELDS = ['title', 'date', 'start', 'end', 'venue', 'address', 'note', 'link'];

  function initHelper() {
    var box = $('[data-helper]');
    if (!box) return;
    var form = $('[data-helper-form]', box);
    var code = $('[data-helper-code]', box);
    var status = $('[data-helper-status]', box);
    var copyBtn = $('[data-helper-copy]', box);
    var icsBtn = $('[data-helper-ics]', box);
    var resetBtn = $('[data-helper-reset]', box);
    var heading = $('h2', box);
    var touched = {};
    var PLACEHOLDER = 'Fill in the form and the block will appear here.';
    var current = null;

    function reveal() {
      var on = (root.location && root.location.hash === '#add');
      if (on && box.hidden) {
        box.hidden = false;
        if (box.scrollIntoView) box.scrollIntoView({ block: 'start' });
        if (heading && heading.focus) heading.focus({ preventScroll: true });
      } else if (!on) {
        box.hidden = true;
      }
    }

    function readFields() {
      var o = {};
      FIELDS.forEach(function (f) { var inp = form.elements[f]; o[f] = inp ? inp.value : ''; });
      return o;
    }

    function refresh() {
      var r = validateFields(readFields());
      FIELDS.forEach(function (f) {
        var wrap = form.elements[f] && form.elements[f].closest('.field');
        var msg = $('[data-error-for="' + f + '"]', form);
        var show = touched[f] && r.errors[f];
        if (wrap) wrap.classList.toggle('is-invalid', !!show);
        if (form.elements[f]) form.elements[f].setAttribute('aria-invalid', show ? 'true' : 'false');
        if (msg) msg.textContent = show ? r.errors[f] : '';
      });
      var ok = Object.keys(r.errors).length === 0;
      if (ok) {
        var ids = state.events.map(function (e) { return e.id; });
        current = r.values;
        code.textContent = buildBlock(r.values, ids);
      } else {
        current = null;
        code.textContent = PLACEHOLDER;
      }
      if (copyBtn) copyBtn.disabled = !ok;
      if (icsBtn) icsBtn.disabled = !ok;
      return ok;
    }

    FIELDS.forEach(function (f) {
      var inp = form.elements[f];
      if (!inp) return;
      inp.addEventListener('input', function () { touched[f] = true; refresh(); });
      inp.addEventListener('blur', function () { touched[f] = true; refresh(); });
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      FIELDS.forEach(function (f) { touched[f] = true; });
      var ok = refresh();
      if (status) status.textContent = ok ? 'The block is ready. Copy it, then paste it above the closing ]; in events-data.js.'
                                           : 'Fix the highlighted fields and the block will appear.';
      if (!ok) {
        var bad = FIELDS.filter(function (f) { return validateFields(readFields()).errors[f]; })[0];
        if (bad && form.elements[bad]) form.elements[bad].focus();
      }
    });
    if (copyBtn) copyBtn.addEventListener('click', function () {
      if (!current) return;
      var text = code.textContent;
      function done(okay) {
        if (status) status.textContent = okay ? 'Copied. Paste it above the closing ]; in events-data.js.'
                                              : 'Could not copy automatically. Select the block and copy it by hand.';
      }
      if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        try {
          var range = document.createRange(); range.selectNodeContents(code);
          var sel = root.getSelection(); sel.removeAllRanges(); sel.addRange(range);
          done(document.execCommand('copy'));
        } catch (e) { done(false); }
      }
    });
    if (icsBtn) icsBtn.addEventListener('click', function () {
      if (!current) return;
      var ev = {}; Object.keys(current).forEach(function (k) { ev[k] = current[k]; });
      ev.id = ev.date + '-' + (slugify(ev.title) || 'event');
      download(buildICS([ev]), icsFilename(ev));
      if (status) status.textContent = 'Downloaded a preview calendar file. Open it to check the time and place.';
    });
    if (resetBtn) resetBtn.addEventListener('click', function () {
      form.reset(); touched = {}; refresh();
      if (status) status.textContent = '';
    });

    root.addEventListener('hashchange', reveal);
    reveal();
    refresh();
  }


  /* ==========================================================================
     11  START-UP AND EXPORTS
     ========================================================================== */
  function guard(name, fn) {
    try { fn(); } catch (err) { if (root.console && console.warn) console.warn('events.js: ' + name + ' failed', err); }
  }

  function init() {
    guard('load', loadState);
    if (state.problems.length && root.console && console.warn) console.warn('events.js: ' + state.problems.join(' | '));
    guard('home', renderHome);
    guard('events', renderEvents);
    guard('helper', initHelper);
    try { document.dispatchEvent(new CustomEvent('csi:events-ready')); } catch (e) { /* older browsers */ }
  }

  var api = {
    TZ: TZ,
    sydneyNow: sydneyNow, makeNow: makeNow, sydneyToUtc: sydneyToUtc, offsetMinutes: offsetMinutes,
    thirdSunday: thirdSunday, expectedYouthConnects: expectedYouthConnects, serviceDates: serviceDates,
    addDays: addDays, dayOfWeek: dayOfWeek, isRealDate: isRealDate, isTime: isTime, monthGrid: monthGrid,
    fmtDate: fmtDate, fmtTime: fmtTime, fmtTimeRange: fmtTimeRange, slugify: slugify,
    validateFields: validateFields, normalise: normalise,
    nextService: nextService, nextYouthConnect: nextYouthConnect, entriesForDate: entriesForDate,
    isPast: isPast, returnDate: returnDate, breakBetween: breakBetween,
    buildICS: buildICS, buildBlock: buildBlock, foldLine: foldLine, icsFilename: icsFilename,
    state: state, init: init
  };

  root.CSI = root.CSI || {};
  root.CSI.events = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (hasDOM) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
