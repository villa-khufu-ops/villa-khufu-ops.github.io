// Smoke tests for the most used flows. Run: python3 tests/build.py && node tests/smoke.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = path.join(__dirname, 'site');
const srv = http.createServer((q, r) => { const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/, '') || 'admin.html');
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(d); }); });
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  { const fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); const vj = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
    ok(vj.v === /APP_VER='([^']+)'/.exec(html)[1] && vj.label === /APP_LABEL='([^']+)'/.exec(html)[1], 'version.json matches the app version (phones use it to find updates)'); }
  await new Promise(r => srv.listen(8799, r));
  const b = await chromium.launch();
  const page = async (f, q = '') => { const p = await b.newPage({ viewport: { width: 420, height: 1200 } }); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    await p.goto('http://localhost:8799/' + f + q); await p.waitForTimeout(2000);
    // reception tiles now sit inside group icons: open the group that holds a tile when it is not on the screen
    const click0 = p.click.bind(p);
    p.click = async (sel, o) => { const m = /^\[data-v="([^"]+)"\]$/.exec(sel);
      if (m && !(await p.locator(sel).count()) && (await p.locator('[data-v="rec-g"]').count())) {
        for (const g of ['acc', 'svc', 'gst', 'lnd', 'mnt']) { await click0('[data-v="rec-g"][data-g="' + g + '"]', { force: true }); await p.waitForTimeout(250); if (await p.locator(sel).count()) break; await click0('[aria-label="رجوع"]', { force: true }).catch(() => {}); await p.waitForTimeout(250); } }
      return click0(sel, o); };
    return p; };
  const txt = p => p.locator('body').innerText();
  let t;

  // 1. manager home + main tiles
  let p = await page('admin.html');
  ok((await txt(p)).length > 50, 'manager home renders');
  ok(await p.locator('[data-v="rec"]').count() > 0, 'reception tile present');
  ok(p.errs.length === 0, 'manager home: no script errors ' + p.errs.join(' | '));

  // 1b. manager dashboard
  p = await page('admin.html');
  await p.click('[data-v="reports"]', { force: true }); await p.waitForTimeout(500);
  t = await txt(p);
  ok(t.includes('التقارير') && t.includes('ورقة المرتبات') && t.includes('مبيعات المطعم') && t.includes('تقرير الرحلات'), 'all reports are in one reports page');
  await p.click('[data-v="dash"]', { force: true }); await p.waitForTimeout(800);
  t = await txt(p);
  ok(t.includes('الإشغال') && t.includes('الفلوس النهارده'), 'manager dashboard renders');
  ok(t.includes('العربيات والسواقين'), 'dashboard shows drivers');
  await p.click('[data-v="drv-rep"]', { force: true }); await p.waitForTimeout(800);
  t = await txt(p);
  ok(t.includes('تقرير السواقين') && t.includes('مشوار'), 'driver report renders');
  ok(p.errs.length === 0, 'dashboard: no script errors ' + p.errs.join(' | '));

  // 2. restaurant order with service + VAT
  p = await page('rec.html');
  await p.click('[data-v="rest"]', { force: true }); await p.waitForTimeout(400);
  await p.click('[data-a="cat"][data-i="4"]'); await p.waitForTimeout(200);
  await p.locator('[data-a="q"][data-d="1"]').first().click(); await p.waitForTimeout(200);
  t = await txt(p);
  ok(t.includes('إضافات على') && t.includes('مشروم إضافي') && t.includes('+$1'), 'adding a pizza offers the extras with prices');
  await p.click('[data-a="xtNo"].btn'); await p.waitForTimeout(200);
  ok(!(await txt(p)).includes('إضافات على'), 'extras sheet closes with no extras');
  await p.click('.cartbar'); await p.waitForTimeout(400);
  t = await txt(p);
  ok(/خدمة 12%/.test(t) && /ضريبة 14%/.test(t), 'cart shows service and VAT');
  ok(t.includes('10.21'), 'pizza $8 total with service and VAT is $10.21');
  ok(p.errs.length === 0, 'restaurant: no script errors ' + p.errs.join(' | '));
  p = await page('rec.html');
  await p.click('[data-v="rest"]', { force: true }); await p.waitForTimeout(400);
  await p.click('[data-a="cat"][data-i="4"]'); await p.waitForTimeout(200);
  await p.locator('[data-a="q"][data-d="1"]').first().click(); await p.waitForTimeout(200);
  await p.locator('.xtc').nth(6).check(); await p.click('[data-a="xtOk"]'); await p.waitForTimeout(200);
  await p.click('.cartbar'); await p.waitForTimeout(400);
  t = await txt(p);
  ok(t.includes('Extra Mushroom') && t.includes('11.49'), 'pizza + extra mushroom goes in the order ($9 + 12% + 14% = $11.49)');

  // 1c. prices page: the manager changes a tour price and the usual transfer price
  p = await page('admin.html');
  await p.click('[data-v="prices"]', { force: true }); await p.waitForTimeout(400);
  await p.fill('#pt_7_std', '155'); await p.fill('#pc_xpander', '50');
  await p.click('[data-a="pricesSave"]'); await p.waitForTimeout(500);
  { const d = await p.evaluate(() => new Promise((r) => firebase.firestore().collection('menu').doc('prices').get().then((x) => r(x.data())))); ok(d && d.tours && d.tours['7'] && d.tours['7'].std === 155 && d.cars.xpander === 50, 'prices are saved'); }
  ok(p.errs.length === 0, 'prices page: no script errors ' + p.errs.join(' | '));

  // 2a. reception page: tiles in group icons
  p = await page('rec.html');
  ok(await p.locator('[data-v="rec-g"]').count() === 5, 'reception page shows 5 group icons');
  await p.locator('[data-v="rec-g"][data-g="acc"]').click(); await p.waitForTimeout(300);
  t = await txt(p);
  ok(t.includes('حسابات الغرف') && t.includes('تسليم الوردية') && !t.includes('التلاجة'), 'accounts group holds the accounts tiles');
  ok(p.errs.length === 0, 'reception groups: no script errors ' + p.errs.join(' | '));

  // 2b. a reception account the manager gave only two reports
  p = await page('rec.html');
  await p.evaluate(() => { firebase.firestore().collection('staff').doc('r1').set({ reps: ['eod', 'tours'] }, { merge: true }); }); await p.waitForTimeout(400);
  await p.click('[data-v="reports"]', { force: true }); await p.waitForTimeout(500);
  t = await txt(p);
  ok(t.includes('تقرير آخر اليوم') && t.includes('تقرير الرحلات') && !t.includes('حسابات الشركات') && !t.includes('ورقة المرتبات'), 'reports page shows only the reports the manager chose ' + t.slice(0, 200));
  ok(p.errs.length === 0, 'reports page: no script errors ' + p.errs.join(' | '));

  // 3. open accounts page
  p = await page('rec.html');
  await p.click('[data-v="rec"]', { force: true }).catch(() => {}); await p.waitForTimeout(300);
  const acc = p.locator('[data-v="rec-acc"]');
  if (await acc.count()) { await acc.first().click({ force: true }); await p.waitForTimeout(500); ok((await txt(p)).length > 50, 'accounts page renders'); }
  ok(p.errs.length === 0, 'accounts: no script errors ' + p.errs.join(' | '));

  // 4. statement lookup
  p = await page('rec.html');
  const inq = p.locator('[data-v="rec-inq"]');
  if (await inq.count()) { await inq.first().click({ force: true }); await p.waitForTimeout(300); await p.fill('#inqno', '104'); await p.click('#inqForm button'); await p.waitForTimeout(1200);
    ok(await p.locator('[data-a="invPrint"]').count() > 0, 'room statement opens with print button'); }
  ok(p.errs.length === 0, 'statement: no script errors ' + p.errs.join(' | '));

  // 5. kitchen: unprinted ticket alert
  p = await page('kitchen.html');
  await p.click('[data-v="kit"]', { force: true }); await p.waitForTimeout(500);
  ok((await txt(p)).includes('ما اتطبعش'), 'kitchen shows the unprinted ticket alert');
  await p.evaluate(() => firebase.firestore().collection('orders').doc('obyk').set({ d: new Date().toISOString().slice(0,10), at: Date.now(), by: 't1', dest: 'table', table: '7', items: [{ n: 'Margherita', p: 10, q: 1 }], total: 10, st: 'new', no: 77 }));
  await p.waitForTimeout(400);
  ok((await txt(p)).includes('👤 ويتر'), 'kitchen order card shows who made the order');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/kit.png' });
  ok(p.errs.length === 0, 'kitchen: no script errors ' + p.errs.join(' | '));

  // 6. guest QR: room, food, totals
  p = await page('guest.html', '?guest');
  await p.locator('#groom').fill('104'); await p.click('[data-a="gRoom"]'); await p.waitForTimeout(500);
  await p.click('[data-t="food"]'); await p.waitForTimeout(300);
  ok(await p.locator('[data-a="gCat"]').count() >= 8, 'guest menu categories');
  await p.click('[data-a="gCat"][data-i="4"]'); await p.waitForTimeout(200);
  ok((await txt(p)).includes('30–45 minutes'), 'guest menu shows the lunch/dinner waiting time');
  await p.locator('[data-a="gQ"][data-d="1"]').first().click(); await p.waitForTimeout(300);
  ok(await p.locator('[data-a="gSendFood"]').count() === 1, 'guest can add a dish and sees the send button');
  ok(p.errs.length === 0, 'guest page: no script errors ' + p.errs.join(' | '));
  if (await p.locator('[data-a="xtOk"]').count()) { await p.locator('[data-a="xtOk"]').first().click(); await p.waitForTimeout(300); }
  await p.click('[data-a="gPlace"][data-p="roof"]'); await p.waitForTimeout(300);
  ok(await p.locator('[data-a="gTbl"]').count() === 19, 'guest on the roof sees the 19 table numbers');
  await p.click('[data-a="gSendFood"]'); await p.waitForTimeout(400);
  ok(await p.locator('.tmT').count() === 19, 'guest sending from the roof without a table is asked for the table number');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/gtbl.png' });
  await p.click('.tmT[data-t="17"]'); await p.waitForTimeout(700);
  { const pl = await p.evaluate(() => new Promise((r) => firebase.firestore().collection('greq').get().then((q) => { let k = ''; q.forEach((d) => { if (d.data().type === 'food') k = d.data().place; }); r(k); }))); ok(pl === 'roof#17', 'guest roof order carries table 17 (' + pl + ')'); }
  { const n = await p.evaluate(() => new Promise((r) => firebase.firestore().collection('greq').get().then((q) => { let k = 0; q.forEach((d) => { if (d.data().type === 'food') k++; }); r(k); }))); ok(n >= 1, 'guest food order reaches reception (greq) ' + (n >= 1 ? '' : (await txt(p)).slice(0, 300))); }
  ok(p.errs.length === 0, 'guest send: no script errors ' + p.errs.join(' | '));
  p = await page('guest.html', '?guest&pre');
  ok((await txt(p)).includes('Make your tours'), 'pre-arrival page renders');

  // 6a2. waiter: table order asks for the table number
  p = await page('rec.html');
  await p.click('[data-v="rest"]', { force: true }); await p.waitForTimeout(400);
  await p.click('[data-a="cat"][data-i="1"]'); await p.waitForTimeout(200);
  await p.locator('[data-a="q"][data-d="1"]').first().click(); await p.waitForTimeout(200);
  if (await p.locator('[data-a="xtOk"]').count()) { await p.locator('[data-a="xtOk"]').first().click(); await p.waitForTimeout(200); }
  await p.click('.cartbar'); await p.waitForTimeout(400);
  await p.click('[data-a="dest"][data-d="table"]'); await p.waitForTimeout(200);
  ok(await p.locator('[data-a="pickTbl"]').count() === 19, 'table order shows the 19 table buttons');
  await p.click('[data-a="sendOrder"]'); await p.waitForTimeout(300);
  ok(await p.locator('.tmT').count() === 19, 'sending without a table asks for the table number');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/stbl.png' });
  await p.click('.tmT[data-t="23"]'); await p.waitForTimeout(600);
  { const tb = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.dest === 'table').map(o => o.table)); ok(tb.includes('23'), 'table order saved on table 23 ' + tb.join(',')); }
  ok(p.errs.length === 0, 'table order: no script errors ' + p.errs.join(' | '));
  // 6a3. reception moves the unpaid table 23 onto a room
  await p.click('[data-v="rest"]', { force: true }).catch(() => {}); await p.waitForTimeout(300);
  await p.locator('[data-v="rest-orders"]').last().click({ force: true }); await p.waitForTimeout(400);
  ok(await p.locator('[data-v="mv-tbl"]').count() >= 1, 'table order shows the move-to-room button');
  await p.locator('[data-v="mv-tbl"]').first().click(); await p.waitForTimeout(400);
  ok((await txt(p)).includes('حوّل ترابيزة 23'), 'move-to-room screen opens for table 23');
  { const rn = await p.locator('[data-a="mtTo"]').first().getAttribute('data-n');
    await p.locator('[data-a="mtTo"]').first().click(); await p.waitForTimeout(200);
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mvtbl.png' });
    await p.click('[data-a="mtDo"]'); await p.waitForTimeout(700);
    const L = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.table === '23').map(o => o.dest + ':' + o.room + ':' + o.pay + ':' + o.movedFrom));
    ok(L.length && L.every(x => x === 'room:' + rn + ':room:T23'), 'table 23 moved onto room ' + rn + ' (' + L.join(',') + ')');
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mvtbl2.png' }); }
  ok(p.errs.length === 0, 'move table to room: no script errors ' + p.errs.join(' | '));

  // 6a2b. restaurant manager (maître) finds the advance request on his home
  p = await page('restm.html');
  ok(await p.locator('.big[data-v="adv"]').count() === 1, 'restaurant manager home shows the advance tile');
  await p.click('.big[data-v="adv"]'); await p.waitForTimeout(400);
  ok(await p.locator('#advamt').count() === 1, 'restaurant manager can request an advance for himself');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/restm-adv.png' });
  ok(p.errs.length === 0, 'restm advance: no script errors ' + p.errs.join(' | '));
  // v130: restaurant manager sees the room codes (no renew button) and can reprint an order in the kitchen
  await p.evaluate(() => { __DB.rooms['104'].gk = '777123'; return firebase.firestore().collection('rooms').doc('104').set({ gk: '777123', status: 'occ' }, { merge: true }); }); await p.waitForTimeout(300);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rest'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  ok(await p.locator('[data-a="go"][data-v="rec-codes"]').count() >= 1, 'restaurant manager has the room codes button');
  await p.click('[data-a="go"][data-v="rec-codes"]'); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('أكواد الغرف') && t.includes('777123') && (await p.locator('[data-a="gkRenew"]').count()) === 0, 'restaurant manager sees the codes, without the renew button');
  await p.evaluate(() => { const d = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); firebase.firestore().collection('geo').doc('printer').set({ kit: '192.168.1.100' }); firebase.firestore().collection('orders').doc('rp1').set({ no: 901, d: d, at: Date.now(), st: 'prep', dest: 'table', table: '7', pay: 'cash', paid: false, items: [{ n: 'Margherita', q: 1, p: 8 }], total: 8, by: 'x' }); }); await p.waitForTimeout(500);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rest-orders'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(500);
  { const nR = await p.locator('[data-a="reprint"]').count(); ok(nR >= 1, 'restaurant orders have a reprint button (' + nR + ')');
    if (nR) { await p.locator('[data-a="reprint"]').first().click(); await p.waitForTimeout(400);
      ok(await p.evaluate(() => Object.values(__DB.prt || {}).some(x => x.st === 'none')), 'reprint sends the order to the print station'); } }
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/restm-reprint.png', fullPage: true });
  ok(p.errs.length === 0, 'v130 restm: no script errors ' + p.errs.join(' | '));
  // 6a2c. housekeeping manager: tabs at the bottom, tools under the list, lost & found, team attendance
  p = await page('hkm.html');
  ok(await p.locator('#vkTabsW [data-t="review"]').count() === 1 && await p.locator('#vkTabsW [data-v="lnd"]').count() === 1, 'housekeeping manager has assign/review/arrivals/laundry tabs at the bottom');
  await p.click('#vkTabsW [data-t="review"]'); await p.waitForTimeout(300);
  ok(await p.locator('[role="tab"][data-t="review"][aria-selected="true"]').count() === 1, 'bottom tab opens the review list');
  await p.click('#vkTabsW [data-t="assign"]'); await p.waitForTimeout(300);
  ok((await txt(p)).includes('أدوات التنظيف'), 'housekeeping tools sit under the assign list');
  await p.click('[data-v="rec-lost"]'); await p.waitForTimeout(400);
  await p.fill('#lostDesc', 'شاحن أبيض'); await p.click('[data-a="lostNew"]'); await p.waitForTimeout(500);
  ok(await p.evaluate(() => Object.values(__DB.lost || {}).some(x => x.desc === 'شاحن أبيض' && x.by === 'm8')), 'housekeeping manager records a found item');
  await p.click('[aria-label="رجوع"]'); await p.waitForTimeout(300);
  await p.click('[data-v="att-all"]'); await p.waitForTimeout(600);
  ok((await txt(p)).includes('حضور فريق التنظيف'), 'housekeeping manager sees her team attendance for the month');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/hkm.png' });
  // v139: the supervisor presses «استلمت · هتبدأ» for the worker
  await p.evaluate(() => { __DB.staff.hw1 = { name: 'سعاد', username: 'soad', role: 'hk', active: true }; const at = Date.now() - 60000; return firebase.firestore().collection('rooms').doc('105').set({ status: 'clean', task: { w: 'hw1', st: 'new', at } }, { merge: true }); }); await p.waitForTimeout(400);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'hk'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  ok(await p.locator('[data-a="ack"][data-n="105"]').count() === 1, 'supervisor sees «استلمت · هتبدأ» for a room given to a worker');
  await p.click('[data-a="ack"][data-n="105"]'); await p.waitForTimeout(500);
  ok(await p.evaluate(() => { const t = __DB.rooms['105'].task; return t.st === 'ack' && t.w === 'hw1' && t.ackBy === 'm8'; }), 'supervisor accept keeps the room on the worker and records who pressed');
  ok(p.errs.length === 0, 'housekeeping manager: no script errors ' + p.errs.join(' | '));
  // 6b. driver account: sees only his transfers, with weekday, guest phone and flight
  p = await page('driver.html');
  await p.waitForTimeout(500);
  { const ls = await p.evaluate(() => (window.__L || []).map(l => l.name + ':' + JSON.stringify(l.filt || [])));
    ok(!ls.some(x => x.startsWith('chats:') || x.startsWith('prt:') || (x.startsWith('orders:') && x.includes('paid'))), 'a driver phone does not listen to bills, guest chats or print tickets (saves free reads)'); }
  t = await txt(p);
  ok(t.includes('انتقالاتي') && t.includes('MS 778') && t.includes('7700 900123') && t.includes('بكرة'), 'driver page shows his transfer with phone and flight');
  ok(/الأحد|الاتنين|التلات|الأربع|الخميس|الجمعة|السبت/.test(t), 'driver page shows the weekday');
  ok(!t.includes('05:00'), 'driver page hides other drivers transfers');
  ok(await p.locator('a[href^="tel:"]').count() === 1, 'driver page has a call button');
  ok(p.errs.length === 0, 'driver page: no script errors ' + p.errs.join(' | '));

  // 6c. company order + monthly account
  p = await page('rec.html');
  await p.click('[data-v="co-acc"]', { force: true }); await p.waitForTimeout(600);
  t = await txt(p);
  ok(t.includes('Blue Sky') && t.includes('حسابات الشركات'), 'company accounts page shows Blue Sky');
  p = await page('rec.html');
  await p.click('[data-v="rest"]', { force: true }); await p.waitForTimeout(400);
  await p.click('[data-a="coMenu"][data-c="bluesky"]'); await p.waitForTimeout(300);
  t = await txt(p);
  ok(t.includes('Blue Sky · Half Chicken Meal') && t.includes('Blue Sky · Meat Tagine Meal') && !t.includes('Koshari'), 'Blue Sky menu shows only its two meals');
  await p.locator('[data-a="q"][data-d="1"]').nth(1).click(); await p.waitForTimeout(200);
  await p.click('.cartbar'); await p.waitForTimeout(400);
  await p.click('[data-a="sendOrder"]'); await p.waitForTimeout(500);
  const coO = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.pay === 'co'));
  ok(coO.length === 1 && coO[0].co === 'bluesky' && coO[0].paid === false && coO[0].egp === 550, 'Blue Sky meat tagine meal goes on Blue Sky at 550 EGP, unpaid');
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'go'; b.dataset.v = 'co-acc'; b.id = 'goco'; document.getElementById('app').appendChild(b); });
  await p.evaluate(() => document.getElementById('goco').click()); await p.waitForTimeout(600);
  t = await txt(p);
  ok(t.includes('550') && t.includes('الشركة دفعت'), 'company account shows the order and pay button');
  await p.click('[data-a="coPay"]'); await p.waitForTimeout(400); await p.click('[data-a="coPay"][data-m="cash"]'); await p.waitForTimeout(500);
  const paid = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.pay === 'co' && o.paid).length);
  ok(paid === 1, 'company pay marks orders paid');
  await p.evaluate(() => { __DB.orders.cx1 = { d: new Date().toISOString().slice(0,10), at: Date.now(), by: 'r1', dest: 'co', co: 'bluesky', coName: 'Blue Sky', items: [{ n: 'Koshari', p: 5, q: 2 }], total: 12.77, tx: 1, st: 'served', no: 9, pay: 'co', paid: false }; });
  await p.click('[data-a="coMonth"]', { force: true }); await p.waitForTimeout(300);
  ok(p.errs.length === 0, 'company accounts: no script errors ' + p.errs.join(' | '));
  // 6d. Blue Bus Meal: one fixed package at 850 EGP
  p = await page('rec.html');
  await p.click('[data-v="rest"]', { force: true }); await p.waitForTimeout(400);
  await p.click('[data-a="cat"][data-i="12"]'); await p.waitForTimeout(200);
  t = await txt(p); ok(t.includes('Blue Bus Meal') && t.includes('850 ج'), 'package tab shows Blue Bus Meal at 850 EGP');
  await p.locator('[data-a="q"][data-d="1"]').first().click(); await p.waitForTimeout(200);
  await p.click('.cartbar'); await p.waitForTimeout(400);
  await p.click('[data-a="dest"][data-d="co"]'); await p.waitForTimeout(200);
  await p.click('[data-a="pickCo"][data-k="bluebus"]'); await p.waitForTimeout(200);
  await p.click('[data-a="sendOrder"]'); await p.waitForTimeout(500);
  const bb = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.co === 'bluebus'));
  ok(bb.length === 1 && bb[0].egp === 850 && bb[0].total === 0 && bb[0].paid === false, 'Blue Bus order saved at 850 EGP');
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'go'; b.dataset.v = 'co-acc'; b.id = 'goco'; document.getElementById('app').appendChild(b); });
  await p.evaluate(() => document.getElementById('goco').click()); await p.waitForTimeout(500);
  await p.click('[data-a="coPick"][data-k="bluebus"]'); await p.waitForTimeout(500);
  t = await txt(p);
  ok(t.includes('850 ج') && t.includes('الشركة دفعت'), 'Blue Bus account shows 850 EGP');
  await p.fill('#caa', '710'); await p.click('[data-a="coAdd"]'); await p.waitForTimeout(600);
  const ca = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.co === 'bluebus' && o.kind === 'co-add'));
  ok(ca.length === 1 && ca[0].egp === 710 && ca[0].st === 'served' && ca[0].items[0].n === 'مشاريب ساخنة', 'hot drinks 710 EGP added to Blue Bus (not to kitchen)');
  t = await txt(p); ok(t.includes('1,560 ج') && t.includes('الإجمالي') && !t.includes('إجمالي الشهر'), 'Blue Bus total now 850 + 710 = 1,560 EGP');
  ok(p.errs.length === 0, 'Blue Bus: no script errors ' + p.errs.join(' | '));
  p = await page('guest.html', '?guest'); await p.waitForTimeout(800);
  t = await txt(p); ok(!t.includes('Blue Bus Meal') && !t.includes('باقات'), 'guests do not see the staff package');
  await p.click('[data-a="gLang"]'); await p.waitForTimeout(200);
  await p.click('[data-a="gLangSet"][data-l="it"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('Italiano') && (t.includes('Continua') || t.includes('Ristorante')), 'guest page switches to Italian');
  await p.click('[data-a="gLang"]'); await p.waitForTimeout(200);
  await p.click('[data-a="gLangSet"][data-l="es"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('Español') && (t.includes('Continuar') || t.includes('Restaurante')), 'guest page switches to Spanish');
  p = await page('guest.html', '?guest&r=104'); await p.waitForTimeout(1200);
  if (await p.locator('[data-a="gLang"]').count()) { await p.click('[data-a="gLang"]'); await p.waitForTimeout(200); await p.click('[data-a="gLangSet"][data-l="fr"]'); await p.waitForTimeout(500); }
  if (await p.locator('#groom').count()) { await p.fill('#groom', '104'); await p.click('[data-a="gRoom"]'); await p.waitForTimeout(600); }
  await p.locator('[data-a="gTab"][data-t="food"]').first().click(); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('Petit-déjeuner') || t.includes('Colazione') || t.includes('Desayuno'), 'menu names are translated (French)');
  await p.click('[data-a="gHome"]'); await p.waitForTimeout(300);
  await p.locator('[data-a="gTab"][data-t="tour"]').first().click(); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('Pyramides de Gizeh'), 'tour names are translated (French)');
  ok(p.errs.length === 0, 'guest languages: no script errors ' + p.errs.join(' | '));
  // v128: guest code per stay
  p = await page('guest.html', '?guest&r=110&k=123456'); await p.waitForTimeout(1200);
  ok(await p.evaluate(() => localStorage.getItem('vkK110') === '123456' && sessionStorage.getItem('vkRoom') === '110'), 'guest link with room + code opens the room and keeps the code');
  await p.locator('[data-t="food"]').first().click(); await p.waitForTimeout(300);
  await p.click('[data-a="gCat"][data-i="4"]'); await p.waitForTimeout(200);
  await p.locator('[data-a="gQ"][data-d="1"]').first().click(); await p.waitForTimeout(300);
  if (await p.locator('[data-a="xtOk"]').count()) { await p.locator('[data-a="xtOk"]').first().click(); await p.waitForTimeout(300); }
  if (await p.locator('[data-a="gPlace"][data-p="room"]').count()) { await p.click('[data-a="gPlace"][data-p="room"]'); await p.waitForTimeout(200); }
  await p.click('[data-a="gSendFood"]'); await p.waitForTimeout(700);
  ok(await p.evaluate(() => new Promise((r) => firebase.firestore().collection('greq').get().then((q) => { let k = false; q.forEach((d) => { if (d.data().room === '110' && d.data().k === '123456') k = true; }); r(k); }))), 'guest room-service order carries the room code');
  ok(p.errs.length === 0, 'guest code: no script errors ' + p.errs.join(' | '));
  p = await page('admin.html', '?open=trbook%3Aabc'); await p.waitForTimeout(800);
  t = await txt(p); ok(/الانتقالات|السواق/.test(t), 'notification link opens the transfers screen');
  await p.evaluate(() => window.vkOpen('order:xyz')); await p.waitForTimeout(500);
  t = await txt(p); ok(/الطلبات|طلب/.test(t) && p.errs.length === 0, 'notification tap opens the restaurant orders ' + p.errs.join(' | '));

  // 6d. print station prints orders sent from phones that are not on the hotel Wi-Fi
  { const ps = await b.newPage(); ps.errs = []; ps.on('pageerror', e => ps.errs.push(e.message));
    await ps.addInitScript(() => { localStorage.setItem('vkStation', '1'); window.__P = []; window.VKApp = { printRaw: function (ip, port, data, id) { __P.push(ip); setTimeout(() => window.vkPrintDone(id, 'ok'), 50); }, version: () => 'laptop' }; });
    await ps.goto('http://localhost:8799/kitchen.html'); await ps.waitForTimeout(1500);
    await ps.evaluate(() => { const f = firebase.firestore(); f.collection('prt').doc('n1').set({ st: 'none', at: Date.now(), by: 'r1', no: 5, err: '' }); f.collection('orders').doc('n1').set({ d: new Date().toISOString().slice(0, 10), at: Date.now() - 5000, by: 'r1', dest: 'table', table: '7', items: [{ n: 'Koshari', p: 5, q: 1 }], total: 6.4, st: 'new', no: 5, pay: 'cash', paid: true }); });
    await ps.waitForTimeout(6000);
    ok(await ps.evaluate(() => __P.length >= 1 && __DB.prt.n1.st === 'ok' && !!__DB.prt.station), 'print station prints the order once and marks it printed');
    ok(ps.errs.length === 0, 'print station: no script errors ' + ps.errs.join(' | ')); }

  // 6e. guest QR food order: the print station (reception account) puts it on the room and prints it
  { const ps = await b.newPage(); ps.errs = []; ps.on('pageerror', e => ps.errs.push(e.message));
    await ps.addInitScript(() => { localStorage.setItem('vkStation', '1'); window.__P = []; window.VKApp = { printRaw: function (ip, port, data, id) { __P.push(ip); setTimeout(() => window.vkPrintDone(id, 'ok'), 50); }, version: () => 'laptop' }; });
    await ps.goto('http://localhost:8799/rec.html'); await ps.waitForTimeout(1500);
    await ps.evaluate(() => { firebase.firestore().collection('geo').doc('printer').set({ kit: '192.168.1.100' }); firebase.firestore().collection('greq').doc('gq9').set({ room: '104', type: 'food', items: [{ k: '3-0', q: 2 }], note: 'no onion', at: Date.now(), st: 'new', place: 'room' }); });
    await ps.waitForTimeout(8000);
    const r = await ps.evaluate(() => ({ g: __DB.greq.gq9.st, o: Object.values(__DB.orders).filter(o => o.src === 'qr'), p: __P.length }));
    ok(r.g === 'acc' && r.o.length === 1 && r.o[0].room === '104' && r.o[0].pay === 'room' && r.o[0].items.length > 0 && r.p >= 1, 'guest QR order goes on the room and prints ' + JSON.stringify({ g: r.g, n: r.o.length, p: r.p }));
    ok(ps.errs.length === 0, 'guest QR auto order: no script errors ' + ps.errs.join(' | ')); }

  // 6f. restaurant closed at night: the guest QR can't order
  { const pg = await b.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
    await pg.goto('http://localhost:8799/guest.html?guest&r=104'); await pg.waitForTimeout(1200);
    await pg.evaluate(() => { firebase.firestore().collection('menu').doc('avail').set({ off: { __closed: Date.now() } }, { merge: true }); });
    const inp = await pg.$('#groom'); if (inp) { await inp.fill('104'); await pg.click('[data-a="gRoom"]'); }
    await pg.waitForTimeout(500); await pg.click('[data-a="gTab"][data-t="food"]'); await pg.waitForTimeout(500);
    const tt = await pg.evaluate(() => document.body.innerText);
    ok(/closed now/i.test(tt) && !(await pg.$('[data-a="gSendFood"]')), 'restaurant closed: guest sees closed and cannot order');
    ok(pg.errs.length === 0, 'restaurant closed: no script errors ' + pg.errs.join(' | ')); }

  // 6z. salary advances: manager approves -> reception pays it out
  p = await page('admin.html');
  await p.evaluate(() => firebase.firestore().collection('advreq').doc('av1').set({ uid: 'w1', by: 'w1', amt: 500, why: 'test', at: Date.now(), d: new Date().toISOString().slice(0,10), st: 'new' }));
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'go'; b.dataset.v = 'adv'; b.id = 'goadv'; document.getElementById('app').appendChild(b); });
  await p.evaluate(() => document.getElementById('goadv').click()); await p.waitForTimeout(600);
  await p.click('[data-a="advOk"]'); await p.waitForTimeout(400);
  let av = await p.evaluate(() => __DB.advreq.av1);
  ok(av.st === 'ok' && av.cash === 'due', 'approving an advance sends it to reception to pay out');
  await p.click('[data-a="go"][data-v="adv"][data-tab="all"]'); await p.waitForTimeout(400);
  await p.click('[data-a="advCxAsk"]'); await p.waitForTimeout(200);
  await p.click('[data-a="advCx"]'); await p.waitForTimeout(400);
  av = await p.evaluate(() => __DB.advreq.av1);
  ok(av.st === 'cancel' && av.cash === 'void' && av.cancelBy === 'u1', 'manager cancels an approved advance (reception no longer sees it)');
  t = await txt(p); ok(t.includes('🚫 اتلغت') && t.includes('لغاها'), 'a cancelled advance shows who cancelled it and when');
  await p.click('[data-a="go"][data-v="adv"][data-tab="rep"]'); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('كل الموظفين') && t.includes('من') && t.includes('لحد') && t.includes('مفيش سلف في الفترة دي'), 'advance report has employee + from/to filters and skips cancelled');
  ok(p.errs.length === 0, 'advances (manager): no script errors ' + p.errs.join(' | '));
  await p.evaluate(() => firebase.firestore().collection('advreq').doc('av9').set({ uid: 'w1', by: 'w1', amt: 1000, why: 'x', at: Date.now(), d: new Date().toISOString().slice(0,10), st: 'new' }));
  await p.click('[data-a="go"][data-v="adv"][data-tab="all"]'); await p.waitForTimeout(400);
  await p.click('[data-a="advRej"][data-id="av9"]'); await p.waitForTimeout(300);
  ok(await p.locator('.vkAskIn').count() === 1, 'advance reject opens the in-app reason box (not the browser prompt)');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  await p.click('.vkAskChip >> nth=0'); await p.click('.vkAskOk'); await p.waitForTimeout(400);
  av = await p.evaluate(() => __DB.advreq.av9);
  ok(av.st === 'rej' && av.rejWhy === '500ج فقط' && !(await p.locator('.vkAskIn').count()), 'advance rejected with the chosen reason and the box closes');
  await p.evaluate(() => { const d = new Date().toISOString().slice(0,10), n = Date.now(); firebase.firestore().collection('advreq').doc('avA').set({ uid: 'w1', by: 'w1', amt: 400, why: '', at: n, d, pd: d, st: 'ok', okBy: 'u1', okAt: n });
    return firebase.firestore().collection('advreq').doc('avB').set({ uid: 't1', by: 't1', amt: 700, why: '', at: n, d, pd: d, st: 'ok', okBy: 'u1', okAt: n }); });
  await p.click('[data-a="go"][data-v="adv"][data-tab="rep"]'); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('مها') && t.includes('ويتر') && t.includes('دوّر بالاسم') && t.includes('آخر 3 شهور'), 'advance report: name search box + more periods');
  await p.fill('#advq', 'مه'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('«مه»') && /1 سلفة · 1 موظف/.test(t), 'advance report: typing part of a name shows only that employee');
  await p.click('[data-a="advClr"]'); await p.waitForTimeout(200);
  await p.click('tr[data-a="advU"][data-u="t1"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(/1 سلفة · 1 موظف/.test(t) && t.includes('ويتر'), 'advance report: tapping an employee shows only their advances');
  await p.click('[data-a="advClr"]'); await p.waitForTimeout(200);
  p = await page('rec.html');
  await p.evaluate(() => firebase.firestore().collection('advreq').doc('av2').set({ uid: 'w1', by: 'w1', amt: 300, why: '', at: Date.now(), d: new Date().toISOString().slice(0,10), st: 'ok', okBy: 'u1', okAt: Date.now(), pd: new Date().toISOString().slice(0,10), cash: 'due' }));
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'go'; b.dataset.v = 'adv-pay'; b.id = 'goap'; document.getElementById('app').appendChild(b); });
  await p.evaluate(() => document.getElementById('goap').click()); await p.waitForTimeout(600);
  t = await txt(p); ok(t.includes('سلف للصرف') && t.includes('300'), 'reception sees the approved advance to pay');
  await p.click('[data-a="advPayAsk"]'); await p.waitForTimeout(200);
  await p.click('[data-a="advPaid"]'); await p.waitForTimeout(400);
  av = await p.evaluate(() => __DB.advreq.av2);
  ok(av.cash === 'paid' && av.paidBy === 'r1', 'reception marks the advance paid');
  ok(p.errs.length === 0, 'advances (reception): no script errors ' + p.errs.join(' | '));

  // 6y. transfers: guest books a transfer from the QR -> reception registers it; a tour with a car creates a transfer for the drivers
  p = await page('guest.html?guest');
  await p.locator('#groom').fill('104'); await p.click('[data-a="gRoom"]'); await p.waitForTimeout(800);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'gTrGo'; x.id = 'gtr'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gtr').click()); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('Book a transfer') && t.includes('Airport pick-up') && t.includes('Flight number'), 'guest sees the transfer booking page');
  await p.fill('#gtime', '14:30'); await p.fill('#gfl', 'ms 985'); await p.click('[data-a="gSendTr"]'); await p.waitForTimeout(500);
  let gq = await p.evaluate(() => Object.values(__DB.greq || {}).filter(g => g.tour && g.tour.tr)[0]);
  ok(gq && gq.type === 'tour' && gq.tour.k === 'arr' && gq.tour.flight === 'MS 985' && gq.tour.time === '14:30', 'guest transfer request is sent to reception');
  ok(p.errs.length === 0, 'guest transfer: no script errors ' + p.errs.join(' | '));
  p = await page('rec.html');
  await p.evaluate((g) => firebase.firestore().collection('greq').doc('gt1').set(g), gq);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-greq'; x.id = 'gg'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gg').click()); await p.waitForTimeout(500);
  t = await txt(p); ok(t.includes('استقبال من المطار') && t.includes('MS 985'), 'reception sees the guest transfer request');
  await p.click('[data-a="gqTr"]'); await p.waitForTimeout(500);
  ok(await p.inputValue('#trflight') === 'MS 985' && await p.inputValue('#trtime') === '14:30' && await p.inputValue('#trfrom') === 'المطار', 'transfer form is prefilled from the guest request');
  await p.fill('#trprice', '25'); await p.click('[data-a="trSave"]'); await p.waitForTimeout(600);
  let tro = await p.evaluate(() => Object.values(__DB.orders).filter(o => o.tour && o.tour.tr && o.tour.flight === 'MS 985')[0]);
  let gst = await p.evaluate(() => __DB.greq.gt1.st);
  ok(tro && tro.total === 25 && tro.room === '104' && gst === 'acc', 'guest transfer registered on the room and the request is closed');
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'tour'; x.id = 'gt'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gt').click()); await p.waitForTimeout(400);
  await p.click('[data-a="tPick"][data-i="1"]'); await p.waitForTimeout(200);
  await p.click('[data-a="tRoom"][data-n="104"]'); await p.waitForTimeout(200);
  t = await txt(p); ok(t.includes('انتقال الرحلة') && t.includes('من غير عربية'), 'tour form has the tour transfer car picker');
  await p.click('[data-a="tCar"][data-k="hiace"]'); await p.waitForTimeout(200);
  await p.fill('#tdate', new Date(Date.now() + 86400000).toISOString().slice(0, 10)); await p.fill('#ttime', '07:30'); await p.fill('#tprice', '120');
  await p.click('[data-a="tSave"]'); await p.waitForTimeout(700);
  let two = await p.evaluate(() => { const all = Object.entries(__DB.orders); const tour = all.filter(([k, o]) => o.kind === 'tour' && o.tour && o.tour.id === 1)[0]; const trx = tour && all.filter(([k, o]) => o.tour && o.tour.ofTour === tour[0])[0]; return { tour: tour && tour[1], tr: trx && trx[1] }; });
  ok(two.tour && two.tour.total === 120 && two.tr && two.tr.total === 0 && two.tr.tour.car === 'hiace' && two.tr.tour.time === '07:30' && !two.tr.tour.driver, 'tour with a car creates a free transfer waiting for a driver');
  ok(p.errs.length === 0, 'transfers (reception): no script errors ' + p.errs.join(' | '));

  // 6x. party payments: payment link -> confirm payment -> ticket -> entry
  p = await page('rec.html');
  await p.evaluate(() => firebase.firestore().collection('party').doc('pt1').set({ at: Date.parse('2026-12-10T12:00:00+02:00'), pax: 2, people: [{ n: 'Anna Rossi', wa: '+39 333 123 4567', em: 'a@b.it', nat: 'Italian', addr: 'Rome' }, { n: 'Marco Rossi' }], note: '', lang: 'it', st: 'new' }));
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'party'; x.id = 'gp'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gp').click()); await p.waitForTimeout(800);
  t = await txt(p); ok(t.includes('لينك الدفع') && t.includes('أكد الدفع وطلّع التذكرة'), 'party booking shows the payment steps');
  await p.fill('#pl_pt1', 'https://paypal.me/villakhufu/160'); await p.click('[data-a="partyPL"]'); await p.waitForTimeout(400);
  ok((await p.evaluate(() => __DB.party.pt1.payUrl)) === 'https://paypal.me/villakhufu/160', 'payment link saved on the booking');
  ok(await p.$('a[href*="wa.me/393331234567"]') != null, 'send payment link on WhatsApp button');
  await p.fill('#pa_pt1', '100'); await p.fill('#pr_pt1', 'https://paypal.com/invoice/123'); await p.click('[data-a="partyPaid"]'); await p.waitForTimeout(700);
  let tk = await p.evaluate(() => __DB.ticket && __DB.ticket.pt1);
  ok(tk && tk.paid === 100 && tk.total === 160 && tk.names.length === 2 && tk.rcpt === 'https://paypal.com/invoice/123', 'confirming payment creates the ticket (paid 100 of 160)');
  t = await txt(p); ok(t.includes('الباقي $60') && t.includes('افتح التذكرة'), 'booking shows remaining and the ticket');
  await p.click('[data-a="partyRest"]'); await p.waitForTimeout(200); await p.click('[data-a="partyRest"]'); await p.waitForTimeout(500);
  await p.click('[data-a="partyIn"]'); await p.waitForTimeout(500);
  tk = await p.evaluate(() => __DB.ticket.pt1);
  ok(tk.paid === 160 && tk.inAt > 0, 'rest paid at the door and entry recorded');
  await p.evaluate(() => firebase.firestore().collection('party').doc('pt2').set({ at: Date.parse('2026-12-10T12:00:00+02:00'), pax: 1, people: [{ n: 'Anna P', wa: '+33 6 12 34 56 78' }], note: '', lang: 'fr', st: 'new', room: '104' }));
  await p.click('[data-a="partyLoad"]'); await p.waitForTimeout(600);
  t = await txt(p); ok(t.includes('نزيل في غرفة 104') && t.includes('يدفع في الفندق'), 'hotel guest booking: pay at the hotel, no payment link');
  await p.click('[data-a="partyRoomTk"][data-id="pt2"]'); await p.waitForTimeout(600);
  tk = await p.evaluate(() => __DB.ticket.pt2);
  ok(tk && tk.paid === 0 && tk.room === '104' && tk.total === 80, 'hotel guest gets a ticket to pay at the hotel');
  ok(p.errs.length === 0, 'party payments: no script errors ' + p.errs.join(' | '));

  // 6w. tours sold report
  p = await page('admin.html');
  await p.evaluate(() => { const n0 = new Date(), d = n0.getFullYear() + '-' + String(n0.getMonth() + 1).padStart(2, '0') + '-' + String(n0.getDate()).padStart(2, '0'); firebase.firestore().collection('orders').doc('to1').set({ kind: 'tour', d: d, at: Date.now(), by: 'u1', room: '104', tour: { id: 1, n: 'Pyramids', ar: 'الأهرامات', pax: 3, date: d, time: '08:00', pkg: 'Full' }, items: [], total: 90, st: 'served', paid: false }); });
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'tours-rep'; x.id = 'gtr2'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gtr2').click()); await p.waitForTimeout(800);
  t = await txt(p); ok(t.includes('تقرير الرحلات') && t.includes('$90') && t.includes('3 فرد') && !t.includes('مشوار'), 'tours report lists today\'s sold tours (not transfers)');
  ok(p.errs.length === 0, 'tours report: no script errors ' + p.errs.join(' | '));

  // 6v. housekeeping: an old screen can't bring back a room the supervisor already approved
  p = await page('admin.html');
  let hk = await p.evaluate(async () => {
    const ref = firebase.firestore().collection('rooms').doc('101');
    await ref.set({ status: 'clean', task: { w: 'h1', at: 1, st: 'ack' } }, { merge: true });
    const a = await window.__vkTaskUpd('101', { w: 'h1', at: 1 }, { w: 'h1', at: 1, st: 'review' });
    const s1 = __DB.rooms['101'].task && __DB.rooms['101'].task.st;
    await ref.set({ task: null, status: 'free' }, { merge: true });
    const b = await window.__vkTaskUpd('101', { w: 'h1', at: 1 }, { w: 'h1', at: 1, st: 'review' });
    return { a, s1, b, after: __DB.rooms['101'].task };
  });
  ok(hk.a === true && hk.s1 === 'review' && hk.b === false && !hk.after, 'approved room stays approved even if a housekeeper sends it again from an old screen');

  // 6w. room status: one screen, the room itself + its jobs (clean / arrival / departure / maintenance)
  p = await page('admin.html');
  ok(await p.locator('[data-v="rooms-st"]').count() >= 1, 'manager home has the room-status card');
  await p.click('[data-v="rooms-st"] >> nth=0'); await p.waitForTimeout(500);
  t = await txt(p);
  ok(t.includes('حالة الغرف') && t.includes('الدور الأول') && t.includes('الدور التاني') && t.includes('مشغولة'), 'room status screen groups rooms by floor');
  await p.click('[data-a="rsF"][data-f="cl"]'); await p.waitForTimeout(300);
  let shown = await p.$$eval('#app .room b', els => els.map(e => e.textContent));
  ok(shown.includes('205') && shown.includes('106') && !shown.includes('104'), 'cleaning filter shows only rooms with a cleaning job ' + shown.join(','));
  await p.click('[data-a="rsSel"][data-n="205"]'); await p.waitForTimeout(300);
  t = await txt(p);
  ok(t.includes('غرفة 205') && t.includes('تنظيف') && t.includes('وصول') && (await p.locator('#rsDet .rsi').count()) >= 2, 'tapping a room shows all its jobs at once (clean + arrival)');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/rs.png', fullPage: true });
  await p.click('[data-a="rsF"][data-f="all"]'); await p.waitForTimeout(200);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'hk-room'; x.dataset.n = '110'; x.id = 'ghr'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('ghr').click()); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('حالة الغرفة') && t.includes('المهام اللي على الغرفة'), 'housekeeping room page: room state + jobs');
  await p.click('#hkClean'); await p.waitForTimeout(400);
  ok(!!(await p.evaluate(() => __DB.rooms['110'].cleanReq)), 'housekeeping can ask cleaning for an occupied room from its page');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/hkroom.png', fullPage: true });
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'hk'; x.id = 'ghk'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('ghk').click()); await p.waitForTimeout(400);
  ok(await p.locator('#app [data-v="rooms-st"]').count() >= 1, 'housekeeping page shows the room-status card');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/hk.png' });
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'reports'; x.id = 'grp'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('grp').click()); await p.waitForTimeout(400);
  await p.click('#app [data-v="adv"][data-tab="rep"]'); await p.waitForTimeout(500);
  t = await txt(p); ok(t.includes('تقرير السلف') && t.includes('إجمالي السلف'), 'advances report opens from the reports hub');
  ok(p.errs.length === 0, 'room status: no script errors ' + p.errs.join(' | '));
  p = await page('rec.html');
  ok(await p.locator('[data-v="rooms-st"]').count() >= 1, 'reception home shows the room-status card instead of the old boxes');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/rec.png' });
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-in'; x.id = 'gri'; document.getElementById('app').appendChild(x); });
  await p.evaluate(() => document.getElementById('gri').click()); await p.waitForTimeout(400);
  ok(await p.locator('[data-a="dirtyRoom"][data-n="205"]').count() === 1 && await p.locator('[data-a="pickIn"][data-n="205"]').count() === 0, 'check-in shows a room still being cleaned as not ready (can not pick it)');
  await p.click('[data-a="dirtyRoom"][data-n="205"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('لسه ما اتنضفتش'), 'tapping a not-ready room says why');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/recin.png', fullPage: true });
  ok(p.errs.length === 0, 'room status (reception): no script errors ' + p.errs.join(' | '));

  // v119: welcome message, best/slow items, month comparison, unusual-activity alerts
  p = await page('admin.html');
  await p.evaluate(() => { const n = Date.now(), d = (() => { const x = new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); })();
    Object.assign(__DB.orders, { cx1: { no: 77, d, at: n - 7200000, by: 't1', kind: 'food', table: '3', items: [{ n: 'Koshary', p: 5, q: 1 }], total: 250, st: 'cancel', cancelBy: 't1', cancelAt: n - 3600000 },
      fr1: { no: 78, d, at: n - 1800000, by: 't1', kind: 'food', room: '110', items: [{ n: 'Koshary', p: 5, q: 2 }, { n: 'Mint Tea', p: 0, q: 1 }], total: 500, st: 'new' },
      px1: { no: 81, d, at: n - 1700000, by: 't1', kind: 'food', room: '110', items: [{ n: 'Koshari', p: 2, q: 1 }], total: 2.55, tx: 1, st: 'new' } });
    __DB.log = __DB.log || {}; __DB.log.v1 = { d, at: n - 600000, type: 'void', room: '110', by: 'r1', amount: 120, what: 'مطعم' }; });
  const go2 = async (v, extra) => { await p.evaluate(([v, extra]) => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = v; Object.assign(x.dataset, extra || {}); document.getElementById('app').appendChild(x); x.click(); }, [v, extra]); await p.waitForTimeout(900); };
  await go2('alerts'); t = await txt(p);
  ok(t.includes('حاجات غريبة') && t.includes('أوردر اتلغى') && t.includes('Mint Tea') && t.includes('اتشال من حساب غرفة 110') && t.includes('ويتر'), 'unusual-activity page lists cancels, free items and removed charges with who did them');
  ok(t.includes('صنف بسعر أقل من المنيو') && t.includes('Koshari') && t.includes('إجمالي أوردر مش مظبوط'), 'unusual activity: item priced under the menu and a wrong total are flagged');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/alerts.png', fullPage: true });
  const al = await p.evaluate(async () => { const r = await window.vkDayAlerts(); return r.L.length; });
  ok(al >= 3, 'window.vkDayAlerts gives the nightly report the same list (' + al + ')');
  await go2('cmp'); t = await txt(p);
  ok(t.includes('مقارنة الشهور') && t.includes('الإجمالي') && t.includes('مفيش بيانات'), 'month comparison report opens with 3 columns and says last year has no data');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/cmp.png', fullPage: true });
  await p.evaluate(() => { const n = Date.now(); __DB.orders.hb1 = { no: 79, d: '', at: n - 900000, by: 't1', kind: 'food', room: '104', items: [{ n: 'Chicken Tagine', p: 0, q: 2, inc: true, board: true, list: 12, plan: 'HB' }, { n: 'Cola', p: 2, q: 1 }], total: 2, st: 'new' };
    __DB.orders.up1 = { no: 80, at: n - 800000, by: 'r1', kind: 'plan', room: '104', items: [{ n: 'Meal plan', p: 40, q: 1 }], plan: { from: 'BB', to: 'HB' }, total: 40, st: 'new' }; });
  await go2('meals'); await p.waitForTimeout(600); t = await txt(p);
  ok(t.includes('وجبات الهاف بورد والفول بورد') && t.includes('عدد الوجبات') && t.includes('$24') && t.includes('الوجبات اللي طلعت بالفعل') && t.includes('Chicken Tagine') && t.includes('غرفة 104') && t.includes('أكتر الوجبات اللي خرجت'), 'meals report: half/full board meal count + menu price + list of meals that went out');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/mealsmoney.png', fullPage: true });
  await go2('reports'); t = await txt(p);
  ok(t.includes('مقارنة الشهور') && t.includes('حاجات غريبة حصلت'), 'both new reports are in the reports hub for the owner');
  ok(p.errs.length === 0, 'v119 admin: no script errors ' + p.errs.join(' | '));
  // v124: the manager fixes attendance
  await p.evaluate(() => { const n = Date.now(), d = (() => { const x = new Date(n - 20 * 3600000); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); })();
    __DB.att = __DB.att || {}; __DB.att.a1 = { uid: 'w1', d, inAt: n - 20 * 3600000, lastAt: n - 19 * 3600000, outAt: n - 19 * 3600000, st: 'closed', auto: true }; });
  await go2('att-all'); t = await txt(p);
  ok(t.includes('ورديات محتاجة مراجعة') && t.includes('راجعها'), 'attendance: shifts the app closed on its own are listed for the manager to check');
  await p.locator('[data-a="attEd"][data-id="a1"]').first().click(); await p.waitForTimeout(300);
  await p.evaluate(() => { const n = Date.now(), f = (ms) => { const d = new Date(ms), z = (v) => String(v).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes()); };
    document.getElementById('ae_out').value = f(__DB.att.a1.inAt + 8 * 3600000); document.getElementById('ae_why').value = 'نسي يسجل انصرافه'; });
  await p.click('[data-a="attEdSave"]'); await p.waitForTimeout(500);
  { const a = await p.evaluate(() => __DB.att.a1); ok(a.outAt - a.inAt === 8 * 3600000 && a.editBy === 'u1' && a.origOut && a.ok === true && a.editWhy === 'نسي يسجل انصرافه', 'attendance: manager edits a shift (8 hours), the old time is kept and the shift is approved'); }
  t = await txt(p); ok(t.includes('اتعدلت') && !t.includes('ورديات محتاجة مراجعة'), 'attendance: edited shift shows who edited it and leaves the review list');
  await p.click('[data-a="attAdd"]'); await p.waitForTimeout(300);
  await p.evaluate(() => { const n = Date.now() - 3 * 86400000, f = (ms) => { const d = new Date(ms), z = (v) => String(v).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes()); };
    document.getElementById('aa_u').value = 'w1'; document.getElementById('aa_in').value = f(n); document.getElementById('aa_out').value = f(n + 6 * 3600000); });
  await p.click('[data-a="attAddSave"]'); await p.waitForTimeout(500);
  ok(await p.evaluate(() => Object.values(__DB.att).some(x => x.manual && x.uid === 'w1' && x.outAt - x.inAt === 6 * 3600000 && x.ok)), 'attendance: manager adds a shift the employee forgot');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/attfix.png', fullPage: true });
  ok(p.errs.length === 0, 'v124 attendance: no script errors ' + p.errs.join(' | '));
  await go2('home'); ok(await p.locator('#app .vk-tiles .big').count() >= 2, 'home buttons sit as squares (grid)');
  await go2('pin'); await p.click('[data-a="theme"][data-t="gold"]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => document.documentElement.getAttribute('data-theme') === 'gold' && getComputedStyle(document.body).backgroundColor === 'rgb(246, 246, 244)'), 'white & gold look can be picked in حسابي');
  p = await page('rec.html');
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-wel'; x.dataset.n = '110'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(500);
  t = await txt(p); ok(t.includes('Villa Khufu 1') && t.includes('VKA1') && t.includes('12:00') && t.includes('Breakfast') && (await p.locator('a.b-wa[href*="wa.me"]').count()) >= 1, 'welcome message has Wi-Fi, password, check-out and a WhatsApp button');
  await p.click('[data-a="welLg"][data-v="it"]'); await p.waitForTimeout(300); t = await txt(p);
  ok(t.includes('Benvenuti') && t.includes('Colazione'), 'welcome message switches to the guest language');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/welcome.png', fullPage: true });
  ok(p.errs.length === 0, 'v119 reception: no script errors ' + p.errs.join(' | '));
  await p.evaluate(() => { __DB.rooms['104'].gk = '654321'; return firebase.firestore().collection('rooms').doc('104').set({ gk: '654321' }, { merge: true }); }); await p.waitForTimeout(300);
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-codes'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('أكواد الغرف') && t.includes('654321') && t.includes('من غير كود'), 'reception sees the guest code of every occupied room');
  await p.evaluate(() => firebase.firestore().collection('rooms').doc('110').set({ gk: '654321' }, { merge: true })); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('نفس كود غرفة'), 'reception is warned when two rooms share a code');
  await p.click('[data-a="gkRenew"][data-n="110"]'); await p.waitForTimeout(200); await p.click('.vkAskOk'); await p.waitForTimeout(400);
  ok(await p.evaluate(() => { const a = __DB.rooms['110'].gk, b = __DB.rooms['104'].gk; return /^\d{6}$/.test(a) && a !== b; }), 'reception can give a room a new code');
  t = await txt(p); ok(!t.includes('نفس كود غرفة'), 'no duplicate warning after the new code');
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-wel'; x.dataset.n = '104'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('&r=104&k=654321'), 'welcome message link carries the room and its code');
  ok(!t.includes('WhatsApp reception') && t.includes('Chat with reception'), 'welcome message points to the in-app chat, not WhatsApp');
  await p.click('[data-a="welQr"]'); await p.waitForTimeout(400);
  t = await txt(p); ok(t.includes('خلّي النزيل يصوّر') && (await p.locator('#app svg').count()) >= 1, 'reception can show the guest a QR of his room page');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/welqr.png', fullPage: true });
  // v137: the guest QR also from the room page and from حالة الغرف
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rec-room'; x.dataset.n = '104'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  await p.click('[data-a="welQr"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('خلّي النزيل يصوّر') && t.includes('اقفل الـ QR'), 'room page opens the guest QR in one tap');
  await p.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rooms-st'; document.getElementById('app').appendChild(x); x.click(); }); await p.waitForTimeout(400);
  t = await txt(p); ok(!t.includes('خلّي النزيل يصوّر'), 'QR closed after leaving the page');
  await p.click('[data-a="rsSel"][data-n="104"]'); await p.waitForTimeout(300);
  await p.click('#rsDet [data-a="welQr"]'); await p.waitForTimeout(300);
  t = await txt(p); ok(t.includes('خلّي النزيل يصوّر') && t.includes('غرفة 104'), 'room status page shows the guest QR of the chosen room');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/rs-qr.png' });

  // 7. attendance page
  p = await page('rec.html');
  const att = p.locator('[data-v="att"]');
  if (await att.count()) { await att.first().click({ force: true }); await p.waitForTimeout(400); }
  ok(p.errs.length === 0, 'attendance: no script errors ' + p.errs.join(' | '));

  // weak internet: an order sent with no internet says it is kept on the phone, the red bar shows, the order card says «لسه ما وصلش»
  { const po = await page('rec.html');
    await po.click('[data-v="rest"]', { force: true }); await po.waitForTimeout(400);
    await po.click('[data-a="cat"][data-i="1"]'); await po.waitForTimeout(200);
    await po.locator('[data-a="q"][data-d="1"]').first().click(); await po.waitForTimeout(200);
    await po.click('.cartbar'); await po.waitForTimeout(400);
    await po.click('[data-a="dest"][data-d="table"]'); await po.waitForTimeout(200);
    await po.evaluate(() => { const i = document.getElementById('otable'); if (i) i.value = '9'; });
    await po.context().setOffline(true); await po.waitForTimeout(200);
    await po.click('[data-a="sendOrder"]'); await po.waitForTimeout(600);
    let tt = await txt(po); const bar = await po.evaluate(() => { const e = document.getElementById('netBar'); return e && e.style.display !== 'none' ? e.textContent : ''; });
    ok(tt.includes('اتسجّل على الموبايل') && /مفيش نت/.test(bar), 'order sent with no internet: honest message and the red bar');
    await po.evaluate(() => { const o = Object.values(__DB.orders).filter((x) => x.dest === 'table' && Date.now() - x.at < 60000)[0]; window.__oid = o && (o.no || 1); });
    ok(await po.evaluate(() => !!window.__oid), 'the order is kept (sent when the internet is back)');
    await po.context().setOffline(false); await po.waitForTimeout(300);
    ok(await po.evaluate(() => { const e = document.getElementById('netBar'); return !e || e.style.display === 'none'; }), 'red bar goes away when the internet is back');
    ok(po.errs.length === 0, 'offline order: no script errors ' + po.errs.join(' | ')); }

  // v133: company reports – Excel gets the hotel letterhead, A4 PDF report button next to print
  { const pr = await page('admin.html');
    await pr.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'meals'; document.getElementById('app').appendChild(x); x.click(); }); await pr.waitForTimeout(1200);
    ok(await pr.locator('[data-a="repPdf"]').count() >= 1, 'reports have a «تقرير PDF» button');
    await pr.evaluate(() => { window.print = () => {}; }); await pr.locator('[data-a="repPdf"]').first().click(); await pr.waitForTimeout(500);
    const d = await pr.evaluate(() => window.__repDoc || '');
    ok(d.includes('VILLA KHUFU PYRAMIDS HOTEL') && d.includes('تقرير الوجبات') && d.includes('<table') && !/<button/.test(d), 'PDF report has the hotel header, title, tables and no buttons');
    const xl = await pr.evaluate(() => { let got = null; const X = { utils: { sheet_to_json: () => [['a', 'b'], [1, 2]], aoa_to_sheet: (a) => ({ a }) }, writeFile: (wb) => { got = wb; } };
      vkXlHead(X); X.writeFile({ SheetNames: ['S'], Sheets: { S: {} } }, 'مبيعات-المطعم.xlsx'); return got && got.Sheets.S.a; }).catch((e) => 'ERR ' + e);
    ok(Array.isArray(xl) && /Villa Khufu/.test(xl[0][0]) && /مبيعات المطعم/.test(xl[1][0]) && xl[4][0] === 'a', 'Excel files start with the hotel letterhead ' + JSON.stringify(xl && xl.slice && xl.slice(0, 2)));
    ok(await pr.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'vk', 'new phones start with the Villa Khufu theme');
    ok(pr.errs.length === 0, 'v133 reports: no script errors ' + pr.errs.join(' | ')); }

  // v136: month comparison has charts (occupancy line, revenue by section, revenue per day) that also go into the PDF
  { const pc = await page('admin.html');
    await pc.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'cmp'; document.getElementById('app').appendChild(x); x.click(); }); await pc.waitForTimeout(2500);
    const nC = await pc.locator('svg.vkc').count(); const t3 = await txt(pc);
    ok(nC === 3 || t3.includes('مفيش بيانات'), 'month comparison shows 3 charts (' + nC + ')');
    if (nC) { await pc.evaluate(() => { window.print = () => {}; }); await pc.locator('[data-a="repPdf"]').first().click(); await pc.waitForTimeout(400);
      ok(await pc.evaluate(() => (window.__repDoc || '').split('class="vkc"').length - 1) === 3, 'charts go into the PDF report'); }
    if (process.env.SHOTS) await pc.screenshot({ path: process.env.SHOTS + '/cmp-charts.png', fullPage: true });
    ok(pc.errs.length === 0, 'v136 charts: no script errors ' + pc.errs.join(' | ')); }

  // v138: the waiter receives the order, marks it ready, and sees the room codes
  { const pw = await page('waiter.html');
    await pw.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rest-orders'; document.getElementById('app').appendChild(x); x.click(); }); await pw.waitForTimeout(500);
    ok(await pw.locator('[data-a="kAck"][data-id="wo1"]').count() === 1, 'waiter can receive a new order');
    await pw.click('[data-a="kAck"][data-id="wo1"]'); await pw.waitForTimeout(400);
    ok(await pw.evaluate(() => __DB.orders.wo1.st === 'prep' && __DB.orders.wo1.ackBy === 'w5'), 'waiter receiving puts the order in preparation');
    await pw.click('[data-a="kReady"][data-id="wo1"]'); await pw.waitForTimeout(400);
    ok(await pw.evaluate(() => __DB.orders.wo1.st === 'ready'), 'waiter can mark the order ready');
    await pw.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rest'; document.getElementById('app').appendChild(x); x.click(); }); await pw.waitForTimeout(400);
    ok(await pw.locator('[data-a="go"][data-v="rec-codes"]').count() >= 1, 'waiter has the room codes button');
    await pw.click('[data-a="go"][data-v="rec-codes"]'); await pw.waitForTimeout(400);
    const tw = await txt(pw); ok(tw.includes('أكواد الغرف') && tw.includes('111222') && (await pw.locator('[data-a="gkRenew"]').count()) === 0, 'waiter sees the room codes, without the renew button');
    ok(pw.errs.length === 0, 'v138 waiter: no script errors ' + pw.errs.join(' | ')); }

  // v140: daily staff activity report
  { const pa = await page('admin.html');
    await pa.evaluate(() => { const d = new Date(), T = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), n = Date.now();
      firebase.firestore().collection('staff').doc('k9').set({ name: 'سعيد الويتر', username: 'saeed', role: 'rest', active: true });
      __DB.log = Object.assign(__DB.log || {}, { la1: { d: T, at: n - 7200e3, type: 'checkin', room: '104', by: 'r1' }, la2: { d: T, at: n - 3600e3, type: 'roomMove', room: '105', by: 'u1', src: 'aiosell' } });
      __DB.orders = Object.assign(__DB.orders || {}, { ao1: { d: T, at: n - 5000e3, by: 'k9', kind: 'food', table: '3', items: [{ n: 'Koshari', p: 5, q: 2 }], total: 12.77, st: 'done', no: 41 } });
      __DB.att = Object.assign(__DB.att || {}, { at1: { uid: 'k9', d: T, inAt: n - 8 * 3600e3, outAt: n - 3600e3, st: 'closed' } }); });
    await pa.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'act'; document.getElementById('app').appendChild(x); x.click(); }); await pa.waitForTimeout(1500);
    const ta = await txt(pa);
    ok(ta.includes('شغل الموظفين') && ta.includes('سعيد الويتر') && ta.includes('أوردر مطعم') && ta.includes('7س'), 'staff activity: waiter with his order and 7 hours');
    ok(ta.includes('تشيك إن') && ta.includes('التحديث التلقائي'), 'staff activity: reception check-in, automatic sync counted apart');
    const na = await pa.evaluate(() => window.vkDayActs().then((L) => L.map((x) => x.who + ':' + x.n).join('|')));
    ok(/سعيد الويتر:1/.test(na), 'nightly summary lists each employee ' + na);
    if (process.env.SHOTS) await pa.screenshot({ path: process.env.SHOTS + '/act.png', fullPage: true });
    ok(pa.errs.length === 0, 'v140 activity: no script errors ' + pa.errs.join(' | ')); }

  // sync/sync.js: code that runs inside the app page must only use browser things, and the main sync step must run without errors
  { const sc = require('./sync-check.js');
    ok(sc.count >= 5 && sc.bad.length === 0, 'sync: page code uses no Node-only variables ' + sc.bad.join(' | '));
    ok(!!sc.mainSrc, 'sync: main page step found');
    if (sc.mainSrc) {
      const ps = await page('admin.html');
      const r = await ps.evaluate(async (src) => {
        const pad = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        const T = pad(new Date()), t2 = new Date(); t2.setDate(t2.getDate() + 3); const OUT = pad(t2);
        const db = firebase.firestore();
        await db.collection('rooms').doc('104').set({ status: 'occ', in: T, out: OUT, gk: '222333', bk: 'BK104' }, { merge: true });
        await db.collection('rooms').doc('110').set({ status: 'occ', in: T, out: OUT, gk: '222333', bk: 'BK110' }, { merge: true });
        await db.collection('rooms').doc('102').set({ status: 'clean', in: null, out: null, gk: null, arrival: null }, { merge: true });
        const t0 = new Date(); t0.setDate(t0.getDate() - 3); const IN3 = pad(t0);
        // 105: previous guest checked out 2h ago, then a guest staying since 3 days was moved into it (move log) → must be checked in
        await db.collection('rooms').doc('105').set({ status: 'clean', in: null, out: null, gk: null, arrival: null, coAt: Date.now() - 2 * 3600000 }, { merge: true });
        await db.collection('log').add({ room: '105', type: 'roomMove', at: Date.now() - 3600000, d: T, reason: 'test' });
        // 106: early checkout by reception 2h ago, system still says Checked In (same old guest) → stays out
        await db.collection('rooms').doc('106').set({ status: 'clean', in: null, out: null, gk: null, arrival: null, coAt: Date.now() - 2 * 3600000 }, { merge: true });
        // 108: guest leaving today still inside; the system's today table shows only him; last night's «arrivals tomorrow» list has the next guest
        await db.collection('rooms').doc('108').set({ status: 'occ', in: IN3, out: T, gk: '565656', bk: 'BK108a', arrival: null, coAt: null }, { merge: true });
        await db.collection('prep').doc(T).set({ arr: { '108': { in: T, out: OUT, plan: 'FB', pax: 2, notes: 'late' } } }, { merge: true });
        // 107: guest leaving today still inside + next guest arriving today (system lists both) → stays occupied AND shows the arrival
        await db.collection('rooms').doc('107').set({ status: 'occ', in: IN3, out: T, gk: '454545', bk: 'BK107a', arrival: null, coAt: null }, { merge: true });
        const A = [
          { room: '104', status: 'Checked In', in: T, out: OUT, plan: 'HB', pax: 2, bk: 'BK104', notes: null },
          { room: '110', status: 'Checked In', in: T, out: OUT, plan: 'BB', pax: 2, bk: 'BK110', notes: null },
          { room: '102', status: 'Checked In', in: T, out: OUT, plan: 'BB', pax: 2, bk: 'BK102', notes: null },
          { room: '105', status: 'Checked In', in: IN3, out: OUT, plan: 'BB', pax: 2, bk: 'BK105', notes: null },
          { room: '106', status: 'Checked In', in: IN3, out: OUT, plan: 'BB', pax: 2, bk: 'BK106', notes: null },
          { room: '107', status: 'Checked In', in: IN3, out: T, plan: 'BB', pax: 2, bk: 'BK107a', notes: null },
          { room: '108', status: 'Checked In', in: IN3, out: T, plan: 'BB', pax: 2, bk: 'BK108a', notes: null },
          { room: '107', status: 'Assigned', in: T, out: OUT, plan: 'HB', pax: 3, bk: 'BK107b', notes: null },
        ];
        try {
          const fn = (0, eval)('(' + src + ')');
          const rep = await fn({ A, TODAY: T, DRY: false, TMR: null });
          const R = __DB.rooms;
          return { ok: 1, inn: rep.in, skip: rep.skip, g102: R['102'].gk, g104: R['104'].gk, g110: R['110'].gk, st102: R['102'].status, st105: R['105'].status, st106: R['106'].status, r107: { st: R['107'].status, ar: R['107'].arrival }, r108: { st: R['108'].status, ar: R['108'].arrival }, hk: rep.hkDue, psk: Object.values(__DB.prep || {}).map((x) => x.skip || []).flat().map((x) => x.room) };
        } catch (e) { return { err: String(e && e.stack || e).slice(0, 300) }; }
      }, sc.mainSrc);
      ok(!r.err, 'sync: main step runs in the page without errors ' + (r.err || ''));
      ok(r.ok && r.inn.includes('102') && r.st102 === 'occ' && /^\d{6}$/.test(r.g102 || ''), 'sync: check-in from the system gives the room a 6-digit guest code ' + JSON.stringify({ in: r.inn, g: r.g102 }));
      ok(r.ok && r.g104 && r.g110 && r.g104 !== r.g110 && r.g102 !== r.g104 && r.g102 !== r.g110, 'sync: rooms sharing a code get different codes ' + JSON.stringify([r.g104, r.g110, r.g102]));
      ok(r.ok && r.st105 === 'occ', 'sync: guest moved into a room that had a checkout earlier gets checked in ' + JSON.stringify({ st: r.st105, skip: r.skip }));
      ok(r.ok && r.st106 !== 'occ' && r.skip.some((x) => /^106: .*تشيك آوت بدري/.test(x)), 'sync: early checkout by reception still not undone ' + r.st106);
      ok(r.ok && r.r107.st === 'occ' && r.r107.ar && r.r107.ar.in && r.r107.ar.plan === 'HB' && r.r107.ar.pax === 3, 'sync: today\'s arrival shows for a room whose guest leaves today ' + JSON.stringify(r.r107));
      ok(r.ok && r.r108.st === 'occ' && r.r108.ar && r.r108.ar.plan === 'FB' && r.r108.ar.notes === 'late', 'sync: today\'s arrival from last night\'s list shows while the leaving guest is still inside ' + JSON.stringify(r.r108));
      // room status page: a room with the leaving guest inside also shows today's arrival
      await ps.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'rooms-st'; document.getElementById('app').appendChild(x); x.click(); }); await ps.waitForTimeout(500);
      ok(await ps.evaluate(() => { const b = [...document.querySelectorAll('[aria-label^="غرفة 108،"]')][0]; return !!b && /وصول اليوم/.test(b.getAttribute('aria-label')) && /مغادرة اليوم/.test(b.getAttribute('aria-label')); }), 'room status: 108 shows leaving today and arriving today');
      ok(r.ok && Array.isArray(r.hk) && r.hk.includes('108') && r.hk.includes('107'), 'sync: arrival rooms not ready for 14:00 are listed for the 13:30 reminder ' + JSON.stringify(r.hk));
      ok(r.ok && r.psk.includes('106') && !r.psk.includes('110'), 'sync: rooms that need a person are saved for the app (not the code notes) ' + JSON.stringify(r.psk));
      // the card shows on the manager's home once the problem is 20 min old
      await ps.evaluate(() => { const db = firebase.firestore(); const k = Object.keys(__DB.prep).find((d) => (__DB.prep[d].skip || []).length); const sk = __DB.prep[k].skip.map((x) => Object.assign({}, x, { since: Date.now() - 45 * 60000 })); return db.collection('prep').doc(k).set({ skip: sk }, { merge: true }); });
      await ps.waitForTimeout(400); await ps.evaluate(() => { const x = document.createElement('button'); x.dataset.a = 'go'; x.dataset.v = 'home'; document.getElementById('app').appendChild(x); x.click(); }); await ps.waitForTimeout(600);
      { const tt = await txt(ps); ok(tt.includes('مش متطابق مع السيستم') && tt.includes('106') && tt.includes('45 دقيقة'), 'home shows the not-matching card with the room and how long'); }
      if (process.env.SHOTS) await ps.screenshot({ path: process.env.SHOTS + '/skip-card.png' });
      // check-out is 12:00: a leaving-guest problem waits till 12:30 (here: till 23:59) before it shows
      await ps.evaluate(() => { const k = Object.keys(__DB.prep).find((d) => (__DB.prep[d].skip || []).length); return firebase.firestore().collection('prep').doc(k).set({ skip: [{ room: '120', m: '120: عليها فاتورة مش متدفعة، مخرجتهاش', since: Date.now() - 45 * 60000, wait: '23:59' }] }, { merge: true }); });
      await ps.waitForTimeout(400);
      { const tt = await txt(ps); ok(!tt.includes('مخرجتهاش'), 'leaving-guest problems wait till after check-out time'); }
      ok(ps.errs.length === 0, 'sync run in page: no script errors ' + ps.errs.join(' | '));
    }
  }

  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
