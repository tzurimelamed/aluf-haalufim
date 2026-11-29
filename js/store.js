// Firebase layer: real-time state, SAFE saves (transactions), photos, push tokens.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc, deleteDoc, onSnapshot, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getMessaging, getToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";
import { FIREBASE_CONFIG, VAPID_KEY } from "./config.js";

const L = window.Logic;
const app = initializeApp(FIREBASE_CONFIG);
const db = getFirestore(app);
const stateRef = doc(db, 'family', 'state');
const tokensRef = doc(db, 'family', 'tokens');

function parse(snap, now) {
  if (snap.exists()) {
    const raw = snap.data().json;
    if (raw) return L.migrate(JSON.parse(raw), now);
  }
  return null;
}

const Store = {
  // Calls cb(state) on every change from any device.
  subscribe(cb, onError) {
    return onSnapshot(stateRef, snap => cb(parse(snap, Date.now()) || L.defaultState(Date.now())), onError);
  },

  // Every change goes through here. The change is applied to the LATEST data on the server,
  // inside a transaction, so two people acting at the same moment never erase each other.
  async mutate(fn) {
    return runTransaction(db, async tx => {
      const now = Date.now();
      const snap = await tx.get(stateRef);
      const st = parse(snap, now) || L.defaultState(now);
      L.applyClock(st, now);
      const res = fn(st, now);
      if (res === false) throw new Error('NOOP');
      tx.set(stateRef, { json: JSON.stringify(st), updatedAt: now });
      return st;
    });
  },

  /* ---- photos: separate small documents, deleted once the parent decides ---- */
  async savePhoto(id, dataUrl) { await setDoc(doc(db, 'family', id), { img: dataUrl, at: Date.now() }); },
  async loadPhoto(id) { const s = await getDoc(doc(db, 'family', id)); return s.exists() ? s.data().img : null; },
  async deletePhoto(id) { try { await deleteDoc(doc(db, 'family', id)); } catch (e) { /* already gone */ } },

  /* ---- push notifications ---- */
  async pushSupported() {
    try { return 'serviceWorker' in navigator && 'Notification' in window && await isSupported(); } catch (e) { return false; }
  },
  // Must be called from a tap (iPhone requires it). Returns 'ok' | 'denied' | 'unsupported' | 'error:<msg>'
  async enablePush(role, kidId) {
    if (!(await Store.pushSupported())) return 'unsupported';
    if (!VAPID_KEY) return 'error:חסר מפתח התראות בהגדרות האפליקציה';
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return 'denied';
    try {
      const reg = await navigator.serviceWorker.register('./firebase-messaging-sw.js', { scope: './' });
      await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
      if (!token) return 'error:לא התקבל אסימון';
      await setDoc(tokensRef, { tokens: { [token]: { role, kidId: kidId || null, at: Date.now(), ua: navigator.userAgent.slice(0, 80) } } }, { merge: true });
      try { localStorage.setItem('aluf-push', JSON.stringify({ role, kidId, token })); } catch (e) {}
      return 'ok';
    } catch (e) {
      return 'error:' + (e && e.message ? e.message : e);
    }
  },
  // Keep the token's owner up to date (e.g. a different kid logged in on the same phone)
  async refreshPushOwner(role, kidId) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('aluf-push') || 'null'); } catch (e) {}
    if (!saved || !saved.token || Notification.permission !== 'granted') return;
    if (saved.role === role && saved.kidId === (kidId || null)) return;
    await setDoc(tokensRef, { tokens: { [saved.token]: { role, kidId: kidId || null, at: Date.now() } } }, { merge: true });
    try { localStorage.setItem('aluf-push', JSON.stringify({ role, kidId: kidId || null, token: saved.token })); } catch (e) {}
  },
  pushEnabledHere() {
    try { return 'Notification' in window && Notification.permission === 'granted' && !!localStorage.getItem('aluf-push'); } catch (e) { return false; }
  },
  async onForegroundMessage(cb) {
    if (!(await Store.pushSupported())) return;
    onMessage(getMessaging(app), p => cb(p.notification || {}));
  },
};

window.Store = Store;
window.dispatchEvent(new Event('store-ready'));
