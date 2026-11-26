'use strict';
/* ===== 세무사 암기 (라이트너 박스 + OX 문제) ===== */
const SUPABASE_URL = 'https://gsnubffwmbvtzsdnnlht.supabase.co';
const SUPABASE_KEY = 'sb_publishable_T5eytHtyfqlFFNNxA0tqjw_AYPXTtH-';
const DAY = 86400000;
const BOX_COLORS = ['#e03131', '#f08c00', '#fab005', '#74b816', '#2f9e44'];
const DEFAULT_INTERVALS = [1, 2, 4, 8, 16];

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (s, r = document) => r.querySelector(s);

const S = {
  user: null, cards: [], loading: false,
  settings: { box_intervals: DEFAULT_INTERVALS.slice(), exam_date: null },
  tab: 'today', sub: null,
  session: null, logs: null, batches: null,
  imp: null, impMsg: '', edit: null, pending: 0,
  ui: {
    today: { subject: '', unit: '', kind: '', newLimit: 20 },
    solve: { subject: '', unit: '', source: 'all', count: 20, mode: 'practice' },
    cards: { q: '', subject: '', kind: '', limit: 50 },
    wrong: { subject: '' },
  },
};

/* ---------- 유틸 ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 안전한 서식만 허용 (줄바꿈, 굵게, 기울임, 밑줄, 위/아래첨자)
function fmt(s) {
  return esc(s)
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(/&lt;(\/?)(b|i|u|sub|sup|strong|em)&gt;/gi, '<$1$2>');
}
const cut = (s, n) => { s = String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const natural = (a, b) => a.localeCompare(b, 'ko', { numeric: true });
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function toast(msg, err) {
  const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}
function bg(p, label) {
  S.pending++;
  Promise.resolve(p).then(r => { if (r && r.error) throw r.error; })
    .catch(e => { console.error(e); toast((label || '저장') + ' 실패: ' + (e.message || e), true); })
    .finally(() => { S.pending--; });
}
const prep = c => { c._due = Date.parse(c.next_review_at); return c; };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const dayKey = d => { d = new Date(d); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

async function fetchAll(table, build) {
  const out = []; const size = 1000; let from = 0;
  for (;;) {
    const { data, error } = await build(sb.from(table)).range(from, from + size - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < size) break;
    from += size;
  }
  return out;
}

/* ---------- 복습 간격 ---------- */
function nextReview(box) {
  const iv = S.settings.box_intervals[box - 1] || 1;
  const today = startOfToday().getTime();
  let t = today + iv * DAY;
  if (S.settings.exam_date) {
    const ex = new Date(S.settings.exam_date + 'T00:00:00').getTime();
    const cap = Math.max(ex - DAY, today + DAY); // 시험 전날까지는 다시 보도록 상한
    t = Math.min(t, cap);
  }
  return new Date(t);
}
function dday() {
  const ex = S.settings.exam_date; if (!ex) return null;
  return Math.round((new Date(ex + 'T00:00:00') - startOfToday()) / DAY);
}
const ddayText = d => d === null ? '' : d > 0 ? 'D-' + d : d === 0 ? 'D-Day' : 'D+' + (-d);

/* ---------- 필터 ---------- */
const match = (c, o) => (!o.subject || c.subject === o.subject) && (!o.unit || c.unit === o.unit) && (!o.kind || c.kind === o.kind);
const subjects = () => [...new Set(S.cards.map(c => c.subject).filter(Boolean))].sort(natural);
const unitsOf = s => [...new Set(S.cards.filter(c => !s || c.subject === s).map(c => c.unit).filter(Boolean))].sort(natural);
// 숫자 입력은 칸을 벗어날 때 화면이 다시 그려지며 버튼 클릭이 씹히는 문제가 있어 선택 목록으로 처리
const numSelect = (path, val, list, suffix) => `<select data-bind="${path}" data-num>${[...new Set([...list, val])].sort((a, b) => a - b).map(v => `<option value="${v}"${v === val ? ' selected' : ''}>${v}${suffix}</option>`).join('')}</select>`;
const optList = (list, val, allLabel) => `<option value="">${esc(allLabel)}</option>` + list.map(v => `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(v)}</option>`).join('');

/* ---------- 로그인 / 불러오기 ---------- */
function loginView() {
  return `<div class="login"><h1>📚 세무사 암기</h1><div class="muted">내 계정으로 로그인하세요</div>
  <div class="field"><label class="f">이메일</label><input id="email" type="email" autocomplete="username"></div>
  <div class="field"><label class="f">비밀번호</label><input id="pw" type="password" autocomplete="current-password"></div>
  <button class="btn primary big" data-act="login">로그인</button>
  <div id="loginmsg" class="note err-text"></div></div>`;
}
async function doLogin() {
  const email = $('#email').value.trim(), pw = $('#pw').value;
  $('#loginmsg').textContent = '로그인 중…';
  const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
  if (error) { $('#loginmsg').textContent = '로그인 실패: ' + error.message; return; }
  S.user = data.user; await loadAll();
}
async function loadAll() {
  S.loading = true; render();
  try {
    const rows = await fetchAll('cards', q => q.select('*').order('created_at').order('id'));
    S.cards = rows.map(prep);
    const { data } = await sb.from('settings').select('*').maybeSingle();
    if (data) {
      S.settings = {
        box_intervals: Array.isArray(data.box_intervals) && data.box_intervals.length === 5 ? data.box_intervals : DEFAULT_INTERVALS.slice(),
        exam_date: data.exam_date || null,
      };
    }
  } catch (e) { toast('불러오기 실패: ' + (e.message || e), true); }
  S.loading = false; render();
}

/* ---------- 화면 틀 ---------- */
function header() {
  return `<header class="top"><div class="logo">📚 세무사 암기</div><button class="icon" data-act="tab" data-tab="settings" aria-label="설정">⚙️</button></header>`;
}
function tabbar() {
  const t = [['today', '🗓', '오늘'], ['solve', '✍️', '풀이'], ['wrong', '📝', '오답'], ['cards', '🗂', '카드'], ['stats', '📊', '통계']];
  const wn = S.cards.filter(c => c.last_result === false).length;
  return `<nav class="tabs">${t.map(([k, i, l]) =>
    `<button class="${S.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}"><span>${i}</span>${l}${k === 'wrong' && wn ? `<b class="badge">${wn}</b>` : ''}</button>`).join('')}</nav>`;
}
function render() {
  const app = $('#app');
  if (!S.user) { app.innerHTML = loginView(); return; }
  if (S.loading && !S.cards.length) { app.innerHTML = '<div class="center">불러오는 중…</div>'; return; }
  if (S.session) { app.innerHTML = sessionView(); return; }
  let v = '';
  switch (S.tab) {
    case 'today': v = todayView(); break;
    case 'solve': v = solveView(); break;
    case 'wrong': v = wrongView(); break;
    case 'cards': v = S.sub === 'import' ? importView() : cardsView(); break;
    case 'stats': v = statsView(); break;
    case 'settings': v = settingsView(); break;
  }
  app.innerHTML = header() + `<main>${v}</main>` + tabbar() + (S.edit ? editModal() : '');
}

/* ---------- 오늘 (라이트너 복습) ---------- */
function boxBar(cards) {
  const n = [0, 0, 0, 0, 0]; cards.forEach(c => n[c.box - 1]++);
  return `<div class="boxbar">${n.map((v, i) => v ? `<i style="flex:${v};background:${BOX_COLORS[i]}"></i>` : '').join('')}</div>
  <div class="boxleg">${n.map((v, i) => `<span><u style="background:${BOX_COLORS[i]}"></u>${i + 1}번 ${v}</span>`).join('')}</div>`;
}
function todayView() {
  const u = S.ui.today, now = Date.now();
  const pool = S.cards.filter(c => match(c, u));
  const due = pool.filter(c => c._due <= now);
  const rev = due.filter(c => c.review_count > 0).length;
  const nw = due.filter(c => c.review_count === 0).length;
  const todo = rev + Math.min(nw, u.newLimit);
  const d = dday();
  if (!S.cards.length) {
    return `<div class="panel"><h3>아직 카드가 없어요</h3><p class="note">‘카드’ 탭에서 CSV 파일을 가져오거나 직접 추가해 보세요.</p>
    <button class="btn primary" data-act="tab" data-tab="cards">카드 탭으로 가기</button></div>`;
  }
  return `
  <div class="hero">
    <div class="stat"><small>오늘 학습할 카드</small><b>${todo}</b><small>복습 ${rev} · 새 카드 ${Math.min(nw, u.newLimit)}${nw > u.newLimit ? ` (남은 새 카드 ${nw - u.newLimit})` : ''}</small></div>
    <div class="stat"><small>시험까지</small><b>${d === null ? '–' : ddayText(d)}</b><small>${d === null ? '설정에서 시험일 입력' : S.settings.exam_date}</small></div>
  </div>
  <div class="panel">
    <div class="grid2">
      <div><label class="f">과목</label><select data-bind="today.subject">${optList(subjects(), u.subject, '전체 과목')}</select></div>
      <div><label class="f">단원</label><select data-bind="today.unit">${optList(unitsOf(u.subject), u.unit, '전체 단원')}</select></div>
      <div><label class="f">유형</label><select data-bind="today.kind"><option value="">전체</option><option value="card"${u.kind === 'card' ? ' selected' : ''}>암기카드</option><option value="ox"${u.kind === 'ox' ? ' selected' : ''}>OX 문제</option></select></div>
      <div><label class="f">하루 새 카드 상한</label>${numSelect('today.newLimit', u.newLimit, [0, 10, 20, 30, 50, 100, 200], '장')}</div>
    </div>
  </div>
  <button class="btn primary big" data-act="start-srs" ${todo ? '' : 'disabled'}>${todo ? `학습 시작 (${todo}장)` : '오늘 할 학습을 모두 끝냈어요 🎉'}</button>
  <div class="panel"><h3>박스 현황 ${u.subject || u.unit || u.kind ? '(필터 적용)' : ''}</h3>${boxBar(pool)}
    <p class="note">맞히면 다음 박스로, 틀리면 1번으로 돌아가요. 복습 간격: ${S.settings.box_intervals.join(' / ')}일</p></div>`;
}
function startSRS() {
  const u = S.ui.today, now = Date.now();
  const due = S.cards.filter(c => c._due <= now && match(c, u));
  const rev = shuffle(due.filter(c => c.review_count > 0));
  const nw = due.filter(c => c.review_count === 0).slice(0, u.newLimit);
  begin('srs', [...rev, ...nw]);
}

/* ---------- 학습 세션 ---------- */
function begin(mode, cards) {
  if (!cards.length) { toast('학습할 카드가 없어요'); return; }
  S.session = {
    mode, queue: cards.map(c => ({ card: c, retry: false })), idx: 0, revealed: false, picked: null,
    stats: { right: 0, wrong: 0 }, answers: [], done: false,
  };
  render(); window.scrollTo(0, 0);
}
const MODE_LABEL = { srs: '오늘 학습', practice: '연습', eval: '평가', wrong: '오답 풀기' };
function sessionView() {
  const s = S.session;
  if (s.done) return summaryView();
  const it = s.queue[s.idx], c = it.card, total = s.queue.length;
  const pct = Math.round(s.idx / total * 100);
  const meta = `<div class="meta"><span class="pill${c.kind === 'ox' ? ' ox' : ''}">${c.kind === 'ox' ? 'OX' : '카드'}</span>
    ${c.subject ? `<span>${esc(c.subject)}</span>` : ''}${c.unit ? `<span>· ${esc(c.unit)}</span>` : ''}
    ${s.mode === 'srs' ? `<span>· 박스 ${c.box}</span>` : ''}${it.retry ? '<span>· 다시 도전</span>' : ''}</div>`;
  let body, actions;
  if (c.kind === 'card') {
    body = `<div class="qcard">${meta}<div class="q">${fmt(c.front)}</div>
      ${s.revealed ? `<hr><div class="a">${fmt(c.back)}</div>${c.explanation ? `<div class="exp">${fmt(c.explanation)}</div>` : ''}` : ''}</div>`;
    actions = s.revealed
      ? `<div class="ox"><button class="x" data-act="grade" data-v="0">X 몰랐어요</button><button class="o" data-act="grade" data-v="1">O 알았어요</button></div>`
      : `<button class="btn primary big" data-act="reveal">정답 보기</button>`;
  } else {
    let fb = '';
    if (s.picked) {
      const ok = s.picked === c.answer_ox;
      fb = `<div class="verdict ${ok ? 'ok' : 'bad'}">${ok ? '✓ 정답!' : '✗ 오답 — 정답은 ' + esc(c.answer_ox)}</div>${c.explanation ? `<div class="exp">${fmt(c.explanation)}</div>` : ''}`;
    }
    body = `<div class="qcard">${meta}<div class="q">${fmt(c.front)}</div>${fb}</div>`;
    actions = !s.picked
      ? `<div class="ox"><button class="x" data-act="pick" data-v="X">X</button><button class="o" data-act="pick" data-v="O">O</button></div>`
      : `<button class="btn primary big" data-act="next">다음</button>`;
  }
  return `<div class="sess">
    <div class="sesstop"><button class="btn sm" data-act="exit">← 나가기</button><div class="progress"><i style="width:${pct}%"></i></div>
    <span class="muted">${MODE_LABEL[s.mode]} ${s.idx + 1}/${total}</span></div>${body}${actions}
    <p class="note" style="text-align:center">키보드: Space/Enter ${c.kind === 'card' ? '정답 보기' : '다음'} · O / X</p></div>`;
}
function record(correct) {
  const s = S.session, it = s.queue[s.idx], c = it.card;
  s.answers.push({ card: c, correct, picked: s.picked, retry: it.retry });
  if (it.retry) return;
  if (correct) s.stats.right++; else s.stats.wrong++;
  if (s.mode === 'srs') {
    applySRS(c, correct);
    if (!correct) s.queue.push({ card: c, retry: true }); // 같은 세션에서 한 번 더
  } else applyPractice(c, correct);
}
function applySRS(c, correct) {
  const before = c.box, after = correct ? Math.min(5, before + 1) : 1;
  const nr = nextReview(after), nowIso = new Date().toISOString();
  Object.assign(c, {
    box: after, next_review_at: nr.toISOString(), _due: nr.getTime(), review_count: c.review_count + 1,
    wrong_count: c.wrong_count + (correct ? 0 : 1), last_result: correct, last_reviewed_at: nowIso,
  });
  bg(sb.from('cards').update({
    box: after, next_review_at: c.next_review_at, review_count: c.review_count,
    wrong_count: c.wrong_count, last_result: correct, last_reviewed_at: nowIso,
  }).eq('id', c.id), '카드 저장');
  bg(sb.from('study_logs').insert({ card_id: c.id, result: correct, box_before: before, box_after: after }), '기록 저장');
  S.logs = null;
}
function applyPractice(c, correct) { // 박스는 건드리지 않고 정오답만 기록
  const nowIso = new Date().toISOString();
  c.wrong_count += correct ? 0 : 1; c.last_result = correct; c.last_reviewed_at = nowIso;
  bg(sb.from('cards').update({ wrong_count: c.wrong_count, last_result: correct, last_reviewed_at: nowIso }).eq('id', c.id), '카드 저장');
  bg(sb.from('study_logs').insert({ card_id: c.id, result: correct, box_before: c.box, box_after: c.box }), '기록 저장');
  S.logs = null;
}
function advance() {
  const s = S.session; s.idx++; s.revealed = false; s.picked = null;
  if (s.idx >= s.queue.length) s.done = true;
  render(); window.scrollTo(0, 0);
}
function summaryView() {
  const s = S.session, { right, wrong } = s.stats, n = right + wrong, acc = n ? Math.round(right / n * 100) : 0;
  const first = s.answers.filter(a => !a.retry);
  const list = (s.mode === 'eval' ? first : first.filter(a => !a.correct)).map(a => {
    const c = a.card;
    return `<details class="wr"${a.correct ? '' : ' open'}><summary>${a.correct ? '✓' : '✗'} ${esc(cut(c.front, 70))}</summary><div class="body">${fmt(c.front)}
      ${c.kind === 'ox' ? `<br><b>정답: ${esc(c.answer_ox)}</b>${a.picked ? ` (내 답: ${esc(a.picked)})` : ''}` : `<br><b>${fmt(c.back)}</b>`}
      ${c.explanation ? `<div class="exp">${fmt(c.explanation)}</div>` : ''}</div></details>`;
  }).join('');
  const hasWrong = first.some(a => !a.correct);
  return `<div class="sess"><div class="panel"><div class="muted" style="text-align:center">${MODE_LABEL[s.mode]} 결과</div>
    <div class="result-big">${acc}%</div><div class="muted" style="text-align:center">${n}문제 중 ${right}개 정답</div></div>
    ${list ? `<h3>${s.mode === 'eval' ? '문제별 결과' : '틀린 문제'}</h3>${list}` : ''}
    <div class="rowflex" style="margin-top:14px"><button class="btn primary" style="flex:1" data-act="end-session">끝내기</button>
    ${hasWrong ? '<button class="btn" style="flex:1" data-act="retry-wrong">틀린 것만 다시</button>' : ''}</div></div>`;
}

/* ---------- 문제풀이 (OX) ---------- */
function solvePool() {
  const u = S.ui.solve;
  return S.cards.filter(c => c.kind === 'ox' && match(c, u)).filter(c =>
    u.source === 'new' ? c.last_result === null : u.source === 'wrong' ? c.last_result === false : true);
}
function solveView() {
  const u = S.ui.solve, n = solvePool().length;
  return `<div class="panel"><h3>OX 문제풀이</h3>
    <div class="grid2">
      <div><label class="f">과목</label><select data-bind="solve.subject">${optList(subjects(), u.subject, '전체 과목')}</select></div>
      <div><label class="f">단원</label><select data-bind="solve.unit">${optList(unitsOf(u.subject), u.unit, '전체 단원')}</select></div>
      <div><label class="f">출제 범위</label><select data-bind="solve.source">
        <option value="all"${u.source === 'all' ? ' selected' : ''}>전체</option>
        <option value="new"${u.source === 'new' ? ' selected' : ''}>안 풀어본 것</option>
        <option value="wrong"${u.source === 'wrong' ? ' selected' : ''}>오답노트</option></select></div>
      <div><label class="f">문항 수</label>${numSelect('solve.count', u.count, [10, 20, 30, 50, 100], '문항')}</div>
    </div>
    <div class="seg" style="margin-top:12px">
      <label><input type="radio" name="smode" data-bind="solve.mode" value="practice"${u.mode === 'practice' ? ' checked' : ''}><span>연습 (바로 해설)</span></label>
      <label><input type="radio" name="smode" data-bind="solve.mode" value="eval"${u.mode === 'eval' ? ' checked' : ''}><span>평가 (끝나고 채점)</span></label>
    </div>
    <p class="note">조건에 맞는 OX 문제 ${n}개. 풀이는 복습 박스에 영향을 주지 않고, 틀린 문제는 오답노트에 쌓여요.</p></div>
    <button class="btn primary big" data-act="start-solve" ${n ? '' : 'disabled'}>시작하기 (${Math.min(n, u.count || 0)}문항)</button>`;
}
function startSolve() {
  const u = S.ui.solve;
  begin(u.mode, shuffle(solvePool()).slice(0, Math.max(1, u.count || 1)));
}

/* ---------- 오답노트 ---------- */
function wrongList() {
  const s = S.ui.wrong.subject;
  return S.cards.filter(c => c.last_result === false && (!s || c.subject === s))
    .sort((a, b) => String(b.last_reviewed_at).localeCompare(String(a.last_reviewed_at)));
}
function wrongView() {
  const list = wrongList();
  return `<div class="panel"><div class="grid2"><div><label class="f">과목</label>
    <select data-bind="wrong.subject">${optList(subjects(), S.ui.wrong.subject, '전체 과목')}</select></div>
    <div style="align-self:end"><button class="btn primary" style="width:100%" data-act="start-wrong" ${list.length ? '' : 'disabled'}>오답 풀기 (${list.length})</button></div></div></div>
    ${list.length ? list.slice(0, 100).map(c => `<details class="wr"><summary><span class="pill${c.kind === 'ox' ? ' ox' : ''}">${c.kind === 'ox' ? 'OX' : '카드'}</span>${esc(cut(c.front, 60))}</summary>
      <div class="body">${fmt(c.front)}<br><b>${c.kind === 'ox' ? '정답: ' + esc(c.answer_ox) : fmt(c.back)}</b>
      ${c.explanation ? `<div class="exp">${fmt(c.explanation)}</div>` : ''}
      <div class="muted" style="margin-top:8px">${esc(c.subject)} ${c.unit ? '· ' + esc(c.unit) : ''} · 오답 ${c.wrong_count}회</div>
      <button class="btn sm" style="margin-top:8px" data-act="clear-wrong" data-id="${c.id}">오답노트에서 빼기</button></div></details>`).join('')
      : '<div class="center">오답이 없어요 👍</div>'}
    ${list.length > 100 ? `<p class="note">최근 100개만 표시했어요. (전체 ${list.length}개는 ‘오답 풀기’에 모두 포함)</p>` : ''}`;
}

/* ---------- 카드 관리 ---------- */
function filteredCards() {
  const u = S.ui.cards, q = u.q.trim().toLowerCase();
  return S.cards.filter(c => (!u.subject || c.subject === u.subject) && (!u.kind || c.kind === u.kind) &&
    (!q || (c.front + ' ' + c.back + ' ' + c.tags + ' ' + c.explanation + ' ' + c.unit).toLowerCase().includes(q)));
}
function cardListHtml() {
  const all = filteredCards(), shown = all.slice(0, S.ui.cards.limit);
  return `<div class="muted" style="margin:6px 2px">${all.length}개</div>` +
    shown.map(c => `<button class="row" data-act="edit" data-id="${c.id}"><div class="t"><span class="pill${c.kind === 'ox' ? ' ox' : ''}">${c.kind === 'ox' ? 'OX' : '카드'}</span>${esc(cut(c.front, 70))}</div>
      <div class="m">${esc(c.subject)}${c.unit ? ' · ' + esc(c.unit) : ''} · 박스 ${c.box}${c.last_result === false ? ' · 오답' : ''}</div></button>`).join('') +
    (all.length > shown.length ? '<button class="btn" style="width:100%" data-act="more">더 보기</button>' : '');
}
function cardsView() {
  const u = S.ui.cards;
  return `<div class="rowflex" style="margin:8px 0"><button class="btn primary" data-act="new-card">+ 카드 추가</button>
    <button class="btn" data-act="open-import">CSV 가져오기</button><span class="spacer"></span></div>
  <div class="panel"><input id="q" type="text" placeholder="검색 (문제, 정답, 태그)" value="${esc(u.q)}">
    <div class="grid2" style="margin-top:8px">
      <select data-bind="cards.subject">${optList(subjects(), u.subject, '전체 과목')}</select>
      <select data-bind="cards.kind"><option value="">전체 유형</option><option value="card"${u.kind === 'card' ? ' selected' : ''}>암기카드</option><option value="ox"${u.kind === 'ox' ? ' selected' : ''}>OX 문제</option></select>
    </div></div><div id="cardlist">${cardListHtml()}</div>`;
}
function editModal() {
  const d = S.edit.draft, isOx = d.kind === 'ox';
  return `<div class="overlay"><div class="sheet"><h3>${S.edit.id ? '카드 수정' : '카드 추가'}</h3>
    <div class="seg field"><label><input type="radio" name="e_kind" value="card" data-act="edit-kind"${!isOx ? ' checked' : ''}><span>암기카드</span></label>
    <label><input type="radio" name="e_kind" value="ox" data-act="edit-kind"${isOx ? ' checked' : ''}><span>OX 문제</span></label></div>
    <div class="grid2 field"><div><label class="f">과목</label><input id="e_subject" type="text" list="dl_s" value="${esc(d.subject)}"></div>
    <div><label class="f">단원</label><input id="e_unit" type="text" list="dl_u" value="${esc(d.unit)}"></div></div>
    <datalist id="dl_s">${subjects().map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="dl_u">${unitsOf(d.subject).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <div class="field"><label class="f">${isOx ? '진술(문제)' : '앞면(질문)'}</label><textarea id="e_front">${esc(d.front)}</textarea></div>
    ${isOx ? `<div class="field"><label class="f">정답</label><div class="seg"><label><input type="radio" name="e_ox" value="O"${d.answer_ox === 'O' ? ' checked' : ''}><span>O</span></label>
      <label><input type="radio" name="e_ox" value="X"${d.answer_ox === 'X' ? ' checked' : ''}><span>X</span></label></div></div>`
      : `<div class="field"><label class="f">뒷면(정답)</label><textarea id="e_back">${esc(d.back)}</textarea></div>`}
    <div class="field"><label class="f">해설 (선택)</label><textarea id="e_exp">${esc(d.explanation)}</textarea></div>
    <div class="field"><label class="f">태그 (선택)</label><input id="e_tags" type="text" value="${esc(d.tags)}"></div>
    <div class="rowflex" style="margin-top:14px">${S.edit.id ? '<button class="btn danger" data-act="del-card">삭제</button>' : ''}<span class="spacer"></span>
    <button class="btn" data-act="edit-cancel">취소</button><button class="btn primary" data-act="save-card">저장</button></div></div></div>`;
}
function readEditForm() {
  const d = S.edit.draft, v = id => { const e = $('#' + id); return e ? e.value : null; };
  const k = $('input[name=e_kind]:checked'); if (k) d.kind = k.value;
  const set = (key, id) => { const x = v(id); if (x !== null) d[key] = x; };
  set('subject', 'e_subject'); set('unit', 'e_unit'); set('front', 'e_front'); set('back', 'e_back'); set('explanation', 'e_exp'); set('tags', 'e_tags');
  const o = $('input[name=e_ox]:checked'); if (o) d.answer_ox = o.value;
}
async function saveCard() {
  readEditForm(); const d = S.edit.draft;
  if (!d.front.trim()) return toast('앞면(문제)을 입력하세요', true);
  if (d.kind === 'ox' && !['O', 'X'].includes(d.answer_ox)) return toast('정답 O/X를 고르세요', true);
  if (d.kind === 'card' && !d.back.trim()) return toast('뒷면(정답)을 입력하세요', true);
  const payload = {
    kind: d.kind, subject: d.subject.trim(), unit: d.unit.trim(), tags: d.tags.trim(), front: d.front.trim(),
    back: d.kind === 'card' ? d.back.trim() : '', answer_ox: d.kind === 'ox' ? d.answer_ox : null, explanation: d.explanation.trim(),
  };
  const q = S.edit.id ? sb.from('cards').update(payload).eq('id', S.edit.id).select().single() : sb.from('cards').insert(payload).select().single();
  const { data, error } = await q;
  if (error) return toast(error.code === '23505' ? '같은 과목에 같은 내용의 카드가 이미 있어요' : '저장 실패: ' + error.message, true);
  if (S.edit.id) { const i = S.cards.findIndex(c => c.id === S.edit.id); if (i >= 0) S.cards[i] = prep(data); }
  else S.cards.push(prep(data));
  S.edit = null; render(); toast('저장했어요');
}

/* ---------- CSV 가져오기 ---------- */
const ALIAS = {
  card: {
    front: ['앞면', 'front', '질문', 'question', '문제', 'q'],
    back: ['뒷면', 'back', '정답', '답', 'answer', 'a', '해답'],
    explanation: ['해설', 'explanation', '설명', '풀이'],
    subject: ['과목', 'subject', 'deck', '덱'], unit: ['단원', 'unit', 'chapter', '챕터', '목차'], tags: ['태그', 'tags', 'tag', 'labels'],
  },
  ox: {
    front: ['진술', 'statement', '문제', '질문', '앞면', 'front', '문항', '지문'],
    answer_ox: ['정답', 'answer', 'ox', 'o/x', '정오', '정답(o/x)', '정답ox', '답', 'answer_ox'],
    explanation: ['해설', 'explanation', '설명', '풀이', '뒷면', 'back'],
    subject: ['과목', 'subject', 'deck', '덱'], unit: ['단원', 'unit', 'chapter', '챕터', '목차'], tags: ['태그', 'tags', 'tag', 'labels'],
  },
};
const FIELDS = {
  card: [['front', '앞면 *'], ['back', '뒷면 *'], ['subject', '과목'], ['unit', '단원'], ['tags', '태그'], ['explanation', '해설']],
  ox: [['front', '진술(문제) *'], ['answer_ox', '정답 O/X *'], ['explanation', '해설'], ['subject', '과목'], ['unit', '단원'], ['tags', '태그']],
};
const normH = s => String(s || '').trim().toLowerCase().replace(/\s+/g, '');
function normOX(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (['o', '○', '〇', 'ο', '참', 'true', 't', '맞다', '맞음', '옳다', '옳음', '1'].includes(t)) return 'O';
  if (['x', '×', '✕', '✗', 'ⅹ', '거짓', 'false', 'f', '틀리다', '틀림', '그르다', '그름', '0'].includes(t)) return 'X';
  return null;
}
function decodeBuf(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (e) { return new TextDecoder('euc-kr').decode(buf); } // 엑셀 CSV(CP949) 대응
}
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const lines = text.split(/\r?\n/); let i = 0;
  while (i < lines.length && lines[i].startsWith('#')) i++; // 안키 내보내기의 #separator 같은 머리글 제거
  const r = Papa.parse(lines.slice(i).join('\n'), { skipEmptyLines: 'greedy' });
  return r.data;
}
function loadImportText(name, text) {
  const rows = parseCSV(text);
  if (rows.length < 1) { toast('읽을 수 있는 행이 없어요', true); return; }
  const allAlias = new Set(Object.values(ALIAS).flatMap(o => Object.values(o).flat()));
  const hasHeader = rows[0].some(h => allAlias.has(normH(h)));
  const imp = { fileName: name, rows, hasHeader, kind: 'card', map: {}, defSubject: '', defUnit: '', batchName: name, importing: false, msg: '' };
  imp.kind = detectKind(imp);
  automap(imp);
  S.imp = imp; render();
}
function colValues(imp, idx) { const r = imp.hasHeader ? imp.rows.slice(1) : imp.rows; return r.map(x => x[idx]).filter(v => String(v ?? '').trim() !== ''); }
function isOxCol(imp, idx, min = 0.8) { const v = colValues(imp, idx); return v.length > 0 && v.filter(x => normOX(x)).length / v.length >= min; }
function detectKind(imp) {
  const ncol = Math.max(...imp.rows.slice(0, 20).map(r => r.length));
  if (imp.hasHeader) {
    const hs = imp.rows[0].map(normH);
    const oxHead = hs.findIndex(h => ['ox', 'o/x', '정오', '정답(o/x)', '정답ox', 'answer_ox'].includes(h));
    if (oxHead >= 0) return 'ox';
    if (hs.some(h => ['진술', 'statement'].includes(h))) return 'ox';
    const ans = hs.findIndex(h => ['정답', 'answer', '답'].includes(h));
    if (ans >= 0 && isOxCol(imp, ans, 0.5)) return 'ox';
    return 'card';
  }
  return ncol >= 2 && isOxCol(imp, 1) ? 'ox' : 'card';
}
function automap(imp) {
  const ncol = Math.max(...imp.rows.slice(0, 20).map(r => r.length));
  const hs = imp.hasHeader ? imp.rows[0].map(normH) : [];
  const map = {};
  for (const [f] of FIELDS[imp.kind]) {
    let idx = -1;
    if (imp.hasHeader) {
      const al = ALIAS[imp.kind][f] || [];
      for (const a of al) { const k = hs.findIndex((h, i) => h === a && !Object.values(map).includes(i)); if (k >= 0) { idx = k; break; } }
    }
    map[f] = idx;
  }
  if (!imp.hasHeader) { // 안키식: 앞면 / 뒷면(또는 정답) / (태그)
    if (imp.kind === 'card') { map.front = 0; map.back = ncol > 1 ? 1 : -1; map.tags = ncol > 2 ? 2 : -1; }
    else { map.front = 0; map.answer_ox = 1; map.explanation = ncol > 2 ? 2 : -1; }
  }
  imp.map = map;
}
const importKey = o => o.kind + '\u0001' + o.subject + '\u0001' + o.front;
function buildItems(imp) {
  const rows = imp.hasHeader ? imp.rows.slice(1) : imp.rows, m = imp.map;
  const out = []; let bad = 0;
  for (const r of rows) {
    const g = k => (m[k] >= 0 ? String(r[m[k]] ?? '').trim() : '');
    const front = g('front'); if (!front) { bad++; continue; }
    const o = { kind: imp.kind, front, subject: g('subject') || imp.defSubject.trim(), unit: g('unit') || imp.defUnit.trim(), tags: g('tags'), explanation: g('explanation'), back: '', answer_ox: null };
    if (imp.kind === 'card') { o.back = g('back'); if (!o.back) { bad++; continue; } }
    else { const a = normOX(g('answer_ox')); if (!a) { bad++; continue; } o.answer_ox = a; }
    out.push(o);
  }
  const seen = new Set(), items = []; let dup = 0;
  for (const o of out) { const k = importKey(o); if (seen.has(k)) { dup++; continue; } seen.add(k); items.push(o); }
  return { items, bad, dup };
}
function importView() {
  const imp = S.imp;
  const batches = (S.batches || []).map(b => {
    const n = S.cards.filter(c => c.batch_id === b.id).length;
    return `<div class="row" style="display:flex;gap:8px;align-items:center"><div style="flex:1"><div class="t">${esc(b.name)}</div>
      <div class="m">${new Date(b.created_at).toLocaleString('ko-KR')} · ${n}개</div></div>
      <button class="btn sm danger" data-act="del-batch" data-id="${b.id}">취소(삭제)</button></div>`;
  }).join('');
  let form = '';
  if (!imp) {
    form = `<div class="panel"><h3>CSV 파일 선택</h3>
      <input type="file" id="csvfile" accept=".csv,.tsv,.txt,text/csv,text/plain">
      <p class="note">암기카드: 앞면, 뒷면, 과목, 단원, 태그 / OX 문제: 진술, 정답(O/X), 해설, 과목, 단원, 태그.<br>
      첫 줄이 제목이면 자동으로 열을 맞춰요. 제목이 없는 안키 내보내기 파일(앞면, 뒷면, 태그)도 가져올 수 있어요. 엑셀로 저장한 한글 CSV도 읽어요.</p></div>`;
  } else {
    const { items, bad, dup } = buildItems(imp);
    const heads = imp.hasHeader ? imp.rows[0].map(String) : imp.rows[0].map((_, i) => '열 ' + (i + 1));
    const sel = f => `<select data-imp="map.${f}"><option value="-1"${imp.map[f] === -1 ? ' selected' : ''}>(없음)</option>${heads.map((h, i) => `<option value="${i}"${imp.map[f] === i ? ' selected' : ''}>${esc(cut(h, 24))}</option>`).join('')}</select>`;
    const pv = items.slice(0, 5);
    form = `<div class="panel"><h3>${esc(imp.fileName)}</h3>
      <div class="seg field"><label><input type="radio" name="ikind" data-imp="kind" value="card"${imp.kind === 'card' ? ' checked' : ''}><span>암기카드</span></label>
      <label><input type="radio" name="ikind" data-imp="kind" value="ox"${imp.kind === 'ox' ? ' checked' : ''}><span>OX 문제</span></label></div>
      <label class="rowflex note"><input type="checkbox" data-imp="hasHeader"${imp.hasHeader ? ' checked' : ''}> 첫 줄은 제목(머리글)</label>
      <div class="grid2" style="margin-top:8px">${FIELDS[imp.kind].map(([f, l]) => `<div><label class="f">${l}</label>${sel(f)}</div>`).join('')}</div>
      <div class="grid2" style="margin-top:8px"><div><label class="f">기본 과목 (열이 없거나 비었을 때)</label><input type="text" data-imp="defSubject" value="${esc(imp.defSubject)}" placeholder="예: 재정학"></div>
      <div><label class="f">기본 단원</label><input type="text" data-imp="defUnit" value="${esc(imp.defUnit)}"></div></div>
      <div style="margin-top:8px"><label class="f">묶음 이름 (나중에 한 번에 취소할 때 보여요)</label><input type="text" data-imp="batchName" value="${esc(imp.batchName)}"></div></div>
      <div class="panel"><h3>미리보기</h3><div class="note">가져올 수 있는 카드 <b>${items.length}</b>개${bad ? ` · 건너뜀 ${bad}행(필수 값 없음/정답 형식 오류)` : ''}${dup ? ` · 파일 안 중복 ${dup}개` : ''}</div>
      <div class="prev"><table><tr><th>과목</th><th>단원</th><th>${imp.kind === 'ox' ? '진술' : '앞면'}</th><th>${imp.kind === 'ox' ? '정답' : '뒷면'}</th></tr>
      ${pv.map(o => `<tr><td>${esc(o.subject)}</td><td>${esc(o.unit)}</td><td>${esc(cut(o.front, 40))}</td><td>${esc(cut(imp.kind === 'ox' ? o.answer_ox : o.back, 30))}</td></tr>`).join('')}</table></div>
      ${imp.msg ? `<div class="note">${esc(imp.msg)}</div>` : ''}
      <div class="rowflex"><button class="btn" data-act="imp-cancel" ${imp.importing ? 'disabled' : ''}>다른 파일</button><span class="spacer"></span>
      <button class="btn primary" data-act="imp-run" ${items.length && !imp.importing ? '' : 'disabled'}>${imp.importing ? '가져오는 중…' : `${items.length}개 가져오기`}</button></div></div>`;
  }
  return `<div class="rowflex" style="margin:8px 0"><button class="btn sm" data-act="close-import">← 카드 목록</button></div>
    ${S.impMsg ? `<div class="panel">${esc(S.impMsg)}</div>` : ''}${form}
    <div class="panel"><h3>가져온 기록</h3>${batches || '<div class="note">아직 가져온 기록이 없어요.</div>'}</div>`;
}
async function runImport() {
  const imp = S.imp; const { items } = buildItems(imp);
  const existing = new Set(S.cards.map(importKey));
  const fresh = items.filter(o => !existing.has(importKey(o)));
  const skipped = items.length - fresh.length;
  if (!fresh.length) { imp.msg = `새로 넣을 카드가 없어요 (이미 있는 카드 ${skipped}개)`; render(); return; }
  imp.importing = true; imp.msg = '준비 중…'; render();
  try {
    const { data: b, error: be } = await sb.from('import_batches').insert({ name: imp.batchName || imp.fileName }).select().single();
    if (be) throw be;
    const base = Date.now(); let ok = 0, dupe = 0;
    for (let i = 0; i < fresh.length; i += 300) {
      const chunk = fresh.slice(i, i + 300).map((o, j) => ({ ...o, batch_id: b.id, created_at: new Date(base + i + j).toISOString() }));
      const { error } = await sb.from('cards').insert(chunk);
      if (error && error.code === '23505') { // 중복이 섞여 있으면 한 줄씩
        for (const row of chunk) {
          const r = await sb.from('cards').insert(row);
          if (r.error) { if (r.error.code === '23505') dupe++; else throw r.error; } else ok++;
        }
      } else if (error) throw error; else ok += chunk.length;
      imp.msg = `가져오는 중… ${Math.min(i + 300, fresh.length)} / ${fresh.length}`; render();
    }
    if (ok === 0) await sb.from('import_batches').delete().eq('id', b.id);
    S.impMsg = `✅ ${ok}개 가져왔어요.` + (skipped + dupe ? ` (이미 있어서 건너뜀 ${skipped + dupe}개)` : '');
    S.imp = null;
    await loadAll(); await loadBatches(); render();
  } catch (e) {
    imp.importing = false; imp.msg = '가져오기 실패: ' + (e.message || e) + ' (이미 들어간 카드는 ‘가져온 기록’에서 취소할 수 있어요)';
    await loadAll(); await loadBatches(); render();
  }
}
async function loadBatches() {
  const { data } = await sb.from('import_batches').select('*').order('created_at', { ascending: false });
  S.batches = data || [];
}

/* ---------- 통계 ---------- */
async function loadLogs() {
  const since = new Date(Date.now() - 90 * DAY).toISOString();
  S.logs = await fetchAll('study_logs', q => q.select('card_id,result,studied_at').gte('studied_at', since).order('studied_at').order('id'));
}
function statsView() {
  if (!S.logs) return '<div class="center">통계 계산 중…</div>';
  const byId = new Map(S.cards.map(c => [c.id, c]));
  const todayStart = startOfToday().getTime(), since30 = Date.now() - 30 * DAY;
  const days = new Map();
  let todayN = 0;
  for (const l of S.logs) {
    const t = Date.parse(l.studied_at); const k = dayKey(t);
    days.set(k, (days.get(k) || 0) + 1);
    if (t >= todayStart) todayN++;
  }
  let streak = 0; const d = startOfToday();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d))) { streak++; d.setDate(d.getDate() - 1); }
  const last14 = []; for (let i = 13; i >= 0; i--) { const x = new Date(startOfToday().getTime() - i * DAY); last14.push({ k: dayKey(x), n: days.get(dayKey(x)) || 0, d: x.getDate() }); }
  const mx = Math.max(1, ...last14.map(x => x.n));
  const sub = new Map(), unit = new Map();
  for (const c of S.cards) { const s = sub.get(c.subject || '(과목 없음)') || { n: 0, m: 0, r: 0, t: 0 }; s.n++; if (c.box === 5) s.m++; sub.set(c.subject || '(과목 없음)', s); }
  for (const l of S.logs) {
    if (Date.parse(l.studied_at) < since30) continue;
    const c = byId.get(l.card_id); if (!c) continue;
    const s = sub.get(c.subject || '(과목 없음)'); if (s) { s.t++; if (l.result) s.r++; }
    const uk = (c.subject || '(과목 없음)') + '\u0001' + (c.unit || '(단원 없음)');
    const u = unit.get(uk) || { t: 0, r: 0 }; u.t++; if (l.result) u.r++; unit.set(uk, u);
  }
  const weak = [...unit.entries()].filter(([, v]) => v.t >= 5).map(([k, v]) => ({ k: k.split('\u0001'), acc: v.r / v.t, t: v.t })).sort((a, b) => a.acc - b.acc).slice(0, 6);
  const dd = dday();
  const pct = (r, t) => t ? Math.round(r / t * 100) + '%' : '–';
  return `<div class="hero"><div class="stat"><small>오늘 푼 문제</small><b>${todayN}</b></div><div class="stat"><small>연속 학습일</small><b>${streak}일</b></div>
    <div class="stat"><small>시험</small><b>${dd === null ? '–' : ddayText(dd)}</b></div></div>
  <div class="panel"><h3>최근 14일 학습량</h3><div class="bars">${last14.map(x => `<div class="${x.n ? '' : 'z'}" style="height:${Math.max(2, x.n / mx * 100)}%" title="${x.k}: ${x.n}"></div>`).join('')}</div>
    <div class="barlab">${last14.map(x => `<span>${x.d}</span>`).join('')}</div></div>
  <div class="panel"><h3>전체 박스 분포</h3>${boxBar(S.cards)}</div>
  <div class="panel"><h3>과목별 현황</h3><table class="t"><tr><th>과목</th><th>카드</th><th>5번 박스</th><th>정답률(30일)</th></tr>
    ${[...sub.entries()].sort((a, b) => natural(a[0], b[0])).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${v.n ? Math.round(v.m / v.n * 100) : 0}%</td><td>${pct(v.r, v.t)}</td></tr>`).join('')}</table></div>
  <div class="panel"><h3>취약 단원 (최근 30일, 5회 이상 푼 곳)</h3>${weak.length ? `<table class="t"><tr><th>과목 · 단원</th><th>풀이</th><th>정답률</th></tr>${weak.map(w => `<tr><td>${esc(w.k[0])} · ${esc(w.k[1])}</td><td>${w.t}</td><td>${Math.round(w.acc * 100)}%</td></tr>`).join('')}</table>` : '<div class="note">아직 데이터가 부족해요.</div>'}</div>`;
}

/* ---------- 설정 ---------- */
function settingsView() {
  const iv = S.settings.box_intervals;
  return `<div class="panel"><h3>박스별 복습 간격 (일)</h3>
    <div class="grid2" style="grid-template-columns:repeat(5,1fr)">${iv.map((v, i) => `<div><label class="f">${i + 1}번</label><input id="iv${i}" type="number" min="1" value="${v}"></div>`).join('')}</div>
    <div style="margin-top:12px"><label class="f">시험일 (설정하면 복습 간격이 시험 전날을 넘지 않아요)</label><input id="examdate" type="date" value="${S.settings.exam_date || ''}"></div>
    <button class="btn primary" style="margin-top:12px" data-act="save-settings">저장</button></div>
  <div class="panel"><h3>백업</h3><p class="note">모든 카드를 CSV 파일로 내려받아요. (엑셀에서 한글이 깨지지 않게 저장됩니다)</p>
    <button class="btn" data-act="export">카드 전체 내보내기 (CSV)</button></div>
  <div class="panel"><h3>계정</h3><p class="note">${esc(S.user.email || '')}</p><button class="btn danger" data-act="logout">로그아웃</button></div>`;
}
async function saveSettings() {
  const iv = [0, 1, 2, 3, 4].map(i => Math.max(1, parseInt($('#iv' + i).value) || 1));
  const ex = $('#examdate').value || null;
  const { error } = await sb.from('settings').upsert({ user_id: S.user.id, box_intervals: iv, exam_date: ex }, { onConflict: 'user_id' });
  if (error) return toast('저장 실패: ' + error.message, true);
  S.settings = { box_intervals: iv, exam_date: ex }; toast('저장했어요'); render();
}
function exportCSV() {
  const rows = S.cards.map(c => ({ kind: c.kind, subject: c.subject, unit: c.unit, tags: c.tags, front: c.front, back: c.back, answer_ox: c.answer_ox || '', explanation: c.explanation, box: c.box, review_count: c.review_count, wrong_count: c.wrong_count }));
  const blob = new Blob(['﻿' + Papa.unparse(rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'cards-' + dayKey(Date.now()) + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- 이벤트 ---------- */
const A = {
  login: () => doLogin(),
  logout: async () => { await sb.auth.signOut(); S.user = null; S.cards = []; S.session = null; S.logs = null; render(); },
  tab: d => {
    S.tab = d.tab; S.sub = null; render(); window.scrollTo(0, 0);
    if (d.tab === 'stats' && !S.logs) loadLogs().then(render).catch(e => toast('통계 실패: ' + e.message, true));
  },
  'start-srs': () => startSRS(),
  'start-solve': () => startSolve(),
  'start-wrong': () => begin('wrong', shuffle(wrongList())),
  'clear-wrong': d => {
    const c = S.cards.find(x => x.id === d.id); if (!c) return;
    c.last_result = null; bg(sb.from('cards').update({ last_result: null }).eq('id', c.id), '저장'); render();
  },
  reveal: () => { S.session.revealed = true; render(); },
  grade: d => { record(d.v === '1'); advance(); },
  pick: d => {
    const s = S.session; s.picked = d.v; record(d.v === s.queue[s.idx].card.answer_ox);
    if (s.mode === 'eval') advance(); else render();
  },
  next: () => advance(),
  exit: () => { if (!S.session.done && S.session.idx > 0 && !confirm('학습을 중단할까요? (지금까지 푼 기록은 저장돼 있어요)')) return; A['end-session'](); },
  'end-session': () => { S.session = null; S.logs = null; render(); window.scrollTo(0, 0); },
  'retry-wrong': () => { const w = S.session.answers.filter(a => !a.retry && !a.correct).map(a => a.card); S.session = null; begin('wrong', shuffle(w)); },
  more: () => { S.ui.cards.limit += 50; $('#cardlist').innerHTML = cardListHtml(); },
  'new-card': () => { S.edit = { id: null, draft: { kind: 'card', subject: S.ui.cards.subject || '', unit: '', tags: '', front: '', back: '', answer_ox: '', explanation: '' } }; render(); },
  edit: d => {
    const c = S.cards.find(x => x.id === d.id); if (!c) return;
    S.edit = { id: c.id, draft: { kind: c.kind, subject: c.subject, unit: c.unit, tags: c.tags, front: c.front, back: c.back, answer_ox: c.answer_ox || '', explanation: c.explanation } }; render();
  },
  'edit-kind': () => { readEditForm(); render(); },
  'edit-cancel': () => { S.edit = null; render(); },
  'save-card': () => saveCard(),
  'del-card': async () => {
    if (!confirm('이 카드를 삭제할까요?')) return;
    const { error } = await sb.from('cards').delete().eq('id', S.edit.id);
    if (error) return toast('삭제 실패: ' + error.message, true);
    S.cards = S.cards.filter(c => c.id !== S.edit.id); S.edit = null; render(); toast('삭제했어요');
  },
  'open-import': async () => { S.sub = 'import'; S.impMsg = ''; S.imp = null; render(); await loadBatches(); render(); },
  'close-import': () => { S.sub = null; S.imp = null; S.impMsg = ''; render(); },
  'imp-cancel': () => { S.imp = null; render(); },
  'imp-run': () => runImport(),
  'del-batch': async d => {
    const b = (S.batches || []).find(x => x.id === d.id); if (!b) return;
    const n = S.cards.filter(c => c.batch_id === b.id).length;
    if (!confirm(`‘${b.name}’ 묶음으로 가져온 카드 ${n}개를 모두 삭제할까요?`)) return;
    const { error } = await sb.from('import_batches').delete().eq('id', b.id);
    if (error) return toast('삭제 실패: ' + error.message, true);
    S.cards = S.cards.filter(c => c.batch_id !== b.id); S.batches = S.batches.filter(x => x.id !== b.id); render(); toast('취소했어요');
  },
  'save-settings': () => saveSettings(),
  export: () => exportCSV(),
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || el.matches('input')) return;
  const f = A[el.dataset.act]; if (f) f(el.dataset, el);
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.matches('input[data-act]')) { const f = A[el.dataset.act]; if (f) f(el.dataset, el); return; }
  if (el.id === 'csvfile' && el.files[0]) {
    const f = el.files[0]; loadImportText(f.name.replace(/\.[^.]+$/, ''), decodeBuf(await f.arrayBuffer())); return;
  }
  if (el.dataset.imp !== undefined && S.imp) { // 가져오기 설정 변경
    const key = el.dataset.imp, imp = S.imp;
    if (IMP_TEXT.includes(key)) { imp[key] = el.value; return; } // 글자 입력칸은 다시 그리지 않음
    if (key.startsWith('map.')) imp.map[key.slice(4)] = parseInt(el.value);
    else if (key === 'kind') { imp.kind = el.value; automap(imp); }
    else if (key === 'hasHeader') { imp.hasHeader = el.checked; automap(imp); }
    else imp[key] = el.value;
    render(); return;
  }
  if (el.dataset.bind) {
    const [a, b] = el.dataset.bind.split('.'); let v = el.value;
    if (el.dataset.num !== undefined) v = Math.max(0, parseInt(v) || 0);
    S.ui[a][b] = v; if (b === 'subject' && 'unit' in S.ui[a]) S.ui[a].unit = '';
    if (a === 'cards') S.ui.cards.limit = 50;
    render();
  }
});
const IMP_TEXT = ['defSubject', 'defUnit', 'batchName'];
document.addEventListener('input', e => {
  const k = e.target.dataset && e.target.dataset.imp;
  if (k && S.imp && IMP_TEXT.includes(k)) { S.imp[k] = e.target.value; return; }
  if (e.target.id === 'q') { S.ui.cards.q = e.target.value; S.ui.cards.limit = 50; $('#cardlist').innerHTML = cardListHtml(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !S.user && e.target.id && (e.target.id === 'pw' || e.target.id === 'email')) { doLogin(); return; }
  const s = S.session; if (!s || s.done || S.edit) return;
  if (e.target.matches && e.target.matches('input,textarea,select')) return;
  const k = e.key.toLowerCase(), c = s.queue[s.idx].card;
  if (c.kind === 'card') {
    if (!s.revealed) { if (k === ' ' || k === 'enter') { e.preventDefault(); A.reveal(); } }
    else if (k === 'o' || k === 'arrowright') A.grade({ v: '1' });
    else if (k === 'x' || k === 'arrowleft') A.grade({ v: '0' });
  } else if (!s.picked) {
    if (k === 'o') A.pick({ v: 'O' }); else if (k === 'x') A.pick({ v: 'X' });
  } else if (k === ' ' || k === 'enter') { e.preventDefault(); A.next(); }
});
window.addEventListener('beforeunload', e => { if (S.pending > 0) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- 시작 ---------- */
async function boot() {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (session) { S.user = session.user; await loadAll(); } else render();
  } catch (e) { render(); }
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && S.user) { S.user = null; S.cards = []; render(); } });
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
