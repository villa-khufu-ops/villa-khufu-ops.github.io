// Villa Khufu – Aiosell -> Operations app room sync (cloud version, runs on GitHub Actions every 10 minutes)
// Aiosell is READ ONLY: this script only reads the Room Status Report and the Arrival Report.
// Log-ins come from GitHub Secrets (AIOSELL_USER, AIOSELL_PASS, APP_USER, APP_PASS) and are never printed.
// The browser session is kept between runs ENCRYPTED (key = the secrets), so it logs in only when Aiosell asks.
// Usage:
//   node sync/sync.js        normal run (writes changes)
//   node sync/sync.js --dry  test run (shows changes, writes nothing)

const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const DIR = __dirname;
const STATE = path.join(DIR, '.state', 'session.enc');
const ENV = process.env;
const AIOSELL_URL = 'https://pms.aiosell.com/reports/bc25795482';
const PUSH_URL = 'https://script.google.com/macros/s/AKfycbxxsljca60rNfE7R-3LLixkoW6SSsJamPLITTp4AwCWv_XbmmkFfOB6-jvEledGnjB-/exec';
const APP_URL = 'https://villa-khufu-ops.github.io/';
const DRY = process.argv.includes('--dry');

function stamp() {
  return new Date().toLocaleString('en-GB', { timeZone: 'Africa/Cairo' });
}
function log(msg) {
  // the repo is public, so its run logs are too: never log passwords, guest names or notes – only room numbers
  let line = `[${stamp()}]${DRY ? ' [تجربة]' : ''} ${msg}\n`;
  for (const k of ['AIOSELL_USER', 'AIOSELL_PASS', 'APP_USER', 'APP_PASS']) if (ENV[k]) line = line.split(ENV[k]).join('***');
  process.stdout.write(line);
}
const todayCairo = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

// hard stop so a stuck run never blocks the next one
setTimeout(() => { log('خطأ: الدورة أخدت أكتر من 7 دقايق واتقفلت'); process.exit(2); }, 7 * 60 * 1000).unref();

// ---------- browser + encrypted session ----------
let BROWSER = null;
const stateKey = () => crypto.scryptSync(String(ENV.AIOSELL_PASS || '') + '|' + String(ENV.APP_PASS || ''), 'villa-khufu-sync', 32);
function loadState() {
  try {
    const b = fs.readFileSync(STATE);
    const d = crypto.createDecipheriv('aes-256-gcm', stateKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch (_) { return undefined; }
}
async function saveState(ctx) {
  try {
    const st = Buffer.from(JSON.stringify(await ctx.storageState()), 'utf8');
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', stateKey(), iv);
    const enc = Buffer.concat([c.update(st), c.final()]);
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    fs.writeFileSync(STATE, Buffer.concat([iv, c.getAuthTag(), enc]));
  } catch (_) {}
}
async function openContext() {
  if (!BROWSER) BROWSER = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--enable-automation'], args: ['--disable-blink-features=AutomationControlled'] });
  return BROWSER.newContext({
    viewport: { width: 1440, height: 900 }, locale: 'en-US', timezoneId: 'Africa/Cairo',
    bypassCSP: true, // the app's security policy blocks the script's page checks otherwise
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    storageState: loadState(),
  });
}

// signs the app (Firebase) in with APP_USER / APP_PASS when the saved session is gone
async function appSignIn(page) {
  await page.waitForFunction(() => window.firebase && firebase.apps && firebase.apps.length, null, { timeout: 60000 });
  const uid = await page.evaluate(() => new Promise((res) => {
    const un = firebase.auth().onAuthStateChanged((u) => { un(); res(u ? u.uid : null); });
    setTimeout(() => res(null), 20000);
  }));
  if (uid) return uid;
  if (!ENV.APP_USER || !ENV.APP_PASS) throw new Error('ناقص APP_USER أو APP_PASS في GitHub Secrets');
  const r = await page.evaluate(async ({ u, p }) => {
    try { const c = await firebase.auth().signInWithEmailAndPassword(u.includes('@') ? u : u + '@villakhufu.app', p); return { uid: c.user.uid }; }
    catch (e) { return { err: String(e && e.code || e) }; }
  }, { u: ENV.APP_USER.trim().toLowerCase(), p: ENV.APP_PASS });
  if (!r.uid) throw new Error('تسجيل الدخول على الأبلكيشن فشل (' + r.err + ') · راجع APP_USER و APP_PASS');
  return r.uid;
}

// ---------- Aiosell ----------
async function isLoginPage(page) {
  if (/login|signin|auth/i.test(page.url())) return true;
  return page.locator('input[type="password"]').first().isVisible().catch(() => false);
}

// logs in to Aiosell with AIOSELL_USER / AIOSELL_PASS (only reads: Aiosell is never changed)
async function aiosellLogin(page) {
  if (!ENV.AIOSELL_USER || !ENV.AIOSELL_PASS) throw new Error('ناقص AIOSELL_USER أو AIOSELL_PASS في GitHub Secrets');
  if (!(await isLoginPage(page))) {
    await page.context().clearCookies();
    await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (_) {} }).catch(() => {});
    await page.goto(AIOSELL_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('input[type="password"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  }
  const pass = page.locator('input[type="password"]').first();
  // the reports page may not send a signed-out visitor to the log-in form by itself: try a log-in button, then the usual log-in addresses
  if (!(await pass.isVisible().catch(() => false))) {
    const o = new URL(AIOSELL_URL).origin, tries = [null, 'https://live.aiosell.com/', o + '/login', o + '/', o + '/#/login', 'https://live.aiosell.com/login', 'https://live.aiosell.com/'];
    for (const u of tries) {
      if (u) await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await tryClick(page.getByRole('button', { name: /log\s*in|sign\s*in|login/i }), 3000);
      await tryClick(page.getByRole('link', { name: /log\s*in|sign\s*in|login/i }), 3000);
      await pass.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const n = await page.locator('input').count().catch(() => 0);
      log('تشخيص الدخول: ' + page.url() + ' · العنوان: ' + (await page.title().catch(() => '')) + ' · خانات: ' + n);
      if (await pass.isVisible().catch(() => false)) break;
    }
  }
  if (!(await pass.isVisible().catch(() => false))) {
    await page.screenshot({ path: path.join(DIR, 'login-page.png') }).catch(() => {});
    throw new Error('مش لاقي صفحة تسجيل الدخول بتاعة Aiosell · ' + page.url());
  }
  await page.screenshot({ path: path.join(DIR, 'login-page.png') }).catch(() => {}); // empty login form, for troubleshooting
  const user = page.locator('input[type="email"], input[name*="user" i], input[name*="email" i], input[formcontrolname*="user" i], input[formcontrolname*="email" i], input[type="text"]').first();
  await user.fill(ENV.AIOSELL_USER);
  await pass.fill(ENV.AIOSELL_PASS);
  const btn = page.getByRole('button', { name: /log\s*in|sign\s*in|submit|continue/i });
  if (!(await tryClick(btn, 4000))) await pass.press('Enter');
  await page.waitForTimeout(8000);
  if (await isLoginPage(page)) {
    await page.locator('input').evaluateAll((l) => l.forEach((i) => { i.value = ''; })).catch(() => {});
    await page.screenshot({ path: path.join(DIR, 'login-failed.png') }).catch(() => {});
    throw new Error('Aiosell رفض تسجيل الدخول · راجع AIOSELL_USER و AIOSELL_PASS (أو Aiosell طالب كود تأكيد)');
  }
  log('اتعمل تسجيل دخول على Aiosell');
  await page.goto(AIOSELL_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
}

async function tryClick(locator, timeout = 4000) {
  try { await locator.first().click({ timeout }); return true; } catch (_) { return false; }
}

async function selectReport(page, name) {
  const re = new RegExp('^\\s*' + name.replace(/\s+/g, '\\s*') + '\\s*$', 'i');
  // Aiosell uses an ng-select box (options open in a panel attached to <body>)
  for (let attempt = 0; attempt < 3; attempt++) {
    const box = page.locator('ng-select.select-report .ng-select-container, ng-select .ng-select-container').first();
    await box.waitFor({ state: 'visible', timeout: 20000 });
    await box.click();
    await page.keyboard.type(name.split(' ').slice(0, 2).join(' '), { delay: 40 }).catch(() => {});
    try {
      const opt = page.locator('ng-dropdown-panel .ng-option').filter({ hasText: re }).first();
      await opt.waitFor({ state: 'visible', timeout: 8000 });
      await opt.click();
    } catch (_) {
      if (attempt === 2) break;
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(2000);
      continue;
    }
    await page.waitForTimeout(800);
    // press Submit to load the report
    await tryClick(page.getByRole('button', { name: /^\s*Submit\s*$/i }), 5000);
    return;
  }
  await dumpPage(page);
  throw new Error(`مش لاقي اختيار ${name} (اتحفظ debug-aiosell.html)`);
}

const selectRoomStatus = (page) => selectReport(page, 'Room Status Report');

// saves the page structure for troubleshooting – tables (guest data) are removed first
async function dumpPage(page) {
  try {
    const html = await page.evaluate(() => {
      const c = document.body.cloneNode(true);
      c.querySelectorAll('table, script, style, svg, img').forEach((e) => e.remove());
      return c.outerHTML;
    });
    fs.writeFileSync(path.join(DIR, 'debug-aiosell.html'), html.slice(0, 400000));
  } catch (_) {}
}

async function readTable(page) {
  return page.evaluate(() => {
    const t = [...document.querySelectorAll('table')].find((t) => /HouseKeeping/i.test(t.innerText));
    if (!t) return null;
    const date = (s) => ((s || '').match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
    const hr = (t.tHead && t.tHead.rows[t.tHead.rows.length - 1]) || t.rows[0];
    const hs = [...hr.cells].map((c) => (c.innerText || '').trim());
    const find = (re, def) => { const i = hs.findIndex((h) => re.test(h)); return i >= 0 ? i : def; };
    const ix = {
      room: find(/^room(\s*no\.?)?$|room\s*no/i, 0),
      status: find(/^status$/i, 2),
      pax: find(/^pax$|guests?|adults?/i, 3),
      meal: find(/meal/i, 4),
      in: find(/check\s*-?\s*in/i, 9),
      out: find(/check\s*-?\s*out/i, 10),
      bk: find(/booking\s*id/i, -1),
    };
    const body = t.tBodies.length ? [...t.tBodies].flatMap((b) => [...b.rows]) : [...t.rows].slice(1);
    // only the needed columns are read – guest names are never touched
    const rows = body.map((tr) => {
      const c = [...tr.cells].map((td) => (td.innerText || '').trim());
      const room = ((c[ix.room] || '').match(/\b\d{3}\b/) || [''])[0];
      const pax = parseInt(c[ix.pax], 10);
      // the booking number (not personal data) lets the app follow a guest who moves to another room
      const bk = ix.bk >= 0 ? ((c[ix.bk] || '').match(/[A-Za-z0-9-]{3,40}/) || [''])[0] : '';
      return { room, status: c[ix.status] || '', pax: Number.isFinite(pax) ? pax : null, meal: c[ix.meal] || '', in: date(c[ix.in]), out: date(c[ix.out]), bk };
    }).filter((r) => r.room);
    return { rows, diag: `أعمدة=[${hs.join(' | ')}] صفوف=${body.length} أول خانة رقم الغرفة=[${body.slice(0, 4).map((tr) => ((tr.cells[ix.room] || {}).innerText || '').trim().slice(0, 15)).join(' , ')}]` };
  });
}

async function readAiosell(ctx) {
  const page = await ctx.newPage();
  const bad = [];
  page.on('response', (r) => { if (r.status() >= 400 && /aiosell/i.test(r.url())) bad.push(r.status() + ' ' + r.url().split('?')[0].slice(-60)); });
  try {
    await page.goto(AIOSELL_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(8000);
    // logged out shows either the login page or the report page with 401 errors and an empty list
    if ((await isLoginPage(page)) || bad.some((b) => /^401/.test(b))) { bad.length = 0; await aiosellLogin(page); }

    let rows = null;
    for (let attempt = 1; attempt <= 2 && !rows; attempt++) {
      await selectRoomStatus(page);
      try {
        await page.waitForFunction(
          () => [...document.querySelectorAll('table')].some((t) => /HouseKeeping/i.test(t.innerText)),
          null, { timeout: 15000 });
        await page.waitForTimeout(1500);
        const res = await readTable(page);
        if (res) { rows = res.rows; if (!rows.length || DRY) log('تشخيص الجدول: ' + res.diag.replace(/ أول خانة.*$/, '')); }
      } catch (_) { /* retry once */ }
    }
    if (!rows) {
      await page.screenshot({ path: path.join(DIR, 'error-aiosell.png') }).catch(() => {});
      throw new Error('جدول Room Status مظهرش في Aiosell (اتحفظت صورة error-aiosell.png)');
    }
    return rows.map((r) => ({ ...r, notes: null }));
  } catch (e) {
    const opts = await page.evaluate(() => [...document.querySelectorAll('ng-dropdown-panel .ng-option')].map((o) => o.innerText.trim()).slice(0, 40)).catch(() => []);
    log(`تشخيص: اختيارات القايمة=${opts.length} [${opts.join(' | ')}] · أخطاء السيرفر=${bad.length} [${bad.slice(0, 5).join(' , ')}] · ${page.url()}`);
    throw e;
  } finally {
    await page.close().catch(() => {});
  }
}

// ---------- tomorrow's arrivals (Arrival Report with tomorrow's date) ----------
const tomorrowCairo = () => {
  const t = new Date(todayCairo() + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};
async function readTomorrow(ctx) {
  const T = tomorrowCairo();
  const page = await ctx.newPage();
  try {
    await page.goto(AIOSELL_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(8000);
    if (await isLoginPage(page)) await aiosellLogin(page);
    const dates = page.locator('input[type="date"]');
    if ((await dates.count()) < 2) throw new Error('مش لاقي خانات التاريخ في تقرير الوصول');
    for (let attempt = 1; attempt <= 2; attempt++) {
      await dates.nth(0).fill(T);
      await dates.nth(1).fill(T);
      await page.waitForTimeout(500);
      await tryClick(page.getByRole('button', { name: /^\s*Submit\s*$/i }), 5000);
      await page.waitForTimeout(7000);
      const res = await page.evaluate((T) => {
        const dmy = T.split('-').reverse().join('-'); // 2026-11-04 -> 04-11-2026
        const t = [...document.querySelectorAll('table')].find((x) => /Special Comments/i.test(x.innerText) || /Checkin/i.test(x.innerText));
        if (!t) return { rows: [], noTable: true };
        const hr = (t.tHead && t.tHead.rows[t.tHead.rows.length - 1]) || t.rows[0];
        const hs = [...hr.cells].map((c) => (c.innerText || '').replace(/\s+/g, ' ').trim());
        const ix = (re) => hs.findIndex((h) => re.test(h));
        const iR = ix(/^Room No/i), iP = ix(/^PAX/i), iI = ix(/^Checkin/i), iO = ix(/^Checkout/i), iM = ix(/^Rateplan/i), iC = ix(/Special Comments/i);
        const body = t.tBodies.length ? [...t.tBodies].flatMap((b) => [...b.rows]) : [...t.rows].slice(1);
        const toIso = (s) => { const m = (s || '').match(/(\d{2})-(\d{2})-(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ((s || '').match(/\d{4}-\d{2}-\d{2}/) || [''])[0]; };
        // only these columns are read – guest names, phones, e-mails and IDs are never touched
        const rows = body.map((tr) => {
          const c = [...tr.cells].map((td) => (td.innerText || '').trim());
          return { room: ((c[iR] || '').match(/\b\d{3}\b/) || [''])[0], pax: parseInt(c[iP], 10), in: toIso(c[iI]), out: toIso(c[iO]), meal: c[iM] || '', comment: iC >= 0 ? (c[iC] || '') : '' };
        }).filter((r) => r.in);
        return { rows, stale: rows.some((r) => r.in !== T), dmy, heads: hs.join(' | ') };
      }, T);
      if (DRY && res.heads) log('أعمدة تقرير الوصول: [' + res.heads + ']');
      if (!res.noTable && !res.stale) return { T, rows: res.rows };
      if (res.noTable && attempt === 2) return { T, rows: [] }; // no table after submit = no arrivals
    }
    throw new Error('تقرير وصول بكرة ما اتحمّلش');
  } finally {
    await page.close().catch(() => {});
  }
}

function mapPlan(meal) {
  const w = (meal || '').trim().split(/\s+/)[0].toUpperCase();
  return { BB: 'BB', CP: 'BB', HB: 'HB', MAP: 'HB', FB: 'FB', AP: 'FB', RO: 'RO', EP: 'RO' }[w] || null;
}

// ---------- App / Firestore ----------
async function applyToApp(ctx, aiosellRows, tmr) {
  const page = await ctx.newPage();
  try {
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await appSignIn(page);

    return await page.evaluate(async ({ A, TODAY, DRY, TMR }) => {
      const db = firebase.firestore();
      const uid = firebase.auth().currentUser.uid;
      const R = {};
      (await db.collection('rooms').get()).forEach((d) => { R[d.id] = d.data(); });

      // open bills are read only for the rooms that might be checked out this round (saves the free daily reads)
      const unpaid = new Set(); const BILLS = {};
      const addBill = (col, d) => {
        const x = d.data();
        if (x.paid !== false || x.void === true || x.st === 'cancel' || x.room == null) return;
        // a pickup booked for the guest arriving next belongs to that guest, not to the one leaving
        if (x.preArr && R[String(x.room)] && (x.stayIn || '') !== (R[String(x.room)].in || '')) return;
        unpaid.add(String(x.room));
        (BILLS[String(x.room)] = BILLS[String(x.room)] || []).push({ c: col[0], id: d.id.slice(0, 5), k: x.kind || x.dest || '', d: x.d, in: x.stayIn || null, pre: !!x.preArr, mv: x.movedFrom || null, t: x.total != null ? x.total : x.price, tr: x.tour && x.tour.tr ? x.tour.date : null, st: x.st || '' });
      };
      const loadUnpaid = async (rooms) => {
        for (const k of rooms) for (const col of ['orders', 'laundry']) {
          (await db.collection(col).where('room', '==', k).where('paid', '==', false).get()).forEach((d) => addBill(col, d));
        }
      };

      // rooms with an open to-do that reception still has to enter in Aiosell
      const pending = new Set();
      // (the old aio to-do list is no longer used)

      // the day (local) a room was checked out: a booking that started before that day is the guest who already left,
      // a booking that started that day or later is a new guest who came into the cleaned room
      const coDay = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
      const upd = {}; const logs = [];
      const rep = { in: [], out: [], arrAdd: [], arrDel: [], plan: [], dates: [], pax: [], notes: [], skip: [] };
      const put = (room, data) => { upd[room] = Object.assign(upd[room] || {}, data); };
      const addLog = (room, type, reason) =>
        logs.push({ d: TODAY, at: Date.now(), room, type, by: uid, w: null, reason, src: 'aiosell' });
      // v128: a 6-digit guest code per stay (room-service orders and chat from the guest page need it)
      // codes must be unique among occupied rooms (two rooms with one code would let a guest order on the other room)
      const gkUsed = new Set(Object.values(R).filter((x) => x.status === 'occ' && x.gk).map((x) => x.gk));
      const gkNew = () => { let c; do { c = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)); } while (gkUsed.has(c)); gkUsed.add(c); return c; };
      const gkMoved = {};
      const checkout = (room, arrival) => {
        if (unpaid.has(room)) {
          rep.skip.push(`${room}: عليها فاتورة مش متدفعة، مخرجتهاش`);
          if (!R[room].coHold) put(room, { coHold: Date.now() }); // reception sees a red alert with the open checks
          return;
        }
        const data = { status: 'clean', in: null, out: null, plan: null, pax: null, notes: null, sofa: false, cleanReq: null, coHold: null, coAt: Date.now(), cleanAt: null, src: 'aiosell', bk: null, gk: null };
        // a stay-cleaning task still open on this room becomes a full departure cleaning for the same worker
        const ot = R[room].task;
        if (ot && ot.w) { data.task = { w: ot.w, st: 'new', at: Date.now(), ackAt: 0, next: 0, doneAt: 0 }; logs.push({ d: TODAY, at: Date.now(), room, type: 'assign', by: uid, w: ot.w, reason: 'خروج · تنظيف كامل', src: 'aiosell' }); }
        else if (ot) data.task = null;
        if (arrival) data.arrival = arrival;
        put(room, data);
        const arrToday = arrival || (R[room].arrival && R[room].arrival.in && R[room].arrival.in <= TODAY);
        addLog(room, 'checkout', 'خروج · تنظيف كامل' + (arrToday ? ' · وصول النهارده' : ''));
        rep.out.push(room);
      };

      // one row per room: Checked In > Assigned > empty
      const rank = (s) => (/checked\s*in/i.test(s) ? 2 : /assigned/i.test(s) ? 1 : 0);
      const byRoom = {};
      for (const a of A) if (!byRoom[a.room] || rank(a.status) > rank(byRoom[a.room].status)) byRoom[a.room] = a;
      {
        const cand = Object.keys(R).filter((k) => R[k].status === 'occ' && (!byRoom[k] || rank(byRoom[k].status) !== 2 || (byRoom[k].in && R[k].in && byRoom[k].in !== R[k].in)) || R[k].coHold);
        await loadUnpaid(cand);
      }

      // ---- room move: the booking that was checked in to room X is now checked in to room Y ----
      // its open bills (restaurant, minibar, tours, transfers, laundry, part payments) follow it to Y automatically
      rep.move = [];
      // a guest moved INTO a room that had a checkout earlier: that is a new guest for the room, not the one reception checked out
      const movedInto = async (room, since) => {
        if (rep.move.some((m) => m.split(' ')[0].split('←')[1] === room)) return true;
        let yes = false;
        (await db.collection('log').where('room', '==', room).where('type', '==', 'roomMove').get().catch(() => ({ forEach() {} })))
          .forEach((d) => { if ((d.data().at || 0) >= since) yes = true; });
        return yes;
      };
      const bkNow = {};
      for (const room of Object.keys(byRoom)) { const a = byRoom[room]; if (a.bk && rank(a.status) === 2) bkNow[a.bk] = room; }
      for (const [from, r] of Object.entries(R)) {
        const to = r.bk && r.status === 'occ' ? bkNow[r.bk] : null;
        if (!to || to === from || !R[to]) continue;
        // one booking with several rooms (a group): the guest did not move while the old room is still checked in on the same booking
        if (byRoom[from] && byRoom[from].bk === r.bk && rank(byRoom[from].status) === 2) continue;
        const stayTo = byRoom[to].in || r.in || null, stayFrom = r.in || null;
        let n = 0; const moves = [];
        for (const col of ['orders', 'laundry']) {
          (await db.collection(col).where('room', '==', from).get()).forEach((d) => {
            const x = d.data();
            if (x.paid === true || x.void === true || x.st === 'cancel' || (x.stayIn || null) !== stayFrom) return;
            moves.push([db.collection(col).doc(d.id), { room: to, stayIn: stayTo, movedFrom: from, movedAt: Date.now(), movedBy: uid }]); n++;
          });
        }
        const pays = [];
        (await db.collection('rpay').where('room', '==', from).get().catch(() => ({ forEach() {} }))).forEach((d) => {
          const x = d.data(); if (x.done || (x.stayIn || null) !== stayFrom) return;
          pays.push([db.collection('rpay').doc(d.id), { room: to, stayIn: stayTo }]);
        });
        if (!DRY && moves.length) { const b = db.batch(); for (const [ref, data] of moves) b.update(ref, data); await b.commit(); }
        if (!DRY && pays.length) { const b = db.batch(); for (const [ref, data] of pays) b.update(ref, data); await b.commit().catch(() => {}); }
        unpaid.delete(from);
        if (r.gk) { gkMoved[to] = r.gk; put(from, { gk: null }); r.gk = null; } // the guest keeps the same code in the new room; the old room loses it
        logs.push({ d: TODAY, at: Date.now(), room: to, type: 'roomMove', by: uid, w: null, reason: `النزيل اتنقل من غرفة ${from} لغرفة ${to} · ${n} فاتورة اتنقلت معاه`, src: 'aiosell' });
        rep.move.push(`${from}←${to} (${n})`);
      }

      // fix rooms that share one guest code (e.g. an old room kept the code after a move): the room that holds the booking now keeps it
      const gkGroups = {};
      for (const [room, x] of Object.entries(R)) if (x.status === 'occ' && x.gk && !(gkMoved[room])) (gkGroups[x.gk] = gkGroups[x.gk] || []).push(room);
      for (const [code, rooms] of Object.entries(gkGroups)) {
        if (rooms.length < 2) continue;
        const keep = rooms.find((rm) => R[rm].bk && bkNow[R[rm].bk] === rm) || rooms.sort()[0];
        for (const rm of rooms) if (rm !== keep) { put(rm, { gk: gkNew() }); rep.skip.push(`${rm}: كان ليه نفس كود غرفة ${keep} · اتعمله كود جديد`); }
      }

      for (const room of Object.keys(byRoom).sort()) {
        const a = byRoom[room]; const r = R[room];
        if (!r) { rep.skip.push(`${room}: مش موجودة في الأبلكيشن`); continue; }
        const occ = r.status === 'occ';
        const k = rank(a.status);
        const setPaxNotes = () => {
          if (a.pax != null && r.pax !== a.pax) { put(room, { pax: a.pax }); rep.pax.push(`${room}: ${a.pax}`); }
          if (a.notes && r.notes !== a.notes) { put(room, { notes: a.notes }); rep.notes.push(room); }
        };
        if (pending.has(room)) {
          if (occ && k > 0) setPaxNotes();
          rep.skip.push(`غرفة ${room} مستنية تتسجّل على Aiosell`);
          continue;
        }

        if (k === 2) { // Checked In
          if (!a.in || !a.out) { rep.skip.push(`${room}: تواريخ ناقصة في Aiosell`); continue; }
          if (occ) {
            if (r.in !== a.in || r.out !== a.out) { put(room, { in: a.in, out: a.out }); rep.dates.push(room); }
            if (a.bk && r.bk !== a.bk) put(room, { bk: a.bk });
            if (r.coHold && a.out > TODAY) put(room, { coHold: null }); // guest is still in the room: no checkout alert
            if (a.plan && r.plan !== a.plan) { put(room, { plan: a.plan }); rep.plan.push(`${room} ${a.plan}`); }
            setPaxNotes();
          } else if (r.status === 'maint') {
            rep.skip.push(`${room}: Checked In في Aiosell بس الغرفة صيانة في الأبلكيشن`);
          } else if (a.out <= TODAY) {
            rep.skip.push(`${room}: Aiosell لسه بيقول Checked In بس الخروج النهارده والأبلكيشن مخرّجها`);
          } else if (r.coAt && Date.now() - r.coAt < 36 * 3600000 && a.in < coDay(r.coAt)
                     && !(r.arrival && r.arrival.in === a.in)
                     && !(await movedInto(room, r.coAt))) {
            // reception checked this guest out in the app (early departure) and Aiosell isn't updated yet:
            // don't put the old guest back in the room, or the cleaned room would need cleaning again
            rep.skip.push(`${room}: الأبلكيشن عامل لها تشيك آوت بدري وAiosell لسه بيقول Checked In · سجّل الخروج على Aiosell`);
          } else {
            put(room, { status: 'occ', in: a.in, out: a.out, plan: a.plan, pax: a.pax, notes: (r.arrival && r.arrival.notes) || r.notes || null, sofa: false, cleanReq: null, task: null, arrival: null, src: 'aiosell', bk: a.bk || null, gk: gkMoved[room] || gkNew() });
            addLog(room, 'checkin', 'تشيك إن من Aiosell');
            rep.in.push(room);
          }
        } else if (k === 1) { // Assigned
          if (!a.in || a.in > TODAY) continue;
          const arr = { in: a.in, out: a.out || null, plan: a.plan, pax: a.pax, notes: (r.arrival && r.arrival.in === a.in && r.arrival.notes) || null, src: 'aiosell' };
          if (occ && r.in === a.in) {
            if (a.plan && !r.plan) { put(room, { plan: a.plan }); rep.plan.push(`${room} ${a.plan}`); }
            else rep.skip.push(`${room}: متسجلة تشيك إن في الأبلكيشن وAiosell لسه بيقول Assigned`);
            setPaxNotes();
          } else if (occ) {
            checkout(room, arr);
          } else {
            const cur = r.arrival || null;
            const same = cur && cur.in === arr.in && cur.out === arr.out && (cur.plan || null) === arr.plan &&
              (cur.pax ?? null) === arr.pax && (cur.notes || null) === arr.notes && cur.src === 'aiosell';
            if (!same) {
              const keep = cur && cur.in === arr.in ? { ready: cur.ready ?? null, readyAt: cur.readyAt ?? null } : {};
              put(room, { arrival: Object.assign({}, arr, keep) });
              rep.arrAdd.push(room);
            }
          }
        } else { // no guest
          if (occ) {
            if (r.in === TODAY && r.src === 'walkin') rep.skip.push(`${room}: walk-in اتعمله تشيك إن النهارده في الأبلكيشن ومش في Aiosell`);
            else checkout(room, null);
          } else if (r.arrival && r.arrival.in && r.arrival.in <= TODAY) {
            put(room, { arrival: null });
            rep.arrDel.push(room);
          }
        }
      }

      // today's arrivals in rooms where the guest who leaves today is still inside: Aiosell's today table shows only that guest,
      // so take them from last night's «arrivals tomorrow» list (prep/<today>.arr). Gone again by itself if the booking disappears
      // after the old guest leaves (no-guest branch above). Check-out is 12:00, check-in 14:00.
      {
        const pt = ((await db.collection('prep').doc(TODAY).get().catch(() => null)) || { data: () => ({}) }).data() || {};
        for (const room of Object.keys(pt.arr || {})) {
          const x = pt.arr[room], r = R[room];
          if (!r || !x || x.in !== TODAY) continue;
          if (!byRoom[room] || rank(byRoom[room].status) !== 2 || byRoom[room].in === TODAY) continue; // only while the system still has the leaving guest inside
          if (r.status === 'occ' && r.in === TODAY) continue; // the coming guest is already in
          const was = (upd[room] && 'arrival' in upd[room]) ? upd[room].arrival : r.arrival;
          if (was && was.in === TODAY) continue; // already shown
          if (upd[room] && upd[room].status === 'occ') continue; // checked in this round
          put(room, { arrival: { in: x.in, out: x.out || null, plan: x.plan || null, pax: x.pax ?? null, notes: x.notes || null, src: 'aiosell' } });
          rep.arrAdd.push(room);
        }
      }
      // today's arrival for a room that still has the guest who leaves today: Aiosell lists both, the room keeps the guest
      // inside, but reception must still see the coming guest in «وصول النهارده» (marked «الغرفة لسه مشغولة بالنزيل اللي قبله»)
      for (const a of A) {
        const room = a.room, r = R[room], cur = byRoom[room];
        if (!r || rank(a.status) !== 1 || !a.in || a.in > TODAY || !cur || cur === a || rank(cur.status) !== 2) continue;
        if (r.status !== 'occ' || r.in === a.in || (a.bk && a.bk === cur.bk)) continue;
        const was = (upd[room] && 'arrival' in upd[room]) ? upd[room].arrival : r.arrival;
        const arr = { in: a.in, out: a.out || null, plan: a.plan, pax: a.pax, notes: (was && was.in === a.in && was.notes) || null, src: 'aiosell' };
        const same = was && was.in === arr.in && was.out === arr.out && (was.plan || null) === arr.plan && (was.pax ?? null) === arr.pax && was.src === 'aiosell';
        if (!same) { put(room, { arrival: Object.assign({}, arr, was && was.in === arr.in ? { ready: was.ready ?? null, readyAt: was.readyAt ?? null } : {}) }); rep.arrAdd.push(room); }
      }

      const PAY = /virtual credit card|charge|cancel|grace period|genius|payment|prepaid|paid|card|commission|invoice|price|rate|deposit|refund|booking\.?\s?com|extranet|expedia|settings/i;
      const clean = (t) => {
        const kept = String(t).split(/(?<=[.!?\n])\s+/).filter((x) => x.trim() && !PAY.test(x)).join(' ').trim().slice(0, 150);
        return kept || null;
      };
      for (const [room, r] of Object.entries(R)) {
        const cur = Object.assign({}, r, upd[room] || {});
        if (cur.notes && PAY.test(cur.notes)) { put(room, { notes: clean(cur.notes) }); rep.notes.push(room + ' (اتنضّفت)'); }
        const ar = cur.arrival;
        if (ar && ar.notes && PAY.test(ar.notes)) { put(room, { arrival: Object.assign({}, ar, { notes: clean(ar.notes) }) }); rep.notes.push(room + ' وصول (اتنضّفت)'); }
      }

      const n = Object.keys(upd).length + logs.length;
      if (!DRY) {
        const b = db.batch();
        const t = new Date(TODAY + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1);
        const pdoc = db.collection('prep').doc(t.toISOString().slice(0, 10));
        // rooms where the app and the system don't match (need a person): kept with the time they were first seen, shown in the app
        const prevSk = (((await pdoc.get().catch(() => null)) || { data: () => ({}) }).data() || {}).skip || [];
        // check-out is at 12:00: a leaving guest still in the room / with an open bill is normal before 12:30, so those wait till then
        rep.skipL = rep.skip.filter((m) => !/اتعمله كود جديد/.test(m)).map((m) => Object.assign({ room: m.split(':')[0].trim(), m, since: (prevSk.find((p) => p && p.m === m) || {}).since || Date.now() }, /مخرجتهاش|الخروج النهارده/.test(m) ? { wait: '12:30' } : {}));
        b.set(pdoc, { syncAt: Date.now(), skip: rep.skipL }, { merge: true });
        // tomorrow's arrivals: replace the whole arr map (assign = HK pre-assignments, untouched)
        if (TMR) b.update(pdoc, { arr: TMR.arr, arrAt: Date.now() });
        for (const [room, data] of Object.entries(upd)) b.update(db.collection('rooms').doc(room), data);
        for (const l of logs) b.set(db.collection('log').doc(), l);
        // rooms on half / full board, for the guest page (it can't read rooms): no add-ons sheet for them
        const brd = Object.keys(R).filter((no) => { const c = Object.assign({}, R[no], upd[no] || {}); return c.status === 'occ' && /^(HB|FB)$/i.test(String(c.plan || '')); }).sort();
        const bkey = brd.join(',');
        await b.commit();
        // separate write: if the rules don't allow it yet, the rooms update above still goes through
        if (bkey !== window.__vkBoard) { try { await db.collection('menu').doc('board').set({ rooms: brd, at: Date.now() }); window.__vkBoard = bkey; } catch (e) { /* rules not published yet */ } }
      }
      if (DRY) {
        const pr = []; (await db.collection('prt').where('at', '>=', Date.now() - 6 * 3600e3).get()).forEach((d) => { const x = d.data(); pr.push(d.id.slice(0, 6) + ' ' + x.st + ' ' + new Date(x.at).toISOString().slice(11, 16) + ' ' + String(x.err || '').slice(0, 40)); });
        const gp = (await db.collection('geo').doc('printer').get()).data() || {};
        rep.prt = 'printer ' + JSON.stringify({ kit: gp.kit || null, port: gp.port || null }) + ' · prt(6h): ' + pr.sort().join(' | ');
        const fo = []; (await db.collection('orders').where('at', '>=', Date.now() - 6 * 3600e3).get()).forEach((d) => { const x = d.data(); if (!x.kind || x.kind === 'room') fo.push(d.id.slice(0, 6) + ' ' + x.st + ' ' + new Date(x.at).toISOString().slice(11, 16) + (x.src ? ' ' + x.src : '')); });
        rep.prt += ' · food orders(6h): ' + fo.join(' | ');
        const stn = (await db.collection('prt').doc('station').get()).data() || {};
        rep.prt += ' · station: ' + JSON.stringify(stn).slice(0, 200);
        const pu = []; (await db.collection('push').where('at', '>=', Date.now() - 3 * 3600e3).get()).forEach((d) => { const x = d.data(); pu.push((x.role || '') + ' ' + new Date(x.at).toISOString().slice(11, 16) + ' ' + String(x.ua || '').replace(/^Mozilla\/5.0 /, '').slice(0, 70)); });
        rep.prt += ' · push(3h): ' + pu.join(' | ');
        const tv = []; (await db.collection('orders').where('at', '>=', Date.now() - 30 * 3600e3).get()).forEach((d) => { const x = d.data(); if (x.kind !== 'tour') return; const t = x.tour || {};
          tv.push(d.id.slice(0, 6) + ' ' + new Date(x.at).toISOString().slice(5, 16) + ' room=' + x.room + ' dest=' + x.dest + ' pay=' + x.pay + ' paid=' + x.paid + ' st=' + x.st + ' tot=' + x.total + ' stayIn=' + x.stayIn + (x.preArr ? ' preArr' : '') + ' tr=' + !!t.tr + ' car=' + t.car + ' drv=' + (t.driver ? 'set' : 'none') + ' date=' + t.date + ' ' + t.time + (t.grp ? ' grp lead=' + t.lead + ' split=' + t.split + ' rooms=' + (t.rooms || []).join('/') : '') + (x.paidAt ? ' paidAt=' + new Date(x.paidAt).toISOString().slice(11, 16) + ' paidBy=' + String(x.paidBy || '').slice(0, 5) : '') + (x.movedFrom ? ' movedFrom=' + x.movedFrom : '') + ' by=' + String(x.by || '').slice(0, 5)); });
        for (const k of ['112', '211']) { const r = R[k] || {}; tv.push('ROOM ' + k + ' st=' + r.status + ' in=' + r.in + ' out=' + r.out + ' bk=' + (r.bk ? String(r.bk).slice(-4) : '-') + ' aio=' + (byRoom[k] ? byRoom[k].status + ' ' + byRoom[k].in + ' bk=' + String(byRoom[k].bk || '').slice(-4) : '-')); }
        rep.prt += ' · tours(30h): ' + tv.sort().join(' | ');
        const st = []; (await db.collection('staff').get()).forEach((d) => { const x = d.data(); if (/abdo|عبد/i.test(String(x.username || '') + ' ' + String(x.name || ''))) st.push(d.id.slice(0, 5) + ' ' + x.username + ' role=' + x.role + ' active=' + x.active); }); rep.prt += ' · staffAbdo: ' + st.join(' | ');
        // housekeeping: every room event of the last 2 days (times Cairo, who = first 5 letters of the account id)
        const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
        const ev = {}; const d2 = new Date(Date.now() - 36 * 3600e3);
        (await db.collection('log').where('at', '>=', d2.getTime()).get()).forEach((d) => { const x = d.data(); if (!x.room || !/^(assign|ack|done|approve|redo|dnd|checkout|checkin|cleanReq|move|maint|fix)$/.test(x.type)) return; (ev[x.room] = ev[x.room] || []).push([x.at, hm(x.at) + ' ' + x.type + (x.src ? '(' + x.src + ')' : '') + ' by=' + String(x.by || '').slice(0, 5) + (x.w ? ' w=' + String(x.w).slice(0, 5) : '')]); });
        rep.hk = Object.keys(ev).sort().filter((k) => ev[k].filter((e) => / approve/.test(e[1])).length >= 1).map((k) => { const r = R[k] || {}, t = r.task; return 'ROOM ' + k + ' now=' + r.status + (t ? ' task=' + t.st + ' w=' + String(t.w || '').slice(0, 5) + ' at=' + hm(t.at) + (t.doneAt ? ' doneAt=' + hm(t.doneAt) : '') : ' task=none') + (r.cleanAt ? ' cleanAt=' + new Date(r.cleanAt).toISOString().slice(5, 16) : '') + (r.arrival ? ' arr=' + r.arrival.in + (r.arrival.ready ? ' ready' : '') : '') + ' :: ' + ev[k].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join(' > '); });
        // half / full board: food orders of the last 2 days on HB/FB rooms, what was free and what was charged
        const bo = [];
        (await db.collection('orders').where('at', '>=', d2.getTime()).get()).forEach((d) => { const x = d.data(); if (x.kind && x.kind !== 'room') return; const r = R[x.room] || {}; if (!/^(HB|FB)$/i.test(String(r.plan || '')) && !(x.items || []).some((i) => i.board)) return;
          bo.push(new Date(x.at).toISOString().slice(5, 16) + ' room=' + x.room + ' plan=' + r.plan + ' pax=' + r.pax + ' dest=' + x.dest + (x.src ? ' src=' + x.src : '') + ' st=' + x.st + ' pay=' + (x.pay || '') + ' tot=' + x.total + ' items=' + (x.items || []).map((i) => i.q + 'x' + String(i.n || '').slice(0, 18) + '[' + String(i.k || '').split('-')[0] + ']' + (i.board ? 'FREE-board' : i.inc ? 'FREE-bb' : '$' + i.p)).join(',')); });
        rep.board = bo.sort();
        // how many documents each phone reads when the app opens (to keep under the free daily limit)
        { const c = async (q) => (await q.get()).size; const t36 = Date.now() - 36 * 3600e3;
          const unp = await db.collection('orders').where('paid', '==', false).get(); let uv = 0, uold = 0, uco = 0; unp.forEach((d) => { const x = d.data(); if (x.void || x.st === 'cancel') uv++; if (x.at < Date.now() - 30 * 864e5) uold++; if (x.co) uco++; });
          const att = await db.collection('att').get(); const per = {}; att.forEach((d) => { const u = d.data().uid; per[u] = (per[u] || 0) + 1; });
          { const ds = []; const dd = new Date(); for (let i = 0; i < 30; i++) { ds.push(dd.toISOString().slice(0, 10)); dd.setDate(dd.getDate() - 1); } const u0 = Object.keys(per)[0];
            try { const q = await db.collection('att').where('uid', '==', u0).where('d', 'in', ds).get(); rep.attIn = 'ok ' + q.size + ' of ' + per[u0]; } catch (e) { rep.attIn = 'ERR ' + (e.code || e.message); } }
          rep.reads = 'attInQuery=' + rep.attIn + ' ' + 'unpaidOrders=' + unp.size + ' (void/cancel ' + uv + ', older30d ' + uold + ', company ' + uco + ') laundryUnpaid=' + (await c(db.collection('laundry').where('paid', '==', false))) + ' orders36h=' + (await c(db.collection('orders').where('at', '>=', t36))) + ' prt36h=' + (await c(db.collection('prt').where('at', '>=', t36))) + ' staff=' + (await c(db.collection('staff'))) + ' rooms=' + (await c(db.collection('rooms'))) + ' attTotal=' + att.size + ' attMaxPerUser=' + Math.max(0, ...Object.values(per)) + ' chatsOpen=' + (await c(db.collection('chats').where('open', '==', true))) + ' rpayOpen=' + (await c(db.collection('rpay').where('done', '==', false))); }
        // app errors of the last 7 days, grouped (message · line · version · screen)
        { const g = {}; (await db.collection('errs').where('at', '>=', Date.now() - 7 * 864e5).get()).forEach((d) => { const x = d.data(); const k = String(x.msg || '').slice(0, 140) + ' @' + x.line + ' ' + String(x.src || '').slice(-25) + ' v' + x.v + ' [' + x.view + '/' + x.role + ']'; g[k] = (g[k] || 0) + 1; });
          rep.errs = Object.keys(g).sort((a, b) => g[b] - g[a]).slice(0, 60).map((k) => g[k] + '× ' + k); }
        const cs = (await db.collection('geo').doc('companies').get()).data() || {}; rep.prt += ' · companies: ' + JSON.stringify((cs.list || []).map((c) => [c.id, c.name, c.on]));
      }
      if (DRY) rep.diag = Object.keys(R).filter((k) => R[k].coHold).map((k) => k + ' ' + JSON.stringify({ st: R[k].status, in: R[k].in, out: R[k].out, bk: !!R[k].bk, arr: R[k].arrival ? R[k].arrival.in : null, aio: byRoom[k] ? { st: byRoom[k].status, in: byRoom[k].in, out: byRoom[k].out, sameBk: !!(byRoom[k].bk && byRoom[k].bk === R[k].bk), bkElsewhere: R[k].bk ? (Object.keys(byRoom).filter((q) => q !== k && byRoom[q].bk === R[k].bk).join(',') || null) : null } : null, bills: BILLS[k] || [] }));
      rep.tmr = TMR ? Object.keys(TMR.arr).length : null;
      // check-in 14:00: rooms with a guest coming today that are not ready (for the 13:30 reminder)
      rep.hkDue = Object.keys(R).filter((no) => { const r = Object.assign({}, R[no], upd[no] || {}); const a = r.arrival;
        if (!a || !a.in || a.in > TODAY) return false; if (r.status === 'occ' && r.in === a.in) return false;
        const cleanToday = r.cleanAt && new Date(r.cleanAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) === TODAY;
        return !(r.status === 'free' && (a.ready || cleanToday)); }).sort();
      return rep;
    }, { A: aiosellRows, TODAY: todayCairo(), DRY, TMR: tmr });
  } finally {
    await page.close().catch(() => {});
  }
}

function summary(rep) {
  const parts = [];
  if (rep.diag && rep.diag.length) parts.push('تشخيص coHold: ' + rep.diag.join(' ;; '));
  if (rep.prt) parts.push('تشخيص الطباعة: ' + rep.prt);
  if (rep.reads) parts.push('تشخيص القراءات: ' + rep.reads);
  if (rep.errs && rep.errs.length) parts.push('تشخيص الأخطاء: ' + rep.errs.join(' ;; '));
  if (rep.hk && rep.hk.length) parts.push('تشخيص الهاوس كيبنج: ' + rep.hk.join(' ;; '));
  if (rep.board && rep.board.length) parts.push('تشخيص الهاف/الفول بورد: ' + rep.board.join(' ;; '));
  if (rep.move && rep.move.length) parts.push(`نقل غرف (الفواتير اتنقلت): ${rep.move.join('، ')}`);
  if (rep.in.length) parts.push(`تشيك إن: ${rep.in.join('، ')}`);
  if (rep.out.length) parts.push(`خروج: ${rep.out.join('، ')}`);
  if (rep.arrAdd.length) parts.push(`وصول اتضاف: ${rep.arrAdd.join('، ')}`);
  if (rep.arrDel.length) parts.push(`وصول اتشال: ${rep.arrDel.join('، ')}`);
  if (rep.dates.length) parts.push(`تواريخ اتعدلت: ${rep.dates.join('، ')}`);
  if (rep.plan.length) parts.push(`وجبات: ${rep.plan.join('، ')}`);
  if (rep.pax.length) parts.push(`عدد أفراد: ${rep.pax.join('، ')}`);
  if (rep.notes.length) parts.push(`ملاحظات: ${rep.notes.join('، ')}`);
  const tm = rep.tmr == null ? '' : ` · وصول بكرة: ${rep.tmr} غرفة`;
  let s = (parts.length ? parts.join(' | ') : 'مفيش تغيير · الأبلكيشن مطابق لـ Aiosell') + tm;
  if (rep.skip.length) s += ' || متعملش: ' + rep.skip.join(' / ');
  return s;
}

// status for the app: last sync time, result and rooms that need a human (Firestore doc sync/aiosell)
async function writeStatus(ctx, data) {
  if (DRY) return;
  let page;
  try {
    page = await ctx.newPage();
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await appSignIn(page);
    const err = await page.evaluate((d) => new Promise((res) => {
      const un = firebase.auth().onAuthStateChanged(async (u) => {
        un();
        if (!u) return res('no-auth');
        try { await firebase.firestore().collection('sync').doc('aiosell').set(Object.assign({ at: Date.now(), by: u.uid, src: 'cloud' }, d)); res(null); }
        catch (e) { res(String(e && e.code || e)); }
      });
    }), data);
    if (err) log('تنبيه: ماقدرتش أكتب حالة التحديث في الأبلكيشن (' + err + ')');
  } catch (_) {} finally { if (page) await page.close().catch(() => {}); }
}

// once a night (after 23:00 Cairo): if any staff phone hit an app error in the last 24 hours, send Fawzy one message in the app with the list
async function nightlyErrors(ctx) {
  if (DRY) return;
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(new Date()));
  if (h < 23) return;
  let page;
  try {
    page = await ctx.newPage();
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await appSignIn(page);
    const r = await page.evaluate(async ({ TODAY }) => {
      const db = firebase.firestore(); const me = firebase.auth().currentUser.uid;
      const pref = db.collection('prep').doc(TODAY);
      const pd = await pref.get();
      if (pd.exists && pd.data().errRepD === TODAY) return { skip: 1 };
      const since = Date.now() - 24 * 3600000;
      const NOISE = /ServiceWorker|sw\.js|in-progress transaction|app-offline|^push: net$|token-subscribe-failed|Failed to fetch|NetworkError|Load failed|network-request-failed|unavailable$/i;
      const L = []; (await db.collection('errs').where('at', '>=', since).get()).forEach((d) => { const e = d.data(); if (!NOISE.test(String(e.msg || ''))) L.push(e); });
      let AL = null;
      try { if (window.vkDayAlerts) AL = await window.vkDayAlerts(TODAY); } catch (_) { AL = null; }
      const nA = AL && AL.L ? AL.L.length : 0;
      let ACT = null;
      try { if (window.vkDayActs) ACT = await window.vkDayActs(TODAY); } catch (_) { ACT = null; }
      await pref.set({ errRepD: TODAY, errRepN: L.length, alN: nA }, { merge: true });
      if (!L.length && !nA && !(ACT && ACT.length)) return { n: 0 };
      const staff = {}; (await db.collection('staff').get()).forEach((d) => { staff[d.id] = d.data(); });
      const boss = Object.keys(staff).find((u) => staff[u].username === 'fawzy') || Object.keys(staff).find((u) => staff[u].role === 'admin') || me;
      const G = {};
      L.forEach((e) => { const k = String(e.msg || '?').slice(0, 90); const g = G[k] = G[k] || { n: 0, who: new Set(), views: new Set(), v: e.v || '' }; g.n++; if (staff[e.uid]) g.who.add(staff[e.uid].name); if (e.view) g.views.add(e.view); });
      const lines = Object.keys(G).sort((a, b) => G[b].n - G[a].n).slice(0, 8).map((k) => { const g = G[k]; return '• ' + g.n + ' مرة · ' + [...g.who].slice(0, 3).join('، ') + (g.views.size ? ' · شاشة ' + [...g.views].slice(0, 2).join('، ') : '') + '\n  ' + k; });
      let al = '';
      if (nA) {
        const money = (v) => '$' + (Math.round(v * 100) / 100);
        const who = Object.keys(AL.by).sort((a, b) => AL.by[b].n - AL.by[a].n).map((u) => '• ' + u + ': ' + AL.by[u].n + (AL.by[u].amt ? ' · ' + money(AL.by[u].amt) : '')).join('\n');
        const top = AL.L.slice(0, 10).map((x) => x.ic + ' ' + x.t + (x.amt ? ' · ' + money(x.amt) : '') + ' (' + x.by + ')').join('\n');
        al = '🚨 حاجات غريبة النهارده (' + nA + ')\n' + who + '\n\n' + top + (nA > 10 ? '\n… والباقي في التقارير ← حاجات غريبة حصلت' : '');
      }
      const er = L.length ? '🛠️ أخطاء الأبلكيشن · آخر 24 ساعة\n' + L.length + ' خطأ عند الموظفين:\n\n' + lines.join('\n') + '\n\nابعت الجزء ده لـ Claude يصلّحه.' : '';
      // who did what today (details: التقارير ← شغل الموظفين اليوم)
      const ac = ACT && ACT.length ? '👥 شغل الموظفين النهارده\n' + ACT.slice(0, 14).map((x) => '• ' + x.who + ': ' + x.n + ' عملية' + (x.h ? ' · ' + x.h + ' ساعة' : '') + (x.top.length ? ' (' + x.top.join('، ') + ')' : '')).join('\n') + '\nالتفاصيل: التقارير ← شغل الموظفين اليوم' : '';
      const text = ('📋 تقرير آخر اليوم\n\n' + [al, ac, er].filter(Boolean).join('\n\n──────\n\n')).slice(0, 1990);
      const ref = await db.collection('msgs').add({ to: boss, from: me, by: me, text, d: TODAY, at: Date.now(), read: false });
      return { n: L.length, a: nA, id: ref.id };
    }, { TODAY: todayCairo() });
    if (r && r.id) {
      log('تقرير آخر اليوم اتبعت (' + r.n + ' خطأ · ' + (r.a || 0) + ' حاجة غريبة)');
      try { await fetch(PUSH_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ k: 'msg', id: r.id }) }); } catch (_) {}
    } else if (r && r.n === 0) log('تقرير آخر اليوم: مفيش أخطاء ولا حاجات غريبة النهارده');
  } catch (e) { log('تنبيه: تقرير الأخطاء الليلي ما اتبعتش (' + String((e && e.message) || e).split('\n')[0] + ')'); }
  finally { if (page) await page.close().catch(() => {}); }
}

// watchdog: failed rounds in a row (file kept with the saved session). After 3 (~30 min) Fawzy gets one message + push; one more when it works again
const FAILS = path.join(DIR, '.state', 'fails.json');
const SKIPS = path.join(DIR, '.state', 'skips.json');
function readFails() { try { return JSON.parse(fs.readFileSync(FAILS, 'utf8')); } catch (_) { return { n: 0, since: 0, sent: false }; } }
function writeFails(x) { try { fs.mkdirSync(path.dirname(FAILS), { recursive: true }); fs.writeFileSync(FAILS, JSON.stringify(x)); } catch (_) {} }
async function tellBoss(text, roles) {
  if (DRY) return false;
  let ctx, page;
  try {
    ctx = await openContext(); page = await ctx.newPage();
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await appSignIn(page);
    const id = await page.evaluate(async ({ text, TODAY, roles }) => {
      const db = firebase.firestore(); const me = firebase.auth().currentUser.uid;
      const staff = {}; (await db.collection('staff').get()).forEach((d) => { staff[d.id] = d.data(); });
      const boss = Object.keys(staff).find((u) => staff[u].username === 'fawzy') || Object.keys(staff).find((u) => staff[u].role === 'admin') || me;
      const to = [boss].concat(Object.keys(staff).filter((u) => u !== boss && staff[u].active !== false && (roles || []).includes(staff[u].role)));
      const ids = [];
      for (const u of to) { const ref = await db.collection('msgs').add({ to: u, from: me, by: me, text: String(text).slice(0, 1990), d: TODAY, at: Date.now(), read: false }); ids.push(ref.id); }
      return ids;
    }, { text, TODAY: todayCairo(), roles: roles || [] });
    for (const one of id) { try { await fetch(PUSH_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ k: 'msg', id: one }) }); } catch (_) {} }
    log('إنذار اتبعت لفوزي');
    return true;
  } catch (e) { log('تنبيه: ماقدرتش أبعت الإنذار (' + String((e && e.message) || e).split('\n')[0] + ')'); return false; }
  finally { if (page) await page.close().catch(() => {}); if (ctx) await ctx.close().catch(() => {}); }
}

async function runOnce() {
  let ctx;
  try {
    ctx = await openContext();
    const raw = await readAiosell(ctx);
    const rows = raw.map((r) => ({ ...r, plan: mapPlan(r.meal) }));
    if (!rows.length) throw new Error('جدول Aiosell فاضي');
    let tmr = null;
    try {
      const t = await readTomorrow(ctx);
      const PAY = /virtual credit card|charge|cancel|grace period|genius|payment|prepaid|paid|card|commission|invoice|price|rate|deposit|refund|booking\.?\s?com|extranet|expedia|settings|for more info/i;
      const arr = {};
      for (const r of t.rows) {
        if (!r.room) continue;
        let notes = r.comment.split(/(?<=[.!?])\s+|\n/).map((x) => x.trim()).filter((x) => x && x !== '-' && !PAY.test(x)).join(' ');
        notes = notes.replace(/Approximate time of arrival:\s*between\s*(\d{1,2}):\d{2}\s*and\s*(\d{1,2}):\d{2}/i, 'وصول تقريباً بين $1 و$2').slice(0, 150) || null;
        arr[r.room] = { in: r.in, out: r.out || null, plan: mapPlan(r.meal), pax: Number.isFinite(r.pax) ? r.pax : null, notes };
      }
      tmr = { arr };
    } catch (e) {
      log('تنبيه: وصول بكرة ما اتسحبش (' + ((e && e.message) || e).split('\n')[0] + ') · باقي التحديث شغال');
    }
    const rep = await applyToApp(ctx, rows, tmr);
    log(summary(rep));
    // a mismatch that stays 30 min: Fawzy gets one message (once per problem), so a stuck room is never missed for hours again
    if (!DRY && Array.isArray(rep.skipL)) {
      let st = {}; try { st = JSON.parse(fs.readFileSync(SKIPS, 'utf8')); } catch (_) {}
      const keep = {}, fresh = [], now = Date.now();
      const hmNow = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false });
      for (const x of rep.skipL) { keep[x.m] = st[x.m] || { since: x.since, sent: false }; if (!keep[x.m].sent && now - keep[x.m].since >= 30 * 60000 && !(x.wait && hmNow < x.wait)) fresh.push(x); }
      if (fresh.length && await tellBoss('⚠️ الأبلكيشن مش متطابق مع السيستم من أكتر من نص ساعة:\n' + fresh.map((x) => '• ' + x.m.replace(/Aiosell/g, 'السيستم')).join('\n') + '\n\nالريسبشن يظبّطها، ولو مش واضحة ابعت الرسالة دي لـ Claude.')) fresh.forEach((x) => { keep[x.m].sent = true; });
      try { fs.mkdirSync(path.dirname(SKIPS), { recursive: true }); fs.writeFileSync(SKIPS, JSON.stringify(keep)); } catch (_) {}
    }
    // 13:30 (check-in is 14:00): one reminder a day to housekeeping managers, reception and Fawzy if arrival rooms aren't ready
    if (!DRY && Array.isArray(rep.hkDue)) {
      const hm = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false });
      const HK = path.join(DIR, '.state', 'hk1330.json'); let st = {}; try { st = JSON.parse(fs.readFileSync(HK, 'utf8')); } catch (_) {}
      if (hm >= '13:30' && hm < '15:00' && st.d !== todayCairo() && rep.hkDue.length) {
        if (await tellBoss('⏰ الساعة ١:٣٠ والتشيك إن الساعة ٢\nغرف وصول لسه مش جاهزة: ' + rep.hkDue.join('، ') + '\nالتنظيف يخلّصها والمدير يراجعها.', ['hkm', 'hks', 'rec', 'shiftm'])) {
          try { fs.mkdirSync(path.dirname(HK), { recursive: true }); fs.writeFileSync(HK, JSON.stringify({ d: todayCairo() })); } catch (_) {}
        }
      }
    }
    // tell housekeeping managers which rooms just checked out, so they can hand them out for cleaning
    if (!DRY && rep.out && rep.out.length && typeof fetch === 'function') {
      for (const no of rep.out) {
        try { await fetch(PUSH_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ k: 'co', id: String(no) }) }); } catch (_) {}
      }
    }
    await nightlyErrors(ctx);
    await saveState(ctx);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

(async () => {
  // up to 2 tries per run: network blips and Aiosell server errors usually clear within a minute
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await runOnce();
      const f = readFails();
      if (f.sent) await tellBoss('✅ التحديث من السيستم رجع شغال\nكان واقف من ' + new Date(f.since).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }) + ' · الغرف والوصول والمغادرة اتحدّثوا دلوقتي.');
      if (f.n) writeFails({ n: 0, since: 0, sent: false });
      process.exit(0);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      const needsLogin = /تسجيل الدخول|Secrets/.test(msg);
      log((attempt === 1 && !needsLogin ? 'خطأ (هعيد المحاولة بعد دقيقة): ' : 'خطأ: ') + msg.split('\n')[0]);
      if (needsLogin || attempt === 2) {
        const f = readFails(); f.n = (f.n || 0) + 1; if (!f.since) f.since = Date.now();
        if (f.n >= 3 && !f.sent) {
          const min = Math.round((Date.now() - f.since) / 60000) + 10;
          f.sent = await tellBoss('⚠️ التحديث من السيستم واقف من حوالي ' + min + ' دقيقة\nالغرف والوصول والمغادرة في الأبلكيشن مش بتتحدّث دلوقتي، الريسبشن يراجع على السيستم بنفسه.\nالسبب: ' + msg.split('\n')[0].slice(0, 160) + '\n\nابعت الرسالة دي لـ Claude يصلّحه.');
        }
        writeFails(f);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 60000));
    }
  }
})();
