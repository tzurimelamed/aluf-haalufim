/* =====================================================================
   אלוף האלופים — UI
   Reads state from Store.subscribe, changes it only via act() → Store.mutate
   (a transaction on the latest server data). Rules live in logic.js.
   ===================================================================== */
(function () {
  'use strict';
  const L = window.Logic;
  const A = L.actions;
  const DAYS = L.DAYS;

  let S = null;              // latest state from the server
  let V = null;              // S + clock rules applied for "now" (display only)
  let session = loadSession();
  const ui = { tab: 'today', viewWeek: null, busy: false, openSheet: null };

  /* ---------------- small helpers ---------------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = x => (Math.round(x * 100) / 100).toLocaleString('he-IL', { maximumFractionDigits: 2 });
  const fmtT = ts => L.fmtTime(ts);
  const fmtDate = ts => new Date(ts).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
  const isToday = ts => L.dateKeyLocal(new Date(ts)) === L.dateKeyLocal(new Date());
  const whenLabel = ts => (isToday(ts) ? '' : (new Date(ts).getDate() === new Date(Date.now() + 864e5).getDate() ? 'מחר ' : fmtDate(ts) + ' ')) + fmtT(ts);
  function left(ts) {
    const ms = ts - Date.now();
    if (ms <= 0) return 'הזמן עבר';
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    return h > 0 ? `עוד ${h}:${String(m).padStart(2, '0')} ש׳` : `עוד ${m} דק׳`;
  }
  const curWeek = () => L.weekKeyFor(new Date());
  const activeWeek = () => ui.viewWeek || curWeek();
  const kidName = id => { const k = V && L.getKid(V, id); return k ? k.name : '?'; };
  const taskOf = (st, wk, kidId) => L.getTask(st, ((st.weeks[wk] || {}).assignments || {})[kidId]);
  const photoId = (wk, owner, day) => `photo_${owner}_${wk}_${day}`;

  function loadSession() { try { return JSON.parse(localStorage.getItem('aluf-session')) || { role: null }; } catch (e) { return { role: null }; } }
  function saveSession() { try { localStorage.setItem('aluf-session', JSON.stringify(session)); } catch (e) {} }

  function toast(msg, kind) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show ' + (kind || '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.className = 'toast'; }, 3200);
  }
  function setBusy(b) { ui.busy = b; document.body.classList.toggle('busy', b); }

  // Run a change safely on the server. fn(st, now) returns false to cancel.
  async function act(fn, okMsg) {
    if (ui.busy) return null;
    setBusy(true);
    try {
      const st = await Store.mutate(fn);
      if (okMsg) toast(okMsg, 'ok');
      return st;
    } catch (e) {
      if (e && e.message === 'NOOP') toast('הפעולה כבר לא אפשרית — המצב השתנה', 'warn');
      else { toast('לא נשמר. בדקו חיבור לאינטרנט ונסו שוב.', 'err'); console.error(e); }
      return null;
    } finally { setBusy(false); }
  }

  /* ---------------- modal sheet ---------------- */
  function sheet(html) {
    $('sheetBody').innerHTML = html;
    $('sheet').classList.add('open');
  }
  function closeSheet() { $('sheet').classList.remove('open'); ui.openSheet = null; }

  /* ---------------- rendering entry ---------------- */
  function computeView() {
    if (!S) { V = null; return; }
    V = JSON.parse(JSON.stringify(S));
    const changed = L.applyClock(V, Date.now());
    // If the clock moved things (e.g. 21:00 passed) and the scheduler hasn't run yet, persist it.
    if (changed) persistClockSoon();
  }
  let clockTimer = null;
  function persistClockSoon() {
    if (clockTimer) return;
    clockTimer = setTimeout(async () => {
      clockTimer = null;
      try { await Store.mutate(() => true); } catch (e) { /* someone else did it */ }
    }, 1500 + Math.random() * 2000);
  }

  function render() {
    const app = $('app');
    if (!S) { app.innerHTML = `<div class="loading"><div class="trophy-spin">🏆</div>טוען…</div>`; return; }
    computeView();
    if (session.role === 'kid' && !L.getKid(V, session.kidId)) { session = { role: null }; saveSession(); }
    if (!session.role) { app.innerHTML = renderLogin(); return; }
    app.innerHTML = session.role === 'parent' ? renderParent() : renderKid();
    if (ui.openSheet) ui.openSheet();
  }

  /* =====================================================================
     LOGIN
     ===================================================================== */
  function renderLogin() {
    return `
    <div class="login">
      <div class="login-mark" aria-hidden="true">${trophySvg()}</div>
      <h1 class="login-title">אלוף האלופים</h1>
      <p class="login-sub">המשימות של הבית, בהגינות.</p>
      <form class="login-form" onsubmit="App.login(event)">
        <label>שם משתמש<input id="lu" autocomplete="username" autocapitalize="off" required></label>
        <label>סיסמה<input id="lp" type="password" autocomplete="current-password" required></label>
        <p class="login-err" id="lerr"></p>
        <button class="btn btn-gold btn-big" type="submit">כניסה</button>
      </form>
    </div>`;
  }
  function login(e) {
    e.preventDefault();
    const u = $('lu').value.trim(), p = $('lp').value;
    if (u === S.parentAuth.username && p === S.parentAuth.password) session = { role: 'parent' };
    else {
      const k = S.kids.find(k => k.username === u && k.password === p);
      if (!k) { $('lerr').textContent = 'שם המשתמש או הסיסמה לא נכונים'; return; }
      session = { role: 'kid', kidId: k.id };
    }
    saveSession(); ui.tab = 'today'; ui.viewWeek = null;
    Store.refreshPushOwner(session.role, session.kidId).catch(() => {});
    render();
  }
  function logout() { session = { role: null }; saveSession(); render(); }

  /* =====================================================================
     SHARED PIECES
     ===================================================================== */
  function trophySvg() {
    return `<svg viewBox="0 0 64 64" width="64" height="64"><path d="M18 8h28v10c0 10-6 18-14 18S18 28 18 18z" fill="#E8A93C"/><path d="M18 12H9c0 9 5 14 11 15M46 12h9c0 9-5 14-11 15" fill="none" stroke="#E8A93C" stroke-width="4" stroke-linecap="round"/><rect x="28" y="36" width="8" height="10" fill="#C68A24"/><rect x="20" y="46" width="24" height="8" rx="2" fill="#7B3F61"/></svg>`;
  }
  const STATE_ICON = { reclaimed: '↩', approved: '✓', waiting: '⏳', fix: '!', snatch: '⚡', lost: '↗', missed: '✗', inactive: '–', pending: '', future: '', none: '' };

  // The signature week track: 7 medals
  function track(st, wk, kidId, onTap) {
    const today = L.todayRef(Date.now());
    return `<ol class="track">${DAYS.map(d => {
      const v = L.dayView(st, wk, kidId, d.key, Date.now());
      const isT = today.weekKey === wk && today.dayKey === d.key;
      const tap = onTap ? `onclick="${onTap}('${wk}','${kidId}','${d.key}')"` : '';
      return `<li class="medal m-${v.s}${isT ? ' is-today' : ''}" ${tap} ${onTap ? 'role="button" tabindex="0"' : ''} aria-label="${d.label}: ${v.label}">
        <span class="disc">${STATE_ICON[v.s] || ''}</span><span class="dlabel">${d.short}</span></li>`;
    }).join('')}</ol>`;
  }
  function legend() {
    return `<div class="legend"><span><i class="lg m-approved"></i>אושר</span><span><i class="lg m-waiting"></i>ממתין</span><span><i class="lg m-fix"></i>תיקון</span><span><i class="lg m-snatch"></i>לחטיפה</span><span><i class="lg m-missed"></i>לא בוצע</span><span><i class="lg m-inactive"></i>חופש</span></div>`;
  }
  function weekNav() {
    const wk = activeWeek(), isCur = wk === curWeek();
    const end = L.parseDateKey(wk); end.setDate(end.getDate() + 6);
    return `<div class="weeknav">
      <button class="nav-arrow" onclick="App.shiftWeek(-1)" aria-label="שבוע קודם">›</button>
      <div class="weeknav-mid"><b>${isCur ? 'השבוע' : wk > curWeek() ? 'שבוע הבא' : 'שבוע קודם'}</b><span>${fmtDate(L.parseDateKey(wk))}–${fmtDate(end)}</span>
      ${isCur ? '' : `<button class="link" onclick="App.shiftWeek(0)">חזרה להשבוע</button>`}</div>
      <button class="nav-arrow" onclick="App.shiftWeek(1)" aria-label="שבוע הבא">‹</button>
    </div>`;
  }
  function shiftWeek(n) { ui.viewWeek = n === 0 ? null : L.shiftWeekKey(activeWeek(), n); render(); }
  function tabbar(tabs) {
    return `<nav class="tabbar">${tabs.map(t => `<button class="tab${ui.tab === t.k ? ' on' : ''}" onclick="App.go('${t.k}')"><span class="ti">${t.i}</span>${t.l}${t.badge ? `<em class="badge">${t.badge}</em>` : ''}</button>`).join('')}</nav>`;
  }
  function go(tab) { ui.tab = tab; if (session.role === 'parent' && tab !== 'today' && tab !== 'week' && tab !== 'snatch') ui.viewWeek = null; render(); window.scrollTo(0, 0); }
  function pushCard(role, kidId) {
    if (Store.pushEnabledHere()) return role === 'parent' ? `<section class="note-card"><b>🔔 ההתראות פעילות במכשיר הזה</b><p>אפשר לשלוח התראת בדיקה. היא תגיע תוך כ-10 דקות, גם בשעות השקט.</p><button class="btn btn-line" onclick="App.testPush()">שליחת התראת בדיקה</button></section>` : '';
    return `<section class="note-card">
      <b>🔔 קבלת התראות לטלפון</b>
      <p>באייפון: קודם מוסיפים את האפליקציה למסך הבית דרך Safari ← שיתוף ← "הוסף למסך הבית", פותחים משם ורק אז לוחצים כאן.</p>
      <button class="btn btn-plum" onclick="App.enablePush()">הפעלת התראות</button></section>`;
  }
  function testPush() {
    act((st, now) => { st.outbox.push({ id: L.uid(), to: { role: 'parent' }, title: '🔔 בדיקה', body: 'ההתראות של אלוף האלופים עובדות!', at: now, expires: now + 3600000, test: true }); }, 'נשלח. אמור להגיע תוך כ-10 דקות');
  }
  async function enablePush() {
    setBusy(true);
    const r = await Store.enablePush(session.role, session.kidId);
    setBusy(false);
    if (r === 'ok') toast('ההתראות הופעלו במכשיר הזה', 'ok');
    else if (r === 'denied') toast('ההתראות נחסמו. אפשר לאשר בהגדרות הדפדפן/הטלפון.', 'warn');
    else if (r === 'unsupported') toast('המכשיר לא תומך בהתראות. באייפון צריך iOS 16.4 ומעלה ולפתוח מהאייקון במסך הבית.', 'warn');
    else toast('שגיאה בהפעלת התראות: ' + r.replace('error:', ''), 'err');
    render();
  }

  /* =====================================================================
     PHOTOS — compress hard on the phone, upload, delete after decision
     ===================================================================== */
  let photoTarget = null;
  function pickPhoto(wk, owner, day) {
    photoTarget = { wk, owner, day };
    const inp = $('photoInput'); inp.value = ''; inp.click();
  }
  async function loadBitmap(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* fall back */ }
    }
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  async function compress(file) {
    const bmp = await loadBitmap(file);
    const w0 = bmp.width, h0 = bmp.height;
    let max = 1000, q = 0.62, out = '';
    for (let i = 0; i < 6; i++) {
      const r = Math.min(1, max / Math.max(w0, h0));
      const c = document.createElement('canvas');
      c.width = Math.round(w0 * r); c.height = Math.round(h0 * r);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      out = c.toDataURL('image/jpeg', q);
      if (out.length < 600000) break;
      max = Math.round(max * 0.8); q = Math.max(0.4, q - 0.07);
    }
    if (bmp.close) bmp.close();
    return out;
  }
  async function onPhoto(input) {
    const file = input.files && input.files[0];
    if (!file || !photoTarget) return;
    const { wk, owner, day } = photoTarget; photoTarget = null;
    setBusy(true); $('busyText').textContent = 'מעלה תמונה…';
    try {
      const data = await compress(file);
      if (!data || data.length > 900000) throw new Error('big');
      await Store.savePhoto(photoId(wk, owner, day), data);
      setBusy(false);
      await act((st, now) => A.kidDone(st, now, wk, owner, day, session.kidId, true), 'נשלח לאישור עם תמונה 📷');
    } catch (e) {
      setBusy(false);
      toast(e.message === 'decode' ? 'לא הצלחתי לפתוח את התמונה. נסו לצלם שוב או לבחור תמונה אחרת.' : 'העלאת התמונה נכשלה. נסו שוב, או לחצו "ביצעתי" בלי תמונה.', 'err');
    } finally { $('busyText').textContent = 'שומר…'; }
  }
  async function viewPhoto(wk, owner, day) {
    sheet(`<h3>תמונת ביצוע</h3><p class="muted">טוען…</p>`);
    const img = await Store.loadPhoto(photoId(wk, owner, day)).catch(() => null);
    sheet(`<h3>תמונת ביצוע</h3>${img ? `<img class="proof" src="${img}" alt="תמונת ביצוע">` : '<p class="muted">התמונה כבר לא שמורה.</p>'}`);
  }

  /* =====================================================================
     KID
     ===================================================================== */
  function renderKid() {
    const kid = L.getKid(V, session.kidId);
    const open = openSnatchesFor(kid.id).length;
    const tabs = [{ k: 'today', l: 'היום', i: '☀️' }, { k: 'snatch', l: 'חטיפות', i: '⚡', badge: open || '' }, { k: 'me', l: 'שלי', i: '🏅' }];
    let body = ui.tab === 'snatch' ? kidSnatch(kid) : ui.tab === 'me' ? kidMe(kid) : kidToday(kid);
    return `
      <header class="kid-head">
        <div class="who"><span class="avatar">${esc(kid.avatar || '😊')}</span><div><small>שלום,</small><b>${esc(kid.name)}</b></div></div>
        <div class="coin" title="היתרה שלי"><span>${money(L.kidBalance(V, kid.id))}</span><small>₪</small></div>
        <button class="icon-btn" onclick="App.logout()" aria-label="יציאה">יציאה</button>
      </header>
      <main class="content">${body}</main>
      ${tabbar(tabs)}`;
  }

  function kidToday(kid) {
    const now = Date.now();
    const { weekKey: wk, dayKey: dk } = L.todayRef(now);
    const task = taskOf(V, wk, kid.id);
    if (!task) return `<div class="empty"><span>🗓️</span><p>עוד אין לך משימה השבוע.</p><p class="muted">החלוקה האוטומטית קורית בשבת ב-${esc(V.rewardConfig.rotationTime)}.</p></div>${snatchTeaser(kid)}`;
    const day = L.getDay(V, wk, kid.id, dk) || L.blankDay();
    const v = L.dayView(V, wk, kid.id, dk, now);
    const due = L.doneByTs(V, wk, kid.id, dk);
    let body = '', tone = 'plum';

    if (v.s === 'inactive') { tone = 'calm'; body = `<p class="state-line">יום חופש — אין משימה היום. הרצף שלך נשמר.</p>`; }
    else if (v.s === 'pending') {
      const canExt = !day.extension && now < due;
      body = `
        <div class="due"><span>להספיק עד</span><b>${fmtT(due)}</b><em>${left(due)}</em></div>
        <button class="btn-done" onclick="App.kidDone('${wk}','${kid.id}','${dk}')">ביצעתי ✓</button>
        <button class="btn btn-ghost-light" onclick="App.pickPhoto('${wk}','${kid.id}','${dk}')">📷 ביצעתי + תמונה</button>
        <div class="minor-actions">
          ${canExt ? `<button class="link-light" onclick="App.kidExtension('${wk}','${kid.id}','${dk}')">צריך עוד ${V.rewardConfig.extensionMinutes} דקות</button>` : day.extension ? `<span class="pill-light">קיבלת הארכה</span>` : ''}
          <button class="link-light" onclick="App.kidDecline('${wk}','${kid.id}','${dk}')">לא אבצע היום</button>
        </div>`;
    } else if (v.s === 'waiting') { tone = 'gold'; body = `<p class="state-line">⏳ סימנת ביצוע${day.hasPhoto ? ' עם תמונה' : ''}. מחכה לאישור.</p>`; }
    else if (v.s === 'approved') { tone = 'sage'; body = `<p class="state-line big">✓ אושר. כל הכבוד!</p>`; }
    else if (v.s === 'fix') {
      tone = 'coral';
      body = `<div class="fix-note"><b>מה לתקן:</b> ${esc(day.note || 'לעבור שוב על המשימה')}</div>
        <div class="due"><span>לתקן עד</span><b>${fmtT(day.fixDeadline)}</b><em>${left(day.fixDeadline)}</em></div>
        <button class="btn-done" onclick="App.kidDone('${wk}','${kid.id}','${dk}')">תיקנתי ✓</button>
        <button class="btn btn-ghost-light" onclick="App.pickPhoto('${wk}','${kid.id}','${dk}')">📷 תיקנתי + תמונה</button>`;
    } else if (v.s === 'snatch') {
      tone = 'sky';
      const why = { declined: 'ביקשת לא לבצע היום', timeout: `לא סומן ביצוע עד ${fmtT(due)}`, fix_timeout: 'התיקון לא הושלם בזמן', parent: 'ההורה העביר את המשימה' }[day.snatchReason] || '';
      const canBack = day.snatchDeadline && now < day.snatchDeadline;
      body = `<p class="state-line">⚡ המשימה של היום פתוחה לחטיפה. ${esc(why)}.</p>
        ${canBack ? `<p class="state-sub">עוד לא מאוחר! אפשר לקחת אותה בחזרה עד ${whenLabel(day.snatchDeadline)}, לפני שאח/ות יחטפו.</p>
        <button class="btn-done" onclick="App.claim('${wk}','${kid.id}','${dk}')">אני לוקח/ת בחזרה ↩</button>` : `<p class="state-sub">על יום זה לא תקבל/י כסף.</p>`}`;
    } else if (v.s === 'reclaimed') {
      tone = 'plum';
      body = `<p class="state-line">↩ לקחת את המשימה בחזרה. כל הכבוד!</p>
        <div class="due"><span>להספיק עד</span><b>${whenLabel(day.snatchDeadline)}</b><em>${left(day.snatchDeadline)}</em></div>
        <button class="btn-done" onclick="App.kidDone('${wk}','${kid.id}','${dk}')">ביצעתי ✓</button>
        <button class="btn btn-ghost-light" onclick="App.pickPhoto('${wk}','${kid.id}','${dk}')">📷 ביצעתי + תמונה</button>`;
    } else if (v.s === 'lost') { tone = 'sky'; body = `<p class="state-line">↗ אח/ות לקח/ה את המשימה של היום.</p><p class="state-sub">על יום זה לא תקבל/י כסף.</p>`; }
    else if (v.s === 'missed') { tone = 'calm'; body = `<p class="state-line">✗ המשימה של היום סומנה כלא בוצעה.</p>`; }

    return `
      <section class="today t-${tone}">
        <p class="today-kicker">המשימה שלך השבוע</p>
        <h2 class="today-task">${esc(task.name)}</h2>
        ${task.desc ? `<p class="today-desc">${esc(task.desc)}</p>` : ''}
        <div class="today-body">${body}</div>
      </section>
      <section class="plain"><h3>השבוע שלי</h3>${track(V, wk, kid.id)}${legend()}${weekMoneyLine(wk, kid.id)}</section>
      ${snatchTeaser(kid)}
      ${pushCard('kid', kid.id)}`;
  }
  function weekMoneyLine(wk, kidId) {
    const e = L.weekEarnings(V, wk, kidId), n = L.activeDaysCount(V, wk, kidId);
    if (!n) return '';
    return `<p class="muted small">כל יום שווה ${money(L.perDayValue(V, wk, kidId))} ₪ · הרווחת השבוע ${money(e)} ₪</p>`;
  }
  function snatchTeaser(kid) {
    const n = openSnatchesFor(kid.id).length;
    return n ? `<button class="teaser" onclick="App.go('snatch')">⚡ ${n === 1 ? 'משימה אחת פנויה' : n + ' משימות פנויות'} לחטיפה עכשיו</button>` : '';
  }

  // All snatchable days for a kid right now (any week still open)
  function openSnatchesFor(kidId) {
    const out = [], now = Date.now();
    Object.keys(V.weeks).forEach(wk => {
      const w = V.weeks[wk];
      Object.keys(w.days).forEach(owner => {
        const task = L.getTask(V, w.assignments[owner]);
        if (task && !L.isKidAllowedForTask(kidId, task)) return;
        L.DAYS.forEach(d => {
          const day = w.days[owner][d.key];
          if (day.status === 'open_snatch' && !day.snatchedBy && (!day.snatchDeadline || now < day.snatchDeadline))
            out.push({ wk, owner, dk: d.key, day, task, value: L.perDayValue(V, wk, owner), mine: owner === kidId });
        });
      });
    });
    return out.sort((a, b) => (a.day.snatchDeadline || 0) - (b.day.snatchDeadline || 0));
  }
  // Days this kid snatched (this + last week)
  function mySnatches(kidId) {
    const out = [];
    [L.shiftWeekKey(curWeek(), -1), curWeek()].forEach(wk => {
      const w = V.weeks[wk]; if (!w) return;
      Object.keys(w.days).forEach(owner => L.DAYS.forEach(d => {
        const day = w.days[owner][d.key];
        if (day.snatchedBy === kidId || day.lostBy === kidId)
          out.push({ wk, owner, dk: d.key, day, task: L.getTask(V, w.assignments[owner]), value: L.perDayValue(V, wk, owner) });
      }));
    });
    return out;
  }

  function kidSnatch(kid) {
    const now = Date.now();
    const open = openSnatchesFor(kid.id);
    const mine = mySnatches(kid.id);
    const todo = mine.filter(m => m.day.status === 'snatch_claimed' || (m.day.status === 'needs_fix' && m.day.snatchedBy === kid.id));
    const done = mine.filter(m => !todo.includes(m));
    const row = (m, right) => `<li class="row"><div class="row-main"><b>${esc(m.task ? m.task.name : 'משימה')}${m.mine || m.owner === kid.id ? ' <span class="pill">שלך</span>' : ''}</b><span class="muted">${L.DAY_BY_KEY[m.dk].label} · ${money(m.value)} ₪</span></div>${right}</li>`;

    let html = '';
    if (todo.length) html += `<section class="plain accent-sky"><h3>חטפת — עכשיו לבצע</h3><ul class="rows">${todo.map(m => row(m, `
        <div class="row-actions">
          ${m.day.status === 'needs_fix' ? `<span class="pill p-coral">לתקן: ${esc(m.day.note || '')} · עד ${fmtT(m.day.fixDeadline)}</span>` : `<span class="pill">עד ${whenLabel(m.day.snatchDeadline)}</span>`}
          <button class="btn btn-gold btn-s" onclick="App.kidDone('${m.wk}','${m.owner}','${m.dk}')">ביצעתי</button>
          <button class="btn btn-line btn-s" onclick="App.pickPhoto('${m.wk}','${m.owner}','${m.dk}')">📷</button>
        </div>`)).join('')}</ul></section>`;

    html += `<section class="plain"><h3>פנויות לחטיפה</h3>`;
    html += open.length ? `<ul class="rows">${open.map(m => row(m, `
        <div class="row-actions"><span class="pill">נסגר ${whenLabel(m.day.snatchDeadline)}</span>
        <button class="btn btn-sky btn-s" onclick="App.claim('${m.wk}','${m.owner}','${m.dk}')">${m.mine ? 'לקחת בחזרה ↩' : 'אני לוקח/ת'}</button></div>`)).join('')}</ul>`
      : `<p class="muted">אין כרגע משימות פנויות. משימה שלא בוצעה עד ${esc(V.rewardConfig.dayDeadlines[L.todayRef(now).dayKey])} נפתחת כאן עד ${esc(V.rewardConfig.snatchUntil)} למחרת.</p>`;
    html += `</section>`;

    if (done.length) html += `<section class="plain"><h3>החטיפות שלי</h3><ul class="rows">${done.map(m => {
      const s = m.day.status;
      const label = m.day.lostBy === kid.id ? '<span class="pill p-coral">פג הזמן</span>' : s === 'approved' ? `<span class="pill p-sage">+${money(m.value)} ₪</span>` : s === 'waiting_approval' ? '<span class="pill p-gold">ממתין לאישור</span>' : '';
      return row(m, label);
    }).join('')}</ul></section>`;

    html += bonusTasksKid(kid);
    return html;
  }

  function bonusTasksKid(kid) {
    const now = Date.now();
    const list = V.snatchTasks.filter(t => {
      if (t.restrictedTo && t.restrictedTo !== kid.id) return false;
      if (t.status === 'open') return now < t.expiresAt;
      return t.claimedBy === kid.id && t.status !== 'approved';
    });
    if (!list.length) return '';
    return `<section class="plain"><h3>משימות בונוס</h3><ul class="rows">${list.map(t => `
      <li class="row"><div class="row-main"><b>${esc(t.title)}</b><span class="muted">${esc(t.desc || '')}</span><span class="pill p-gold">${t.reward} ${t.currency === 'money' ? '₪' : 'נק׳'}</span></div>
      <div class="row-actions">${t.status === 'open' ? `<button class="btn btn-sky btn-s" onclick="App.bonusClaim('${t.id}')">אני לוקח/ת</button>`
        : t.status === 'claimed' ? `<button class="btn btn-gold btn-s" onclick="App.bonusDone('${t.id}')">ביצעתי</button>`
        : '<span class="pill p-gold">ממתין לאישור</span>'}</div></li>`).join('')}</ul></section>`;
  }

  function kidMe(kid) {
    const rc = V.rewardConfig;
    const full = L.fullWeeksUpTo(V, curWeek(), kid.id);
    const prog = full % rc.weeksForBonus;
    const weeks = L.weekKeysSorted(V).filter(wk => V.weeks[wk].assignments[kid.id] || L.weekEarnings(V, wk, kid.id) > 0).reverse();
    return `
      <section class="balance">
        <p>היתרה שלי</p><b>${money(L.kidBalance(V, kid.id))} ₪</b>
        <span>שולם עד היום ${money(L.kidTotalPaid(V, kid.id))} ₪${L.kidPoints(V, kid.id) ? ` · ${L.kidPoints(V, kid.id)} נקודות` : ''}</span>
      </section>
      <section class="plain">
        <h3>בדרך לבונוס</h3>
        <div class="bonus-steps">${Array.from({ length: rc.weeksForBonus }, (_, i) => `<i class="${i < prog ? 'on' : ''}"></i>`).join('')}</div>
        <p class="muted small">${prog} מתוך ${rc.weeksForBonus} שבועות מלאים · הבונוס: ${rc.bonusAmount} ₪</p>
        <p class="streak">🔥 ${L.kidStreak(V, kid.id, Date.now())} שבועות מלאים ברצף</p>
      </section>
      <section class="plain"><h3>לפי שבוע</h3><ul class="rows">${weeks.map(wk => {
        const e = L.weekEarnings(V, wk, kid.id) + L.weekBonus(V, wk, kid.id);
        return `<li class="row"><div class="row-main"><b>${fmtDate(L.parseDateKey(wk))}</b><span class="muted">${L.isWeekFull(V, wk, kid.id) ? 'שבוע מלא ✓' : ''}${L.weekBonus(V, wk, kid.id) ? ' · בונוס 🎁' : ''}</span></div><b>${money(e)} ₪</b></li>`;
      }).join('') || '<li class="muted">עוד אין היסטוריה.</li>'}</ul></section>
      ${pushCard('kid', kid.id)}`;
  }

  /* ---- kid actions ---- */
  function kidDone(wk, owner, dk) { act((st, now) => A.kidDone(st, now, wk, owner, dk, session.kidId, false), 'נשלח לאישור ✓'); }
  function kidExtension(wk, owner, dk) {
    act((st, now) => A.kidExtension(st, now, wk, owner, dk), `קיבלת עוד ${S.rewardConfig.extensionMinutes} דקות ⏳`);
  }
  function kidDecline(wk, owner, dk) {
    sheet(`<h3>לא לבצע היום?</h3><p>המשימה של היום תיפתח לחטיפה לאחים. על היום הזה לא תקבל/י כסף.</p>
      <div class="sheet-actions"><button class="btn btn-coral" onclick="App.confirmDecline('${wk}','${owner}','${dk}')">כן, לפתוח לחטיפה</button><button class="btn btn-line" onclick="App.closeSheet()">ביטול</button></div>`);
  }
  function confirmDecline(wk, owner, dk) { closeSheet(); act((st, now) => A.kidDecline(st, now, wk, owner, dk), 'המשימה נפתחה לחטיפה'); }
  function claim(wk, owner, dk) { act((st, now) => A.kidClaim(st, now, wk, owner, dk, session.kidId), 'המשימה שלך! ⚡'); }
  function bonusClaim(id) { act(st => { const t = st.snatchTasks.find(x => x.id === id); if (!t || t.status !== 'open') return false; t.status = 'claimed'; t.claimedBy = session.kidId; }, 'המשימה שלך!'); }
  function bonusDone(id) {
    act((st, now) => { const t = st.snatchTasks.find(x => x.id === id); if (!t || t.claimedBy !== session.kidId) return false; t.status = 'waiting_approval'; L.notify(st, now, { role: 'parent' }, '✋ משימת בונוס לאישור', `${kidName(session.kidId)}: ${t.title}`); }, 'נשלח לאישור');
  }

  /* =====================================================================
     PARENT
     ===================================================================== */
  function pendingApprovals() {
    const out = [];
    L.weekKeysSorted(V).forEach(wk => {
      const w = V.weeks[wk];
      Object.keys(w.days).forEach(owner => L.DAYS.forEach(d => {
        const day = w.days[owner][d.key];
        if (day.status === 'waiting_approval') out.push({ wk, owner, dk: d.key, day, task: L.getTask(V, w.assignments[owner]) });
      }));
    });
    return out;
  }
  function renderParent() {
    const pend = pendingApprovals().length + V.snatchTasks.filter(t => t.status === 'waiting_approval').length;
    const tabs = [{ k: 'today', l: 'מבט', i: '🏠', badge: pend || '' }, { k: 'week', l: 'שבוע', i: '🗓️' }, { k: 'snatch', l: 'חטיפות', i: '⚡' }, { k: 'money', l: 'כסף', i: '💰' }, { k: 'settings', l: 'הגדרות', i: '⚙️' }];
    const body = { today: pHome, week: pWeek, snatch: pSnatch, money: pMoney, settings: pSettings }[ui.tab] || pHome;
    return `
      <header class="parent-head"><div class="brand">${trophySvg()}<b>אלוף האלופים</b></div><button class="icon-btn" onclick="App.logout()">יציאה</button></header>
      <main class="content">${body()}</main>
      ${tabbar(tabs)}`;
  }

  function approvalRow(p) {
    const actor = L.takenByOther(p.day, p.owner) ? `${esc(kidName(p.day.snatchedBy))} <span class="muted">(במקום ${esc(kidName(p.owner))})</span>` : esc(kidName(p.owner)) + (p.day.reclaimed ? ' <span class="muted">(לקח/ה בחזרה)</span>' : '');
    return `<li class="row approval">
      <div class="row-main"><b>${actor}</b><span class="muted">${esc(p.task ? p.task.name : '')} · ${L.DAY_BY_KEY[p.dk].label}${p.wk !== curWeek() ? ' (' + fmtDate(L.parseDateKey(p.wk)) + ')' : ''}${p.day.doneAt ? ' · סומן ' + whenLabel(p.day.doneAt) : ''}</span></div>
      <div class="row-actions">
        ${p.day.hasPhoto ? `<button class="btn btn-line btn-s" onclick="App.viewPhoto('${p.wk}','${p.owner}','${p.dk}')">📷</button>` : ''}
        <button class="btn btn-sage btn-s" onclick="App.approve('${p.wk}','${p.owner}','${p.dk}')">אישור</button>
        <button class="btn btn-line btn-s" onclick="App.rejectSheet('${p.wk}','${p.owner}','${p.dk}')">תיקון</button>
      </div></li>`;
  }

  function pHome() {
    const wk = activeWeek();
    const pend = pendingApprovals();
    const bonusPend = V.snatchTasks.filter(t => t.status === 'waiting_approval');
    let html = '';
    if (pend.length || bonusPend.length) {
      html += `<section class="inbox"><h3>מחכה לאישור שלך <em>${pend.length + bonusPend.length}</em></h3><ul class="rows">${pend.map(approvalRow).join('')}
        ${bonusPend.map(t => `<li class="row approval"><div class="row-main"><b>${esc(kidName(t.claimedBy))}</b><span class="muted">בונוס: ${esc(t.title)} · ${t.reward} ${t.currency === 'money' ? '₪' : 'נק׳'}</span></div>
        <div class="row-actions"><button class="btn btn-sage btn-s" onclick="App.bonusApprove('${t.id}')">אישור</button><button class="btn btn-line btn-s" onclick="App.bonusReject('${t.id}')">דחייה</button></div></li>`).join('')}</ul></section>`;
    } else html += `<section class="inbox calm"><h3>אין מה לאשר כרגע ✓</h3></section>`;

    html += weekNav();
    if (!V.kids.length) return html + `<div class="empty"><span>👨‍👩‍👧‍👦</span><p>עוד אין ילדים.</p><button class="btn btn-plum" onclick="App.go('settings')">הוספת ילדים</button></div>`;
    html += `<section class="plain board"><ul class="kid-rows">${V.kids.map(k => {
      const task = taskOf(V, wk, k.id);
      return `<li class="kid-row">
        <div class="kid-line"><span class="avatar s">${esc(k.avatar || '😊')}</span><div class="row-main"><b>${esc(k.name)}</b><span class="muted">${task ? esc(task.name) : 'אין משימה'}</span></div><span class="amt">${money(L.weekEarnings(V, wk, k.id))} ₪</span></div>
        ${task ? track(V, wk, k.id, 'App.daySheet') : ''}</li>`;
    }).join('')}</ul>${legend()}<p class="muted small">לחיצה על יום פותחת את כל האפשרויות שלו.</p></section>`;
    html += pushCard('parent');
    return html;
  }

  // Everything a parent can do with one day, in one place
  function daySheet(wk, owner, dk) {
    ui.openSheet = () => daySheet(wk, owner, dk);
    const day = L.getDay(V, wk, owner, dk) || L.blankDay();
    const v = L.dayView(V, wk, owner, dk, Date.now());
    const task = taskOf(V, wk, owner);
    const lines = [];
    if (day.extension) lines.push('ביקש/ה הארכה');
    if (day.declinedAt) lines.push('הודיע/ה מראש שלא יבצע · ' + whenLabel(day.declinedAt));
    if (day.doneAt) lines.push('סומן ביצוע · ' + whenLabel(day.doneAt));
    if (day.snatchedBy) lines.push(day.snatchedBy === owner ? 'לקח/ה את המשימה בחזרה אחרי שעברה לחטיפה' : 'נחטף ע״י ' + kidName(day.snatchedBy));
    if (day.lostBy) lines.push(kidName(day.lostBy) + ' חטף/ה ולא סיים/ה בזמן');
    if (day.status === 'open_snatch') lines.push('פתוח לחטיפה עד ' + whenLabel(day.snatchDeadline));
    if (day.status === 'needs_fix') lines.push(`לתיקון: ${day.note || ''} · עד ${whenLabel(day.fixDeadline)}`);
    if (day.approvedAt) lines.push('אושר · ' + whenLabel(day.approvedAt));
    const b = (fn, label, cls) => `<button class="btn ${cls} " onclick="App.closeSheet();App.${fn}('${wk}','${owner}','${dk}')">${label}</button>`;
    const isInactive = day.status === 'inactive';
    sheet(`
      <h3>${esc(kidName(owner))} · ${L.DAY_BY_KEY[dk].label}</h3>
      <p class="muted">${esc(task ? task.name : '')} · ${fmtDate(L.dayDate(wk, dk))}</p>
      <p class="sheet-status m-${v.s}">${v.label || 'עוד לא התחיל'}</p>
      ${lines.length ? `<ul class="timeline">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      <div class="sheet-grid">
        ${day.hasPhoto ? `<button class="btn btn-line" onclick="App.viewPhoto('${wk}','${owner}','${dk}')">📷 תמונה</button>` : ''}
        ${day.status === 'waiting_approval' ? b('approve', 'אישור', 'btn-sage') + `<button class="btn btn-line" onclick="App.rejectSheet('${wk}','${owner}','${dk}')">החזרה לתיקון</button>` : ''}
        ${!['approved', 'waiting_approval'].includes(day.status) && !isInactive ? b('markDone', '✓ בוצע', 'btn-sage') : ''}
        ${day.status !== 'not_done' && !isInactive ? b('markNotDone', '✗ לא בוצע', 'btn-coral') : ''}
        ${['pending', 'needs_fix', 'not_done'].includes(day.status) ? b('transfer', '⚡ העברה לחטיפה', 'btn-sky') : ''}
        ${!['pending'].includes(day.status) && !isInactive ? b('reset', 'איפוס היום', 'btn-line') : ''}
        ${b('toggleInactive', isInactive ? 'החזרה ליום פעיל' : 'יום לא פעיל לילד/ה', 'btn-line')}
      </div>`);
  }

  async function withPhotoCleanup(wk, owner, dk, fn, msg) {
    const had = (L.getDay(S, wk, owner, dk) || {}).hasPhoto;
    const r = await act((st, now) => { const ok = fn(st, now); const d = L.getDay(st, wk, owner, dk); if (d) d.hasPhoto = false; return ok; }, msg);
    if (r && had) Store.deletePhoto(photoId(wk, owner, dk));
  }
  const approve = (wk, o, d) => withPhotoCleanup(wk, o, d, (st, now) => A.approve(st, now, wk, o, d), 'אושר ✓');
  const markDone = (wk, o, d) => withPhotoCleanup(wk, o, d, (st, now) => A.parentMarkDone(st, now, wk, o, d), 'סומן כבוצע');
  const markNotDone = (wk, o, d) => withPhotoCleanup(wk, o, d, (st, now) => A.parentMarkNotDone(st, now, wk, o, d), 'סומן כלא בוצע');
  const reset = (wk, o, d) => withPhotoCleanup(wk, o, d, (st, now) => A.parentReset(st, now, wk, o, d), 'היום אופס');
  const transfer = (wk, o, d) => act((st, now) => A.parentTransfer(st, now, wk, o, d), 'נפתח לחטיפה ⚡');
  const toggleInactive = (wk, o, d) => act((st, now) => A.toggleInactive(st, now, wk, o, d));
  function rejectSheet(wk, owner, dk) {
    ui.openSheet = null;
    sheet(`<h3>החזרה לתיקון</h3>
      <label class="field">מה צריך לתקן?<textarea id="rjNote" rows="2" placeholder="למשל: נשארו כלים בכיור"></textarea></label>
      <label class="field">זמן לתיקון (דקות)<input id="rjMin" type="number" inputmode="numeric" value="${S.rewardConfig.fixMinutes}"></label>
      <div class="sheet-actions"><button class="btn btn-coral" onclick="App.confirmReject('${wk}','${owner}','${dk}')">שליחה לתיקון</button><button class="btn btn-line" onclick="App.closeSheet()">ביטול</button></div>`);
  }
  function confirmReject(wk, owner, dk) {
    const note = $('rjNote').value.trim(), mins = parseInt($('rjMin').value, 10) || S.rewardConfig.fixMinutes;
    closeSheet();
    withPhotoCleanup(wk, owner, dk, (st, now) => A.reject(st, now, wk, owner, dk, note, mins), 'נשלח לתיקון');
  }

  /* ---- week ---- */
  function pWeek() {
    const wk = activeWeek(), w = V.weeks[wk] || { assignments: {} };
    const rc = V.rewardConfig;
    const rows = V.kids.map(k => `<li class="row"><div class="row-main"><b>${esc(k.avatar || '')} ${esc(k.name)}</b></div>
      <select onchange="App.assign('${wk}','${k.id}',this.value)"><option value="">— בלי משימה —</option>${L.sortedTasks(V).filter(t => L.isKidAllowedForTask(k.id, t)).map(t => `<option value="${t.id}" ${w.assignments[k.id] === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></li>`).join('');
    const base = w.rotationBase || {};
    const differs = Object.keys(base).some(k => base[k] !== w.assignments[k]);
    return `${weekNav()}
      <section class="plain"><h3>חלוקת המשימות</h3>
        <p class="muted small">${w.rotated ? 'החלוקה נעשתה ברוטציה ההוגנת.' : `החלוקה תיעשה אוטומטית בשבת ב-${esc(rc.rotationTime)}.`} שינוי ידני כאן לא משנה את הרוטציה של השבועות הבאים.${differs ? ' יש שינויים ידניים השבוע.' : ''}</p>
        <ul class="rows">${rows || '<li class="muted">אין ילדים.</li>'}</ul>
        <div class="btn-row"><button class="btn btn-line" onclick="App.rotateNow('${wk}')">חלוקה הוגנת עכשיו</button><button class="btn btn-line" onclick="App.copyPrev('${wk}')">כמו בשבוע הקודם</button></div>
      </section>
      <section class="plain"><h3>ימי חופש לכל המשפחה</h3><p class="muted small">ביום חופש אין משימות לאף אחד, והתשלום השבועי מתחלק על שאר הימים.</p>
        <div class="chips">${DAYS.map(d => `<button class="chip${L.isGloballyInactive(V, wk, d.key) ? ' on' : ''}" onclick="App.toggleGlobal('${wk}','${d.key}')">${d.label}</button>`).join('')}</div>
      </section>`;
  }
  const assign = (wk, kidId, taskId) => act(st => { const w = L.ensureWeek(st, wk); if (taskId) { w.assignments[kidId] = taskId; L.ensureKidDays(st, wk, kidId); } else delete w.assignments[kidId]; }, 'נשמר');
  function rotateNow(wk) {
    sheet(`<h3>חלוקה הוגנת לשבוע הזה?</h3><p>החלוקה הנוכחית תוחלף. מה שכבר סומן בימים יישאר.</p><div class="sheet-actions"><button class="btn btn-plum" onclick="App.closeSheet();App.doRotate('${wk}')">לחלק</button><button class="btn btn-line" onclick="App.closeSheet()">ביטול</button></div>`);
  }
  const doRotate = wk => act(st => { const w = L.ensureWeek(st, wk); const b = L.computeFairAssignment(st, wk); w.rotationBase = b; w.assignments = { ...b }; w.rotated = true; Object.keys(b).forEach(k => L.ensureKidDays(st, wk, k)); }, 'חולק ברוטציה הוגנת');
  const copyPrev = wk => act(st => { const p = st.weeks[L.shiftWeekKey(wk, -1)]; if (!p) return false; const w = L.ensureWeek(st, wk); w.assignments = { ...p.assignments }; Object.keys(w.assignments).forEach(k => L.ensureKidDays(st, wk, k)); }, 'הועתק מהשבוע הקודם');
  const toggleGlobal = (wk, dk) => act(st => { st.globalInactiveDays[wk] = st.globalInactiveDays[wk] || {}; st.globalInactiveDays[wk][dk] = !st.globalInactiveDays[wk][dk]; });

  /* ---- snatch overview for parent ---- */
  function pSnatch() {
    const wk = activeWeek(), w = V.weeks[wk];
    const groups = { open: [], taken: [], waiting: [], done: [], lost: [] };
    if (w) Object.keys(w.days).forEach(owner => DAYS.forEach(d => {
      const day = w.days[owner][d.key];
      const item = { owner, dk: d.key, day, task: L.getTask(V, w.assignments[owner]) };
      if (day.status === 'open_snatch') groups.open.push(item);
      else if (day.status === 'snatch_claimed' || (day.status === 'needs_fix' && day.snatchedBy)) groups.taken.push(item);
      else if (day.status === 'waiting_approval' && day.snatchedBy) groups.waiting.push(item);
      else if (day.status === 'approved' && day.snatchedBy) groups.done.push(item);
      else if (day.status === 'not_done' && (day.snatchReason || day.lostBy || day.notDoneReason === 'nobody_snatched')) groups.lost.push(item);
    }));
    const line = (it, right) => `<li class="row"><div class="row-main"><b>${esc(it.task ? it.task.name : '')} · ${L.DAY_BY_KEY[it.dk].label}</b><span class="muted">של ${esc(kidName(it.owner))}${it.day.snatchedBy ? (it.day.snatchedBy === it.owner ? ' · לקח/ה בחזרה' : ' ← ' + esc(kidName(it.day.snatchedBy))) : ''}${it.day.lostBy ? ' · ' + esc(kidName(it.day.lostBy)) + ' לא סיים/ה' : ''}</span></div>${right || ''}</li>`;
    const sec = (title, arr, right) => arr.length ? `<section class="plain"><h3>${title} <em class="count">${arr.length}</em></h3><ul class="rows">${arr.map(it => line(it, right && right(it))).join('')}</ul></section>` : '';
    const now = Date.now();
    return `${weekNav()}
      ${sec('פתוחות לחטיפה', groups.open, it => `<span class="pill">${now < it.day.snatchDeadline ? 'עד ' + whenLabel(it.day.snatchDeadline) : 'נסגר'}</span>`)}
      ${sec('נחטפו — בביצוע', groups.taken, it => `<span class="pill">עד ${whenLabel(it.day.status === 'needs_fix' ? it.day.fixDeadline : it.day.snatchDeadline)}</span>`)}
      ${sec('ממתינות לאישור', groups.waiting, it => `<div class="row-actions">${it.day.hasPhoto ? `<button class="btn btn-line btn-s" onclick="App.viewPhoto('${wk}','${it.owner}','${it.dk}')">📷</button>` : ''}<button class="btn btn-sage btn-s" onclick="App.approve('${wk}','${it.owner}','${it.dk}')">אישור</button></div>`)}
      ${sec('בוצעו ע״י חוטף', groups.done, () => '<span class="pill p-sage">✓</span>')}
      ${sec('נסגרו בלי ביצוע', groups.lost)}
      ${!Object.values(groups).some(a => a.length) ? '<div class="empty small"><span>⚡</span><p>אין חטיפות בשבוע הזה.</p></div>' : ''}
      ${pBonusTasks()}`;
  }

  /* ---- one-off bonus tasks ---- */
  function pBonusTasks() {
    const list = V.snatchTasks.slice().reverse();
    return `<section class="plain"><h3>משימות בונוס חד-פעמיות</h3>
      <ul class="rows">${list.map(t => {
        const expired = t.status === 'open' && Date.now() > t.expiresAt;
        const st = expired ? 'פג תוקף' : { open: 'פתוחה', claimed: 'נלקחה ע״י ' + kidName(t.claimedBy), waiting_approval: 'ממתינה לאישור', approved: 'אושרה · ' + kidName(t.claimedBy) }[t.status];
        return `<li class="row"><div class="row-main"><b>${esc(t.title)}</b><span class="muted">${t.reward} ${t.currency === 'money' ? '₪' : 'נק׳'} · ${esc(st)}</span></div>
          <div class="row-actions">${t.status === 'waiting_approval' ? `<button class="btn btn-sage btn-s" onclick="App.bonusApprove('${t.id}')">אישור</button>` : ''}<button class="btn btn-line btn-s" onclick="App.bonusForm('${t.id}')">עריכה</button></div></li>`;
      }).join('') || '<li class="muted">אין משימות בונוס.</li>'}</ul>
      <button class="btn btn-plum" onclick="App.bonusForm('')">+ משימת בונוס</button></section>`;
  }
  function bonusForm(id) {
    const t = V.snatchTasks.find(x => x.id === id);
    const exp = new Date(t ? t.expiresAt : Date.now() + 864e5);
    const expStr = `${L.dateKeyLocal(exp)}T${L.fmtTime(exp.getTime())}`;
    sheet(`<h3>${t ? 'עריכת' : 'משימת'} בונוס</h3>
      <label class="field">כותרת<input id="bT" value="${esc(t ? t.title : '')}"></label>
      <label class="field">תיאור<input id="bD" value="${esc(t ? t.desc : '')}"></label>
      <div class="two"><label class="field">תגמול<input id="bR" type="number" inputmode="decimal" value="${t ? t.reward : 5}"></label>
      <label class="field">סוג<select id="bC"><option value="money">₪</option><option value="points" ${t && t.currency === 'points' ? 'selected' : ''}>נקודות</option></select></label></div>
      <label class="field">פתוחה עד<input id="bE" type="datetime-local" value="${expStr}"></label>
      <label class="field">למי<select id="bK"><option value="">כולם</option>${V.kids.map(k => `<option value="${k.id}" ${t && t.restrictedTo === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>
      <div class="sheet-actions"><button class="btn btn-plum" onclick="App.bonusSave('${id}')">שמירה</button>${t ? `<button class="btn btn-line" onclick="App.bonusDelete('${id}')">מחיקה</button>` : ''}</div>`);
  }
  function bonusSave(id) {
    const f = { title: $('bT').value.trim(), desc: $('bD').value.trim(), reward: parseFloat($('bR').value) || 0, currency: $('bC').value, expiresAt: new Date($('bE').value).getTime(), restrictedTo: $('bK').value || null };
    if (!f.title) { toast('צריך כותרת', 'warn'); return; }
    closeSheet();
    act((st, now) => {
      if (id) Object.assign(st.snatchTasks.find(x => x.id === id), f);
      else { st.snatchTasks.push({ id: L.uid(), status: 'open', claimedBy: null, ...f }); L.notify(st, now, f.restrictedTo ? { kidId: f.restrictedTo } : { allKids: true }, '🎯 משימת בונוס חדשה', `${f.title} · ${f.reward} ${f.currency === 'money' ? '₪' : 'נק׳'}`, f.expiresAt); }
    }, 'נשמר');
  }
  const bonusDelete = id => { closeSheet(); act(st => { st.snatchTasks = st.snatchTasks.filter(x => x.id !== id); }, 'נמחק'); };
  const bonusApprove = id => act((st, now) => { const t = st.snatchTasks.find(x => x.id === id); t.status = 'approved'; L.notify(st, now, { kidId: t.claimedBy }, '✅ הבונוס אושר', t.title); }, 'אושר ✓');
  const bonusReject = id => act(st => { const t = st.snatchTasks.find(x => x.id === id); t.status = 'open'; t.claimedBy = null; }, 'הוחזר לרשימה');

  /* ---- money ---- */
  function pMoney() {
    return V.kids.map(k => {
      const weeks = L.weekKeysSorted(V).filter(wk => V.weeks[wk].assignments[k.id] || L.weekEarnings(V, wk, k.id) > 0).reverse().slice(0, 8);
      const led = L.kidLedger(V, k.id).slice().reverse();
      return `<section class="plain money">
        <div class="kid-line"><span class="avatar s">${esc(k.avatar || '😊')}</span><div class="row-main"><b>${esc(k.name)}</b><span class="muted">שולם ${money(L.kidTotalPaid(V, k.id))} ₪</span></div><span class="amt big">${money(L.kidBalance(V, k.id))} ₪</span></div>
        <div class="btn-row"><button class="btn btn-gold btn-s" onclick="App.payForm('${k.id}')">סימון תשלום</button><button class="btn btn-line btn-s" onclick="App.adjForm('${k.id}')">+ תוספת ידנית</button></div>
        <details><summary>פירוט</summary><ul class="rows">
          ${weeks.map(wk => `<li class="row"><div class="row-main"><b>שבוע ${fmtDate(L.parseDateKey(wk))}</b><span class="muted">${L.activeDaysCount(V, wk, k.id)} ימים פעילים${L.isWeekFull(V, wk, k.id) ? ' · מלא' : ''}${L.weekBonus(V, wk, k.id) ? ' · בונוס' : ''}</span></div><b>${money(L.weekEarnings(V, wk, k.id) + L.weekBonus(V, wk, k.id))} ₪</b></li>`).join('')}
          ${led.map(l => `<li class="row"><div class="row-main"><b>${l.type === 'payment' ? 'תשלום' : 'תוספת ידנית'}</b><span class="muted">${fmtDate(new Date(l.date).getTime())} · ${esc(l.label)}</span></div><b class="${l.amount < 0 ? 'neg' : 'pos'}">${l.amount > 0 ? '+' : ''}${money(l.amount)} ₪</b><button class="x" onclick="App.delLedger('${l.id}')" aria-label="מחיקה">✕</button></li>`).join('')}
        </ul></details></section>`;
    }).join('') || '<div class="empty"><p>אין ילדים.</p></div>';
  }
  function payForm(kidId) {
    sheet(`<h3>תשלום ל${esc(kidName(kidId))}</h3><p class="muted">יתרה: ${money(L.kidBalance(V, kidId))} ₪</p>
      <label class="field">סכום<input id="pA" type="number" inputmode="decimal" value="${Math.max(0, L.kidBalance(V, kidId))}"></label>
      <label class="field">הערה<input id="pN" placeholder="למשל: דמי כיס נובמבר"></label>
      <div class="sheet-actions"><button class="btn btn-gold" onclick="App.paySave('${kidId}')">רישום תשלום</button></div>`);
  }
  function paySave(kidId) {
    const a = parseFloat($('pA').value) || 0, n = $('pN').value.trim() || 'תשלום';
    closeSheet();
    act(st => { st.ledger.push({ id: L.uid(), kidId, type: 'payment', amount: -Math.abs(a), currency: 'money', label: n, date: new Date().toISOString() }); }, 'התשלום נרשם');
  }
  function adjForm(kidId) {
    sheet(`<h3>תוספת ידנית ל${esc(kidName(kidId))}</h3><p class="muted">סכום שלילי מוריד מהיתרה.</p>
      <label class="field">סכום<input id="aA" type="number" inputmode="decimal" value="5"></label>
      <label class="field">על מה?<input id="aN" placeholder="למשל: עזר לאח בשיעורי בית"></label>
      <div class="sheet-actions"><button class="btn btn-sage" onclick="App.adjSave('${kidId}')">הוספה</button></div>`);
  }
  function adjSave(kidId) {
    const a = parseFloat($('aA').value), n = $('aN').value.trim();
    if (!a || !n) { toast('צריך סכום והערה', 'warn'); return; }
    closeSheet();
    act((st, now) => { st.ledger.push({ id: L.uid(), kidId, type: 'manual', amount: a, currency: 'money', label: n, date: new Date().toISOString() }); if (a > 0) L.notify(st, now, { kidId }, '🎉 קיבלת תוספת', `${a} ₪ · ${n}`); }, 'נוסף');
  }
  const delLedger = id => { if (confirm('למחוק את הרישום?')) act(st => { st.ledger = st.ledger.filter(l => l.id !== id); }, 'נמחק'); };

  /* ---- settings ---- */
  function pSettings() {
    const rc = V.rewardConfig;
    const dl = DAYS.map(d => `<label class="field mini">${d.label}<input type="time" id="dl_${d.key}" value="${rc.dayDeadlines[d.key]}"></label>`).join('');
    return `
      <details class="plain set" open><summary>ילדים</summary><ul class="rows">${V.kids.map(k => `<li class="row"><div class="row-main"><b>${esc(k.avatar || '')} ${esc(k.name)}</b><span class="muted">משתמש: ${esc(k.username)}</span></div><button class="btn btn-line btn-s" onclick="App.kidForm('${k.id}')">עריכה</button></li>`).join('')}</ul>
        <button class="btn btn-plum" onclick="App.kidForm('')">+ ילד/ה</button></details>
      <details class="plain set"><summary>משימות</summary><ul class="rows">${L.sortedTasks(V).map((t, i, arr) => `<li class="row"><div class="row-main"><b>${esc(t.name)}</b><span class="muted">${t.allowedKidIds ? t.allowedKidIds.map(kidName).join(', ') : 'כל הילדים'}</span></div>
        <div class="row-actions"><button class="btn btn-line btn-s" ${i === 0 ? 'disabled' : ''} onclick="App.moveTask('${t.id}',-1)">▲</button><button class="btn btn-line btn-s" ${i === arr.length - 1 ? 'disabled' : ''} onclick="App.moveTask('${t.id}',1)">▼</button><button class="btn btn-line btn-s" onclick="App.taskForm('${t.id}')">עריכה</button></div></li>`).join('')}</ul>
        <button class="btn btn-plum" onclick="App.taskForm('')">+ משימה</button></details>
      <details class="plain set"><summary>זמנים</summary>
        <p class="muted small">עד מתי מבצעים בכל יום. אחרי השעה הזו המשימה עוברת לחטיפה.</p>
        <div class="grid7">${dl}</div>
        <div class="two"><label class="field">הארכה (דקות)<input id="sExt" type="number" value="${rc.extensionMinutes}"></label><label class="field">זמן לתיקון (דקות)<input id="sFix" type="number" value="${rc.fixMinutes}"></label></div>
        <div class="two"><label class="field">חטיפה נסגרת למחרת ב-<input id="sSn" type="time" value="${rc.snatchUntil}"></label><label class="field">תזכורת יומית ב-<input id="sRem" type="time" value="${rc.reminderTime}"></label></div>
        <label class="field">רוטציה אוטומטית בשבת ב-<input id="sRot" type="time" value="${rc.rotationTime}"></label>
        <button class="btn btn-plum" onclick="App.saveTimes()">שמירת זמנים</button></details>
      <details class="plain set"><summary>כסף ובונוס</summary>
        <div class="two"><label class="field">לשבוע (₪)<input id="sW" type="number" value="${rc.weeklyAmount}"></label><label class="field">בונוס (₪)<input id="sB" type="number" value="${rc.bonusAmount}"></label></div>
        <label class="field">בונוס אחרי כמה שבועות מלאים<input id="sBW" type="number" value="${rc.weeksForBonus}"></label>
        <button class="btn btn-plum" onclick="App.saveMoney()">שמירה</button></details>
      <details class="plain set"><summary>התראות</summary>
        <label class="check"><input type="checkbox" id="qS" ${rc.shabbatQuiet ? 'checked' : ''}> בלי התראות בשבת (שישי מ-<input type="time" id="qSs" value="${rc.shabbatStart}"> עד מוצ״ש <input type="time" id="qSe" value="${rc.shabbatEnd}">)</label>
        <label class="check"><input type="checkbox" id="qN" ${rc.nightQuiet ? 'checked' : ''}> בלי התראות בלילה (22:30–07:00)</label>
        <p class="muted small">התראות שנוצרו בזמן השקט יישלחו כשהוא נגמר, אם הן עדיין רלוונטיות.</p>
        <button class="btn btn-plum" onclick="App.saveQuiet()">שמירה</button>
        ${pushCard('parent')}</details>
      <details class="plain set"><summary>גיבוי</summary><div class="btn-row"><button class="btn btn-line" onclick="App.exportBackup()">הורדת גיבוי</button><button class="btn btn-line" onclick="document.getElementById('importInput').click()">שחזור מגיבוי</button></div></details>
      <details class="plain set"><summary>כניסת הורה</summary>
        <label class="field">שם משתמש<input id="sPU" value="${esc(V.parentAuth.username)}"></label><label class="field">סיסמה<input id="sPP" value="${esc(V.parentAuth.password)}"></label>
        <button class="btn btn-plum" onclick="App.saveParent()">עדכון</button></details>`;
  }
  const num = id => parseFloat($(id).value);
  function saveTimes() {
    const dd = {}; DAYS.forEach(d => { dd[d.key] = $('dl_' + d.key).value || '21:00'; });
    const vals = { dayDeadlines: dd, extensionMinutes: num('sExt') || 30, fixMinutes: num('sFix') || 30, snatchUntil: $('sSn').value || '08:30', reminderTime: $('sRem').value || '18:00', rotationTime: $('sRot').value || '15:00' };
    act(st => { Object.assign(st.rewardConfig, vals); }, 'הזמנים נשמרו');
  }
  function saveMoney() {
    const vals = { weeklyAmount: num('sW') || 0, bonusAmount: num('sB') || 0, weeksForBonus: Math.max(1, Math.round(num('sBW') || 4)) };
    act(st => { Object.assign(st.rewardConfig, vals); }, 'נשמר');
  }
  function saveQuiet() {
    const vals = { shabbatQuiet: $('qS').checked, shabbatStart: $('qSs').value || '15:00', shabbatEnd: $('qSe').value || '20:00', nightQuiet: $('qN').checked };
    act(st => { Object.assign(st.rewardConfig, vals); }, 'נשמר');
  }
  function saveParent() {
    const u = $('sPU').value.trim(), p = $('sPP').value;
    if (!u || !p) { toast('צריך שם משתמש וסיסמה', 'warn'); return; }
    act(st => { st.parentAuth = { username: u, password: p }; }, 'עודכן');
  }
  const AVATARS = ['😊', '🦁', '🐻', '🐼', '🦊', '🐯', '🐰', '🐶', '🐱', '🦄', '🐸', '🐵', '🐨', '🐹', '⭐', '⚽'];
  function kidForm(id) {
    const k = V.kids.find(x => x.id === id);
    sheet(`<h3>${k ? 'עריכת' : 'הוספת'} ילד/ה</h3>
      <label class="field">שם<input id="kN" value="${esc(k ? k.name : '')}"></label>
      <div class="two"><label class="field">שם משתמש<input id="kU" autocapitalize="off" value="${esc(k ? k.username : '')}"></label><label class="field">סיסמה<input id="kP" value="${esc(k ? k.password : '')}"></label></div>
      <div class="chips" id="kAv">${AVATARS.map(a => `<button class="chip av${(k ? k.avatar : AVATARS[0]) === a ? ' on' : ''}" onclick="App.pickAv(this)">${a}</button>`).join('')}</div>
      <div class="sheet-actions"><button class="btn btn-plum" onclick="App.kidSave('${id}')">שמירה</button>${k ? `<button class="btn btn-line" onclick="App.kidDelete('${id}')">מחיקה</button>` : ''}</div>`);
  }
  function pickAv(el) { el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.remove('on')); el.classList.add('on'); }
  function kidSave(id) {
    const f = { name: $('kN').value.trim(), username: $('kU').value.trim(), password: $('kP').value, avatar: ($('kAv').querySelector('.on') || {}).textContent || '😊' };
    if (!f.name || !f.username || !f.password) { toast('צריך שם, שם משתמש וסיסמה', 'warn'); return; }
    closeSheet();
    act(st => { if (id) Object.assign(st.kids.find(x => x.id === id), f); else st.kids.push({ id: L.uid(), ...f }); }, 'נשמר');
  }
  function kidDelete(id) { if (!confirm('למחוק? ההיסטוריה של הילד/ה תישאר בדוחות הישנים בלבד.')) return; closeSheet(); act(st => { st.kids = st.kids.filter(x => x.id !== id); }, 'נמחק'); }
  function taskForm(id) {
    const t = V.tasks.find(x => x.id === id);
    sheet(`<h3>${t ? 'עריכת' : 'הוספת'} משימה</h3>
      <label class="field">שם<input id="tN" value="${esc(t ? t.name : '')}"></label>
      <label class="field">מה כוללת המשימה<textarea id="tD" rows="2">${esc(t ? t.desc : '')}</textarea></label>
      <p class="field-label">מי יכול/ה לבצע</p>
      <div class="chips" id="tK">${V.kids.map(k => `<button class="chip${!t || !t.allowedKidIds || t.allowedKidIds.includes(k.id) ? ' on' : ''}" data-k="${k.id}" onclick="this.classList.toggle('on')">${esc(k.name)}</button>`).join('')}</div>
      <div class="sheet-actions"><button class="btn btn-plum" onclick="App.taskSave('${id}')">שמירה</button>${t ? `<button class="btn btn-line" onclick="App.taskDelete('${id}')">מחיקה</button>` : ''}</div>`);
  }
  function taskSave(id) {
    const name = $('tN').value.trim(), desc = $('tD').value.trim();
    const on = [...$('tK').querySelectorAll('.chip.on')].map(c => c.dataset.k);
    const allowed = on.length === 0 || on.length === V.kids.length ? null : on;
    if (!name) { toast('צריך שם למשימה', 'warn'); return; }
    closeSheet();
    act(st => { if (id) Object.assign(st.tasks.find(x => x.id === id), { name, desc, allowedKidIds: allowed }); else st.tasks.push({ id: L.uid(), name, desc, allowedKidIds: allowed, order: Math.max(0, ...st.tasks.map(t => t.order)) + 1 }); }, 'נשמר');
  }
  function taskDelete(id) { if (!confirm('למחוק את המשימה?')) return; closeSheet(); act(st => { st.tasks = st.tasks.filter(x => x.id !== id); }, 'נמחק'); }
  const moveTask = (id, dir) => act(st => { const l = L.sortedTasks(st), i = l.findIndex(t => t.id === id), j = i + dir; if (j < 0 || j >= l.length) return false; const o = l[i].order; l[i].order = l[j].order; l[j].order = o; });

  function exportBackup() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `aluf-backup-${L.dateKeyLocal(new Date())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function onImport(input) {
    const f = input.files && input.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        if (!data.kids || !data.tasks) throw 0;
        if (!confirm('לשחזר? כל הנתונים הנוכחיים יוחלפו בגיבוי.')) return;
        act((st, now) => { Object.keys(st).forEach(k => delete st[k]); Object.assign(st, L.migrate(data, now)); }, 'שוחזר מגיבוי');
      } catch (e) { toast('הקובץ לא נראה כמו גיבוי של האפליקציה', 'err'); }
      input.value = '';
    };
    r.readAsText(f);
  }

  /* =====================================================================
     START
     ===================================================================== */
  function start() {
    render();
    Store.subscribe(st => { S = st; render(); }, err => toast('אין חיבור לשרת: ' + err.message, 'err'));
    Store.onForegroundMessage(n => toast((n.title ? n.title + ' — ' : '') + (n.body || ''), 'ok'));
    if (session.role) Store.refreshPushOwner(session.role, session.kidId).catch(() => {});
    // keep countdowns and the 21:00 switch fresh
    setInterval(() => { if (!$('sheet').classList.contains('open') && document.visibilityState === 'visible') render(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
  }

  window.App = {
    login, logout, go, shiftWeek, enablePush, testPush, closeSheet,
    pickPhoto, onPhoto, viewPhoto,
    kidDone, kidExtension, kidDecline, confirmDecline, claim, bonusClaim, bonusDone,
    daySheet, approve, markDone, markNotDone, reset, transfer, toggleInactive, rejectSheet, confirmReject,
    assign, rotateNow, doRotate, copyPrev, toggleGlobal,
    bonusForm, bonusSave, bonusDelete, bonusApprove, bonusReject,
    payForm, paySave, adjForm, adjSave, delLedger,
    saveTimes, saveMoney, saveQuiet, saveParent, kidForm, pickAv, kidSave, kidDelete, taskForm, taskSave, taskDelete, moveTask,
    exportBackup, onImport,
  };
  if (window.Store) start(); else window.addEventListener('store-ready', start, { once: true });
})();
