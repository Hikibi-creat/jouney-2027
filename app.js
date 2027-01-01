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
let TODAY = realToday();
const CUR = () => clamp(TODAY, DN0, DNEND);   // 計算に使う「今日」（年の範囲に収める）

/* ---------- 状態 ---------- */
let S = null;
const UI = { tab: 'home', seg: 'day', view: null, rec: 'overview', month: null, metric: null, genre: 'all' };
const inGenre = x => UI.genre === 'all' || x.genre === UI.genre;
/* ジャンル切り替え（すべて／①勉強・仕事／②容姿／③趣味・充実）。count(genreId|'all') で件数を出す */
function genreTabs(count) {
  const items = [['all', 'すべて', 'var(--ink-2)'], ...S.genres.map(g => [g.id, g.name, GENRE_VAR[g.id]])];
  return `<div class="gtabs">${items.map(([id, name, c]) => `<button class="${UI.genre === id ? 'on' : ''}" style="--gc:${c}" data-act="genre" data-g="${id}"><b>${count(id)}</b>${esc(name)}</button>`).join('')}</div>`;
}
const PAGE_EN = { 'タスク': 'TASKS', 'マイルストーン': 'MILESTONES', '積み上げ': 'PROGRESS', '設定': 'SETTINGS' };
const pageHead = (t, d) => `<div class="phead"><div class="pe">${PAGE_EN[t] || ''}</div><div class="pt">${esc(t)}</div><div class="pd">${esc(d)}</div></div>`;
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
/* 目的一覧：全体の目的・理想 → ジャンルごとの理想 → 部門ごとの理想（マイルストーンやタスクはこれに向かう手段） */
function normPurpose(p) {
  p = p || {};
  const g = p.genres || {};
  const out = { why: p.why || '', ideal: p.ideal || '', genres: {} };
  for (const id of ['work', 'looks', 'hobby']) {
    const x = g[id] || {};
    out.genres[id] = { ideal: x.ideal || '', subs: (x.subs || []).filter(s => s && s.name).map(s => ({ name: s.name, ideals: (s.ideals || []).filter(Boolean) })) };
  }
  return out;
}
const hasPurpose = p => !!(p && (p.why || p.ideal || Object.values(p.genres || {}).some(g => g.ideal || g.subs.length)));
function purposeView() {
  const P = S.purpose;
  if (!hasPurpose(P)) return `<div class="pur empty"><p class="muted small">まだ目的が書かれていません。一番奥にある「なぜやるか」を書いておくと、タスクやマイルストーンがそのための手段だと意識できます。</p></div>`;
  const nl = t => esc(t).replace(/\n/g, '<br>');
  return `<div class="pur">
    ${P.why ? `<div class="pk">PURPOSE<span>目的</span></div><p class="pwhy">${nl(P.why)}</p>` : ''}
    ${P.ideal ? `<div class="pk">IDEAL<span>理想</span></div><p class="pideal">${nl(P.ideal)}</p>` : ''}
    ${S.genres.map(g => { const x = P.genres[g.id]; if (!x || (!x.ideal && !x.subs.length)) return ''; return `<div class="pg" style="--gc:${GENRE_VAR[g.id]}">
      <div class="pgh"><i></i><b>${esc(g.num)} ${esc(g.name)}</b></div>
      ${x.ideal ? `<p class="pgi">${nl(x.ideal)}</p>` : ''}
      ${x.subs.map(sb => `<div class="psub"><b>${esc(sb.name)}</b>${sb.ideals.map(t => `<span>${esc(t)}</span>`).join('')}</div>`).join('')}
    </div>`; }).join('')}
  </div>`;
}
function purposeSheet() {
  const P = S.purpose;
  const subsTxt = x => x.subs.flatMap(sb => sb.ideals.length ? sb.ideals.map(t => `${sb.name}：${t}`) : [`${sb.name}：`]).join('\n');
  return `<h3>目的一覧を編集</h3>
  <div class="form" id="pf">
    <label>全体の目的（なぜやるか）</label><textarea name="why" style="min-height:70px">${esc(P.why)}</textarea>
    <label>全体の理想（どうなりたいか）</label><textarea name="ideal" style="min-height:50px">${esc(P.ideal)}</textarea>
    ${S.genres.map(g => `<div class="pfg" style="--gc:${GENRE_VAR[g.id]}"><label>${esc(g.num)} ${esc(g.name)}の理想</label><input type="text" name="g_${g.id}" value="${esc(P.genres[g.id].ideal)}">
      <label>部門ごとの理想（1行に1つ。「部門名：理想」の形。同じ部門を何行書いてもよい）</label><textarea name="s_${g.id}" style="min-height:90px" placeholder="例）IT・AI：ITとAIを武器に、3年以内にGMになる">${esc(subsTxt(P.genres[g.id]))}</textarea></div>`).join('')}
  </div>
  <div class="acts"><button class="btn" data-act="inspire-edit">戻る</button><button class="btn pri" data-act="purpose-save">保存</button></div>`;
}
function normalize(d) {
  const b = blankState();
  const s = Object.assign(b, d || {});
  s.purpose = normPurpose(s.purpose);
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
  if (s.creed === undefined) s.creed = '目的は成長。マイルストーンを目指してタスクをこなすことは手段';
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
/* 1年のタスクを全部こなし、マイルストーンを全部ACHIEVEDしたときの経験値（＝Lv.100） */
let _mx = {};
function maxXP(gid = 'all') {
  if (_mx[gid] !== undefined) return _mx[gid];
  let xp = 0;
  for (const t of tasksIn(gid)) {
    const per = (PERIOD[t.period] || PERIOD.day).xp;
    for (const [s, e] of periodsOf(t)) if (t.period === 'once' || activeDays(t, s, e) > 0) xp += (t.period === 'once' ? 1 : t.target) * per;
  }
  return (_mx[gid] = xp + goalsIn(gid).length * BOSS_XP);
}
/* レベル：全部こなすとちょうどLv.100。上がるほど次のレベルまでの経験値が増える */
function level(xp, gid = 'all') {
  const K = Math.max(1, maxXP(gid)) / 99 / 99;
  const lv = Math.min(100, Math.floor(Math.sqrt(xp / K) + 1e-9) + 1);
  if (lv >= 100) return { lv: 100, frac: 1, toNext: 0 };
  const a = K * (lv - 1) ** 2, b = K * lv ** 2;
  return { lv, frac: (xp - a) / (b - a), toNext: b - xp };
}
// チェックしたときの通知：XPの数字ではなく、レベルの進み具合（%）で出す
function lvToast(lv0, head, gid) {
  const L = level(xpTotal(gid), gid), name = genre(gid).name;
  toast(L.lv > lv0 ? `🎉 ${name} レベルアップ！ Lv.${L.lv}` : `${head}・${name} Lv.${L.lv + 1}まで ${pct(L.frac)}%`);
}
function weekStartOf(dn) { const wd = parts(dn).wd; return dn - ((wd + 6) % 7); }

/* ---------- 警告（ネガティブ要素：ペナルティA＝赤くなって警告） ---------- */

/* ホームの状況タイル：文章ではなく「数字＋短いラベル」で出す。詳しい中身は押した先の画面で見る */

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
  TODAY = realToday(); _mx = {};
  if (UI.view === null) UI.view = CUR();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === UI.tab));
  updateBadge();
  if (!S || (!S.tasks.length && !S.goals.length && !S._started)) { $('#top').innerHTML = ''; $('#view').innerHTML = viewOnboarding(); return; }
  $('#top').innerHTML = deco(viewHeader());
  const v = { home: viewHome, tasks: viewTasks, bosses: viewBosses, records: viewRecords, settings: viewSettings }[UI.tab] || viewHome;
  $('#view').innerHTML = deco(v());
  const vw = $('#view');
  vw.className = '';
  if (UI.anim) { void vw.offsetWidth; vw.className = 'enter t-focus'; }
  UI.anim = false;
}
/* 下のタブ「タスク」に、今日まだ終わっていない毎日タスクの数をバッジで出す */
function updateBadge() {
  const b = document.querySelector('#tabs [data-tab=tasks]'); if (!b) return;
  let n = 0;
  if (S && TODAY >= DN0 && TODAY <= DNEND) n = S.tasks.filter(t => t.period === 'day' && activeDays(t, TODAY, TODAY) > 0 && getCount(t, TODAY) < (t.target || 1)).length;
  let el = b.querySelector('.badge'); if (!el) { el = document.createElement('span'); el.className = 'badge'; b.appendChild(el); }
  el.textContent = n > 99 ? '99+' : n; el.hidden = !n;
}

function viewHeader() {
  const gid = UI.genre, L = level(xpTotal(gid), gid), sk = streak(gid);
  return `<div class="hdr">
    <span class="lv">Lv.${L.lv}</span>
    <div class="xp"><div class="bar"><i style="width:${pct(L.frac)}%;${gid !== 'all' ? `background:${GENRE_VAR[gid]}` : ''}"></i></div><small>${esc(genreLabel(gid))}・${L.lv >= 100 ? 'MAX（全部こなした）' : `Lv.${L.lv + 1}まで ${pct(L.frac)}%`}</small></div>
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
function viewHome() {
  const gid = UI.genre, TS = tasksIn(gid);
  const o = rateOf(TS, CUR());
  const before = TODAY < DN0;
  const q = S.quotes.length ? S.quotes[(TODAY % S.quotes.length + S.quotes.length) % S.quotes.length] : '';
  const inYear = TODAY >= DN0 && TODAY <= DNEND;
  // 今日やること：毎日のタスク（開始前は1月1日の分を予告として表示）
  const dayRef = before ? DN0 : TODAY;
  const full = x => getCount(x.t, x.p[0]) >= (x.t.target || 1);
  const dRows = (before || inYear ? TS.filter(t => t.period === 'day' && activeDays(t, dayRef, dayRef) > 0) : [])
    .map(t => ({ t, p: periodAt(t, dayRef) })).filter(x => x.p);
  const todo = dRows.filter(x => !full(x)), done = dRows.filter(full);
  // 週・月：ふだんは要約カードだけ。締め切りが近づいたら（週は残り3日、月は残り7日）リストに出す
  const perRows = per => (inYear ? TS.filter(t => t.period === per) : []).map(t => ({ t, p: periodAt(t, TODAY) })).filter(x => x.p && isActiveIn(x.t, x.p));
  const wRows = perRows('week'), mRows = perRows('month');
  const dueSoon = !inYear ? [] : TS.filter(t => t.period !== 'day').map(t => ({ t, p: periodAt(t, TODAY) }))
    .filter(({ t, p }) => p && TODAY >= p[0] && p[1] >= TODAY && isActiveIn(t, p) && getCount(t, p[0]) < (t.target || 1) && p[1] - TODAY < (t.period === 'week' ? 3 : 7))
    .sort((a, b) => a.p[1] - b.p[1]);
  const sk = streak(gid);
  const allDone = !before && dRows.length && !todo.length;
  const p = parts(dayRef);
  const perCard = (key, label, rows, left) => {
    const dn = rows.filter(full).length, n = rows.length, f = n ? dn / n : 0, near = key === 'week' ? left <= 3 : left <= 7;
    const R = 19, C = 2 * Math.PI * R;
    return `<button class="pcard ${near && dn < n ? 'near' : ''}" data-act="goto-${key}">
      <svg class="ring" viewBox="0 0 48 48"><circle cx="24" cy="24" r="${R}" class="rb"/><circle cx="24" cy="24" r="${R}" class="rf" stroke-dasharray="${(f * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 24 24)"/></svg>
      <span class="pt"><b>${label}</b><em>${n ? `${dn}/${n} 完了` : 'タスクなし'}</em><small>${n - dn > 0 ? `残り${n - dn}件・あと${left}日` : n ? 'すべて完了' : ''}</small></span>
    </button>`;
  };
  const ws = weekStartOf(TODAY), cm = parts(TODAY).m;
  return `
  <div class="hhead">
    <div><div class="hk">JOURNEY 2027</div><div class="hd">${p.m}月${p.d}日 <span>${WD[p.wd]}曜日</span></div></div>
  </div>
  ${S.creed ? `<button class="creed" data-act="inspire-edit">${esc(S.creed).replace('。', '。<br>')}</button>` : ''}

  <section class="thero ${allDone ? 'clear' : ''}">
    <div class="bgword" aria-hidden="true">${esc(S.motto || 'JOURNEY')}</div>
    <div class="eyebrow">${before ? 'START 1/1' : allDone ? 'ALL CLEAR' : 'TODAY'}</div>
    <div class="tnum"><b>${done.length}</b><span>/${dRows.length}</span><em>${before ? '1月1日の毎日タスク' : '毎日のタスク 完了'}</em></div>
    <div class="ticks" aria-hidden="true">${dRows.map(x => `<i class="${full(x) ? 'on' : ''}" style="--gc:${GENRE_VAR[x.t.genre]}"></i>`).join('')}</div>
    <div class="tmeta">
      <span>🔥 <b>${sk}</b>日連続</span>
      ${todo.length && !before ? `<span>残り <b>${todo.length}</b>件</span>` : ''}
    </div>
    ${S.motto ? `<button class="tmotto" data-act="inspire-edit">${esc(S.motto)}</button>` : ''}
  </section>

  <div class="chips">${[['all', 'すべて', 'var(--ink-2)'], ...S.genres.map(g => [g.id, g.name, GENRE_VAR[g.id]])].map(([id, name, c]) => `<button class="chip${gid === id ? ' on' : ''}" style="--gc:${c}" data-act="genre" data-g="${id}"><i></i>${esc(name)}</button>`).join('')}</div>

  ${todo.length ? `<div class="lhead ttl"><b><em>${before ? '1/1' : `${parts(CUR()).m}/${parts(CUR()).d}`}</em> TASK</b><span>${todo.length}件</span></div>${todo.map(x => taskRow(x.t, x.p)).join('')}` : ''}
  ${allDone ? `<div class="cleared"><b>ALL CLEAR</b><span>今日の毎日タスクはすべて完了。この調子。</span></div>` : ''}
  ${done.length ? `<details class="donebox" ${todo.length ? '' : 'open'}><summary>完了した毎日のタスク <b>${done.length}</b></summary>${done.map(x => taskRow(x.t, x.p)).join('')}</details>` : ''}
  ${!dRows.length ? '<div class="empty">今日の毎日タスクはありません</div>' : ''}

  ${inYear ? `<div class="lhead"><b>今週・今月</b><span>まとめてやるタスク。締め切りが近づくと下に並びます</span></div>
  <div class="pcards">${perCard('week', '今週', wRows, ws + 6 - TODAY + 1)}${perCard('month', `${cm}月`, mRows, monthEnd(cm) - TODAY + 1)}</div>
  ${dueSoon.length ? `<div class="lhead sub"><b>締め切りが近い</b><span>${dueSoon.length}件</span></div>${dueSoon.map(x => taskRow(x.t, x.p)).join('')}` : ''}` : ''}

  <button class="golink" data-act="tab" data-tab="records">
    <span><small>PROGRESS</small><b>積み上げを見る</b></span>
    <span class="gv">${before ? '0.0' : pct(o.progress, 1)}<small>%</small></span>
    <svg class="ico" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>
  </button>
  ${q || S.roleModel ? `<div class="card quote" data-act="inspire-edit">${S.roleModel ? `<img src="${esc(S.roleModel)}" alt="ロールモデル">` : ''}<div><small>今日の座右の銘</small><p>${esc(q)}</p></div></div>` : ''}`;
}

/* 毎日タスクをすべて終えた瞬間に、全画面でお祝いする（Nike Run Club風） */
function maybeCelebrate(d0) {
  if (!(TODAY >= DN0 && TODAY <= DNEND) || d0 === null || d0 >= 1) return;
  if (dailyDone(TODAY) !== 1) return;
  const sk = streak('all');
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.innerHTML = `<div class="cb-in"><div class="cb-k">${esc(fmtFull(TODAY))}</div><div class="cb-big">ALL<br>CLEAR</div>
    <div class="cb-s">${sk >= 2 ? `<b>${sk}</b>日連続` : '今日の毎日タスク完了'}</div><p>${esc(S.motto || '')}</p><button class="btn">閉じる</button></div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400); };
  el.addEventListener('click', close); setTimeout(close, 4000);
}

/* ---------- 積み上げ（PROGRESS） ---------- */
function bestStreak() {
  let best = 0, c = 0;
  for (let d = DN0; d <= Math.min(CUR(), DNEND); d++) { const r = dailyDone(d); if (r !== null && r >= 0.8) { c++; best = Math.max(best, c); } else c = 0; }
  return best;
}
/* 実績バッジ：達成したマイルストーン・連続日数・レベル */
function achievements() {
  const best = TODAY < DN0 ? 0 : bestStreak(), L = level(xpTotal(), 'all').lv, won = S.goals.filter(g => g.status !== 'open').length;
  const list = [
    ...[3, 7, 14, 30, 60, 100].map(n => ({ k: `${n}`, u: 'DAYS', name: `${n}日連続`, on: best >= n })),
    ...[1, 5, 10, 20].map(n => ({ k: `${n}`, u: 'GOALS', name: `マイルストーン${n}件達成`, on: won >= n })),
    ...[10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(n => ({ k: `${n}`, u: 'LEVEL', name: `総合Lv.${n}`, on: L >= n })),
  ];
  return { list, got: list.filter(a => a.on).length, best };
}
function viewProgress() {
  const gid = UI.genre, TS = tasksIn(gid), before = TODAY < DN0;
  const o = rateOf(TS, CUR()), gap = paceGap(o), sk = streak(gid);
  const wk = before ? [] : weekRates(TS), thisW = wk.length ? wk[wk.length - 1].r : 0;
  const thisM = before ? 0 : (rangeRate(TS, monthStart(parts(CUR()).m), monthEnd(parts(CUR()).m)) || 0);
  const N = 40, fillN = before ? 0 : Math.round(clamp(o.progress, 0, 1) * N), idealI = before ? -1 : Math.min(N - 1, Math.round(clamp(o.ideal, 0, 1) * N));
  const markers = (gid === 'all' ? S.genres.map(g => g.id) : [gid]).map(id => ({ id, f: before ? 0 : rateOf(tasksIn(id), CUR()).progress }));
  const A = achievements();
  const sec = (no, en, jp, note) => `<div class="sechead"><span class="no">${no}</span><div><b>${en}</b><span>${jp}${note ? `・${note}` : ''}</span></div></div>`;
  const ws = weekStartOf(CUR()), cm = parts(CUR()).m;
  const wk8 = Array.from({ length: Math.max(0, 8 - wk.length) }, () => ({ r: 0, e: true })).concat(wk.slice(-8));
  const moR = before ? [] : monthRates(TS), mo12 = Array.from({ length: 12 }, (_, i) => moR[i] || { r: 0, e: true });
  // マイルストーンの成否：ジャンルごとに1件＝1マスで並べる
  const gRows = (gid === 'all' ? S.genres : [genre(gid)]).map(g => {
    const gs = goalsIn(g.id).slice().sort((a, b) => a.deadline.localeCompare(b.deadline));
    const st = x => x.status !== 'open' ? 'd' : dnFrom(x.deadline) < TODAY ? 'o' : 'a';
    return { g, gs, st, t: bossTally(g.id) };
  });
  const T = bossTally(gid);
  return `
  <div class="chips">${[['all', 'すべて', 'var(--ink-2)'], ...S.genres.map(g => [g.id, g.name, GENRE_VAR[g.id]])].map(([id, name, c]) => `<button class="chip${gid === id ? ' on' : ''}" style="--gc:${c}" data-act="genre" data-g="${id}"><i></i>${esc(name)}</button>`).join('')}</div>

  <section class="psec">
    ${sec('01', 'PACE', '達成率', esc(genreLabel(gid)))}
    <div class="bento">
      <div class="bx year glowt">
        <div class="bl">年間の達成率</div>
        <div class="bv"><b>${before ? '0.0' : pct(o.progress, 1)}</b><small>%</small><span class="bvr">理想 ${before ? '0.0' : pct(o.ideal, 1)}%${before ? '' : gap < -0.5 ? `<em class="bad">・${Math.round(-gap)}日遅れ</em>` : '<em class="ok">・順調</em>'}</span></div>
        <div class="yticks">${Array.from({ length: N }, (_, i) => `<i class="${i < fillN ? 'on' : ''}${i === idealI ? ' ideal' : ''}"></i>`).join('')}</div>
        <div class="bn">年末に100%がゴール。白い枠＝今日の時点の理想ペース</div>
      </div>
      <div class="bx half glowt"><div class="bl">今週の達成率</div><div class="bv"><b>${pct(thisW)}</b><small>%</small></div><div class="minib w">${wk8.map(w => `<i class="${w.now ? 'now' : ''}${w.e ? ' e' : ''}" style="--h:${Math.max(4, Math.round(w.r * 100))}%"></i>`).join('')}</div><div class="bn">直近8週・${before ? '1月4日の週から' : `${fmtMD(ws)}〜${fmtMD(ws + 6)}`}</div></div>
      <div class="bx half glowt"><div class="bl">${cm}月の達成率</div><div class="bv"><b>${pct(thisM)}</b><small>%</small></div><div class="minib m">${mo12.map(x => `<i class="${x.now ? 'now' : ''}${x.e ? ' e' : ''}" style="--h:${Math.max(4, Math.round(x.r * 100))}%"></i>`).join('')}</div><div class="minix"><span>1</span><span>6</span><span>12月</span></div><div class="bn">${before ? '1月から' : `${cm}月1日〜今日`}</div></div>
    </div>
  </section>

  <section class="psec">
    ${sec('02', 'STREAK', '連続達成', '毎日タスクを8割以上できた日が続いた数')}
    <div class="bento">
      <div class="bx half glowt hotglow"><div class="bl">今の連続</div><div class="bv"><b>${sk}</b><small>日</small></div><div class="bn">🔥 途切れさせない</div></div>
      <div class="bx half glowt"><div class="bl">最長記録</div><div class="bv"><b>${A.best}</b><small>日</small></div><div class="bn">2027年の自己ベスト</div></div>
    </div>
  </section>

  <section class="psec">
    ${sec('03', 'CIRCUIT', 'サーキット', '1年を1周。ジャンルごとの位置と、期限のマイルストーン')}
    <div class="cmap">${journeyMap(markers, before ? 0 : o.ideal, goalsIn(gid), before ? 0 : o.progress)}</div>
  </section>

  <section class="psec">
    ${sec('04', 'MILESTONES', 'マイルストーンの成否', '1マス＝1件')}
    <div class="mres">
      <div class="mtot"><div class="d"><b>${T.defeated}</b><span>ACHIEVED</span></div><div class="o"><b>${T.missed}</b><span>期限切れ</span></div><div class="a"><b>${T.open}</b><span>挑戦中</span></div></div>
      ${gRows.map(r => `<div class="mrowg" style="--gc:${GENRE_VAR[r.g.id]}">
        <div class="row"><i class="gdot"></i><b>${esc(r.g.name)}</b><span class="spacer"></span><span class="mnums"><em class="d">${r.t.defeated}</em>／<em class="o">${r.t.missed}</em>／<em>${r.t.open}</em></span></div>
        <div class="mcells">${r.gs.map(x => `<i class="${r.st(x)}" title="${esc(x.title)}（期限 ${fmtMD(dnFrom(x.deadline))}）"></i>`).join('') || '<span class="muted small">マイルストーンなし</span>'}</div>
      </div>`).join('')}
      <div class="mleg"><span><i class="d"></i>ACHIEVED</span><span><i class="o"></i>期限切れ</span><span><i class="a"></i>挑戦中</span><span class="muted">左から期限の早い順</span></div>
    </div>
  </section>

  <section class="psec ach">
    ${sec('05', 'ACHIEVEMENTS', '実績バッジ', `${A.got}/${A.list.length} 獲得`)}
    <div class="badges">${A.list.map(a => `<div class="badge8 ${a.on ? 'on' : ''}" title="${esc(a.name)}"><div class="b8"><b>${a.k}</b><small>${a.u}</small></div><span>${esc(a.name)}</span></div>`).join('')}</div>
  </section>`;
}

/* 旅マップ：1年＝1周のサーキット（F1のコース図風）。START/FINISHは同じ線、4つのセクター＝四半期 */
const CIRCUIT_D = 'M 70 236 L 238 236 C 292 236 306 204 286 180 L 250 138 C 236 121 248 100 270 100 L 296 100 C 318 100 322 70 302 60 L 156 38 C 122 33 104 56 120 76 L 166 118 C 182 134 168 152 148 147 L 72 128 C 42 121 26 142 30 172 L 34 204 C 37 226 48 236 70 236 Z';
function roadPoints() {
  const pts = [];
  try {
    const NS = 'http://www.w3.org/2000/svg', sv = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    sv.setAttribute('style', 'position:absolute;width:0;height:0;visibility:hidden'); p.setAttribute('d', CIRCUIT_D); sv.appendChild(p); document.documentElement.appendChild(sv);
    const L = p.getTotalLength();
    for (let i = 0; i <= 600; i++) { const q = p.getPointAtLength(L * i / 600); pts.push([q.x, q.y]); }
    sv.remove();
  } catch (e) { pts.push([70, 236], [238, 236]); }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, L: cum[cum.length - 1] };
}
let _road = null;
function pointAt(f) {
  const ROAD = _road || (_road = roadPoints());
  const d = clamp(f, 0, 1) * ROAD.L, { pts, cum } = ROAD;
  let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1, k = (d - cum[i - 1]) / seg;
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
}
/* 道に対して外向きの単位ベクトル（コースの中心から離れる向き） */
function normalAt(f) {
  const [ax, ay] = pointAt(Math.max(0, f - .004)), [bx, by] = pointAt(Math.min(1, f + .004));
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let nx = -(by - ay) / len, ny = (bx - ax) / len;
  const [x, y] = pointAt(f);
  if ((x - 170) * nx + (y - 140) * ny < 0) { nx = -nx; ny = -ny; }
  return [nx, ny];
}
const fracOfDn = dn => clamp((dn - DN0 + 1) / YLEN, 0, 1);
const SECTOR = ['#4d5bff', '#a24dff', '#ff3dbb', '#ffd02e'];
function journeyMap(markers, ideal, goals, overall) {
  const prog = overall !== undefined ? overall : Math.max(...markers.map(m => m.f));
  const P = v => v.toFixed(1);
  // セクター（四半期）ごとに色分け。通過した部分は明るく光らせる
  const sectors = SECTOR.map((c, q) => {
    const s = q * 250, e = (q + 1) * 250, reach = clamp(prog * 1000, s, e) - s;
    return { dim: `<path class="trk-dim" d="${CIRCUIT_D}" pathLength="1000" stroke="${c}" stroke-dasharray="${e - s} 1000" stroke-dashoffset="${-s}"/>`,
      on: reach > 0 ? `<path class="trk-on" d="${CIRCUIT_D}" pathLength="1000" stroke="${c}" stroke-dasharray="${P(reach)} 1000" stroke-dashoffset="${-s}"/>` : '' };
  });
  // 月の番号（コーナー番号風）
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const f = fracOfDn(monthStart(m) - 1), [x, y] = pointAt(f), [nx, ny] = normalAt(f);
    const lx = x + nx * 17, ly = y + ny * 17;
    months.push(`<circle cx="${P(x)}" cy="${P(y)}" r="1.6" fill="#fff" opacity=".7"/><g class="corner" transform="translate(${P(lx)},${P(ly)})"><circle r="7"/><text y="2.8" text-anchor="middle">${m}</text></g>`);
  }
  // マイルストーンを期限日ごとにまとめ、コースの内側に旗を立てる
  const groups = {};
  for (const g of goals) { (groups[g.deadline] = groups[g.deadline] || []).push(g); }
  const nextDl = Object.keys(groups).sort().find(dl => dnFrom(dl) >= TODAY && groups[dl].some(g => g.status === 'open'));
  let nextTag = '';
  const bosses = Object.keys(groups).sort().map(dl => {
    const gs = groups[dl], dn = dnFrom(dl), f = fracOfDn(dn);
    const [x, y] = pointAt(f), [nx, ny] = normalAt(f);
    const open = gs.filter(g => g.status === 'open');
    const cls = !open.length ? 'defeated' : (dn < TODAY ? 'overdue' : '');
    const bx = x - nx * 13, by = y - ny * 13;
    if (dl === nextDl) { const lx = clamp(bx - nx * 26, 34, 306), ly = clamp(by - ny * 26, 12, 258); nextTag = `<line x1="${P(bx)}" y1="${P(by)}" x2="${P(lx)}" y2="${P(ly)}" class="nextline"/><g class="nexttag" transform="translate(${P(lx)},${P(ly)})"><rect x="-27" y="-9" width="54" height="18" rx="4"/><text y="3.5" text-anchor="middle">NEXT D-${dn - TODAY}</text></g>`; }
    return `<g class="boss ${cls}${dl === nextDl ? ' next' : ''}" data-act="boss-group" data-dl="${dl}" transform="translate(${P(bx)},${P(by)})">
      <title>${esc(fmtMD(dn))}期限のマイルストーン ${gs.length}件（達成${gs.length - open.length}）</title>
      <rect class="dia" x="-4.5" y="-4.5" width="9" height="9" rx="1" transform="rotate(45)"/>
      ${open.length > 1 ? `<text class="badgeT" x="8" y="-4">${open.length}</text>` : ''}
      <rect x="-11" y="-11" width="22" height="22" fill="transparent"/>
    </g>`;
  }).join('');
  // スタート／フィニッシュ（チェッカー）
  const [sx, sy] = pointAt(0);
  const checker = Array.from({ length: 8 }, (_, i) => `<rect x="${sx - 2 + (i % 2) * 2}" y="${sy - 8 + Math.floor(i / 2) * 4}" width="2" height="4" fill="${(i + Math.floor(i / 2)) % 2 ? '#fff' : '#000'}"/>`).join('');
  // 理想ペース（ゴースト）と自分の位置
  const [gx, gy] = pointAt(ideal);
  const one = markers.length === 1;
  const me = markers.slice().sort((a, b) => a.f - b.f).map((m, i) => {
    let [x, y] = pointAt(m.f);
    if (!one) { const [nx, ny] = normalAt(m.f); const off = (i - 1) * 9; x += nx * off; y += ny * off; }
    return `<g transform="translate(${P(x)},${P(y)})"><title>${esc(genre(m.id).name)} ${pct(m.f, 1)}%</title><circle r="5.5" fill="${GENRE_HEX[m.id]}" stroke="#000" stroke-width="2"/></g>`;
  }).join('');
  const [yx, yy] = pointAt(prog), [ynx, yny] = normalAt(prog);
  const tx = clamp(yx + ynx * 40, 30, 310), ty = clamp(yy + yny * 40, 14, 262);
  return `<svg viewBox="0 0 340 270" role="img" aria-label="サーキット：${markers.map(m => `${genre(m.id).name}${pct(m.f, 1)}%`).join('、')}、理想${pct(ideal, 1)}%">
    <defs><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    <path class="trk-base" d="${CIRCUIT_D}"/>
    ${sectors.map(x => x.dim).join('')}<g filter="url(#glow)">${sectors.map(x => x.on).join('')}</g>
    ${checker}
    ${months.join('')}
    ${bosses}
    ${nextTag}
    ${ideal > 0 ? `<circle class="ghost" cx="${P(gx)}" cy="${P(gy)}" r="8"/>` : ''}
    ${me}
    <line x1="${P(yx)}" y1="${P(yy)}" x2="${P(tx)}" y2="${P(ty)}" class="youline"/>
    <g transform="translate(${P(tx)},${P(ty)})" class="youtag"><rect x="-24" y="-9" width="48" height="18" rx="9"/><text y="3.5" text-anchor="middle">${pct(prog, 1)}%</text></g>
  </svg>
  <div class="cleg">
    ${SECTOR.map((c, q) => `<span><i style="background:${c}"></i>Q${q + 1}</span>`).join('')}
  </div>
  <div class="cstats">${markers.map(m => { const g = genre(m.id), n = Math.round(clamp(m.f, 0, 1) * 20); return `<div class="cs" style="--gc:${GENRE_VAR[m.id]}"><div class="row"><b>${esc(g.name)}</b><span class="lv">Lv.${level(xpTotal(m.id), m.id).lv}</span><span class="spacer"></span><span class="v">${pct(m.f, 1)}<small>%</small></span></div><div class="seg20">${Array.from({ length: 20 }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div></div>`; }).join('')}</div>`;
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
  <div class="phero"><div class="pn"><b>${doneN}</b><span>/${rows.length}</span></div><div class="pl"><small>${{ day: 'DAY', week: 'WEEK', month: 'MONTH', other: 'OTHER' }[UI.seg]}</small>${esc(lbl)}<br>完了</div>
    <div class="ticks">${rows.map(r => `<i class="${isDone(r) ? 'on' : ''}" style="--gc:${GENRE_VAR[r.t.genre]}"></i>`).join('')}</div></div>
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
  <div class="mstat"><div class="ms a"><b>${active.length}</b><span>挑戦中</span></div><div class="ms o"><b>${over.length}</b><span>期限切れ</span></div><div class="ms d"><b>${done.length}</b><span>ACHIEVED</span></div>
    ${active[0] ? `<div class="ms next"><small>NEXT DEADLINE</small><b>D-${dnFrom(active[0].deadline) - TODAY}</b><span>${esc(active[0].title)}</span></div>` : ''}</div>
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
  if (!isOpen) pill = `<span class="pill ok achieved">ACHIEVED${g.status === 'ended' ? '・終了' : ''} ${g.defeatedAt ? fmtMD(dnFrom(g.defeatedAt)) : ''}</span>`;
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
      <button class="btn pri achv" data-act="defeat" data-id="${g.id}">ACHIEVED</button>
      ${left < 0 ? `<button class="btn" data-act="retry" data-id="${g.id}">再挑戦の期限を決める</button>` : ''}
    </div>` : ''}
  </div>`;
}

/* ---------- 記録 ---------- */
function viewRecords() {
  const segs = [['overview', '積み上げ'], ['review', '振り返り']];
  const body = UI.rec === 'review' ? viewReview() : viewProgress();
  return `  ${pageHead('積み上げ', '今日までにやった分が、年末100%に向けて貯まっていく場所。月末の振り返りもここ。')}<div class="seg">${segs.map(([k, n]) => `<button class="${UI.rec === k ? 'on' : ''}" data-act="rec" data-rec="${k}">${n}</button>`).join('')}</div>${body}`;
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
/* 推移グラフ（数値のマイルストーン）の描画サイズ */
const CH = { W: 340, H: 200, l: 34, r: 10, t: 14, b: 24 };
function monthRates(TS) {
  const cur = CUR(), out = [];
  for (let m = 1; m <= parts(cur).m; m++) {
    const r = rangeRate(TS, monthStart(m), monthEnd(m));
    out.push({ m, r: r === null ? 0 : r, now: m === parts(cur).m });
  }
  return out;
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
  <p class="small muted" style="margin:0 4px 10px">月末に、この月を自分の言葉で振り返る場所です。達成率の数字は「積み上げ」にまとめています。</p>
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
  toggle(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); const c = getCount(t, k); const lv0 = level(xpTotal(t.genre), t.genre).lv, d0 = dailyDone(TODAY); setCount(t, k, c >= 1 ? 0 : 1); save(); if (c < 1) lvToast(lv0, '✓ 達成', t.genre); render(); maybeCelebrate(d0); },
  inc(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); const c = getCount(t, k); const lv0 = level(xpTotal(t.genre), t.genre).lv, d0 = dailyDone(TODAY); setCount(t, k, c + 1); save(); if (c < t.target) lvToast(lv0, '✓ 達成', t.genre); render(); maybeCelebrate(d0); },
  dec(el) { const t = taskById(el.dataset.id), k = Number(el.dataset.k); setCount(t, k, getCount(t, k) - 1); save(); render(); },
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
    const g = goalById(el.dataset.id), f = readForm('#uf'), date = el.dataset.date, lv0 = level(xpTotal(g.genre), g.genre).lv;
    if (!f.title) return toast('次の目標を入れてください');
    const ng = { id: uid('g'), title: f.title, genre: g.genre, sub: g.sub, deadline: f.deadline || strOf(DNEND), status: 'open', history: [{ at: date, text: `「${g.title}」からレベルアップ` }] };
    S.goals.push(ng);
    const keep = f.keep || [];
    tasksOfGoal(g.id).forEach(t => { if (keep.includes(t.id)) t.goals.push(ng.id); else if (!(t.goals || []).some(id => id !== g.id && (goalById(id) || {}).status === 'open')) endTask(t, date); });
    markDefeated(g, date, 'up'); g.next = ng.id;
    save(); closeModal(); render(); lvToast(lv0, '🏆 達成！', g.genre);
  },
  'defeat-end-save'(el) {
    const g = goalById(el.dataset.id), f = readForm('#ef'), date = el.dataset.date, lv0 = level(xpTotal(g.genre), g.genre).lv;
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
  'purpose-edit'() { openModal(purposeSheet()); },
  'purpose-save'() {
    const f = readForm('#pf'), genres = {};
    for (const g of S.genres) {
      const subs = [];
      for (const line of (f['s_' + g.id] || '').split('\n').map(x => x.trim()).filter(Boolean)) {
        const m = line.match(/^([^：:]+)[：:]\s*(.*)$/); const name = (m ? m[1] : line).trim(), t = m ? m[2].trim() : '';
        let sb = subs.find(x => x.name === name); if (!sb) subs.push(sb = { name, ideals: [] }); if (t) sb.ideals.push(t);
      }
      genres[g.id] = { ideal: (f['g_' + g.id] || '').trim(), subs };
    }
    S.purpose = normPurpose({ why: (f.why || '').trim(), ideal: (f.ideal || '').trim(), genres }); save(); openModal(inspireSheet()); toast('目的一覧を保存しました');
  },
  'inspire-save'() { S.motto = $('#motto').value.trim(); S.creed = $('#creed').value.trim(); S.quotes = $('#quotes').value.split('\n').map(s => s.trim()).filter(Boolean); save(); closeModal(); render(); toast('保存しました'); },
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
  const a = mo.value, b = qu.value, c = $('#creed').value; openModal(inspireSheet()); $('#motto').value = a; $('#quotes').value = b; $('#creed').value = c;
}
function inspireSheet() {
  return `<h3>目的・格言・座右の銘</h3>
  <div class="lhead pl"><b>目的一覧</b><span class="spacer"></span><button class="btn sm" data-act="purpose-edit">編集</button></div>
  ${purposeView()}
  <div class="lhead pl" style="margin-top:22px"><b>格言・信条・座右の銘</b></div>
  <div class="form">
    <label>格言（ホームの一番上に大きく表示）</label><input type="text" id="motto" value="${esc(S.motto || '')}" placeholder="例）Prends tout.">
    <label>信条（ホームの日付の下に表示）</label><textarea id="creed" style="min-height:60px">${esc(S.creed || '')}</textarea>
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
    // 目的だけのファイルなら、今のデータはそのままで目的一覧だけ差し替える
    if (d.purpose && !Array.isArray(d.tasks) && S) { S.purpose = normPurpose(d.purpose); save(); render(); toast('目的一覧を読み込みました'); return; }
    if (!Array.isArray(d.tasks) || !Array.isArray(d.goals)) throw new Error('形式が違います');
    // 今のデータに記録があれば、記録（チェック・達成・振り返り・数値）は残し、目標・タスク・目的などだけを入れ替える
    const hasRecords = S && (Object.keys(S.log || {}).length || (S.defeats || []).length || Object.keys(S.reviews || {}).length || (S.metricLog || []).length);
    if (hasRecords) {
      const n = normalize(d), old = S;
      for (const [tid, m] of Object.entries(old.log || {})) n.log[tid] = Object.assign({}, n.log[tid], m);
      n.reviews = Object.assign({}, n.reviews, old.reviews);
      const seen = new Set((n.metricLog || []).map(x => JSON.stringify(x))); n.metricLog = (n.metricLog || []).concat((old.metricLog || []).filter(x => !seen.has(JSON.stringify(x))));
      const dg = new Set((n.defeats || []).map(x => x.goal + '|' + (x.date || ''))); n.defeats = (n.defeats || []).concat((old.defeats || []).filter(x => !dg.has(x.goal + '|' + (x.date || ''))));
      for (const g of n.goals) { const og = old.goals.find(x => x.id === g.id); if (og && og.status !== 'open') { g.status = og.status; g.history = og.history || g.history; } }
      S = n; _pc.clear(); save(); UI.tab = 'home'; render(); toast('読み込みました（これまでの記録はそのまま）'); return;
    }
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
  const hide = () => { if (sp.classList.contains('out')) return; sp.classList.add('out'); setTimeout(() => sp.remove(), 900); };
  sp.addEventListener('click', hide);
  setTimeout(hide, reduce ? 900 : 3300);
}
(async function init() {
  const local = loadLocal();
  if (local) S = normalize(local);
  else {
    try { const r = await fetch('seed-2027.json', { cache: 'no-store' }); if (r.ok) { S = normalize(await r.json()); save(); } } catch (e) { /* 初期データなし（公開版） */ }
  }
  render();
  runSplash();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // 新しい版が入ったら、1回だけ読み込み直して最新の画面に切り替える
    const hadCtrl = !!navigator.serviceWorker.controller; let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  }
})();
