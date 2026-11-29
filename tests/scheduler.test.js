// TZ=Asia/Jerusalem node tests/scheduler.test.js
const L = require('../js/logic.js');
const { takeDue, recipients } = require('../scheduler/run.js');
let f = 0, p = 0; const ok = (c, m) => { if (c) p++; else { f++; console.log('❌', m); } };
const T = s => new Date(s).getTime();
const st = L.defaultState(T('2026-11-20T00:00'));
st.kids = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
st.tasks[2].allowedKidIds = ['a', 'b'];
const tokens = { tp: { role: 'parent' }, ta: { role: 'kid', kidId: 'a' }, tb: { role: 'kid', kidId: 'b' }, tc: { role: 'kid', kidId: 'c' } };
ok(JSON.stringify(recipients(st, tokens, { role: 'parent' })) === '["tp"]', 'parent target');
ok(JSON.stringify(recipients(st, tokens, { kidId: 'b' })) === '["tb"]', 'single kid target');
ok(JSON.stringify(recipients(st, tokens, { allKids: true, except: ['a'] })) === '["tb","tc"]', 'all kids except owner');
ok(JSON.stringify(recipients(st, tokens, { allKids: true, except: ['a'], eligibleTask: st.tasks[2].id })) === '["tb"]', 'only kids allowed for that task');

// quiet hours
st.outbox = [{ id: 1, to: { role: 'parent' }, title: 'x', expires: T('2026-12-05T09:00') }];
ok(takeDue(st, T('2026-12-04T16:00')).length === 0 && st.outbox.length === 1, 'held on Friday afternoon (shabbat)');
ok(takeDue(st, T('2026-12-05T08:00')).length === 0 && st.outbox.length === 1, 'held on Shabbat morning');
ok(takeDue(st, T('2026-12-05T20:05')).length === 0 && st.outbox.length === 0, 'expired while held → dropped');
st.outbox = [{ id: 2, to: { role: 'parent' }, title: 'y', expires: T('2026-12-06T09:00') }];
ok(takeDue(st, T('2026-12-05T20:05')).length === 1, 'sent after shabbat ends');
st.outbox = [{ id: 3, to: { role: 'parent' }, title: 'z', expires: T('2026-12-08T09:00') }];
ok(takeDue(st, T('2026-12-07T23:00')).length === 0, 'held at night');
ok(takeDue(st, T('2026-12-08T07:05')).length === 1, 'sent in the morning');
st.outbox = [{ id: 9, to: { role: 'parent' }, title: 'test', test: true, expires: T('2026-12-08T09:00') }];
ok(takeDue(st, T('2026-12-07T23:30')).length === 1, 'test notification ignores quiet hours');
// key file copied on a phone with line breaks inside the private key
const { parseServiceAccount } = require('../scheduler/run.js');
const good = JSON.stringify({ type: 'service_account', project_id: 'aluf-haalufim', private_key: '-----BEGIN PRIVATE KEY-----\nABCDEF\nGHIJ\n-----END PRIVATE KEY-----\n' }, null, 2);
ok(parseServiceAccount(good).project_id === 'aluf-haalufim', 'clean key file parses');
const broken = good.replace('ABCDEF', 'ABC\nDEF').replace('aluf-', 'aluf-\r\n');
const parsed = parseServiceAccount(broken);
ok(parsed.project_id === 'aluf-haalufim' && parsed.private_key.includes('ABCDEFGHIJ'), 'line breaks inserted while copying are repaired');
console.log(`${p} passed, ${f} failed`); process.exit(f ? 1 : 0);
