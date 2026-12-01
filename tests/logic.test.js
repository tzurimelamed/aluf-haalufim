// Run with: TZ=Asia/Jerusalem node tests/logic.test.js
const L = require('../js/logic.js');
let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('❌', msg); } };
const T = (s) => new Date(s).getTime(); // local time strings
const D = L.DAYS.map(d => d.key);

function baseState(now) {
  const st = L.defaultState(now);
  st.kids = ['אוריאן', 'לביגי', 'לביא', 'ארי', 'נועה', 'יעל'].map((n, i) => ({ id: 'k' + i, name: n, username: 'u' + i, password: 'p' }));
  st.tasks.forEach((t, i) => t.id = 't' + i);
  st.tasks[2].allowedKidIds = ['k0', 'k1', 'k2', 'k3']; // shower: 4 kids only
  return st;
}
function weekWith(st, weekKey, assignments) {
  const wk = L.ensureWeek(st, weekKey);
  wk.assignments = assignments; wk.rotated = true; wk.rotationBase = { ...assignments };
  Object.keys(assignments).forEach(k => L.ensureKidDays(st, weekKey, k));
  return wk;
}

/* ---------- dates ---------- */
ok(L.weekKeyFor(new Date(T('2026-12-01T10:00'))) === '2026-11-28', 'Tue 1/12 belongs to week of Sat 28/11');
ok(L.weekKeyFor(new Date(T('2026-11-28T00:30'))) === '2026-11-28', 'Saturday 00:30 starts the new week');
ok(L.shiftWeekKey('2026-11-28', -1) === '2026-11-21', 'shift back one week');
ok(L.shiftWeekKey('2026-03-21', 1) === '2026-03-28', 'shift across DST (Israel 2026-03-27)');

/* ---------- 21:00 auto transfer ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0', k1: 't1' });
  L.applyClock(st, T('2026-11-29T20:59'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'pending', 'still pending at 20:59');
  L.applyClock(st, T('2026-11-29T21:01'));
  const d = L.getDay(st, '2026-11-28', 'k0', 'sun');
  ok(d.status === 'open_snatch', 'auto-transferred to snatch at 21:00');
  ok(L.fmtTime(d.snatchDeadline) === '08:30' && new Date(d.snatchDeadline).getDate() === 30, 'snatch open until 08:30 next morning');
  ok(L.getDay(st, '2026-11-28', 'k0', 'sat').status === 'not_done', 'motzei shabbat day: snatch window already closed Sunday 08:30');
  ok(st.outbox.some(o => o.to.allKids && o.title.includes('חטיפה')), 'kids notified about snatch');
  L.applyClock(st, T('2026-11-30T08:31'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'not_done', 'nobody snatched → not done after 08:30');
  ok(L.getDay(st, '2026-11-28', 'k0', 'mon').status === 'pending', 'Monday untouched on Monday morning');
}

/* ---------- extension ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0' });
  ok(L.actions.kidExtension(st, T('2026-11-29T20:30'), '2026-11-28', 'k0', 'sun'), 'extension granted automatically');
  ok(!L.actions.kidExtension(st, T('2026-11-29T20:31'), '2026-11-28', 'k0', 'sun'), 'only one extension per day');
  L.applyClock(st, T('2026-11-29T21:15'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'pending', 'with extension still pending at 21:15');
  L.applyClock(st, T('2026-11-29T21:31'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'open_snatch', 'transferred at 21:30 after extension');
  const st2 = baseState(T('2026-11-20T00:00'));
  weekWith(st2, '2026-11-28', { k0: 't0' });
  ok(!L.actions.kidExtension(st2, T('2026-11-29T21:05'), '2026-11-28', 'k0', 'sun'), 'cannot request extension after the deadline');
}

/* ---------- done-but-unapproved is never transferred ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0' });
  L.actions.kidDone(st, T('2026-11-29T18:00'), '2026-11-28', 'k0', 'sun', 'k0');
  L.applyClock(st, T('2026-12-02T12:00'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'waiting_approval', 'marked done stays waiting for days');
  L.actions.approve(st, T('2026-12-02T12:00'), '2026-11-28', 'k0', 'sun');
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'approved', 'approved days later');
}

/* ---------- decline in advance + snatch + money ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0', k1: 't1' });
  ok(L.actions.kidDecline(st, T('2026-11-29T14:00'), '2026-11-28', 'k0', 'sun'), 'kid can decline in advance');
  const d = L.getDay(st, '2026-11-28', 'k0', 'sun');
  ok(d.status === 'open_snatch' && d.snatchReason === 'declined', 'declined day opens for snatch immediately');
    ok(L.actions.kidClaim(st, T('2026-11-29T14:05'), '2026-11-28', 'k0', 'sun', 'k1'), 'sibling snatches');
  ok(!L.actions.kidClaim(st, T('2026-11-29T14:06'), '2026-11-28', 'k0', 'sun', 'k2'), 'second sibling cannot snatch a taken task');
  L.actions.kidDone(st, T('2026-11-29T19:00'), '2026-11-28', 'k0', 'sun', 'k1');
  L.actions.approve(st, T('2026-11-29T20:00'), '2026-11-28', 'k0', 'sun');
  ok(L.weekEarnings(st, '2026-11-28', 'k1') === Math.round(10 / 7 * 100) / 100, 'snatcher earns the owner day value');
  ok(L.weekEarnings(st, '2026-11-28', 'k0') === 0, 'owner earns nothing for the snatched day');
  ok(!L.isWeekFull(st, '2026-11-28', 'k0'), 'snatched day breaks owner full week');
}

/* ---------- owner takes their own day back after it moved to snatch ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0', k1: 't1' });
  L.applyClock(st, T('2026-11-29T21:01'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'open_snatch', 'missed 21:00 → open for snatch');
  ok(L.actions.kidClaim(st, T('2026-11-29T21:20'), '2026-11-28', 'k0', 'sun', 'k0'), 'owner can take it back after 21:00');
  ok(!L.actions.kidClaim(st, T('2026-11-29T21:21'), '2026-11-28', 'k0', 'sun', 'k1'), 'sibling cannot take it once the owner did');
  ok(L.dayView(st, '2026-11-28', 'k0', 'sun', T('2026-11-29T21:22')).s === 'reclaimed', 'owner sees "taken back"');
  L.actions.kidDone(st, T('2026-11-29T21:40'), '2026-11-28', 'k0', 'sun', 'k0');
  L.actions.approve(st, T('2026-11-29T22:00'), '2026-11-28', 'k0', 'sun');
  ok(L.weekEarnings(st, '2026-11-28', 'k0') === Math.round(10 / 7 * 100) / 100, 'owner earns the day after taking it back');
  ok(L.weekEarnings(st, '2026-11-28', 'k1') === 0, 'sibling earns nothing for it');
  ok(L.dayView(st, '2026-11-28', 'k0', 'sun', T('2026-11-29T22:01')).s === 'approved', 'shows as approved for the owner');
  // full week still possible
  ['sat', 'mon', 'tue', 'wed', 'thu', 'fri'].forEach(d => L.actions.parentMarkDone(st, 0, '2026-11-28', 'k0', d));
  ok(L.isWeekFull(st, '2026-11-28', 'k0'), 'taking it back keeps the full week');
  // too late after 08:30
  const st2 = baseState(T('2026-11-20T00:00'));
  weekWith(st2, '2026-11-28', { k0: 't0' });
  L.applyClock(st2, T('2026-11-30T08:31'));
  ok(!L.actions.kidClaim(st2, T('2026-11-30T08:32'), '2026-11-28', 'k0', 'sun', 'k0'), 'cannot take it back after 08:30');
  // taken back but not finished by 08:30
  const st3 = baseState(T('2026-11-20T00:00'));
  weekWith(st3, '2026-11-28', { k0: 't0' });
  L.applyClock(st3, T('2026-11-29T21:01'));
  L.actions.kidClaim(st3, T('2026-11-29T21:10'), '2026-11-28', 'k0', 'sun', 'k0');
  L.applyClock(st3, T('2026-11-30T08:31'));
  ok(L.getDay(st3, '2026-11-28', 'k0', 'sun').status === 'not_done', 'taken back but not done by 08:30 → not done');
}

/* ---------- claimed but not finished by 08:30 ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0', k1: 't1' });
  L.applyClock(st, T('2026-11-29T21:01'));
  L.actions.kidClaim(st, T('2026-11-29T21:10'), '2026-11-28', 'k0', 'sun', 'k1');
  ok(!L.actions.kidClaim(st, T('2026-11-30T09:00'), '2026-11-28', 'k0', 'mon', 'k1'), 'cannot claim a day that is not open');
  L.applyClock(st, T('2026-11-30T08:31'));
  const d = L.getDay(st, '2026-11-28', 'k0', 'sun');
  ok(d.status === 'not_done' && d.lostBy === 'k1', 'unfinished claim expires at 08:30');
}

/* ---------- reject → fix window → snatch ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0' });
  L.actions.kidDone(st, T('2026-11-29T19:00'), '2026-11-28', 'k0', 'sun', 'k0');
  L.actions.reject(st, T('2026-11-29T19:10'), '2026-11-28', 'k0', 'sun', 'נשארו כלים');
  const d = L.getDay(st, '2026-11-28', 'k0', 'sun');
  ok(L.fmtTime(d.fixDeadline) === '19:40', 'default fix window is 30 minutes');
  L.applyClock(st, T('2026-11-29T21:30'));
  ok(d.status === 'open_snatch' && d.snatchReason === 'fix_timeout', 'not fixed in time → snatch');
  ok(L.fmtTime(d.snatchDeadline) === '08:30', 'fix-timeout snatch also ends 08:30');
}

/* ---------- parent not-done counts in the weekly split ---------- */
{
  const st = baseState(T('2026-11-20T00:00'));
  weekWith(st, '2026-11-28', { k0: 't0' });
  st.globalInactiveDays['2026-11-28'] = { mon: true, tue: true, wed: true, thu: true, fri: true };
  L.actions.parentMarkDone(st, 0, '2026-11-28', 'k0', 'sat');
  L.actions.parentMarkNotDone(st, 0, '2026-11-28', 'k0', 'sun');
  ok(L.activeDaysCount(st, '2026-11-28', 'k0') === 2, 'not-done day stays in the denominator');
  ok(L.weekEarnings(st, '2026-11-28', 'k0') === 5, '1 of 2 active days → 5 ₪');
}

/* ---------- history before the rules went live is never rewritten ---------- */
{
  const st = baseState(T('2026-11-29T22:00'));
  weekWith(st, '2026-11-28', { k0: 't0' });
  L.applyClock(st, T('2026-11-29T22:05'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'sun').status === 'pending', 'day due before go-live is left alone');
  L.applyClock(st, T('2026-11-30T21:05'));
  ok(L.getDay(st, '2026-11-28', 'k0', 'mon').status === 'open_snatch', 'first day after go-live follows the rules');
}

/* ---------- rotation ---------- */
{
  const st = baseState(T('2026-11-01T00:00'));
  st.clockStart = T('2026-11-01T00:00');
  let wk = '2026-11-07';
  const seen = {}; // seen[kid] = list of tasks
  for (let i = 0; i < 24; i++) {
    L.applyClock(st, L.atTime(L.parseDateKey(wk), '15:01'));
    const a = st.weeks[wk].assignments;
    ok(Object.keys(a).length === 6, `week ${wk}: everyone has a task`);
    ok(new Set(Object.values(a)).size === 6, `week ${wk}: no task given twice`);
    ok(!a.k4 || a.k4 !== 't2', 'kid without permission never gets the shower');
    Object.entries(a).forEach(([k, t]) => (seen[k] = seen[k] || []).push(t));
    wk = L.shiftWeekKey(wk, 1);
  }
  // 1) nobody gets the same task again within 4 weeks (the shower has 4 eligible kids, so 4 is the tightest possible)
  let minGap = 99;
  Object.values(seen).forEach(list => { const last = {}; list.forEach((t, i) => { if (last[t] !== undefined) minGap = Math.min(minGap, i - last[t]); last[t] = i; }); });
  ok(minGap >= 4, `no task repeats within 4 weeks (min gap ${minGap})`);
  // 2) each kid's tasks are balanced: among non-shower tasks counts differ by at most 1
  Object.entries(seen).forEach(([k, list]) => {
    const c = {}; list.filter(t => t !== 't2').forEach(t => c[t] = (c[t] || 0) + 1);
    const v = ['t0', 't1', 't3', 't4', 't5'].map(t => c[t] || 0);
    ok(Math.max(...v) - Math.min(...v) <= 1, `kid ${k} balanced: ${JSON.stringify(c)}`);
  });
  // 3) the shower is shared evenly by the 4 allowed kids
  const sh = ['k0', 'k1', 'k2', 'k3'].map(k => seen[k].filter(t => t === 't2').length);
  ok(Math.max(...sh) - Math.min(...sh) <= 1, `shower shared evenly: ${sh}`);
  // manual change does not affect rotation history
  const w = st.weeks['2026-11-07'];
  const before = JSON.stringify(L.computeFairAssignment(st, wk));
  w.assignments = { ...w.assignments, k0: w.assignments.k1, k1: w.assignments.k0 };
  ok(JSON.stringify(L.computeFairAssignment(st, wk)) === before, 'manual swap ignored by rotation');
  // rotation happens only once and not before 15:00
  const nextWk = wk;
  L.applyClock(st, L.atTime(L.parseDateKey(nextWk), '14:59'));
  ok(!st.weeks[nextWk] || !st.weeks[nextWk].rotated, 'no rotation before 15:00');
}

/* ---------- migration of current (v1) data ---------- */
{
  const v1 = {
    parentAuth: { username: 'הורה', password: '1' }, kids: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    tasks: [{ id: 't', name: 'x', order: 1, allowedKidIds: null }],
    rewardConfig: { weeklyAmount: 10, bonusAmount: 10, weeksForBonus: 4, fixHours: 24, snatchDayAmount: 5, dailyDeadline: '20:00' },
    weeks: { '2026-07-03': { assignments: { a: 't' }, days: { a: { sat: { status: 'pending', snatchedBy: 'b' }, sun: { status: 'approved' } } }, awarded: {} } },
    globalInactiveDays: {}, snatchTasks: [], ledger: [{ type: 'payment', kidId: 'a', amount: -3 }, { type: 'weekly', kidId: 'a', amount: 10 }, { type: 'manual', kidId: 'a', amount: 2 }],
  };
  const now = T('2026-11-29T22:00');
  const m = L.migrate(JSON.parse(JSON.stringify(v1)), now);
  ok(m.weeks['2026-07-04'] && !m.weeks['2026-07-03'], 'legacy Friday key shifted');
  ok(m.weeks['2026-07-04'].days.a.sat.status === 'snatch_claimed', 'old claimed snatch converted');
  ok(m.rewardConfig.fixMinutes === 30 && m.rewardConfig.dayDeadlines.sun === '21:00', 'new settings added');
  ok(m.ledger.length === 2, 'only payments and manual adjustments kept');
  ok(m.clockStart === now, 'go-live time recorded');
  const twice = L.migrate(JSON.parse(JSON.stringify(m)), now + 99999);
  ok(JSON.stringify(twice) === JSON.stringify(m), 'migration is idempotent');
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
