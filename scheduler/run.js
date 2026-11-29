// Scheduler: applies the clock rules and sends queued push notifications.
// Runs on GitHub Actions every ~10 minutes with TZ=Asia/Jerusalem.
const admin = require('firebase-admin');
const L = require('../js/logic.js');

const APP_URL = 'https://tzurimelamed.github.io/aluf-haalufim/';
const DRY = process.argv.includes('--dry');

// Decide which queued notifications go out now. Pure, so it can be tested.
function takeDue(st, now) {
  const quiet = L.isQuiet(st, now);
  const send = [], keep = [];
  for (const n of st.outbox || []) {
    if (n.expires && n.expires < now) continue;   // no longer relevant → drop
    if (quiet && !n.test) keep.push(n); else send.push(n);
  }
  st.outbox = keep;
  return send;
}

// Resolve a notification target to a list of device tokens.
function recipients(st, tokens, to) {
  const entries = Object.entries(tokens || {});
  if (to.role === 'parent') return entries.filter(([, v]) => v.role === 'parent').map(([t]) => t);
  if (to.kidId) return entries.filter(([, v]) => v.role === 'kid' && v.kidId === to.kidId).map(([t]) => t);
  if (to.allKids) {
    const task = to.eligibleTask ? L.getTask(st, to.eligibleTask) : null;
    return entries.filter(([, v]) => v.role === 'kid' && v.kidId
      && !(to.except || []).includes(v.kidId)
      && (!task || L.isKidAllowedForTask(v.kidId, task))).map(([t]) => t);
  }
  return [];
}

// Copying the key file on a phone often inserts real line breaks inside the long
// strings, which makes the JSON invalid. Remove raw control characters that sit
// inside string values (the key's own "\n" escapes are two normal chars and stay).
function parseServiceAccount(raw) {
  raw = raw.trim().replace(/^\uFEFF/, '');
  try { return normalizeKey(JSON.parse(raw)); } catch (e) { /* try to repair below */ }
  let out = '', inStr = false, esc = false;
  for (const ch of raw) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch < ' ') continue;          // drop line breaks/tabs inside strings
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  return normalizeKey(JSON.parse(out));
}
// Rebuild the private key in standard PEM shape, whatever happened to its line breaks.
function normalizeKey(sa) {
  if (sa && typeof sa.private_key === 'string') {
    const body = sa.private_key.replace(/\\n/g, '\n')
      .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----/g, '')
      .replace(/[^A-Za-z0-9+/=]/g, '');
    sa.private_key = '-----BEGIN PRIVATE KEY-----\n' + body.match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----\n';
  }
  return sa;
}

async function main() {
  const sa = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
  if (!sa.project_id) { console.log('FIREBASE_SERVICE_ACCOUNT secret not set yet — skipping.'); return; }
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  const db = admin.firestore();
  const stateRef = db.doc('family/state');
  const tokensRef = db.doc('family/tokens');

  let st, toSend = [];
  await db.runTransaction(async tx => {
    const now = Date.now();
    const snap = await tx.get(stateRef);
    if (!snap.exists || !snap.data().json) { st = null; return; }
    st = L.migrate(JSON.parse(snap.data().json), now);
    L.applyClock(st, now);
    toSend = takeDue(st, now);
    if (!DRY) tx.set(stateRef, { json: JSON.stringify(st), updatedAt: now });
  });
  if (!st) { console.log('No state yet'); return; }
  console.log(`clock applied; ${toSend.length} notification(s) to send; quiet=${L.isQuiet(st, Date.now())}`);

  const tokSnap = await tokensRef.get();
  const tokens = (tokSnap.exists && tokSnap.data().tokens) || {};
  const dead = new Set();
  for (const n of toSend) {
    const list = recipients(st, tokens, n.to).filter(t => !dead.has(t));
    if (!list.length) continue;
    if (DRY) { console.log('[dry] would send', n.title, '→', list.length); continue; }
    const res = await admin.messaging().sendEachForMulticast({
      tokens: list,
      notification: { title: n.title, body: n.body },
      webpush: {
        notification: { icon: APP_URL + 'icons/icon-192.png', badge: APP_URL + 'icons/badge-96.png', dir: 'rtl', lang: 'he', tag: n.id },
        fcmOptions: { link: APP_URL },
      },
    });
    res.responses.forEach((r, i) => {
      if (!r.success) {
        const code = r.error && r.error.code;
        console.log('send failed:', code);
        if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument') dead.add(list[i]);
      }
    });
    console.log(`sent "${n.title}" → ${res.successCount}/${list.length}`);
  }
  if (dead.size && !DRY) {
    const upd = {};
    dead.forEach(t => { upd[`tokens.${t}`] = admin.firestore.FieldValue.delete(); });
    // token strings may contain characters that break dotted paths, so fall back to a rewrite
    try { await tokensRef.update(upd); }
    catch (e) { const fresh = (await tokensRef.get()).data().tokens || {}; dead.forEach(t => delete fresh[t]); await tokensRef.set({ tokens: fresh }); }
    console.log('removed', dead.size, 'dead token(s)');
  }
}

module.exports = { takeDue, recipients, parseServiceAccount };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
