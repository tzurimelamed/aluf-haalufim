/* =====================================================================
   אלוף האלופים — rules engine
   Pure logic, no DOM. Loaded by the app (browser) AND by the scheduler
   (Node, via require). Everything that depends on the clock goes through
   an explicit `now` so the same rules give the same answer everywhere.
   All dates are LOCAL (Asia/Jerusalem). Never use toISOString() for keys.
   ===================================================================== */
(function (root) {
  'use strict';

  const DAYS = [
    { key: 'sat', label: 'מוצ״ש', short: 'מוצ״ש', offset: 0 },
    { key: 'sun', label: 'ראשון', short: 'א׳', offset: 1 },
    { key: 'mon', label: 'שני', short: 'ב׳', offset: 2 },
    { key: 'tue', label: 'שלישי', short: 'ג׳', offset: 3 },
    { key: 'wed', label: 'רביעי', short: 'ד׳', offset: 4 },
    { key: 'thu', label: 'חמישי', short: 'ה׳', offset: 5 },
    { key: 'fri', label: 'שישי', short: 'ו׳', offset: 6 },
  ];
  const DAY_BY_KEY = Object.fromEntries(DAYS.map(d => [d.key, d]));

  /* ---------------- dates ---------------- */
  function dateKeyLocal(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }
  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  function getWeekStart(d) {
    const diff = (d.getDay() - 6 + 7) % 7; // week starts Saturday
    const ws = new Date(d);
    ws.setHours(0, 0, 0, 0);
    ws.setDate(ws.getDate() - diff);
    return ws;
  }
  function weekKeyFor(d) { return dateKeyLocal(getWeekStart(d)); }
  function shiftWeekKey(weekKey, deltaWeeks) {
    const d = parseDateKey(weekKey);
    d.setDate(d.getDate() + deltaWeeks * 7);
    return weekKeyFor(d);
  }
  function dayDate(weekKey, dayKey) {
    const d = parseDateKey(weekKey);
    d.setDate(d.getDate() + DAY_BY_KEY[dayKey].offset);
    return d;
  }
  function atTime(date, hhmm) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    const d = new Date(date);
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  }
  // The day+key that "now" belongs to
  function todayRef(now) {
    const d = new Date(now);
    const map = { 6: 'sat', 0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri' };
    return { weekKey: weekKeyFor(d), dayKey: map[d.getDay()] };
  }
  function weekEnd(weekKey) {
    const d = parseDateKey(weekKey);
    d.setDate(d.getDate() + 6);
    d.setHours(23, 59, 59, 999);
    return d.getTime();
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  /* ---------------- defaults & migration ---------------- */
  function uid() { return 'id_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function defaultConfig() {
    return {
      weeklyAmount: 10,
      bonusAmount: 10,
      weeksForBonus: 4,
      fixMinutes: 30,            // time to fix after a rejection
      extensionMinutes: 30,      // extra time a kid can request
      snatchUntil: '08:30',      // snatch window closes next morning
      rotationTime: '15:00',     // Saturday auto-rotation
      reminderTime: '18:00',     // daily reminder for kids who haven't done it
      dayDeadlines: { sat: '21:00', sun: '21:00', mon: '21:00', tue: '21:00', wed: '21:00', thu: '21:00', fri: '21:00' },
      shabbatQuiet: true,        // hold pushes from Friday shabbatStart until Saturday shabbatEnd
      shabbatStart: '15:00',
      shabbatEnd: '20:00',
      nightQuiet: true,          // hold pushes 22:30 → 07:00
    };
  }

  function defaultState(now) {
    const t = () => uid();
    return {
      version: 2,
      parentAuth: { username: 'הורה', password: '1234' },
      kids: [],
      tasks: [
        { id: t(), name: 'שירותי אורחים למטה', desc: 'ניקוי האסלה, הכיור והרצפה, מילוי נייר טואלט וסבון', order: 1, allowedKidIds: null },
        { id: t(), name: 'כביסות – כיבוס, ייבוש ופיזור לחדרים', desc: 'הפעלת מכונה, תלייה/ייבוש, קיפול ופיזור הבגדים לחדרים', order: 2, allowedKidIds: null },
        { id: t(), name: 'מקלחת ילדים למעלה', desc: 'ניקוי תא המקלחת, הכיור והרצפה למעלה', order: 3, allowedKidIds: null },
        { id: t(), name: 'חלל מרכזי למעלה וניקוי מדרגות', desc: 'סידור, טאטוא/שטיפה של החלל המרכזי למעלה וניקוי המדרגות', order: 4, allowedKidIds: null },
        { id: t(), name: 'כיורים וכלים', desc: 'שטיפת הכלים, ריקון וסידור, ניקוי הכיור והמשטח', order: 5, allowedKidIds: null },
        { id: t(), name: 'חלל מרכזי למטה בסוף היום', desc: 'סידור וניקוי החלל המרכזי למטה בסוף היום', order: 6, allowedKidIds: null },
      ],
      rewardConfig: defaultConfig(),
      weeks: {},
      globalInactiveDays: {},
      snatchTasks: [],
      ledger: [],
      outbox: [],
      clockStart: now,
    };
  }

  // Idempotent: safe to run on every load, on every device and in the scheduler.
  function migrate(st, now) {
    if (!st) return st;
    st.weeks = st.weeks || {};
    st.globalInactiveDays = st.globalInactiveDays || {};
    st.ledger = (st.ledger || []).filter(l => l.type === 'payment' || l.type === 'manual');
    st.snatchTasks = st.snatchTasks || [];
    st.outbox = st.outbox || [];
    st.kids = st.kids || [];
    st.tasks = st.tasks || [];
    st.tasks.forEach(t => { if (t.desc === undefined) t.desc = ''; });

    const def = defaultConfig();
    const rc = st.rewardConfig = st.rewardConfig || {};
    for (const k of Object.keys(def)) if (rc[k] === undefined) rc[k] = def[k];
    for (const d of DAYS) if (!rc.dayDeadlines[d.key]) rc.dayDeadlines[d.key] = '21:00';
    delete rc.snatchDayAmount; delete rc.fixHours; delete rc.dailyDeadline;

    // Rules that run on the clock only apply from the moment this version went live,
    // so old history is never rewritten.
    if (!st.clockStart) st.clockStart = now;

    // Legacy week keys stored on Friday (UTC bug) → shift to Saturday.
    const shift = key => {
      const d = parseDateKey(key);
      if (d.getDay() === 5) { d.setDate(d.getDate() + 1); return dateKeyLocal(d); }
      return key;
    };
    const remap = obj => {
      const out = {};
      Object.keys(obj || {}).forEach(k => {
        const nk = shift(k);
        if (out[nk] && JSON.stringify(out[nk]).length > JSON.stringify(obj[k]).length) return;
        out[nk] = obj[k];
      });
      return out;
    };
    st.weeks = remap(st.weeks);
    st.globalInactiveDays = remap(st.globalInactiveDays);

    // v1 → v2 day shape: a claimed snatch used to be status 'pending' + snatchedBy
    Object.values(st.weeks).forEach(wk => {
      wk.assignments = wk.assignments || {};
      wk.days = wk.days || {};
      delete wk.awarded;
      Object.values(wk.days).forEach(days => {
        Object.values(days).forEach(day => {
          if (day.status === 'pending' && day.snatchedBy) day.status = 'snatch_claimed';
        });
      });
    });
    st.version = 2;
    return st;
  }

  /* ---------------- lookups ---------------- */
  const getKid = (st, id) => st.kids.find(k => k.id === id);
  const getTask = (st, id) => st.tasks.find(t => t.id === id);
  const sortedTasks = st => [...st.tasks].sort((a, b) => a.order - b.order);
  const isKidAllowedForTask = (kidId, task) => !task.allowedKidIds || task.allowedKidIds.includes(kidId);

  function ensureWeek(st, weekKey) {
    if (!st.weeks[weekKey]) st.weeks[weekKey] = { assignments: {}, days: {} };
    return st.weeks[weekKey];
  }
  function blankDay() {
    return { status: 'pending', note: '', fixDeadline: null, snatchedBy: null, snatchDeadline: null };
  }
  function ensureKidDays(st, weekKey, kidId) {
    const wk = ensureWeek(st, weekKey);
    if (!wk.days[kidId]) {
      wk.days[kidId] = {};
      DAYS.forEach(d => { wk.days[kidId][d.key] = blankDay(); });
    }
    return wk.days[kidId];
  }
  function getDay(st, weekKey, kidId, dayKey) {
    const wk = st.weeks[weekKey];
    return wk && wk.days[kidId] && wk.days[kidId][dayKey];
  }
  function isGloballyInactive(st, weekKey, dayKey) {
    return !!(st.globalInactiveDays[weekKey] && st.globalInactiveDays[weekKey][dayKey]);
  }
  function isInactive(st, weekKey, kidId, dayKey) {
    if (isGloballyInactive(st, weekKey, dayKey)) return true;
    const day = getDay(st, weekKey, kidId, dayKey);
    return !!(day && day.status === 'inactive');
  }

  /* ---------------- deadlines ---------------- */
  function doneByTs(st, weekKey, kidId, dayKey) {
    const rc = st.rewardConfig;
    const day = getDay(st, weekKey, kidId, dayKey);
    let ts = atTime(dayDate(weekKey, dayKey), rc.dayDeadlines[dayKey] || '21:00');
    if (day && day.extension) ts += rc.extensionMinutes * 60000;
    return ts;
  }
  // Next occurrence of the snatch-close time strictly after `ts`
  function nextSnatchClose(st, ts) {
    const d = new Date(ts);
    let close = atTime(d, st.rewardConfig.snatchUntil);
    if (close <= ts) { d.setDate(d.getDate() + 1); close = atTime(d, st.rewardConfig.snatchUntil); }
    return close;
  }
  // Snatch window for a day that was declined/timed out: until the morning after that day
  function snatchCloseForDay(st, weekKey, dayKey) {
    const d = dayDate(weekKey, dayKey);
    d.setDate(d.getDate() + 1);
    return atTime(d, st.rewardConfig.snatchUntil);
  }

  /* ---------------- outbox (notifications for the scheduler to send) ---------------- */
  // to: {role:'parent'} | {kidId} | {allKids:true, except:[ids], eligibleTask:taskId}
  function notify(st, now, to, title, body, expires) {
    st.outbox.push({ id: uid(), to, title, body, at: now, expires: expires || (now + 18 * 3600000) });
    if (st.outbox.length > 200) st.outbox = st.outbox.slice(-200);
  }

  function openSnatch(st, now, weekKey, kidId, dayKey, reason, closeTs) {
    const day = getDay(st, weekKey, kidId, dayKey);
    day.status = 'open_snatch';
    day.snatchedBy = null;
    day.snatchReason = reason;
    day.snatchDeadline = closeTs;
    day.fixDeadline = null;
    const task = getTask(st, (st.weeks[weekKey].assignments || {})[kidId]);
    const label = DAY_BY_KEY[dayKey].label;
    notify(st, now, { allKids: true, except: [kidId], eligibleTask: task ? task.id : null },
      '⚡ משימה פנויה לחטיפה',
      `${task ? task.name : 'משימה'} (${label}) פתוחה לחטיפה עד ${fmtTime(closeTs)}`, closeTs);
  }

  /* ---------------- the clock: everything that happens automatically ---------------- */
  // Mutates st. Returns true if anything changed. Idempotent for a given `now`.
  function applyClock(st, now) {
    let changed = false;
    const curWeek = weekKeyFor(new Date(now));
    const firstWeek = weekKeyFor(new Date(st.clockStart || now));

    // 1. Saturday auto-rotation for the week starting this Saturday
    if (ensureRotation(st, now, curWeek)) changed = true;

    // 2. Day state machine (only weeks since this version went live)
    Object.keys(st.weeks).forEach(weekKey => {
      if (weekKey < firstWeek) return;
      if (weekKey > curWeek) return;
      const wk = st.weeks[weekKey];
      Object.keys(wk.assignments).forEach(kidId => {
        if (!getKid(st, kidId)) return;
        ensureKidDays(st, weekKey, kidId);
        DAYS.forEach(({ key: dayKey }) => {
          const day = wk.days[kidId][dayKey];
          const dayStart = dayDate(weekKey, dayKey).getTime();
          if (dayStart > now) return;
          if (isInactive(st, weekKey, kidId, dayKey)) return;
          const doneBy = doneByTs(st, weekKey, kidId, dayKey);

          // Never touch days that were due before the rules went live
          if (doneBy < st.clockStart && day.status === 'pending') return;

          if (day.status === 'pending' && now >= doneBy) {
            openSnatch(st, now, weekKey, kidId, dayKey, 'timeout', snatchCloseForDay(st, weekKey, dayKey));
            notify(st, now, { kidId }, 'המשימה עברה לחטיפה', `לא סימנת ביצוע עד ${fmtTime(doneBy)}, ולכן המשימה עברה לחטיפה. אפשר עדיין לקחת אותה בחזרה עד ${fmtTime(snatchCloseForDay(st, weekKey, dayKey))}.`);
            changed = true;
          } else if (day.status === 'needs_fix' && !day.snatchedBy && day.fixDeadline && now >= day.fixDeadline) {
            openSnatch(st, now, weekKey, kidId, dayKey, 'fix_timeout', nextSnatchClose(st, day.fixDeadline));
            changed = true;
          } else if (day.status === 'needs_fix' && day.snatchedBy && day.fixDeadline && now >= day.fixDeadline) {
            // a snatcher who didn't fix in time loses it
            day.lostBy = day.snatchedBy; day.snatchedBy = null;
            day.status = 'not_done'; day.notDoneReason = 'snatch_fix_timeout';
            changed = true;
          } else if (day.status === 'open_snatch' && day.snatchDeadline && now >= day.snatchDeadline) {
            day.status = 'not_done'; day.notDoneReason = 'nobody_snatched';
            changed = true;
          } else if (day.status === 'snatch_claimed' && day.snatchDeadline && now >= day.snatchDeadline) {
            day.lostBy = day.snatchedBy; day.snatchedBy = null;
            day.status = 'not_done'; day.notDoneReason = 'snatcher_didnt_finish';
            changed = true;
          }
        });
      });
    });

    // 3. Daily reminder (once per kid per day) for today's task not yet started
    const { weekKey: tw, dayKey: td } = todayRef(now);
    const wkToday = st.weeks[tw];
    const remindAt = atTime(new Date(now), st.rewardConfig.reminderTime);
    if (wkToday && now >= remindAt) {
      Object.keys(wkToday.assignments).forEach(kidId => {
        const day = getDay(st, tw, kidId, td);
        if (!day || day.status !== 'pending' || day.reminded) return;
        if (isInactive(st, tw, kidId, td)) return;
        if (doneByTs(st, tw, kidId, td) <= now) return;
        day.reminded = true;
        const task = getTask(st, wkToday.assignments[kidId]);
        notify(st, now, { kidId }, '⏰ תזכורת', `${task ? task.name : 'המשימה שלך'} — עד ${fmtTime(doneByTs(st, tw, kidId, td))}`, doneByTs(st, tw, kidId, td));
        changed = true;
      });
    }
    return changed;
  }

  /* ---------------- fair rotation ---------------- */
  // History is built from each week's `rotationBase` (what the rotation decided),
  // NOT from manual edits or swaps. Legacy weeks without a base fall back to assignments.
  function rotationHistory(st, beforeWeek) {
    const keys = Object.keys(st.weeks).filter(k => k < beforeWeek).sort();
    const count = {};      // count[kid][task]
    const last = {};       // last[kid][task] = index of most recent week
    keys.forEach((k, idx) => {
      const wk = st.weeks[k];
      const base = wk.rotationBase || wk.assignments || {};
      Object.entries(base).forEach(([kidId, taskId]) => {
        count[kidId] = count[kidId] || {}; last[kidId] = last[kidId] || {};
        count[kidId][taskId] = (count[kidId][taskId] || 0) + 1;
        last[kidId][taskId] = idx;
      });
    });
    return { count, last, n: keys.length };
  }

  function computeFairAssignment(st, weekKey) {
    const kids = [...st.kids];
    const tasks = sortedTasks(st);
    const { count, last, n } = rotationHistory(st, weekKey);
    // A kid should not see the same task again within `guard` weeks. The tightest task
    // (fewest eligible kids) forces its kids to repeat every `guard` weeks, so that's the bar.
    const eligCount = t => kids.filter(x => isKidAllowedForTask(x.id, t)).length;
    const guard = Math.max(1, Math.min(kids.length, ...tasks.map(eligCount)));
    const c = (k, t) => (count[k] && count[k][t]) || 0;
    const l = (k, t) => (last[k] && last[k][t] !== undefined) ? last[k][t] : -1000;

    // cost of giving task t to kid k
    const cost = (k, t) => {
      const task = tasks.find(x => x.id === t);
      const eligibleKids = kids.filter(x => isKidAllowedForTask(x.id, task));
      const minForTask = Math.min(...eligibleKids.map(x => c(x.id, t)));
      const kidEligibleTasks = tasks.filter(x => isKidAllowedForTask(k, x));
      const minForKid = Math.min(...kidEligibleTasks.map(x => c(k, x.id)));
      // primary: don't repeat a task before every eligible kid had it,
      //          and don't repeat before the kid had all their eligible tasks
      const tooSoon = Math.max(0, guard - (n - l(k, t)));
      // 1) never repeat within `guard` weeks  2) task rounds: the kid who did it least goes first
      // 3) kid variety: prefer the kid's least-done task  4) whoever had it longest ago
      return tooSoon * 1e6 + (c(k, t) - minForTask) * 1000 + (c(k, t) - minForKid) * 10 + l(k, t) / 1000;
    };

    // Exhaustive search (6 kids × 6 tasks = 720 options) — exact and deterministic
    let best = null, bestCost = Infinity;
    const assign = {};
    const usedTasks = new Set();
    const order = kids.map(k => k.id);
    const slots = Math.min(kids.length, tasks.length);
    (function dfs(i, acc, assigned) {
      if (acc >= bestCost) return;
      if (i === order.length) {
        if (assigned === slots) { bestCost = acc; best = { ...assign }; }
        return;
      }
      const k = order[i];
      // option: leave this kid without a task (only when more kids than tasks)
      if (order.length - i > slots - assigned) dfs(i + 1, acc, assigned);
      for (const t of tasks) {
        if (usedTasks.has(t.id) || !isKidAllowedForTask(k, t)) continue;
        usedTasks.add(t.id); assign[k] = t.id;
        dfs(i + 1, acc + cost(k, t.id), assigned + 1);
        usedTasks.delete(t.id); delete assign[k];
      }
    })(0, 0, 0);
    return best || {};
  }

  // Runs the rotation once per week, at Saturday `rotationTime`.
  function ensureRotation(st, now, curWeek) {
    const wk = st.weeks[curWeek];
    if (wk && wk.rotated) return false;
    const rotateAt = atTime(parseDateKey(curWeek), st.rewardConfig.rotationTime);
    if (now < rotateAt) return false;
    if (st.kids.length === 0 || st.tasks.length === 0) return false;
    // don't rotate retroactively in the middle of a week that started before the rules went live
    if (rotateAt < (st.clockStart || 0)) {
      const w = ensureWeek(st, curWeek);
      if (Object.keys(w.assignments).length) { w.rotated = true; w.rotationBase = { ...w.assignments }; return true; }
    }
    const week = ensureWeek(st, curWeek);
    const base = computeFairAssignment(st, curWeek);
    week.rotationBase = base;
    if (Object.keys(week.assignments).length === 0) week.assignments = { ...base };
    week.rotated = true;
    Object.keys(week.assignments).forEach(kidId => ensureKidDays(st, curWeek, kidId));
    Object.entries(week.assignments).forEach(([kidId, taskId]) => {
      const task = getTask(st, taskId);
      notify(st, now, { kidId }, '🗓️ המשימה שלך לשבוע החדש', task ? task.name : '', now + 48 * 3600000);
    });
    return true;
  }

  /* ---------------- money ---------------- */
  // Someone else took this day (a reclaim by the owner doesn't count as "taken")
  const takenByOther = (day, ownerId) => !!day.snatchedBy && day.snatchedBy !== ownerId;
  function activeDaysCount(st, weekKey, kidId) {
    const wk = st.weeks[weekKey];
    if (!wk || !wk.days[kidId]) return 0;
    return DAYS.filter(d => !isInactive(st, weekKey, kidId, d.key)).length;
  }
  function perDayValue(st, weekKey, kidId) {
    const n = activeDaysCount(st, weekKey, kidId);
    return n > 0 ? st.rewardConfig.weeklyAmount / n : 0;
  }
  const round2 = x => Math.round(x * 100) / 100;
  function weekEarnings(st, weekKey, kidId) {
    const wk = st.weeks[weekKey];
    if (!wk) return 0;
    let total = 0;
    const mine = wk.days[kidId];
    if (mine) {
      const v = perDayValue(st, weekKey, kidId);
      DAYS.forEach(d => {
        if (isInactive(st, weekKey, kidId, d.key)) return;
        const day = mine[d.key];
        if (day.status === 'approved' && !takenByOther(day, kidId)) total += v;
      });
    }
    Object.keys(wk.days).forEach(ownerId => {
      if (ownerId === kidId) return;
      const v = perDayValue(st, weekKey, ownerId);
      DAYS.forEach(d => {
        if (isInactive(st, weekKey, ownerId, d.key)) return;
        const day = wk.days[ownerId][d.key];
        if (day.status === 'approved' && day.snatchedBy === kidId) total += v;
      });
    });
    return round2(total);
  }
  function isWeekFull(st, weekKey, kidId) {
    const wk = st.weeks[weekKey];
    if (!wk || !wk.assignments[kidId] || !wk.days[kidId]) return false;
    let any = false;
    const ok = DAYS.every(d => {
      if (isInactive(st, weekKey, kidId, d.key)) return true;
      any = true;
      const day = wk.days[kidId][d.key];
      return day.status === 'approved' && !takenByOther(day, kidId);
    });
    return any && ok;
  }
  const weekKeysSorted = st => Object.keys(st.weeks).sort();
  function fullWeeksUpTo(st, weekKey, kidId) {
    return weekKeysSorted(st).filter(k => k <= weekKey && isWeekFull(st, k, kidId)).length;
  }
  function weekBonus(st, weekKey, kidId) {
    if (!isWeekFull(st, weekKey, kidId)) return 0;
    const n = fullWeeksUpTo(st, weekKey, kidId);
    return n > 0 && n % st.rewardConfig.weeksForBonus === 0 ? st.rewardConfig.bonusAmount : 0;
  }
  const kidLedger = (st, kidId) => st.ledger.filter(l => l.kidId === kidId);
  function kidTotalPaid(st, kidId) {
    return kidLedger(st, kidId).filter(l => l.type === 'payment').reduce((s, l) => s + Math.abs(l.amount), 0);
  }
  function kidBalance(st, kidId) {
    let earned = 0;
    weekKeysSorted(st).forEach(k => { earned += weekEarnings(st, k, kidId) + weekBonus(st, k, kidId); });
    earned += st.snatchTasks.filter(t => t.status === 'approved' && t.claimedBy === kidId && t.currency === 'money').reduce((s, t) => s + (t.reward || 0), 0);
    earned += kidLedger(st, kidId).filter(l => l.type === 'manual').reduce((s, l) => s + l.amount, 0);
    return round2(earned - kidTotalPaid(st, kidId));
  }
  function kidPoints(st, kidId) {
    return st.snatchTasks.filter(t => t.status === 'approved' && t.claimedBy === kidId && t.currency === 'points').reduce((s, t) => s + (t.reward || 0), 0);
  }
  function kidStreak(st, kidId, now) {
    // consecutive full weeks, ending with the last finished week (current week doesn't break it)
    const cur = weekKeyFor(new Date(now));
    const keys = weekKeysSorted(st).filter(k => k < cur);
    let s = 0;
    for (let i = keys.length - 1; i >= 0; i--) { if (isWeekFull(st, keys[i], kidId)) s++; else break; }
    if (isWeekFull(st, cur, kidId)) s++;
    return s;
  }

  /* ---------------- actions (pure state changes; UI wraps them in a transaction) ---------------- */
  const A = {};
  A.kidDone = (st, now, weekKey, ownerId, dayKey, actorKidId, hasPhoto) => {
    const day = ensureKidDays(st, weekKey, ownerId)[dayKey];
    const isSnatcher = day.snatchedBy && day.snatchedBy === actorKidId;
    if (!isSnatcher && ownerId !== actorKidId) return false;
    if (!['pending', 'needs_fix', 'snatch_claimed'].includes(day.status)) return false;
    day.status = 'waiting_approval';
    day.doneAt = now;
    if (hasPhoto) day.hasPhoto = true;
    const kid = getKid(st, actorKidId);
    const task = getTask(st, st.weeks[weekKey].assignments[ownerId]);
    notify(st, now, { role: 'parent' }, '✋ ממתין לאישור', `${kid ? kid.name : ''} סימן/ה ביצוע: ${task ? task.name : ''} (${DAY_BY_KEY[dayKey].label})${hasPhoto ? ' 📷' : ''}`);
    return true;
  };
  A.kidDecline = (st, now, weekKey, kidId, dayKey) => {
    const day = ensureKidDays(st, weekKey, kidId)[dayKey];
    if (day.status !== 'pending') return false;
    day.declinedAt = now;
    openSnatch(st, now, weekKey, kidId, dayKey, 'declined', snatchCloseForDay(st, weekKey, dayKey));
    return true;
  };
  A.kidExtension = (st, now, weekKey, kidId, dayKey) => {
    const day = ensureKidDays(st, weekKey, kidId)[dayKey];
    if (day.status !== 'pending' || day.extension) return false;
    if (now >= doneByTs(st, weekKey, kidId, dayKey)) return false;
    day.extension = true;
    const kid = getKid(st, kidId);
    notify(st, now, { role: 'parent' }, '⏳ בקשת הארכה', `${kid ? kid.name : ''} קיבל/ה הארכה עד ${fmtTime(doneByTs(st, weekKey, kidId, dayKey))}`);
    return true;
  };
  A.kidClaim = (st, now, weekKey, ownerId, dayKey, kidId) => {
    const day = getDay(st, weekKey, ownerId, dayKey);
    if (!day || day.status !== 'open_snatch' || day.snatchedBy) return false;
    if (day.snatchDeadline && now >= day.snatchDeadline) return false;
    day.status = 'snatch_claimed';
    if (ownerId === kidId) day.reclaimed = true;
    day.snatchedBy = kidId;
    day.claimedAt = now;
    return true;
  };
  A.approve = (st, now, weekKey, ownerId, dayKey) => {
    const day = ensureKidDays(st, weekKey, ownerId)[dayKey];
    day.status = 'approved';
    day.approvedAt = now;
    day.fixDeadline = null;
    const who = day.snatchedBy || ownerId;
    notify(st, now, { kidId: who }, '✅ אושר!', `המשימה של ${DAY_BY_KEY[dayKey].label} אושרה. כל הכבוד!`);
    if (!day.snatchedBy && isWeekFull(st, weekKey, ownerId)) {
      notify(st, now, { kidId: ownerId }, '🏆 שבוע מלא!', weekBonus(st, weekKey, ownerId) > 0 ? 'השלמת שבוע מלא — וקיבלת גם בונוס!' : 'השלמת את כל ימי השבוע. אלוף!');
    }
    return true;
  };
  A.reject = (st, now, weekKey, ownerId, dayKey, note, minutes) => {
    const day = ensureKidDays(st, weekKey, ownerId)[dayKey];
    day.status = 'needs_fix';
    day.note = note || '';
    const mins = minutes || st.rewardConfig.fixMinutes;
    day.fixDeadline = now + mins * 60000;
    const who = day.snatchedBy || ownerId;
    notify(st, now, { kidId: who }, '🔧 נדרש תיקון', `${note || 'יש לתקן את המשימה'} — עד ${fmtTime(day.fixDeadline)}`);
    return true;
  };
  A.parentMarkDone = (st, now, weekKey, ownerId, dayKey) => {
    const day = ensureKidDays(st, weekKey, ownerId)[dayKey];
    Object.assign(day, { status: 'approved', approvedAt: now, fixDeadline: null, snatchDeadline: null, snatchedBy: null, note: '' });
    return true;
  };
  A.parentMarkNotDone = (st, now, weekKey, ownerId, dayKey) => {
    const day = ensureKidDays(st, weekKey, ownerId)[dayKey];
    Object.assign(day, { status: 'not_done', notDoneReason: 'parent', fixDeadline: null, snatchDeadline: null, snatchedBy: null });
    return true;
  };
  A.parentTransfer = (st, now, weekKey, ownerId, dayKey) => {
    ensureKidDays(st, weekKey, ownerId);
    const close = Math.max(snatchCloseForDay(st, weekKey, dayKey), nextSnatchClose(st, now));
    openSnatch(st, now, weekKey, ownerId, dayKey, 'parent', close);
    return true;
  };
  A.parentReset = (st, now, weekKey, ownerId, dayKey) => {
    const days = ensureKidDays(st, weekKey, ownerId);
    days[dayKey] = blankDay();
    return true;
  };
  A.toggleInactive = (st, now, weekKey, ownerId, dayKey) => {
    const days = ensureKidDays(st, weekKey, ownerId);
    days[dayKey] = days[dayKey].status === 'inactive' ? blankDay() : Object.assign(blankDay(), { status: 'inactive' });
    return true;
  };

  /* ---------------- quiet hours for push ---------------- */
  function isQuiet(st, now) {
    const rc = st.rewardConfig, d = new Date(now), day = d.getDay();
    if (rc.shabbatQuiet) {
      if (day === 5 && now >= atTime(d, rc.shabbatStart)) return true;
      if (day === 6 && now < atTime(d, rc.shabbatEnd)) return true;
    }
    if (rc.nightQuiet) {
      if (now >= atTime(d, '22:30') || now < atTime(d, '07:00')) return true;
    }
    return false;
  }

  /* ---------------- derived view helpers ---------------- */
  // A single human status for a day, from a given viewer's perspective
  function dayView(st, weekKey, kidId, dayKey, now) {
    if (isGloballyInactive(st, weekKey, dayKey)) return { s: 'inactive', label: 'יום חופש' };
    const day = getDay(st, weekKey, kidId, dayKey);
    if (!day) return { s: 'none', label: '' };
    switch (day.status) {
      case 'inactive': return { s: 'inactive', label: 'לא פעיל' };
      case 'approved': return takenByOther(day, kidId) ? { s: 'lost', label: 'בוצע ע״י אח/ות' } : { s: 'approved', label: 'אושר' };
      case 'waiting_approval': return takenByOther(day, kidId) ? { s: 'lost', label: 'נחטף' } : { s: 'waiting', label: 'ממתין לאישור' };
      case 'needs_fix': return takenByOther(day, kidId) ? { s: 'lost', label: 'נחטף' } : { s: 'fix', label: 'נדרש תיקון' };
      case 'open_snatch': return { s: 'snatch', label: 'פתוח לחטיפה' };
      case 'snatch_claimed': return takenByOther(day, kidId) ? { s: 'lost', label: 'נחטף' } : { s: 'reclaimed', label: 'לקחת בחזרה' };
      case 'not_done': return { s: 'missed', label: 'לא בוצע' };
      default: {
        const due = doneByTs(st, weekKey, kidId, dayKey);
        const start = dayDate(weekKey, dayKey).getTime();
        if (now < start) return { s: 'future', label: '' };
        return { s: 'pending', label: 'לביצוע', due };
      }
    }
  }

  const api = {
    DAYS, DAY_BY_KEY,
    dateKeyLocal, parseDateKey, getWeekStart, weekKeyFor, shiftWeekKey, dayDate, atTime, todayRef, weekEnd, fmtTime,
    uid, defaultConfig, defaultState, migrate,
    getKid, getTask, sortedTasks, isKidAllowedForTask, ensureWeek, ensureKidDays, getDay, blankDay,
    isGloballyInactive, isInactive, doneByTs, nextSnatchClose, snatchCloseForDay,
    notify, applyClock, rotationHistory, computeFairAssignment, ensureRotation,
    activeDaysCount, perDayValue, weekEarnings, isWeekFull, weekBonus, fullWeeksUpTo, weekKeysSorted,
    kidLedger, kidTotalPaid, kidBalance, kidPoints, kidStreak,
    actions: A, dayView, isQuiet, takenByOther,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== 'undefined' ? window : globalThis);
