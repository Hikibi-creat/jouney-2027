'use strict';
/* =========================================================
   JOURNEY 2027 — 目標達成アプリ（PWA）
   記録はいまは端末内（localStorage）に保存。
   次の段階で Supabase に同期・AI（Claude API）を追加する。
   ========================================================= */

const STORE_KEY = 'journey2027:v1';
const YEAR = 2027;
const DAY = 864e5;

const PERIOD = {
  day:    { label: '毎日',     xp: 10 },
  '2day': { label: '2日に1回', xp: 15 },
  week:   { label: '毎週',     xp: 10 },
  month:  { label: '毎月',     xp: 30 },
  season: { label: '季節ごと', xp: 50 },
  year:   { label: '年間',     xp: 30 },
  once:   { label: '期限つき', xp: 100 },
};
const BOSS_XP = 500;
const GENRE_VAR = { work: 'var(--g-work)', looks: 'var(--g-looks)', hobby: 'var(--g-hobby)' };
const GENRE_HEX = { work: '#338ced', looks: '#e76624', hobby: '#00a888' };

/* ---------- 日付（日番号 = 1970-01-01 からの日数, UTC） ---------- */
const dnOf = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY);
const dnFrom = s => { const [y, m, d] = s.split('-').map(Number); return dnOf(y, m, d); };
const parts = n => { const t = new Date(n * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() }; };
const strOf = n => { const p = parts(n); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const fmtMD = n => { const p = parts(n); return `${p.m}/${p.d}`; };
const fmtFull = n => { const p = parts(n); return `${p.y}年${p.m}月${p.d}日（${WD[p.wd]}）`; };
const DN0 = dnOf(YEAR, 1, 1), DNEND = dnOf(YEAR, 12, 31), YLEN = DNEND - DN0 + 1;
const monthStart = m => dnOf(YEAR, m, 1);
const monthEnd = m => dnOf(YEAR, m + 1, 1) - 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const QS = new URLSearchParams(location.search);
function realToday() {
  const q = QS.get('today');
  if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return dnFrom(q);
  const n = new Date(); return dnOf(n.getFullYear(), n.getMonth() + 1, n.getDate());
}
const nowHour = () => (QS.get('hour') ? Number(QS.get('hour')) : new Date().getHours());
let TODAY = realToday();
const CUR = () => clamp(TODAY, DN0, DNEND);   // 計算に使う「今日」（年の範囲に収める）

/* ---------- 状態 ---------- */
let S = null;
const UI = { tab: 'home', seg: 'day', view: null, rec: 'chart', month: null, metric: null, genre: 'all' };
const inGenre = x => UI.genre === 'all' || x.genre === UI.genre;
/* ジャンル切り替え（すべて／①勉強・仕事／②容姿／③趣味・充実）。count(genreId|'all') で件数を出す */
function genreTabs(count) {
  const items = [['all', 'すべて', 'var(--ink-2)'], ...S.genres.map(g => [g.id, g.name, GENRE_VAR[g.id]])];
  return `<div class="gtabs">${items.map(([id, name, c]) => `<button class="${UI.genre === id ? 'on' : ''}" style="--gc:${c}" data-act="genre" data-g="${id}"><b>${count(id)}</b>${esc(name)}</button>`).join('')}</div>`;
}
const pageHead = (t, d) => `<div class="phead"><div class="pt">${esc(t)}</div><div class="pd">${esc(d)}</div></div>`;
const genreHead = (g, extra = '') => `<div class="ghead" style="--gc:${GENRE_VAR[g.id]}">${esc(g.num + ' ' + g.name)}${extra ? ` <small>${extra}</small>` : ''}</div>`;

function blankState() {
  return {
    schema: 1, year: YEAR,
    genres: [
      { id: 'work', num: '①', name: '勉強・仕事' },
      { id: 'looks', num: '②', name: '容姿' },
      { id: 'hobby', num: '③', name: '趣味・充実' },
    ],
    goals: [], tasks: [], log: {}, metrics: [], metricLog: [], rewards: [],
    quotes: [], reviews: {}, defeats: [], roleModel: null,
  };
}
function normalize(d) {
  const b = blankState();
  const s = Object.assign(b, d || {});
  s.tasks.forEach(t => { t.goals = t.goals || []; t.target = Number(t.target) || 1; t.unit = t.unit || '回'; t.status = t.status || 'active'; });
  s.goals.forEach(g => { g.status = g.status || 'open'; g.history = g.history || []; });
  // v2：数値は独立した項目ではなく、マイルストーンにぶら下げる
  if ((s._mv || 0) < 2) {
    const has = id => s.goals.some(g => g.id === id);
    const link = { m_tiktok: 'g_tiktok', m_books: 'g_read50' };
    s.metrics.forEach(m => { if (!m.goal) m.goal = link[m.id] || (/^m_(bench|shoulder|chin|curl|smith|squat|abs)$/.test(m.id) ? 'g_muscle' : null); });
    const add = (id, goal, name, unit, target) => { if (has(goal) && !s.metrics.some(m => m.id === id)) s.metrics.push({ id, goal, name, unit, start: 0, target }); };
    add('m_books12', 'g_books12', '読んだ思考の型の本', '冊', 12);
    add('m_case30', 'g_case30', '解いたケース問題', '問', 30);
    add('m_tools', 'g_tools', '作ったツール', '個', 3);
    add('m_bball', 'g_bball', '身につけた1on1スキル', '個', 40);
    const mu = s.goals.find(g => g.id === 'g_muscle'); if (mu) mu.title = mu.title.replace(/（数値は記録タブ）/, '');
    s.metrics = s.metrics.filter(m => m.goal);
    s._mv = 2;
  }
  if (s.motto === undefined || s.motto === '全部取りに行け') s.motto = 'Prends tout.';
  return s;
}
function loadLocal() { try { const r = localStorage.getItem(STORE_KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { toast('保存に失敗しました（容量オーバーの可能性）'); } }
const uid = p => p + '_' + Math.random().toString(36).slice(2, 9);

/* ---------- 便利関数 ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 0) => (x * 100).toFixed(d);
const genre = id => S.genres.find(g => g.id === id) || { num: '', name: id };
const goalById = id => S.goals.find(g => g.id === id);
const taskById = id => S.tasks.find(t => t.id === id);
const tasksOfGoal = gid => S.tasks.filter(t => (t.goals || []).includes(gid));
const tStart = t => Math.max(DN0, t.start ? dnFrom(t.start) : DN0);
const tEnd = t => Math.min(DNEND, t.end ? dnFrom(t.end) : DNEND);
const getCount = (t, key) => ((S.log[t.id] || {})[key] || 0);
function setCount(t, key, v) {
  S.log[t.id] = S.log[t.id] || {};
  if (v <= 0) delete S.log[t.id][key]; else S.log[t.id][key] = v;
}

/* ---------- 期間（タスクごとの区切り） ---------- */
const _pc = new Map();
function periodsOf(t) {
  const k = t.period + '|' + (t.start || '') + '|' + (t.deadline || '');
  if (_pc.has(k)) return _pc.get(k);
  const out = [];
  switch (t.period) {
    case 'day': for (let n = DN0; n <= DNEND; n++) out.push([n, n]); break;
    case '2day': { const s0 = tStart(t); for (let n = s0; n <= DNEND; n += 2) out.push([n, n + 1]); break; }
    case 'week': { const wd = parts(DN0).wd; for (let s = DN0 - ((wd + 6) % 7); s <= DNEND; s += 7) out.push([s, s + 6]); break; }
    case 'month': for (let m = 1; m <= 12; m++) out.push([monthStart(m), monthEnd(m)]); break;
    case 'season': for (let q = 0; q < 4; q++) out.push([monthStart(q * 3 + 1), monthEnd(q * 3 + 3)]); break;
    case 'year': out.push([DN0, DNEND]); break;
    case 'once': { const dl = t.deadline ? dnFrom(t.deadline) : DNEND; out.push([Math.min(tStart(t), dl), dl]); break; }
  }
  _pc.set(k, out);
  return out;
}
// 期間 p のうち、タスクが有効な日数（lo..hi の範囲で数える）
function activeDays(t, s, e, lo = -1e9, hi = 1e9) {
  const a = Math.max(s, tStart(t), lo), b = Math.min(e, tEnd(t), hi);
  if (b < a) return 0;
  if (!t.months || !t.months.length) return b - a + 1;
  let c = 0; for (let n = a; n <= b; n++) if (t.months.includes(parts(n).m)) c++;
  return c;
}
function periodAt(t, dn) {
  const ps = periodsOf(t);
  if (t.period === 'once') return ps[0];
  return ps.find(([s, e]) => dn >= s && dn <= e) || null;
}
function isActiveIn(t, p) {
  if (!p) return false;
  if (t.period === 'once') {
    const dl = p[1];
    return getCount(t, p[0]) > 0 || (t.end ? dnFrom(t.end) >= Math.min(dl, CUR()) : true);
  }
  return activeDays(t, p[0], p[1]) > 0;
}

/* ---------- 達成率の計算 ----------
   タスクごとに  達成 ÷ 年間の予定量  を出し、全タスクで平均する。
   予定量は「期間ごとの目標回数 × その期間の有効日数の割合」の合計。 */
function taskStats(t, upTo = CUR()) {
  const ps = periodsOf(t);
  if (t.period === 'once') {
    const [s, dl] = ps[0];
    const done = getCount(t, s) >= 1;
    const endedBefore = t.end && dnFrom(t.end) < dl;
    const exp = done || !endedBefore ? 1 : 0;
    return { exp, ach: done && s <= upTo ? 1 : 0, ideal: exp && upTo >= dl ? 1 : 0 };
  }
  let exp = 0, ach = 0, ideal = 0;
  for (const [s, e] of ps) {
    const len = e - s + 1;
    const af = activeDays(t, s, e);
    if (!af) continue;
    exp += t.target * af / len;
    if (s <= upTo) {
      ach += Math.min(getCount(t, s), t.target);
      ideal += t.target * activeDays(t, s, e, -1e9, upTo) / len;
    }
  }
  return { exp, ach, ideal };
}
function rateOf(tasks, upTo = CUR()) {
  let n = 0, prog = 0, ideal = 0;
  for (const t of tasks) {
    const st = taskStats(t, upTo);
    if (st.exp <= 0) continue;
    n++; prog += Math.min(1, st.ach / st.exp); ideal += Math.min(1, st.ideal / st.exp);
  }
  return n ? { progress: prog / n, ideal: ideal / n, n } : { progress: 0, ideal: 0, n: 0 };
}
// 範囲 lo..hi の中での達成（振り返り・ご褒美用）
function rangeStats(t, lo, hi) {
  const ps = periodsOf(t);
  if (t.period === 'once') {
    const [s, dl] = ps[0];
    if (dl < lo || dl > hi) return { exp: 0, ach: 0 };
    return { exp: 1, ach: getCount(t, s) >= 1 ? 1 : 0 };
  }
  let exp = 0, ach = 0;
  for (const [s, e] of ps) {
    if (e < lo || s > hi) continue;
    const len = e - s + 1;
    const afAll = activeDays(t, s, e); if (!afAll) continue;
    const afIn = activeDays(t, s, e, lo, hi); if (!afIn) continue;
    exp += t.target * afIn / len;
    ach += Math.min(getCount(t, s), t.target) * afIn / afAll;
  }
  return { exp, ach };
}
function rangeRate(tasks, lo, hi) {
  let n = 0, r = 0;
  for (const t of tasks) { const st = rangeStats(t, lo, hi); if (st.exp > 0) { n++; r += Math.min(1, st.ach / st.exp); } }
  return n ? r / n : null;
}
/* ジャンルで絞る（'all' ならすべて） */
const tasksIn = gid => gid === 'all' ? S.tasks : S.tasks.filter(t => t.genre === gid);
const goalsIn = gid => gid === 'all' ? S.goals : S.goals.filter(g => g.genre === gid);
const genreLabel = gid => gid === 'all' ? '総合' : genre(gid).name;
/* マイルストーンの成否：達成・期限切れ（未達成）・挑戦中 */
function bossTally(gid) {
  const gs = goalsIn(gid);
  const defeated = gs.filter(g => g.status !== 'open').length;
  const missed = gs.filter(g => g.status === 'open' && dnFrom(g.deadline) < TODAY).length;
  return { total: gs.length, defeated, missed, open: gs.length - defeated - missed };
}
function dailyDone(dn, gid = 'all') {
  const ts = tasksIn(gid).filter(t => t.period === 'day' && activeDays(t, dn, dn) > 0);
  if (!ts.length) return null;
  return ts.filter(t => getCount(t, dn) >= 1).length / ts.length;
}
function streak(gid = 'all') {
  if (TODAY < DN0) return 0;
  let d = CUR(), c = 0;
  const td = dailyDone(d, gid);
  if (td === null || td < 0.8) d--; // 今日がまだなら昨日から数える
  while (d >= DN0) { const r = dailyDone(d, gid); if (r === null || r < 0.8) break; c++; d--; }
  return c;
}
function xpTotal(gid = 'all') {
  let xp = 0;
  for (const t of tasksIn(gid)) {
    const lg = S.log[t.id] || {}; const per = (PERIOD[t.period] || PERIOD.day).xp;
    for (const k in lg) xp += Math.min(lg[k], t.target) * per;
  }
  const defs = S.defeats.filter(d => gid === 'all' || (goalById(d.goal) || {}).genre === gid);
  return xp + defs.length * BOSS_XP;
}
function level(xp) {
  const lv = Math.floor(Math.sqrt(xp / 50)) + 1;
  const a = 50 * (lv - 1) ** 2, b = 50 * lv ** 2;
  return { lv, frac: (xp - a) / (b - a), toNext: b - xp };
}
// チェックしたときの通知：XPの数字ではなく、レベルの進み具合（%）で出す
function lvToast(lv0, head, gid) {
  const L = level(xpTotal(gid)), name = genre(gid).name;
  toast(L.lv > lv0 ? `🎉 ${name} レベルアップ！ Lv.${L.lv}` : `${head}・${name} Lv.${L.lv + 1}まで ${pct(L.frac)}%`);
}
function weekStartOf(dn) { const wd = parts(dn).wd; return dn - ((wd + 6) % 7); }

/* ---------- 警告（ネガティブ要素：ペナルティA＝赤くなって警告） ---------- */
function alerts(gid = 'all') {
  const TS = tasksIn(gid), GS = goalsIn(gid);
  const out = [];
  if (TODAY < DN0) {
    out.push({ lv: 'info', icon: '🧭', lab: 'もうすぐ出発', text: `2027年1月1日に旅が始まります（あと${DN0 - TODAY}日）。今はタスクやマイルストーンの確認・編集ができます。` });
    return out;
  }
  const cur = CUR();
  const o = rateOf(TS, cur);
  const elapsed = cur - DN0 + 1;
  const perDay = o.ideal / elapsed;
  const gap = o.ideal - o.progress;
  if (perDay > 0 && gap > perDay * 0.5) {
    out.push({ lv: 'critical', icon: '⛔', lab: '遅れ', text: `理想ペースより約${(gap / perDay).toFixed(1)}日分遅れています（達成${pct(o.progress, 1)}% / 理想${pct(o.ideal, 1)}%）` });
  } else if (perDay > 0) {
    const ahead = -gap / perDay;
    out.push({ lv: 'good', icon: '✅', lab: '順調', text: ahead >= 0.5 ? `理想ペースより約${ahead.toFixed(1)}日分先行しています` : '理想ペースどおりに進んでいます' });
  }
  if (TODAY <= DNEND) {
    const day = TS.filter(t => t.period === 'day' && activeDays(t, TODAY, TODAY) > 0);
    const left = day.filter(t => getCount(t, TODAY) < 1);
    if (left.length) {
      const late = nowHour() >= 20;
      out.push({ lv: late ? 'critical' : 'warning', icon: late ? '⛔' : '⚠️', lab: late ? '今日が終わる' : '今日のタスク', text: `今日の毎日タスクが残り${left.length}個${late ? '。今日のうちに終わらせよう' : ''}`, act: 'goto-day' });
    }
    const wd = parts(TODAY).wd; // 金・土・日
    if (wd === 5 || wd === 6 || wd === 0) {
      const ws = weekStartOf(TODAY), daysLeft = ws + 6 - TODAY + 1;
      const un = TS.filter(t => t.period === 'week' && activeDays(t, ws, ws + 6) > 0 && getCount(t, ws) < t.target);
      if (un.length) out.push({ lv: 'warning', icon: '⚠️', lab: '今週の残り', text: `今週あと${daysLeft}日：` + un.slice(0, 4).map(t => `${t.title}（あと${t.target - getCount(t, ws)}${t.unit}）`).join('、') + (un.length > 4 ? ` ほか${un.length - 4}件` : ''), act: 'goto-week' });
    }
    const p = parts(TODAY), me = monthEnd(p.m), dLeft = me - TODAY + 1;
    if (dLeft <= 7) {
      const ms = monthStart(p.m);
      const un = TS.filter(t => t.period === 'month' && activeDays(t, ms, me) > 0 && getCount(t, ms) < t.target);
      if (un.length) out.push({ lv: 'warning', icon: '⚠️', lab: '今月の残り', text: `今月あと${dLeft}日：` + un.slice(0, 4).map(t => `${t.title}（あと${t.target - getCount(t, ms)}${t.unit}）`).join('、') + (un.length > 4 ? ` ほか${un.length - 4}件` : ''), act: 'goto-month' });
    }
    if (dLeft <= 3) out.push({ lv: 'info', icon: '📝', lab: '月末の振り返り', text: `${p.m}月の振り返りをしよう`, act: 'goto-review' });
    const prevM = p.m - 1;
    if (prevM >= 1 && p.d <= 5 && !(S.reviews[`${YEAR}-${String(prevM).padStart(2, '0')}`] || {}).done)
      out.push({ lv: 'warning', icon: '📝', lab: '振り返り未完了', text: `${prevM}月の振り返りがまだです`, act: 'goto-review-prev' });
  }
  const open = GS.filter(g => g.status === 'open');
  const over = open.filter(g => dnFrom(g.deadline) < TODAY);
  if (over.length) out.push({ lv: 'critical', icon: '⛔', lab: '期限切れのマイルストーン', text: over.slice(0, 3).map(g => g.title).join('、') + (over.length > 3 ? ` ほか${over.length - 3}件` : '') + '。達成か、再挑戦の期限を決めよう', act: 'tab', tab: 'bosses' });
  const near = open.filter(g => { const l = dnFrom(g.deadline) - TODAY; return l >= 0 && l <= 14; });
  if (near.length) out.push({ lv: 'warning', icon: '⚠️', lab: '期限が近いマイルストーン', text: near.slice(0, 3).map(g => `${g.title}（あと${dnFrom(g.deadline) - TODAY}日）`).join('、'), act: 'tab', tab: 'bosses' });
  return out;
}

/* ホームの状況タイル：文章ではなく「数字＋短いラベル」で出す。詳しい中身は押した先の画面で見る */
function statusTiles(gid = 'all') {
  const TS = tasksIn(gid), GS = goalsIn(gid), out = [];
  if (TODAY < DN0) return [{ lv: 'info', icon: '🧭', num: DN0 - TODAY, unit: '日', lab: '出発まで' }];
  const o = rateOf(TS, CUR()), gap = paceGap(o);
  if (gap < -0.5) out.push({ lv: 'critical', icon: '⛔', num: Math.round(-gap), unit: '日', lab: '理想より遅れ', act: 'tab', tab: 'records' });
  else out.push({ lv: 'good', icon: '✅', num: gap > 0.5 ? '+' + Math.round(gap) : '±0', unit: '日', lab: gap > 0.5 ? '理想より先行' : 'ペースどおり', act: 'tab', tab: 'records' });
  if (TODAY <= DNEND) {
    const left = TS.filter(t => t.period === 'day' && activeDays(t, TODAY, TODAY) > 0 && getCount(t, TODAY) < 1).length;
    if (left) { const late = nowHour() >= 20; out.push({ lv: late ? 'critical' : 'warning', icon: late ? '⛔' : '⚠️', num: left, unit: '件', lab: '今日の残り', act: 'goto-day' }); }
    const ws = weekStartOf(TODAY), wd = parts(TODAY).wd;
    const wl = TS.filter(t => t.period === 'week' && activeDays(t, ws, ws + 6) > 0 && getCount(t, ws) < t.target).length;
    if (wl) out.push({ lv: wd === 5 || wd === 6 || wd === 0 ? 'warning' : 'info', icon: wd === 5 || wd === 6 || wd === 0 ? '⚠️' : '', num: wl, unit: '件', lab: `今週の残り・あと${ws + 6 - TODAY + 1}日`, act: 'goto-week' });
    const p = parts(TODAY), ms = monthStart(p.m), me = monthEnd(p.m), dLeft = me - TODAY + 1;
    const ml = TS.filter(t => t.period === 'month' && activeDays(t, ms, me) > 0 && getCount(t, ms) < t.target).length;
    if (ml && dLeft <= 10) out.push({ lv: dLeft <= 7 ? 'warning' : 'info', icon: dLeft <= 7 ? '⚠️' : '', num: ml, unit: '件', lab: `今月の残り・あと${dLeft}日`, act: 'goto-month' });
    const prevM = p.m - 1;
    if (prevM >= 1 && p.d <= 5 && !(S.reviews[`${YEAR}-${String(prevM).padStart(2, '0')}`] || {}).done) out.push({ lv: 'warning', icon: '📝', num: `${prevM}月`, lab: '振り返りがまだ', act: 'goto-review-prev' });
    else if (dLeft <= 3) out.push({ lv: 'info', icon: '📝', num: `${p.m}月`, lab: '振り返りの時期', act: 'goto-review' });
  }
  const open = GS.filter(g => g.status === 'open');
  const over = open.filter(g => dnFrom(g.deadline) < TODAY).length;
  if (over) out.push({ lv: 'critical', icon: '⛔', num: over, unit: '件', lab: 'マイルストーン期限切れ', act: 'tab', tab: 'bosses' });
  const near = open.filter(g => { const l = dnFrom(g.deadline) - TODAY; return l >= 0 && l <= 14; });
  if (near.length) { const soon = Math.min(...near.map(g => dnFrom(g.deadline) - TODAY)); out.push({ lv: 'warning', icon: '⚠️', num: near.length, unit: '件', lab: `マイルストーン期限まで${soon}日`, act: 'tab', tab: 'bosses' }); }
  return out;
}

/* =========================================================
   描画
   ========================================================= */
const $ = s => document.querySelector(s);

/* ---------- アイコン（絵文字は使わず、細い線のアイコンに置き換える） ---------- */
const P = {
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  ok: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.5 2.5 4.5-5"/>',
  alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5"/><circle cx="12" cy="16.3" r=".6" fill="currentColor"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>',
  miss: '<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  won: '<circle cx="12" cy="9" r="5"/><path d="M9 13.2L7.5 20.5 12 18l4.5 2.5-1.5-7.3"/>',
  flag: '<path d="M6 21V4"/><path d="M6 4.5h11l-2.2 4 2.2 4H6"/>',
  note: '<path d="M5 19h4L19.5 8.5l-4-4L5 15z"/><path d="M13.5 6.5l4 4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/>',
  up: '<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>',
  flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4.5-10-.9 2.4-2.2 3.6-3.4 4.6C8.4 11 6 12.4 6 15a6 6 0 0 0 6 6z"/><path d="M12 21a2.5 2.5 0 0 1-2.5-2.5c0-1.7 1.6-2.4 2.5-4 .9 1.6 2.5 2.3 2.5 4A2.5 2.5 0 0 1 12 21z"/>',
  gift: '<rect x="4" y="10" width="16" height="10" rx="1"/><path d="M3 7h18v3H3zM12 7v13"/><path d="M12 7c-1-3-5-3-5-1s3 1 5 1zM12 7c1-3 5-3 5-1s-3 1-5 1z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
  spark: '<path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z"/>',
  data: '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
};
const icon = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const EMOJI = { '🏆': 'won', '👹': 'target', '⛔': 'alert', '💢': 'miss', '⚠️': 'warn', '⚠': 'warn', '✅': 'ok', '✓': 'check', '🏁': 'flag', '⚔️': 'target', '🎁': 'gift', '📝': 'note', '🧭': 'compass', '⬆️': 'up', '🔥': 'flame', '🔒': 'lock', '🤖': 'spark', '💾': 'data', '🧑‍🎤': 'user', '🎉': '' };
const EMOJI_RE = new RegExp(Object.keys(EMOJI).sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
const deco = html => html.replace(EMOJI_RE, e => (EMOJI[e] ? icon(EMOJI[e]) : ''));
const plain = s => s.replace(EMOJI_RE, '').replace(/^\s*[・]?\s*/, '').trim();

function render() {
  TODAY = realToday();
  if (UI.view === null) UI.view = CUR();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === UI.tab));
  if (!S || (!S.tasks.length && !S.goals.length && !S._started)) { $('#top').innerHTML = ''; $('#view').innerHTML = viewOnboarding(); return; }
  $('#top').innerHTML = deco(viewHeader());
  const v = { home: viewHome, tasks: viewTasks, bosses: viewBosses, records: viewRecords, settings: viewSettings }[UI.tab] || viewHome;
  $('#view').innerHTML = deco(v());
  const vw = $('#view');
  vw.className = '';
  if (UI.anim) { void vw.offsetWidth; vw.className = 'enter t-focus'; }
  UI.anim = false;
  afterRender();
}
function afterRender() { bindCharts(); }

function viewHeader() {
  const gid = UI.genre, L = level(xpTotal(gid)), sk = streak(gid);
  return `<div class="hdr">
    <span class="lv">Lv.${L.lv}</span>
    <div class="xp"><div class="bar"><i style="width:${pct(L.frac)}%;${gid !== 'all' ? `background:${GENRE_VAR[gid]}` : ''}"></i></div><small>${esc(genreLabel(gid))}・Lv.${L.lv + 1}まで ${pct(L.frac)}%</small></div>
    <span class="streak">🔥 <b>${sk}</b>日連続</span>
  </div>`;
}

function viewOnboarding() {
  return `<div class="onb">
    <div style="font-size:54px">🧭</div>
    <h1>JOURNEY 2027</h1>
    <p>タスクを積み重ねて道を進み、<br>その先にあるマイルストーンを達成する旅。</p>
    <div class="card" style="text-align:left;margin-top:20px">
      <b>はじめに、データを読み込んでください</b>
      <p class="small muted">目標・タスクの初期データ（seed-2027.json）や、書き出したバックアップを読み込めます。</p>
      <button class="btn pri block" data-act="import">データを読み込む</button>
      <div style="height:8px"></div>
      <button class="btn block" data-act="start-empty">空の状態で始める</button>
    </div>
  </div>`;
}

/* ---------- ホーム ---------- */
/* ジャンル1つ分の成績カード：達成率・レベル・連続日数・マイルストーンの成否 */
function genreCard(gid) {
  const before = TODAY < DN0, r = rateOf(tasksIn(gid), CUR()), L = level(xpTotal(gid)), b = bossTally(gid), sk = streak(gid);
  const g = genre(gid), behind = !before && r.ideal - r.progress > 0.002;
  return `<div class="card gcard" style="--gc:${GENRE_VAR[gid]}" ${UI.genre === 'all' ? `data-act="genre" data-g="${gid}"` : ''}>
    <div class="row"><b class="gname">${esc(g.num + ' ' + g.name)}</b><span class="spacer"></span><span class="glv">Lv.${L.lv}</span><span class="muted small">次まで${pct(L.frac)}%</span></div>
    <div class="row" style="margin-top:8px"><span class="gbig">${before ? '0.0' : pct(r.progress, 1)}<small>%</small></span>
      <span class="muted small">理想 ${before ? '0.0' : pct(r.ideal, 1)}%</span><span class="spacer"></span>
      ${before ? '' : behind ? '<span class="pill crit">⛔ 遅れ</span>' : '<span class="pill good">✅ 順調</span>'}</div>
    <div class="pbar" style="margin-top:6px"><i style="width:${before ? 0 : pct(Math.min(1, r.progress))}%"></i><span class="tick" style="left:${before ? 0 : pct(r.ideal)}%" title="理想ペース"></span></div>
    <div class="gstats"><span>🏆 達成 <b>${b.defeated}</b></span><span>💢 期限切れ <b>${b.missed}</b></span><span>👹 挑戦中 <b>${b.open}</b></span><span>🔥 <b>${sk}</b>日</span></div>
  </div>`;
}
function viewHome() {
  const gid = UI.genre, TS = tasksIn(gid);
  const o = rateOf(TS, CUR());
  const before = TODAY < DN0;
  const st = statusTiles(gid);
  const q = S.quotes.length ? S.quotes[(TODAY % S.quotes.length + S.quotes.length) % S.quotes.length] : '';
  const dayLeft = TS.filter(t => t.period === 'day' && TODAY >= DN0 && TODAY <= DNEND && activeDays(t, TODAY, TODAY) > 0);
  // 締め切りが近い：週のタスクは残り3日以内、月以上のタスクは残り7日以内で、まだ目標回数に届いていないもの
  const dueSoon = TODAY < DN0 || TODAY > DNEND ? [] : TS.filter(t => t.period !== 'day').map(t => ({ t, p: periodAt(t, TODAY) }))
    .filter(({ t, p }) => p && TODAY >= p[0] && p[1] >= TODAY && isActiveIn(t, p) && getCount(t, p[0]) < (t.target || 1) && p[1] - TODAY < (t.period === 'week' ? 3 : 7))
    .sort((a, b) => a.p[1] - b.p[1]);
  const rateTab = id => (before ? '0' : pct(rateOf(tasksIn(id), CUR()).progress)) + '%';
  const markers = (gid === 'all' ? S.genres.map(g => g.id) : [gid]).map(id => ({ id, f: before ? 0 : rateOf(tasksIn(id), CUR()).progress }));
  return `
  <div class="brand">
    <div class="bt">JOURNEY 2027</div>
    <div class="bs">2027年の理想に向かう1年の旅。毎日のタスクで道を進み、期限までに目標を達成する。</div>
  </div>
  <div class="motto" data-act="inspire-edit">
    ${S.motto ? `<p>${esc(S.motto)}</p>` : '<p class="ph">格言を設定する</p>'}
  </div>
  ${q || S.roleModel ? `<div class="card quote" data-act="inspire-edit">${S.roleModel ? `<img src="${esc(S.roleModel)}" alt="ロールモデル">` : ''}<div><small>今日の座右の銘</small><p>${esc(q)}</p></div></div>` : ''}
  ${genreTabs(rateTab)}
  ${gid === 'all' ? `<div class="card">
    <div class="hero">
      <div><div class="muted small">総合のタスク達成率</div><div class="big">${before ? '0.0' : pct(o.progress, 1)}<small>%</small></div></div>
      <div class="cmp">理想ペース <b>${before ? '0.0' : pct(o.ideal, 1)}%</b><br>年末に100%がゴール</div>
    </div>
  </div>
  <h2>ジャンル別 <span class="muted small">タップでそのジャンルだけ表示</span></h2>
  ${S.genres.map(g => genreCard(g.id)).join('')}` : genreCard(gid)}
  ${st.length ? `<div class="atiles">${st.map(a => `<button class="atile ${a.lv}" ${a.act ? `data-act="${a.act}" ${a.tab ? `data-tab="${a.tab}"` : ''}` : ''}><span class="ic">${a.icon}</span><span class="num">${esc(a.num)}<small>${esc(a.unit || '')}</small></span><span class="lab">${esc(a.lab)}</span></button>`).join('')}</div>` : ''}
  <h2>旅マップ <span class="muted small">${esc(genreLabel(gid))}</span></h2>
  <div class="card map">${journeyMap(markers, before ? 0 : o.ideal, goalsIn(gid))}</div>
  ${dueSoon.length ? `<h2>締め切りが近い <span class="muted small">週・月などのタスクで、まだ終わっていないもの</span></h2>${dueSoon.map(x => taskRow(x.t, x.p)).join('')}` : ''}
  ${dayLeft.length ? `<h2>今日の毎日タスク <span class="muted small">${fmtFull(TODAY)}</span></h2>${dayLeft.map(t => taskRow(t, periodAt(t, TODAY))).join('')}` : ''}`;
}

/* 旅マップ：S字の道。自分の位置＝年間達成率、点線の円＝理想ペース、マイルストーン＝期限の位置 */
function roadPoints() {
  const x0 = 70, x1 = 270, r = 60, ys = [470, 350, 230, 110];
  const pts = [];
  const arc = (cx, cy, a0, a1) => { for (let i = 1; i <= 24; i++) { const a = a0 + (a1 - a0) * i / 24; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
  pts.push([x0, ys[0]]); pts.push([x1, ys[0]]);
  arc(x1, ys[0] - r, Math.PI / 2, -Math.PI / 2);          // 右で折り返し（上へ）
  pts.push([x0, ys[1]]);
  arc(x0, ys[1] - r, Math.PI / 2, Math.PI * 1.5);         // 左で折り返し
  pts.push([x1, ys[2]]);
  arc(x1, ys[2] - r, Math.PI / 2, -Math.PI / 2);
  pts.push([x0, ys[3]]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, L: cum[cum.length - 1] };
}
const ROAD = roadPoints();
function pointAt(f) {
  const d = clamp(f, 0, 1) * ROAD.L, { pts, cum } = ROAD;
  let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1, k = (d - cum[i - 1]) / seg;
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
}
const fracOfDn = dn => clamp((dn - DN0 + 1) / YLEN, 0, 1);
function journeyMap(markers, ideal, goals) {
  const one = markers.length === 1, prog = one ? markers[0].f : Math.max(...markers.map(m => m.f));
  const d = 'M' + ROAD.pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const [x, y] = pointAt(fracOfDn(monthStart(m) - 1));
    months.push(`<circle cx="${x}" cy="${y}" r="2.5" fill="#55585f"/><text class="mlabel" x="${x}" y="${y + 22}" text-anchor="middle">${m}月</text>`);
  }
  // マイルストーンを期限日ごとにまとめる
  const groups = {};
  for (const g of goals) { (groups[g.deadline] = groups[g.deadline] || []).push(g); }
  const bosses = Object.keys(groups).sort().map(dl => {
    const gs = groups[dl], dn = dnFrom(dl);
    const [x, y] = pointAt(fracOfDn(dn));
    const open = gs.filter(g => g.status === 'open');
    const cls = !open.length ? 'defeated' : (dn < TODAY ? 'overdue' : '');
    return `<g class="boss ${cls}" data-act="boss-group" data-dl="${dl}" transform="translate(${x.toFixed(1)},${(y - 20).toFixed(1)})">
      <title>${esc(fmtMD(dn))}期限のマイルストーン ${gs.length}件（達成${gs.length - open.length}）</title>
      <line class="stem" x1="0" y1="8" x2="0" y2="16"/>
      <rect class="dia" x="-7" y="-7" width="14" height="14" rx="1.5" transform="rotate(45)"/>
      ${!open.length ? '<path class="mk" d="M-3.5 0l2.5 2.5 4.5-5"/>' : dn < TODAY ? '<path class="mk" d="M-3 -3l6 6M3 -3l-6 6"/>' : ''}
      ${open.length > 1 ? `<text class="badgeT" x="13" y="-6">${open.length}</text>` : ''}
      <rect x="-16" y="-16" width="32" height="34" fill="transparent"/>
    </g>`;
  }).join('');
  const [gx, gy] = pointAt(ideal);
  // 自分の位置：ジャンルごとに色分けした丸（番号入り）。重なりにくいよう少しずつ上下にずらす
  const me = markers.slice().sort((a, b) => a.f - b.f).map((m, i) => {
    const g = genre(m.id), c = GENRE_HEX[m.id];
    let [x, y] = pointAt(m.f);
    if (!one) { // 道に対して垂直方向に並べる（重なり防止）
      const [ax, ay] = pointAt(Math.max(0, m.f - .004)), [bx, by] = pointAt(Math.min(1, m.f + .004));
      const len = Math.hypot(bx - ax, by - ay) || 1, off = (i - 1) * 21;
      x += -(by - ay) / len * off; y += (bx - ax) / len * off;
    }
    return `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><title>${esc(g.name)} ${pct(m.f, 1)}%</title>
      <circle r="10" fill="${c}" stroke="var(--surface)" stroke-width="2"/><text y="4" text-anchor="middle" font-size="10" font-weight="800" fill="#fff">${esc(g.num)}</text></g>`;
  }).join('');
  const roadColor = one ? GENRE_HEX[markers[0].id] : 'var(--accent)';
  return `<svg viewBox="0 0 340 520" role="img" aria-label="旅マップ：${markers.map(m => `${genre(m.id).name}${pct(m.f, 1)}%`).join('、')}、理想${pct(ideal, 1)}%">
    <text x="${ROAD.pts[0][0] - 6}" y="${ROAD.pts[0][1] + 30}" class="mlabel" text-anchor="middle">START</text>
    <path class="road-base" d="${d}"/>
    <path class="road-edge" d="${d}"/>
    <path class="road-done" d="${d}" pathLength="1000" stroke-dasharray="${(prog * 1000).toFixed(1)} 1000" style="stroke:${roadColor};opacity:${one ? 1 : .35}"/>
    ${months.join('')}
    <g transform="translate(${ROAD.pts[ROAD.pts.length - 1][0] - 44},${ROAD.pts[ROAD.pts.length - 1][1] - 12})" class="goalflag"><path d="M0 22V0M0 1h12l-2.5 4.5L12 10H0"/></g>
    <text x="${ROAD.pts[ROAD.pts.length - 1][0] - 40}" y="${ROAD.pts[ROAD.pts.length - 1][1] + 24}" class="mlabel" text-anchor="middle">GOAL</text>
    ${bosses}
    ${ideal > 0 ? `<circle class="ghost" cx="${gx}" cy="${gy}" r="11"/><text class="ghostT" x="${gx}" y="${gy + 24}" text-anchor="middle">理想</text>` : ''}
    ${me}
  </svg>
  <div class="legend">${markers.map(m => `<span><i style="background:${GENRE_HEX[m.id]}"></i>${esc(genre(m.id).num + genre(m.id).name)} ${pct(m.f, 1)}%</span>`).join('')}<span><i style="border:2px dashed var(--ink);width:8px;height:8px"></i>理想ペース</span>${[['', 'マイルストーン（期限の位置）'], ['defeated', '達成済み'], ['overdue', '期限切れ']].map(([c, n]) => `<span><svg class="lgd boss ${c}" viewBox="-10 -10 20 20"><rect class="dia" x="-6" y="-6" width="12" height="12" rx="1.5" transform="rotate(45)"/>${c === 'defeated' ? '<path class="mk" d="M-3 0l2 2 4-4"/>' : c === 'overdue' ? '<path class="mk" d="M-2.5 -2.5l5 5M2.5 -2.5l-5 5"/>' : ''}</svg>${n}</span>`).join('')}</div>`;
}

/* ---------- タスク ---------- */
const SEGS = [['day', '毎日'], ['week', '毎週'], ['month', '毎月'], ['other', 'その他']];
function viewTasks() {
  const v = UI.view;
  let lbl;
  if (UI.seg === 'day') lbl = `${fmtFull(v)}`;
  else if (UI.seg === 'week') { const ws = weekStartOf(v); lbl = `${fmtMD(ws)}（月）〜 ${fmtMD(ws + 6)}（日）`; }
  else if (UI.seg === 'month') lbl = `${parts(v).m}月`;
  else lbl = `季節・年間・期限つき`;
  const isNow = (UI.seg === 'day' && v === CUR()) || (UI.seg === 'week' && weekStartOf(v) === weekStartOf(CUR())) || (UI.seg === 'month' && parts(v).m === parts(CUR()).m) || UI.seg === 'other';
  let list = [];
  if (UI.seg === 'day') list = S.tasks.filter(t => (t.period === 'day' || t.period === '2day'));
  if (UI.seg === 'week') list = S.tasks.filter(t => t.period === 'week');
  if (UI.seg === 'month') list = S.tasks.filter(t => t.period === 'month');
  if (UI.seg === 'other') list = S.tasks.filter(t => ['season', 'year', 'once'].includes(t.period));
  const allRows = list.map(t => ({ t, p: periodAt(t, v) })).filter(x => isActiveIn(x.t, x.p));
  if (UI.seg === 'other') allRows.sort((a, b) => a.p[1] - b.p[1]);
  const isDone = r => getCount(r.t, r.p[0]) >= r.t.target;
  const leftOf = gid => allRows.filter(r => (gid === 'all' || r.t.genre === gid) && !isDone(r)).length;
  const rows = allRows.filter(r => inGenre(r.t));
  const byGenre = S.genres.map(g => ({ g, rows: rows.filter(r => r.t.genre === g.id) })).filter(x => x.rows.length);
  const doneN = rows.filter(isDone).length;
  return `
  ${pageHead('タスク', '毎日・毎週・毎月やること。やった分だけチェックすると、旅の道を進みます。前の日に戻ってつけることもできます。')}
  ${genreTabs(leftOf)}
  <p class="small muted" style="margin:-4px 4px 10px">数字＝この期間の残りタスク</p>
  <div class="seg">${SEGS.map(([k, n]) => `<button class="${UI.seg === k ? 'on' : ''}" data-act="seg" data-seg="${k}">${n}</button>`).join('')}</div>
  ${UI.seg !== 'other' ? `<div class="dnav">
    <button class="btn sm" data-act="dnav" data-d="-1"><svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div class="lbl"><label class="dpk">${esc(lbl)} <svg class="ico" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="1.5"/><path d="M4 10h16M8 3v4M16 3v4"/></svg><input type="date" id="dpick" value="${strOf(v)}" min="${strOf(DN0)}" max="${strOf(CUR())}" aria-label="日付を選ぶ"></label><small>${isNow ? '今' : `<a href="#" data-act="dnav-today" style="color:var(--accent)">今日に戻る</a>`}・${doneN}/${rows.length} 完了</small></div>
    <button class="btn sm" data-act="dnav" data-d="1"><svg class="ico" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
  </div>` : `<p class="muted small" style="margin:0 4px 10px">${doneN}/${rows.length} 完了。期限つきは1回やれば完了です。</p>`}
  ${byGenre.length ? byGenre.map(x => `<div class="tgroup">${genreHead(x.g, `${x.rows.filter(isDone).length}/${x.rows.length} 完了`)}${x.rows.map(r => taskRow(r.t, r.p)).join('')}</div>`).join('') : `<div class="empty">この期間のタスクはありません</div>`}
  <button class="btn block" data-act="task-new">＋ タスクを追加</button>`;
}
function taskRow(t, p) {
  if (!p) return '';
  const c = getCount(t, p[0]);
  const full = c >= t.target;
  const future = p[0] > TODAY;
  const per = t.period === 'once' ? `期限 ${fmtMD(p[1])}` + (p[1] < TODAY && !full ? '（期限切れ）' : '') : PERIOD[t.period].label + (t.target > 1 ? ` ${t.target}${t.unit}` : '');
  const ctl = t.target === 1
    ? `<button class="chk ${full ? 'on' : ''}" data-act="toggle" data-id="${t.id}" data-k="${p[0]}" ${future ? 'disabled' : ''} aria-label="${full ? '完了を取り消す' : '完了にする'}">${full ? '✓' : ''}</button>`
    : `<div class="ctr ${full ? 'full' : ''}"><button data-act="dec" data-id="${t.id}" data-k="${p[0]}" ${future || c <= 0 ? 'disabled' : ''} aria-label="減らす">－</button><span class="v">${c}<small>/${t.target}</small></span><button data-act="inc" data-id="${t.id}" data-k="${p[0]}" ${future ? 'disabled' : ''} aria-label="増やす">＋</button></div>`;
  return `<div class="task ${full ? 'done' : ''}" style="--gc:${GENRE_VAR[t.genre] || '#666'}">
    <div class="body">
      <div class="ttl">${esc(t.title)}</div>
      <div class="meta"><span class="sub">${esc(t.sub || genre(t.genre).name)}</span><span>${esc(per)}</span>${t.min ? `<span>${esc(t.min)}</span>` : ''}${t.status === 'ended' ? '<span>（終了）</span>' : ''}</div>
    </div>
    ${ctl}
    <button class="edit" data-act="task-edit" data-id="${t.id}" aria-label="編集">⋯</button>
  </div>`;
}

/* ---------- マイルストーン ---------- */
function goalRate(g) { const ts = tasksOfGoal(g.id); return ts.length ? rateOf(ts, CUR()) : null; }
function viewBosses() {
  const openOf = gid => S.goals.filter(g => g.status === 'open' && (gid === 'all' || g.genre === gid)).length;
  const goals = S.goals.filter(inGenre);
  const open = goals.filter(g => g.status === 'open').sort((a, b) => a.deadline.localeCompare(b.deadline));
  const over = open.filter(g => dnFrom(g.deadline) < TODAY);
  const active = open.filter(g => dnFrom(g.deadline) >= TODAY);
  const done = goals.filter(g => g.status !== 'open').sort((a, b) => (b.defeatedAt || '').localeCompare(a.defeatedAt || ''));
  // 「すべて」のときはジャンルごとに見出しを付けて並べる
  const list = arr => UI.genre !== 'all' ? arr.map(bossCard).join('')
    : S.genres.map(g => { const a = arr.filter(x => x.genre === g.id); return a.length ? genreHead(g, `${a.length}件`) + a.map(bossCard).join('') : ''; }).join('');
  return `
  ${pageHead('マイルストーン', '期限つきの目標。旅の道の、期限の位置に置かれています。力がついたら期限前でも達成できます。')}
  ${genreTabs(openOf)}
  <p class="muted small" style="margin:-4px 4px 12px">数字＝挑戦中のマイルストーン</p>
  ${over.length ? `<h2>💢 期限切れ（${over.length}）</h2>${list(over)}` : ''}
  <h2>👹 挑戦中（${active.length}）</h2>
  ${active.length ? list(active) : '<div class="empty">挑戦中のマイルストーンはありません</div>'}
  <button class="btn block" data-act="goal-new">＋ マイルストーンを追加</button>
  ${done.length ? `<h2>🏆 達成済み・完了（${done.length}）</h2>${list(done)}` : ''}`;
}
function bossCard(g) {
  const dn = dnFrom(g.deadline), left = dn - TODAY;
  const r = goalRate(g);
  const isOpen = g.status === 'open';
  const timeFrac = fracOfDn(dn);
  let pill;
  if (!isOpen) pill = `<span class="pill ok">🏆 ${g.status === 'ended' ? '達成・終了' : '達成'} ${g.defeatedAt ? fmtMD(dnFrom(g.defeatedAt)) : ''}</span>`;
  else if (left < 0) pill = `<span class="pill crit">⛔ 期限切れ ${-left}日</span>`;
  else if (left <= 14) pill = `<span class="pill warn">⚠️ あと${left}日</span>`;
  else pill = `<span class="pill">あと${left}日</span>`;
  return `<div class="card boss-card ${isOpen ? '' : 'defeated'}" style="--gc:${GENRE_VAR[g.genre]}">
    <div class="top"><div class="em">${isOpen ? (left < 0 ? '💢' : '👹') : '🏆'}</div>
      <div style="flex:1;min-width:0"><div class="ttl">${esc(g.title)}</div>
      <div class="meta"><span class="pill g">${esc(g.sub || genre(g.genre).name)}</span> 期限 ${fmtMD(dn)} ${pill}</div></div>
      <button class="edit" data-act="goal-edit" data-id="${g.id}" aria-label="編集" style="background:none;border:0;color:var(--ink-2);font-size:18px">⋯</button></div>
    ${metricRows(g)}
    ${r ?`<div style="margin-top:10px"><div class="row small"><span class="muted">関連タスクの達成率</span><span class="spacer"></span><b>${pct(r.progress)}%</b><span class="muted">/ 道の位置 ${pct(timeFrac)}%</span></div>
      <div class="pbar" style="margin-top:4px"><i style="width:${pct(Math.min(1, r.progress))}%"></i><span class="tick" style="left:${pct(timeFrac)}%" title="期限の位置"></span></div></div>` : '<div class="small muted" style="margin-top:8px">関連タスクなし</div>'}
    ${(g.history || []).length ? `<div class="small muted" style="margin-top:6px">${g.history.map(h => esc(h.text)).join(' / ')}</div>` : ''}
    ${isOpen ? `<div class="btnrow" style="margin-top:12px">
      <button class="btn pri" data-act="defeat" data-id="${g.id}">⚔️ 達成した！</button>
      ${left < 0 ? `<button class="btn" data-act="retry" data-id="${g.id}">再挑戦の期限を決める</button>` : ''}
    </div>` : ''}
  </div>`;
}

/* ---------- 記録 ---------- */
function viewRecords() {
  const segs = [['chart', 'グラフ'], ['review', '振り返り']];
  const body = UI.rec === 'review' ? viewReview() : viewCharts();
  return `  ${pageHead('記録', '積み上げの成果を確かめる場所。年・月・週の達成率と、月末の振り返り。')}<div class="seg">${segs.map(([k, n]) => `<button class="${UI.rec === k ? 'on' : ''}" data-act="rec" data-rec="${k}">${n}</button>`).join('')}</div>${body}`;
}
function paceGap(r) {
  // 理想ペースとの差を「日数」で表す（＋なら先行、－なら遅れ）
  const elapsed = CUR() - DN0 + 1, perDay = r.ideal / elapsed;
  return perDay > 0 ? (r.progress - r.ideal) / perDay : 0;
}
function weekRates(TS) {
  const cur = CUR(), out = [];
  for (let ws = weekStartOf(DN0); ws <= weekStartOf(cur); ws += 7) {
    const r = rangeRate(TS, Math.max(ws, DN0), Math.min(ws + 6, DNEND));
    out.push({ ws, r: r === null ? 0 : r, now: ws === weekStartOf(cur) });
  }
  return out;
}
function viewCharts() {
  const gid = UI.genre, TS = tasksIn(gid), before = TODAY < DN0;
  const o = rateOf(TS, CUR()), L = level(xpTotal(gid)), gap = paceGap(o);
  const wk = before ? [] : weekRates(TS), thisW = wk.length ? wk[wk.length - 1].r : 0;
  const thisM = before ? 0 : (rangeRate(TS, monthStart(parts(CUR()).m), monthEnd(parts(CUR()).m)) || 0);
  const rateTab = id => (before ? '0' : pct(rateOf(tasksIn(id), CUR()).progress)) + '%';
  const color = gid === 'all' ? '#b4b4ba' : GENRE_VAR[gid];
  const rows = gid === 'all' ? S.genres.map(g => g.id) : [gid];
  return `
  ${genreTabs(rateTab)}
  <div class="tiles">
    <div class="tile"><div class="k">年間の達成率</div><div class="v">${before ? '0.0' : pct(o.progress, 1)}<small>% / 理想 ${before ? '0.0' : pct(o.ideal, 1)}%</small></div></div>
    <div class="tile"><div class="k">理想ペースとの差</div><div class="v" style="color:${before ? 'var(--ink)' : gap < -0.5 ? '#f07a7b' : '#3ccf55'}">${before ? '—' : gap < -0.5 ? `${(-gap).toFixed(1)}<small>日 遅れ ⛔</small>` : gap > 0.5 ? `${gap.toFixed(1)}<small>日 先行 ✅</small>` : '<small>ペースどおり ✅</small>'}</div></div>
    <div class="tile"><div class="k">今月 / 今週の達成率</div><div class="v">${before ? '—' : pct(thisM)}<small>${before ? '' : '% / 今週 ' + pct(thisW) + '%'}</small></div></div>
    <div class="tile"><div class="k">${esc(genreLabel(gid))}のレベル</div><div class="v">${L.lv}<small>次まで ${pct(L.frac)}%</small></div></div>
  </div>
  <div class="card">
    <b>週ごとの達成率</b>
    <p class="small muted" style="margin:2px 0 6px">1本＝1週間。その週にやるべきタスクを何%できたか。点線は目安の80%。</p>
    ${before ? '<div class="empty">2027年1月から記録されます</div>' : weekChart(wk, color)}
  </div>
  <div class="card">
    <b>月ごとの達成率</b>
    <p class="small muted" style="margin:2px 0 6px">1本＝1か月。その月にやるべきタスクを何%できたか。</p>
    ${before ? '<div class="empty">2027年1月から記録されます</div>' : monthChart(monthRates(TS), color)}
  </div>
  <div class="card">
    <b>年末までの道のり</b>
    <p class="small muted" style="margin:2px 0 10px">バー＝今の達成率（年末で100%）。白い線＝今日の時点で本来いるべき位置。</p>
    ${rows.map(id => { const r = rateOf(tasksIn(id), CUR()), g = genre(id), gp = paceGap(r);
      return `<div class="gbar" style="--gc:${GENRE_VAR[id]}"><div class="row"><span>${esc(g.num + ' ' + g.name)}</span><span class="spacer"></span><b>${before ? '0' : pct(r.progress, 1)}%</b><span class="small" style="color:${before ? 'var(--ink-2)' : gp < -0.5 ? '#f07a7b' : 'var(--ink-2)'}">${before ? '' : gp < -0.5 ? `⛔ ${(-gp).toFixed(1)}日遅れ` : '✅ 順調'}</span></div><div class="pbar"><i style="width:${before ? 0 : pct(Math.min(1, r.progress))}%"></i><span class="tick" style="left:${before ? 0 : pct(r.ideal)}%"></span></div></div>`; }).join('')}
  </div>
  <div class="card">
    <b>マイルストーンの成否</b>
    <table class="tbl" style="margin-top:6px"><tr><th>ジャンル</th><th style="text-align:right">🏆 達成</th><th style="text-align:right">💢 期限切れ</th><th style="text-align:right">👹 挑戦中</th></tr>
    ${rows.map(id => { const b = bossTally(id); return `<tr><td>${esc(genre(id).num + ' ' + genre(id).name)}</td><td class="n">${b.defeated}</td><td class="n">${b.missed}</td><td class="n">${b.open}</td></tr>`; }).join('')}
    ${gid === 'all' ? (() => { const b = bossTally('all'); return `<tr><td><b>合計</b></td><td class="n"><b>${b.defeated}</b></td><td class="n"><b>${b.missed}</b></td><td class="n"><b>${b.open}</b></td></tr>`; })() : ''}
    </table>
  </div>`;
}
/* 棒グラフ（0〜100%、1軸）。横軸は1年分で固定。items: [{r, now, tip}] */
const CH = { W: 340, H: 200, l: 34, r: 10, t: 14, b: 24 };
window._ch = {};
function barChart(id, items, n, xticks, color, aria) {
  const pw = CH.W - CH.l - CH.r, band = pw / n, bw = Math.max(2, Math.min(band - 2, 18));
  const X = i => CH.l + i * band;
  const Y = v => CH.t + (1 - v) * (CH.H - CH.t - CH.b);
  const base = Y(0);
  const grid = [0, .5, 1].map(v => `<line class="${v === 0 ? 'axis' : 'grid'}" x1="${CH.l}" x2="${CH.W - CH.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tickT" x="${CH.l - 6}" y="${Y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join('');
  const xt = xticks.map(([i, t]) => `<text class="tickT" x="${X(i) + band / 2}" y="${CH.H - 7}" text-anchor="middle">${t}</text>`).join('');
  const bars = items.map((w, i) => {
    const h = Math.max(0, base - Y(w.r));
    return h > 0 ? `<rect x="${(X(i) + (band - bw) / 2).toFixed(1)}" y="${Y(w.r).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(2, bw / 2)}" fill="${color}" opacity="${w.now ? .55 : 1}"/>` : '';
  }).join('');
  const li = items.length - 1, last = items[li];
  window._ch[id] = { items, X, Y, band };
  return `<div class="chart" data-ch="${id}"><svg viewBox="0 0 ${CH.W} ${CH.H}" role="img" aria-label="${esc(aria)}">
    ${grid}${xt}
    <line x1="${CH.l}" x2="${CH.W - CH.r}" y1="${Y(.8)}" y2="${Y(.8)}" class="ideal"/><text class="lab2" x="${CH.W - CH.r}" y="${Y(.8) - 4}" text-anchor="end">目安 80%</text>
    ${bars}
    ${last ? `<text class="lab" x="${X(li) + band / 2 + bw / 2 + 3}" y="${Y(last.r) + 4}" text-anchor="start">${pct(last.r)}%</text>` : ''}
    <rect class="xh" y="${CH.t}" height="${CH.H - CH.t - CH.b}" width="${band}" fill="var(--ink)" opacity=".08" style="display:none"/>
    <rect class="hit" x="${CH.l}" y="0" width="${pw}" height="${CH.H}" fill="transparent"/>
  </svg><div class="tip" style="display:none"></div></div>`;
}
function bindCharts() {
  document.querySelectorAll('.chart[data-ch]').forEach(box => {
    const D = window._ch[box.dataset.ch]; if (!D) return;
    const svg = box.querySelector('svg'), hit = box.querySelector('.hit'), xh = box.querySelector('.xh'), tip = box.querySelector('.tip');
    const move = ev => {
      const e = ev.touches ? ev.touches[0] : ev, pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const i = clamp(Math.floor((p.x - CH.l) / D.band), 0, D.items.length - 1), w = D.items[i];
      if (!w) return;
      xh.style.display = ''; xh.setAttribute('x', D.X(i));
      const sc = svg.getBoundingClientRect().width / CH.W;
      tip.style.display = ''; tip.style.left = ((D.X(i) + D.band / 2) * sc) + 'px'; tip.style.top = (D.Y(Math.max(w.r, .3)) * sc - 8) + 'px';
      tip.innerHTML = `${w.tip}<br>達成率 <b>${pct(w.r)}%</b>`;
    };
    const out = () => { xh.style.display = 'none'; tip.style.display = 'none'; };
    hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move); hit.addEventListener('pointerleave', out);
    hit.addEventListener('touchmove', move, { passive: true });
  });
}
function weekChart(wk, color) {
  const w0 = weekStartOf(DN0);
  const items = wk.map(w => ({ r: w.r, now: w.now, tip: `${fmtMD(Math.max(w.ws, DN0))}〜${fmtMD(Math.min(w.ws + 6, DNEND))}${w.now ? '（今週・途中）' : ''}` }));
  return barChart('wk', items, 53, [1, 4, 7, 10].map(m => [Math.floor((monthStart(m) - w0) / 7), `${m}月`]), color, '週ごとの達成率');
}
function monthRates(TS) {
  const cur = CUR(), out = [];
  for (let m = 1; m <= parts(cur).m; m++) {
    const r = rangeRate(TS, monthStart(m), monthEnd(m));
    out.push({ m, r: r === null ? 0 : r, now: m === parts(cur).m });
  }
  return out;
}
function monthChart(mo, color) {
  const items = mo.map(x => ({ r: x.r, now: x.now, tip: `${x.m}月${x.now ? '（今月・途中）' : ''}` }));
  return barChart('mo', items, 12, [0, 2, 4, 6, 8, 10].map(i => [i, `${i + 1}月`]), color, '月ごとの達成率');
}

/* ---------- 数値で測るマイルストーン（ベンチの重さ・フォロワー数・読んだ冊数など） ---------- */
const metricsOf = gid => S.metrics.filter(m => m.goal === gid);
const metricLog = m => S.metricLog.filter(x => x.m === m.id).sort((a, b) => a.date.localeCompare(b.date));
function metricNow(m) { const lg = metricLog(m); return lg.length ? lg[lg.length - 1].v : m.start; }
function metricFrac(m) {
  if (m.target == null || m.target === m.start) return null;
  return clamp((metricNow(m) - m.start) / (m.target - m.start), 0, 1);
}
const numFmt = v => Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
/* マイルストーンのカードに出す「現在 117.5kg ／ 目標 130kg」とバー */
function metricRows(g) {
  const ms = metricsOf(g.id); if (!ms.length) return '';
  return `<div class="mrows">${ms.map(m => { const f = metricFrac(m), now = metricNow(m);
    return `<div class="mrow" data-act="metric" data-id="${m.id}">
      <div class="row small">${ms.length > 1 ? `<span class="mname">${esc(m.name.replace(/（.*?）/g, ''))}</span>` : '<span class="muted">現在</span>'}<span class="spacer"></span>
        <span class="nw"><b class="mnow">${esc(numFmt(now))}</b>${esc(m.unit)}</span><span class="muted nw">／ 目標 ${m.target == null ? '—' : esc(numFmt(m.target)) + esc(m.unit)}</span></div>
      ${f !== null ? `<div class="pbar" style="margin-top:5px"><i style="width:${pct(f)}%"></i></div>` : ''}
    </div>`; }).join('')}
    ${g.status === 'open' ? `<button class="btn sm" data-act="metric" data-id="${ms[0].id}" style="margin-top:8px">数値を更新</button>` : ''}
  </div>`;
}
/* 数値の詳細（推移グラフ・更新・一覧）はシートで開く */
function metricSheet(m) {
  const g = goalById(m.goal) || {}, color = GENRE_HEX[g.genre] || GENRE_HEX.work;
  const lg = metricLog(m);
  const pts = [{ date: strOf(DN0), v: m.start, base: true }, ...lg];
  const vals = pts.map(p => p.v).concat(m.target != null ? [m.target] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals); if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const X = d => CH.l + (clamp(dnFrom(d), DN0, DNEND) - DN0) / (YLEN - 1) * (CH.W - CH.l - CH.r);
  const Y = v => CH.t + (1 - (v - lo) / (hi - lo)) * (CH.H - CH.t - CH.b);
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const line = 'M' + pts.map(p => `${X(p.date).toFixed(1)} ${Y(p.v).toFixed(1)}`).join(' L');
  const siblings = metricsOf(m.goal);
  return `<h3>${esc(m.name)}</h3>
  <p class="muted small" style="margin:0">${esc(g.title || '')}</p>
  ${siblings.length > 1 ? `<div class="mtabs">${siblings.map(x => `<button class="${x.id === m.id ? 'on' : ''}" data-act="metric" data-id="${x.id}">${esc(x.name.replace(/（.*?）/g, ''))}</button>`).join('')}</div>` : ''}
  <div class="form" style="margin-top:6px"><div class="two">
    <div><label>日付</label><input type="date" id="mDate" value="${strOf(clamp(TODAY, DN0 - 30, DNEND))}"></div>
    <div><label>今の数値（${esc(m.unit) || '値'}）</label><input type="number" id="mVal" step="any" inputmode="decimal" placeholder="${esc(metricNow(m))}"></div></div>
    <div style="height:10px"></div><button class="btn pri block" data-act="metric-add" data-id="${m.id}">更新する</button>
  </div>
  <div class="chart" style="margin-top:14px"><svg viewBox="0 0 ${CH.W} ${CH.H}" role="img" aria-label="${esc(m.name)}の推移">
    ${ticks.map(v => `<line class="grid" x1="${CH.l}" x2="${CH.W - CH.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tickT" x="${CH.l - 6}" y="${Y(v) + 3}" text-anchor="end">${esc(numFmt(Math.round(v)))}</text>`).join('')}
    <line class="axis" x1="${CH.l}" x2="${CH.W - CH.r}" y1="${CH.H - CH.b}" y2="${CH.H - CH.b}"/>
    ${[1, 4, 7, 10].map(mm => `<text class="tickT" x="${X(strOf(monthStart(mm)))}" y="${CH.H - 7}" text-anchor="middle">${mm}月</text>`).join('')}
    ${m.target != null ? `<line x1="${CH.l}" x2="${CH.W - CH.r}" y1="${Y(m.target)}" y2="${Y(m.target)}" class="ideal"/><text class="lab2" x="${CH.W - CH.r}" y="${Y(m.target) - 5}" text-anchor="end">目標 ${esc(numFmt(m.target))}${esc(m.unit)}</text>` : ''}
    <path class="series" stroke="${color}" d="${line}"/>
    ${pts.map(p => `<circle class="dot" cx="${X(p.date)}" cy="${Y(p.v)}" r="4.5" fill="${color}"><title>${esc(p.base ? '開始時点' : p.date)}：${esc(numFmt(p.v))}${esc(m.unit)}</title></circle>`).join('')}
  </svg></div>
  <table class="tbl" style="margin-top:10px"><tr><th>日付</th><th style="text-align:right">数値</th><th></th></tr>
    ${lg.slice().reverse().map(x => `<tr><td>${esc(x.date)}</td><td class="n">${esc(numFmt(x.v))}${esc(m.unit)}</td><td style="text-align:right"><button class="btn sm danger" data-act="metric-del" data-id="${esc(x.id)}">削除</button></td></tr>`).join('')}
    <tr><td class="muted">開始時点</td><td class="n">${esc(numFmt(m.start))}${esc(m.unit)}</td><td></td></tr>
  </table>
  <div class="acts"><button class="btn" data-act="metric-edit" data-id="${m.id}">項目を編集</button><button class="btn" data-act="close">閉じる</button></div>`;
}
function viewReview() {
  const cm = TODAY < DN0 ? 1 : parts(CUR()).m;
  if (!UI.month) UI.month = cm;
  const m = UI.month, ms = monthStart(m), me = monthEnd(m);
  const key = `${YEAR}-${String(m).padStart(2, '0')}`;
  const rv = S.reviews[key] || {};
  const groups = [['毎日', ['day', '2day']], ['毎週', ['week']], ['毎月', ['month']], ['その他', ['season', 'year', 'once']]];
  const rows = groups.map(([n, ps]) => [n, rangeRate(S.tasks.filter(t => ps.includes(t.period)), ms, Math.min(me, CUR()))]);
  const all = rangeRate(S.tasks, ms, Math.min(me, CUR()));
  const weak = S.tasks.map(t => ({ t, st: rangeStats(t, ms, Math.min(me, CUR())) })).filter(x => x.st.exp > 0 && x.st.ach / x.st.exp < 0.5).sort((a, b) => a.st.ach / a.st.exp - b.st.ach / b.st.exp);
  const defeated = S.goals.filter(g => g.defeatedAt && dnFrom(g.defeatedAt) >= ms && dnFrom(g.defeatedAt) <= me);
  const notStarted = ms > TODAY;
  return `
  <div class="dnav"><button class="btn sm" data-act="rmonth" data-d="-1" ${m <= 1 ? 'disabled' : ''}><svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><div class="lbl">${m}月の振り返り<small>${rv.done ? '✓ 完了' : '未完了'}</small></div><button class="btn sm" data-act="rmonth" data-d="1" ${m >= 12 ? 'disabled' : ''}><svg class="ico" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div>
  ${notStarted ? '<div class="empty">この月はまだ始まっていません</div>' : `
  <p class="small muted" style="margin:0 4px 10px">月末に、この月を自分の言葉で振り返る場所です。達成率の数字は「グラフ」にまとめています。</p>
  <div class="card"><b>崩れたタスク（達成率50%未満）</b>
    ${weak.length ? `<table class="tbl" style="margin-top:6px">${weak.slice(0, 10).map(x => `<tr><td>${esc(x.t.title)}</td><td class="n">${pct(x.st.ach / x.st.exp)}%</td></tr>`).join('')}</table>${weak.length > 10 ? `<p class="small muted">ほか${weak.length - 10}件</p>` : ''}` : '<p class="small muted">なし。いい月です</p>'}</div>
  <div class="card"><b>この月に達成したマイルストーン</b><p class="small" style="margin:6px 0 0">${defeated.length ? defeated.map(g => '🏆 ' + esc(g.title)).join('<br>') : '<span class="muted">なし</span>'}</p></div>
  <div class="card"><b>🤖 AIコーチのコメント</b><p class="small muted" style="margin:6px 0 0">AI（Claude API）とつなぐ次の段階で、この月の記録を読んでコメントする機能を追加します。</p></div>
  <div class="card form"><b>自分の振り返り</b>
    <label>良かったこと</label><textarea id="rvGood">${esc(rv.good || '')}</textarea>
    <label>崩れたこと・原因</label><textarea id="rvBad">${esc(rv.bad || '')}</textarea>
    <label>来月直すこと（1つ）</label><textarea id="rvNext">${esc(rv.next || '')}</textarea>
    <div style="height:12px"></div>
    <button class="btn pri block" data-act="review-save" data-key="${key}">${rv.done ? '振り返りを更新する' : '振り返りを完了する'}</button>
  </div>`}`;
}

/* ---------- 設定 ---------- */
function viewSettings() {
  const wk = TODAY >= DN0 ? (() => { const ws = weekStartOf(CUR()) - 7; return ws + 6 >= DN0 ? rangeRate(S.tasks, Math.max(ws, DN0), ws + 6) : null; })() : null;
  const mo = TODAY >= DN0 && parts(CUR()).m > 1 ? rangeRate(S.tasks, monthStart(parts(CUR()).m - 1), monthEnd(parts(CUR()).m - 1)) : null;
  return `
  ${pageHead('設定', 'ご褒美・格言・データの管理。')}
  <h2>🎁 ご褒美</h2>
  <div class="card">
    <p class="small muted" style="margin-top:0">先週の達成率 <b>${wk === null ? '—' : pct(wk) + '%'}</b>・先月の達成率 <b>${mo === null ? '—' : pct(mo) + '%'}</b></p>
    ${S.rewards.map(r => { const v = r.type === 'week' ? wk : mo; const ok = v !== null && v * 100 >= r.threshold;
      return `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--grid)"><span style="font-size:20px">${ok ? '🎁' : '🔒'}</span><div style="flex:1"><div>${esc(r.title)}</div><div class="small muted">${r.type === 'week' ? '先週' : '先月'}の達成率 ${r.threshold}%以上で解放 ${ok ? '→ <b style="color:var(--accent)">解放！</b>' : ''}</div></div><button class="btn sm danger" data-act="reward-del" data-id="${r.id}">削除</button></div>`; }).join('') || '<p class="small muted">まだありません</p>'}
    <div class="form"><div class="two"><div><label>条件</label><select id="rwType"><option value="week">先週の達成率</option><option value="month">先月の達成率</option></select></div><div><label>しきい値（%）</label><input type="number" id="rwTh" value="80" min="1" max="100"></div></div>
    <label>ご褒美の内容</label><input type="text" id="rwTitle" placeholder="例）好きなカフェに行く">
    <div style="height:10px"></div><button class="btn block" data-act="reward-add">ご褒美を追加</button></div>
  </div>
  <h2>格言・座右の銘・ロールモデル</h2>
  <div class="card row"><span class="small muted" style="flex:1">ホームの一番上に表示されます。ホームの格言を押しても編集できます。</span><button class="btn sm" data-act="inspire-edit">編集</button></div>
  <h2>💾 データ</h2>
  <div class="card">
    <p class="small muted" style="margin-top:0">記録はいま、この端末の中だけに保存されています。機種変更に備えて、ときどき書き出してください（ネット上への保存は次の段階で追加します）。</p>
    <div class="btnrow"><button class="btn" data-act="export">書き出す（バックアップ）</button><button class="btn" data-act="import">読み込む</button></div>
    <div style="height:10px"></div>
    <button class="btn danger sm" data-act="reset">すべてのデータを消す</button>
  </div>
  <p class="small muted" style="text-align:center">JOURNEY 2027 ・ v0.1（端末内保存版）</p>`;
}

/* =========================================================
   モーダル（タスク・マイルストーンの編集、達成の流れ）
   ========================================================= */
function openModal(html) { const m = $('#modal'); m.querySelector('.sheet').innerHTML = deco(html); m.hidden = false; }
function closeModal() { $('#modal').hidden = true; }
function toast(msg) { const t = $('#toast'); t.textContent = plain(msg); t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200); }

function genreOptions(sel) { return S.genres.map(g => `<option value="${g.id}" ${g.id === sel ? 'selected' : ''}>${esc(g.num + ' ' + g.name)}</option>`).join(''); }
function taskForm(t) {
  const isNew = !t; t = t || { genre: UI.genre === 'all' ? 'work' : UI.genre, period: 'day', target: 1, unit: '回', goals: [] };
  const goals = S.goals.filter(g => g.status === 'open' || (t.goals || []).includes(g.id));
  openModal(`<h3>${isNew ? 'タスクを追加' : 'タスクを編集'}</h3>
  <div class="form" id="tf">
    <label>タスク名</label><input type="text" name="title" value="${esc(t.title || '')}">
    <div class="two"><div><label>ジャンル</label><select name="genre">${genreOptions(t.genre)}</select></div><div><label>分類（例：IT、肌）</label><input type="text" name="sub" value="${esc(t.sub || '')}"></div></div>
    <div class="two"><div><label>頻度</label><select name="period">${Object.entries(PERIOD).map(([k, v]) => `<option value="${k}" ${k === t.period ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
      <div><label>1期間の目標</label><div class="row"><input type="number" name="target" min="1" value="${esc(t.target)}" style="width:50%"><input type="text" name="unit" value="${esc(t.unit)}" style="width:50%"></div></div></div>
    <div class="two"><div><label>開始日（空欄＝1/1から）</label><input type="date" name="start" value="${esc(t.start || '')}"></div><div><label>期限（期限つきのみ）</label><input type="date" name="deadline" value="${esc(t.deadline || '')}"></div></div>
    <label>対象の月（例：12,1,2,3。空欄＝通年）</label><input type="text" name="months" value="${esc((t.months || []).join(','))}">
    <label>最低ライン・メモ</label><input type="text" name="min" value="${esc(t.min || '')}">
    <label>つながるマイルストーン</label><div class="chks">${goals.map(g => `<label><input type="checkbox" name="goal" value="${g.id}" ${(t.goals || []).includes(g.id) ? 'checked' : ''}> ${esc(g.title)}</label>`).join('') || '<span class="small muted">マイルストーンがありません</span>'}</div>
  </div>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="task-save" data-id="${isNew ? '' : t.id}">保存</button></div>
  ${isNew ? '' : `<div class="btnrow" style="margin-top:14px">${t.status === 'ended' ? `<button class="btn sm" data-act="task-reopen" data-id="${t.id}">再開する</button>` : `<button class="btn sm" data-act="task-end" data-id="${t.id}">このタスクを終える（今日まで）</button>`}<button class="btn sm danger" data-act="task-del" data-id="${t.id}">削除</button></div>`}`);
}
function readForm(sel) {
  const root = $(sel), o = {};
  root.querySelectorAll('input,select,textarea').forEach(el => {
    if (el.type === 'checkbox') { if (el.checked) (o[el.name] = o[el.name] || []).push(el.value); }
    else o[el.name] = el.value.trim();
  });
  return o;
}
function goalForm(g) {
  const isNew = !g; g = g || { genre: UI.genre === 'all' ? 'work' : UI.genre, deadline: strOf(DNEND) };
  openModal(`<h3>${isNew ? 'マイルストーンを追加' : 'マイルストーンを編集'}</h3>
  <div class="form" id="gf">
    <label>目標</label><input type="text" name="title" value="${esc(g.title || '')}">
    <div class="two"><div><label>ジャンル</label><select name="genre">${genreOptions(g.genre)}</select></div><div><label>分類</label><input type="text" name="sub" value="${esc(g.sub || '')}"></div></div>
    <label>期限</label><input type="date" name="deadline" value="${esc(g.deadline)}">
  </div>
  ${isNew ? '' : `<div class="form"><label>数値で測る項目（数字で達成を判断できるマイルストーンだけ）</label>
    ${metricsOf(g.id).map(m => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--grid)"><span style="flex:1;font-size:13px">${esc(m.name)}<span class="muted small">　${esc(numFmt(m.start))} → ${m.target == null ? '—' : esc(numFmt(m.target))}${esc(m.unit)}</span></span><button class="btn sm" data-act="metric-edit" data-id="${m.id}">編集</button></div>`).join('')}
    <button class="btn sm" data-act="metric-new" data-goal="${g.id}" style="margin-top:8px">＋ 数値で測る項目を追加</button></div>`}
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="goal-save" data-id="${isNew ? '' : g.id}">保存</button></div>
  ${isNew ? '' : `<div class="btnrow" style="margin-top:14px"><button class="btn sm danger" data-act="goal-del" data-id="${g.id}">削除</button></div>`}`);
}
function defeatFlow(g) {
  openModal(`<h3>⚔️ ${esc(g.title)}</h3>
  <p class="muted small">達成おめでとう！ 達成した日を記録して、次にどうするかを選んでください。</p>
  <div class="form"><label>達成した日</label><input type="date" id="dfDate" value="${strOf(clamp(TODAY, DN0 - 60, DNEND + 60))}"></div>
  <button class="choice" data-act="defeat-up" data-id="${g.id}"><b>⬆️ レベルアップ</b><span>次の目標（マイルストーン）を立てる。つながっているタスクは引き継げます</span></button>
  <button class="choice" data-act="defeat-end" data-id="${g.id}"><b>🏁 終える</b><span>この分野はここで完了。タスクも一緒に終えられます（達成率の計算から外れます）</span></button>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button></div>`);
}
function defeatUpForm(g, date) {
  const ts = tasksOfGoal(g.id);
  openModal(`<h3>⬆️ レベルアップ</h3>
  <p class="muted small">「${esc(g.title)}」の次の目標を決めよう。</p>
  <div class="form" id="uf">
    <label>次の目標</label><input type="text" name="title" placeholder="例）TOEIC 900点以上">
    <label>期限</label><input type="date" name="deadline" value="${strOf(DNEND)}">
    <label>引き継ぐタスク（チェックを外すと、そのタスクは終了）</label>
    <div class="chks">${ts.map(t => `<label><input type="checkbox" name="keep" value="${t.id}" checked> ${esc(t.title)}</label>`).join('') || '<span class="small muted">つながっているタスクはありません</span>'}</div>
  </div>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="defeat-up-save" data-id="${g.id}" data-date="${esc(date)}">決定</button></div>`);
}
function defeatEndForm(g, date) {
  const ts = tasksOfGoal(g.id);
  openModal(`<h3>🏁 終える</h3>
  <p class="muted small">「${esc(g.title)}」を完了にします。一緒に終えるタスクを選んでください（ほかのマイルストーンにもつながるタスクは、最初はチェックなし）。</p>
  <div class="form" id="ef"><div class="chks">${ts.map(t => { const shared = (t.goals || []).some(id => id !== g.id && (goalById(id) || {}).status === 'open');
    return `<label><input type="checkbox" name="end" value="${t.id}" ${shared ? '' : 'checked'}> ${esc(t.title)}${shared ? ' <span class="muted small">（ほかのマイルストーンにもつながる）</span>' : ''}</label>`; }).join('') || '<span class="small muted">つながっているタスクはありません</span>'}</div></div>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="defeat-end-save" data-id="${g.id}" data-date="${esc(date)}">完了にする</button></div>`);
}
function endTask(t, dateStr) { t.status = 'ended'; t.end = dateStr; }
function markDefeated(g, date, kind) {
  g.status = kind === 'end' ? 'ended' : 'defeated'; g.defeatedAt = date;
  g.history = g.history || []; g.history.push({ at: date, text: `${date} 達成` });
  S.defeats.push({ goal: g.id, at: date });
}

/* =========================================================
   操作（data-act）
   ========================================================= */
const ACT = {
  tab(el) { closeModal(); UI.tab = el.dataset.tab; UI.anim = true; if (UI.tab !== 'records') UI.metric = null; render(); window.scrollTo(0, 0); },
  seg(el) { UI.seg = el.dataset.seg; render(); },
  genre(el) { UI.genre = el.dataset.g; render(); },
  rec(el) { UI.rec = el.dataset.rec; UI.metric = null; render(); },
  dnav(el, e) {
    const d = Number(el.dataset.d), v = UI.view;
    if (UI.seg === 'day') UI.view = clamp(v + d, DN0, DNEND);
    else if (UI.seg === 'week') UI.view = clamp(v + 7 * d, DN0, DNEND);
    else if (UI.seg === 'month') { const m = clamp(parts(v).m + d, 1, 12); UI.view = clamp(monthStart(m) + (CUR() >= monthStart(m) && CUR() <= monthEnd(m) ? CUR() - monthStart(m) : 0), DN0, DNEND); }
    render();
  },
  'dnav-today'(el, e) { e.preventDefault(); UI.view = CUR(); render(); },
  toggle(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); const c = getCount(t, k); const lv0 = level(xpTotal(t.genre)).lv; setCount(t, k, c >= 1 ? 0 : 1); save(); if (c < 1) lvToast(lv0, '✓ 達成', t.genre); render(); },
  inc(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); const c = getCount(t, k); const lv0 = level(xpTotal(t.genre)).lv; setCount(t, k, c + 1); save(); if (c < t.target) lvToast(lv0, '✓ 達成', t.genre); render(); },
  dec(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); setCount(t, k, getCount(t, k) - 1); save(); render(); },
  'goto-day'() { UI.tab = 'tasks'; UI.seg = 'day'; UI.view = CUR(); render(); },
  'goto-week'() { UI.tab = 'tasks'; UI.seg = 'week'; UI.view = CUR(); render(); },
  'goto-month'() { UI.tab = 'tasks'; UI.seg = 'month'; UI.view = CUR(); render(); },
  'goto-review'() { UI.tab = 'records'; UI.rec = 'review'; UI.month = parts(CUR()).m; render(); },
  'goto-review-prev'() { UI.tab = 'records'; UI.rec = 'review'; UI.month = parts(CUR()).m - 1; render(); },
  'boss-group'(el) {
    const gs = goalsIn(UI.genre).filter(g => g.deadline === el.dataset.dl);
    openModal(`<h3>${fmtMD(dnFrom(el.dataset.dl))} 期限のマイルストーン（${gs.length}件）</h3>
      ${gs.map(g => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--grid)"><span>${g.status === 'open' ? (dnFrom(g.deadline) < TODAY ? '💢' : '👹') : '🏆'}</span><span style="flex:1">${esc(g.title)}</span></div>`).join('')}
      <div class="acts"><button class="btn" data-act="close">閉じる</button><button class="btn pri" data-act="tab" data-tab="bosses">マイルストーンの画面へ</button></div>`);
  },
  close() { closeModal(); },
  'task-new'() { taskForm(null); },
  'task-edit'(el) { taskForm(taskById(el.dataset.id)); },
  'task-save'(el) {
    const f = readForm('#tf');
    if (!f.title) return toast('タスク名を入れてください');
    if (f.period === 'once' && !f.deadline) return toast('期限つきは期限を入れてください');
    const months = (f.months || '').split(/[,、\s]+/).map(Number).filter(n => n >= 1 && n <= 12);
    const data = { title: f.title, genre: f.genre, sub: f.sub, period: f.period, target: Math.max(1, Number(f.target) || 1), unit: f.unit || '回', start: f.start || undefined, deadline: f.period === 'once' ? f.deadline : undefined, months: months.length ? months : undefined, min: f.min || undefined, goals: f.goal || [] };
    if (el.dataset.id) Object.assign(taskById(el.dataset.id), data); else S.tasks.push({ id: uid('t'), status: 'active', ...data });
    _pc.clear(); save(); closeModal(); render(); toast('保存しました');
  },
  'task-end'(el) { const t = taskById(el.dataset.id); endTask(t, strOf(clamp(TODAY, DN0, DNEND))); save(); closeModal(); render(); toast('タスクを終えました'); },
  'task-reopen'(el) { const t = taskById(el.dataset.id); t.status = 'active'; delete t.end; save(); closeModal(); render(); },
  'task-del'(el) { if (!confirm('このタスクと記録を削除します。元に戻せません。よろしいですか？')) return; const id = el.dataset.id; S.tasks = S.tasks.filter(t => t.id !== id); delete S.log[id]; save(); closeModal(); render(); },
  'goal-new'() { goalForm(null); },
  'goal-edit'(el) { goalForm(goalById(el.dataset.id)); },
  'goal-save'(el) {
    const f = readForm('#gf'); if (!f.title || !f.deadline) return toast('目標と期限を入れてください');
    const data = { title: f.title, genre: f.genre, sub: f.sub, deadline: f.deadline };
    if (el.dataset.id) Object.assign(goalById(el.dataset.id), data); else S.goals.push({ id: uid('g'), status: 'open', history: [], ...data });
    save(); closeModal(); render(); toast('保存しました');
  },
  'goal-del'(el) { if (!confirm('このマイルストーンを削除します。よろしいですか？')) return; const id = el.dataset.id; S.goals = S.goals.filter(g => g.id !== id); S.tasks.forEach(t => (t.goals = (t.goals || []).filter(x => x !== id))); save(); closeModal(); render(); },
  defeat(el) { defeatFlow(goalById(el.dataset.id)); },
  'defeat-up'(el) { defeatUpForm(goalById(el.dataset.id), $('#dfDate').value || strOf(CUR())); },
  'defeat-end'(el) { defeatEndForm(goalById(el.dataset.id), $('#dfDate').value || strOf(CUR())); },
  'defeat-up-save'(el) {
    const g = goalById(el.dataset.id), f = readForm('#uf'), date = el.dataset.date, lv0 = level(xpTotal(g.genre)).lv;
    if (!f.title) return toast('次の目標を入れてください');
    const ng = { id: uid('g'), title: f.title, genre: g.genre, sub: g.sub, deadline: f.deadline || strOf(DNEND), status: 'open', history: [{ at: date, text: `「${g.title}」からレベルアップ` }] };
    S.goals.push(ng);
    const keep = f.keep || [];
    tasksOfGoal(g.id).forEach(t => { if (keep.includes(t.id)) t.goals.push(ng.id); else if (!(t.goals || []).some(id => id !== g.id && (goalById(id) || {}).status === 'open')) endTask(t, date); });
    markDefeated(g, date, 'up'); g.next = ng.id;
    save(); closeModal(); render(); lvToast(lv0, '🏆 達成！', g.genre);
  },
  'defeat-end-save'(el) {
    const g = goalById(el.dataset.id), f = readForm('#ef'), date = el.dataset.date, lv0 = level(xpTotal(g.genre)).lv;
    (f.end || []).forEach(id => endTask(taskById(id), date));
    markDefeated(g, date, 'end');
    save(); closeModal(); render(); lvToast(lv0, '🏆 達成！', g.genre);
  },
  retry(el) {
    const g = goalById(el.dataset.id);
    openModal(`<h3>再挑戦</h3><p class="muted small">「${esc(g.title)}」の新しい期限を決めよう。期限切れの記録は残ります。</p>
      <div class="form"><label>新しい期限</label><input type="date" id="rtDate" value="${strOf(clamp(TODAY + 60, DN0, DNEND))}"></div>
      <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="retry-save" data-id="${g.id}">決定</button></div>`);
  },
  'retry-save'(el) { const g = goalById(el.dataset.id), d = $('#rtDate').value; if (!d) return; g.history = g.history || []; g.history.push({ at: strOf(TODAY), text: `${g.deadline} 期限切れ→再挑戦` }); g.deadline = d; save(); closeModal(); render(); },
  metric(el) { openModal(metricSheet(S.metrics.find(m => m.id === el.dataset.id))); },
  'metric-add'(el) {
    const m = S.metrics.find(x => x.id === el.dataset.id), v = Number($('#mVal').value), d = $('#mDate').value;
    if (!d || $('#mVal').value === '' || isNaN(v)) return toast('日付と数値を入れてください');
    S.metricLog.push({ id: uid('ml'), m: m.id, date: d, v }); save(); render(); openModal(metricSheet(m));
    toast(m.target != null && (m.target >= m.start ? v >= m.target : v <= m.target) ? '目標の数値に届きました。達成を記録しよう' : '更新しました');
  },
  'metric-del'(el) { const x = S.metricLog.find(l => l.id === el.dataset.id); S.metricLog = S.metricLog.filter(l => l.id !== el.dataset.id); save(); render(); openModal(metricSheet(S.metrics.find(m => m.id === x.m))); },
  'metric-new'(el) { metricForm(null, el.dataset.goal); },
  'metric-edit'(el) { metricForm(S.metrics.find(m => m.id === el.dataset.id)); },
  'metric-save'(el) {
    const f = readForm('#mf'); if (!f.name) return toast('項目名を入れてください');
    const data = { name: f.name, unit: f.unit, start: Number(f.start) || 0, target: f.target === '' ? null : Number(f.target) };
    if (el.dataset.id) Object.assign(S.metrics.find(m => m.id === el.dataset.id), data); else S.metrics.push({ id: uid('m'), goal: el.dataset.goal, ...data });
    save(); closeModal(); render(); toast('保存しました');
  },
  'metric-del-item'(el) { if (!confirm('この項目と記録を削除します。よろしいですか？')) return; const id = el.dataset.id; S.metrics = S.metrics.filter(m => m.id !== id); S.metricLog = S.metricLog.filter(x => x.m !== id); save(); closeModal(); render(); },
  rmonth(el) { UI.month = clamp(UI.month + Number(el.dataset.d), 1, 12); render(); },
  'review-save'(el) { S.reviews[el.dataset.key] = { good: $('#rvGood').value, bad: $('#rvBad').value, next: $('#rvNext').value, done: true, at: strOf(TODAY) }; save(); render(); toast('振り返りを保存しました'); },
  'reward-add'() { const title = $('#rwTitle').value.trim(); if (!title) return toast('ご褒美の内容を入れてください'); S.rewards.push({ id: uid('r'), type: $('#rwType').value, threshold: clamp(Number($('#rwTh').value) || 80, 1, 100), title }); save(); render(); },
  'reward-del'(el) { S.rewards = S.rewards.filter(r => r.id !== el.dataset.id); save(); render(); },
  'inspire-edit'() { openModal(inspireSheet()); },
  'inspire-save'() { S.motto = $('#motto').value.trim(); S.quotes = $('#quotes').value.split('\n').map(s => s.trim()).filter(Boolean); save(); closeModal(); render(); toast('保存しました'); },
  image() { $('#fileImage').click(); },
  'image-del'() { S.roleModel = null; save(); render(); reopenInspire(); },
  export() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `journey-backup-${strOf(TODAY)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import() { $('#fileImport').click(); },
  'start-empty'() { S = blankState(); S._started = true; save(); render(); },
  reset() { if (!confirm('すべてのデータを消します。元に戻せません（先に書き出しをおすすめします）。よろしいですか？')) return; localStorage.removeItem(STORE_KEY); S = null; render(); },
};
/* 格言・座右の銘・ロールモデルの編集シート（表示はホームの一番上） */
// 画像を変えたあと、入力途中の格言・座右の銘を残したまま編集シートを開き直す
function reopenInspire() {
  const mo = $('#motto'), qu = $('#quotes'); if (!mo || $('#modal').hidden) return;
  const a = mo.value, b = qu.value; openModal(inspireSheet()); $('#motto').value = a; $('#quotes').value = b;
}
function inspireSheet() {
  return `<h3>格言・座右の銘・ロールモデル</h3>
  <div class="form">
    <label>格言（ホームの一番上に大きく表示）</label><input type="text" id="motto" value="${esc(S.motto || '')}" placeholder="例）Prends tout.">
    <label>座右の銘（1行に1つ。ホームに日替わりで表示）</label><textarea id="quotes" style="min-height:140px">${esc(S.quotes.join('\n'))}</textarea>
    <label>ロールモデルの画像</label>
    <div class="row">${S.roleModel ? `<img src="${esc(S.roleModel)}" style="width:64px;height:64px;border-radius:8px;object-fit:cover">` : '<span class="muted small">画像なし</span>'}<span class="spacer"></span>
      <button class="btn sm" data-act="image">画像を選ぶ</button>${S.roleModel ? '<button class="btn sm danger" data-act="image-del">削除</button>' : ''}</div>
  </div>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="inspire-save">保存</button></div>`;
}
function metricForm(m, goalId) {
  const isNew = !m; m = m || { unit: '', start: 0, target: null };
  openModal(`<h3>${isNew ? '数値の項目を追加' : '数値の項目を編集'}</h3>
  <div class="form" id="mf"><label>項目名（例：ベンチプレス、フォロワー数）</label><input type="text" name="name" value="${esc(m.name || '')}">
    <div class="two"><div><label>単位</label><input type="text" name="unit" value="${esc(m.unit)}"></div><div><label>開始時点の値</label><input type="number" step="any" name="start" value="${esc(m.start)}"></div></div>
    <label>目標値（空欄可）</label><input type="number" step="any" name="target" value="${m.target == null ? '' : esc(m.target)}"></div>
  <div class="acts"><button class="btn" data-act="close">キャンセル</button><button class="btn pri" data-act="metric-save" data-id="${isNew ? '' : m.id}" data-goal="${esc(goalId || m.goal || '')}">保存</button></div>
  ${isNew ? '' : `<div class="btnrow" style="margin-top:14px"><button class="btn sm danger" data-act="metric-del-item" data-id="${m.id}">この項目を削除</button></div>`}`);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.disabled) return;
  const fn = ACT[el.dataset.act]; if (fn) fn(el, e);
});
/* 日付を直接選んで、過去の日に戻る（できた分だけチェックすればよい） */
document.addEventListener('change', e => {
  if (e.target.id !== 'dpick' || !e.target.value) return;
  UI.view = clamp(dnFrom(e.target.value), DN0, DNEND); render();
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

$('#fileImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.tasks) || !Array.isArray(d.goals)) throw new Error('形式が違います');
    if (S && (S.tasks.length || S.goals.length) && !confirm('今のデータを、読み込んだデータで置き換えます。よろしいですか？')) return;
    S = normalize(d); _pc.clear(); save(); UI.tab = 'home'; render(); toast('読み込みました');
  } catch (err) { alert('読み込めませんでした：' + err.message); }
});
$('#fileImage').addEventListener('change', e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => {
    const s = Math.min(1, 480 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    S.roleModel = c.toDataURL('image/jpeg', 0.82); URL.revokeObjectURL(url); save(); render(); reopenInspire(); toast('画像を保存しました');
  };
  img.src = url;
});

/* 日付が変わったら描き直す（開きっぱなし対策） */
document.addEventListener('visibilitychange', () => { if (!document.hidden && realToday() !== TODAY) { UI.view = null; render(); } });

/* ---------- 起動 ---------- */
/* スタート画面：起動したときだけ表示し、少ししたら消える（タップで飛ばせる） */
function runSplash() {
  const sp = document.getElementById('splash'); if (!sp) return;
  const mt = document.getElementById('spMotto'); if (mt && S && S.motto) mt.textContent = S.motto;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hide = () => { if (sp.classList.contains('out')) return; sp.classList.add('out'); setTimeout(() => sp.remove(), 700); };
  sp.addEventListener('click', hide);
  setTimeout(hide, reduce ? 900 : 2600);
}
(async function init() {
  const local = loadLocal();
  if (local) S = normalize(local);
  else {
    try { const r = await fetch('seed-2027.json', { cache: 'no-store' }); if (r.ok) { S = normalize(await r.json()); save(); } } catch (e) { /* 初期データなし（公開版） */ }
  }
  render();
  runSplash();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
