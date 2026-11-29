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
    if (quiet) keep.push(n); else send.push(n);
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

async function main() {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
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

module.exports = { takeDue, recipients };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
