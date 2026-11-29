/* Service worker: receives push notifications even when the app is closed.
   Deliberately does NOT cache the app, so updates show up immediately. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyBQ5qQkFBIWHccGTQP8tvd1_d7tqdOJSMw",
  authDomain: "aluf-haalufim.firebaseapp.com",
  projectId: "aluf-haalufim",
  storageBucket: "aluf-haalufim.firebasestorage.app",
  messagingSenderId: "979436257195",
  appId: "1:979436257195:web:4180b1982ce888b1c79cee",
});
// Messages carry a "notification" payload, which Firebase displays automatically.
firebase.messaging();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Tap on a notification → open (or focus) the app
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL('./', self.registration.scope).href;
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if (c.url.startsWith(url) && 'focus' in c) return c.focus(); }
    return clients.openWindow(url);
  })());
});
