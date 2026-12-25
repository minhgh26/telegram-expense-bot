/**
 * Mã chạy trong trình duyệt, gửi nguyên văn ở /web/app.js. Nằm trong một chuỗi vì cách deploy của
 * dự án chỉ có một module. Không dùng dấu ` và ${ ở trong.
 *
 * Mọi chữ lấy từ máy chủ đi qua `textContent`: không có innerHTML, CSP cũng chặn. Không lưu gì
 * vào localStorage.
 */
export const CLIENT_JS = String.raw`'use strict';
{
const $ = (id) => document.getElementById(id);
const VND = new Intl.NumberFormat('vi-VN');
const money = (n) => VND.format(Math.round(n)) + 'đ';
const OFFLINE = 'Không có mạng.';

const el = (tag, cls, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
};

async function api(path, body) {
  let res;
  // Mạng chập chờn có thể treo mãi không báo lỗi, làm kẹt các khoản đang chờ phía sau.
  const signal = AbortSignal.timeout(60000);
  try {
    res = await fetch('/web/api/' + path, body === undefined ? { signal } : {
      // keepalive: đóng trang ngay sau khi bấm thì yêu cầu vẫn đi tới nơi.
      signal, keepalive: true, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error(OFFLINE), { offline: true });
  }
  const data = await res.json().catch(() => ({ error: 'Máy chủ đang lỗi. Bạn thử lại sau ít phút.' }));
  if (res.status === 401 && path !== 'login') { showLogin(); throw new Error(data.error); }
  if (!res.ok && !data.choices) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}

// Biểu tượng của nhóm lấy lại từ nút chọn nhóm, nhận ra bằng tên; nhóm lạ thì ô trống.
const nameOf = (id) => document.querySelector('#' + id + '+span em').textContent;
function categoryBadge(label) {
  const input = [...document.querySelectorAll('input[name=category]')].find((i) => nameOf(i.id) === label);
  const badge = el('span', 'badge ' + (input ? input.value : 'other'));
  if (input) badge.append(input.nextElementSibling.querySelector('svg').cloneNode(true));
  return badge;
}

// ── Đăng nhập ──────────────────────────────────────────────
function clearNumbers() {
  for (const id of ['frequent-list', 'spend', 'others', 'due']) $(id).replaceChildren();
  $('frequent').hidden = true;
  $('total').textContent = '…';
  $('compare').textContent = '';
}

function showLogin() {
  clearNumbers();
  for (const id of ['add', 'month', 'tabs']) $(id).hidden = true;
  $('login').hidden = false;
  renderTray();
  const m = /^#ma-([0-9A-Z-]+)$/.exec(location.hash);
  if (m) $('code').value = m[1];
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.submitter || e.target.querySelector('button');
  button.disabled = true;
  $('login-error').textContent = '';
  try {
    await api('login', { code: $('code').value });
    $('code').value = '';
    history.replaceState(null, '', '/web#ghi');
    await start();
  } catch (err) {
    $('login-error').textContent = err.message;
  }
  button.disabled = false;
});

$('logout').addEventListener('click', async () => {
  const left = having('wait', 'send', 'ask', 'fail').length;
  if (left && !confirm('Còn ' + left + ' khoản chưa ghi xong. Đăng xuất sẽ bỏ các khoản đó. Vẫn đăng xuất?')) return;
  try { await api('logout', {}); jobs = []; showLogin(); } catch (err) { toast(err.message); }
});

// ── Ghi khoản ──────────────────────────────────────────────
const picked = (name) => document.querySelector('input[name=' + name + ']:checked');
const pick = (name, value) => { $(name + '-' + (value || 'none')).checked = true; };

// ── Chuyển động ────────────────────────────────────────────
// Chỉ chạy khi lựa chọn vừa đổi. Lúc đứng yên, trang trông đúng như style.css quy định, không cần đo lại.
const calm = matchMedia('(prefers-reduced-motion:reduce)');
const motion = (node, frames, ms, more) => {
  if (!calm.matches) node.animate(frames, { duration: ms, easing: 'cubic-bezier(.3,1.25,.5,1)', ...more });
};
const appear = (node) => motion(node, [{ opacity: 0, translate: '0 -6px' }, {}], 220, { easing: 'ease-out' });

/** Nền của nút đang chọn trượt từ nút cũ sang nút mới. */
function slide(from, to) {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (!a.width || !b.width) return;
  motion(to, [{ transform: 'translateX(' + (a.left - b.left) + 'px) scaleX(' + a.width / b.width + ')' }, {}], 320,
    { pseudoElement: '::before' });
}
/** Biểu tượng nhún theo hướng riêng của nó (--go trong style.css). */
const hop = (svg) => motion(svg, [{}, { transform: 'var(--go,scale(1.25))', offset: .4 }, {}], 450, { easing: 'ease-in-out' });

const shown = {};
/** Gọi sau mỗi lần đổi lựa chọn, dù do người dùng bấm hay do trang tự đặt lại. */
function animatePicks() {
  for (const name of ['category', 'source', 'day']) {
    const now = picked(name);
    const before = shown[name];
    shown[name] = now;
    if (!before || before === now) continue;
    const face = now.nextElementSibling;
    if (name === 'category') hop(face.querySelector('svg')); else slide(before.nextElementSibling, face);
  }
}

/** Ngày ở Việt Nam, lùi "back" ngày, dạng 2026-12-25. */
const vnDate = (back) => new Date(Date.now() + 7 * 3600e3 - back * 86400e3).toISOString().slice(0, 10);

function syncSources() {
  const ok = 'deferred' in picked('category').dataset;
  if (ok && $('sources').hidden) { $('sources').hidden = false; appear($('sources')); }
  $('sources').hidden = !ok;
  if (!ok) pick('source', '');
  animatePicks();
}

/** Nút "Ngày khác" kiêm luôn ô chọn ngày: đang chọn thì hiện chính ngày đó, vd. "CN 20/12". */
function showDay() {
  const other = picked('day').value === 'other';
  if (other && !$('date').value) $('date').value = vnDate(0);
  const [y, m, d] = $('date').value.split('-').map(Number);
  document.querySelector('#day-other+span em').textContent = other
    ? ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ' ' + d + '/' + m
    : 'Ngày khác';
}
$('entry-form').addEventListener('change', () => { syncSources(); showDay(); });

// Ô ngày trong suốt nằm đè lên nút "Ngày khác": chạm một lần là vừa chọn mục này vừa mở lịch của máy.
$('date').addEventListener('click', () => {
  if (picked('day').value !== 'other') {
    $('date').value = vnDate(0);
    pick('day', 'other');
    animatePicks();
    showDay();
  }
  // Điện thoại tự mở lịch khi chạm; trên máy tính phải gọi. Không gọi được thì hiện ô ngày ra để gõ.
  if (matchMedia('(hover:hover)').matches) {
    try { $('date').showPicker(); } catch { $('date').classList.add('plain'); }
  }
});

// ── Hàng chờ gửi ───────────────────────────────────────────
// Bấm Lưu là xong phần người dùng; khoản được gửi ở nền, lần lượt từng khoản để hai lượt ghi không
// tranh nhau file Excel. Mỗi khoản giữ một id: gửi lại sau khi rớt mạng không ra hai dòng.
// state: wait (chờ gửi), send (đang gửi), done, ask (phải chọn số tiền), fail, gone (vừa bỏ, còn lấy lại được).
let jobs = [];
let pumping = false;
let offline = false;
let retryTimer;
let clearTimer;

const titleOf = (e) => e.description + ' ' + amountOf(e);
const having = (...states) => jobs.filter((j) => states.includes(j.state));

function enqueue(entry) {
  // Đợt trước đã xong hết thì thanh tiến trình đếm lại từ đầu.
  if (!having('wait', 'send').length) jobs = jobs.filter((j) => j.state !== 'done');
  jobs.push({ entry, id: crypto.randomUUID(), state: 'wait' });
  renderTray();
  pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  clearTimeout(retryTimer);
  let wrote = false;
  let job;
  while ($('login').hidden && (job = having('wait')[0])) {
    job.state = 'send';
    renderTray();
    try {
      const r = await api('entry', { ...job.entry, id: job.id });
      offline = false;
      if (r.choices) Object.assign(job, { state: 'ask', choices: r.choices });
      else { Object.assign(job, { state: 'done', result: r.status }); wrote = true; }
    } catch (err) {
      offline = !!err.offline;
      // Mất mạng hoặc hết phiên: chưa rõ đã ghi chưa, giữ lại để gửi tiếp với đúng id này.
      if (offline || !$('login').hidden) { job.state = 'wait'; break; }
      Object.assign(job, { state: 'fail', error: err.message, invalid: err.status === 422 });
    }
  }
  pumping = false;
  const left = having('wait').length;
  if (left && !$('login').hidden) $('login-error').textContent = 'Còn ' + left + ' khoản chờ ghi. Đăng nhập lại là gửi tiếp, đừng đóng trang.';
  if (offline) retryTimer = setTimeout(pump, 15000);
  renderTray();
  if (wrote && $('login').hidden) {
    loadFrequent();
    if (wide.matches) loadMonth();
  }
}
addEventListener('online', pump);
addEventListener('beforeunload', (e) => { if (having('wait', 'send', 'ask', 'fail').length) e.preventDefault(); });

const remove = (job) => { jobs = jobs.filter((j) => j !== job); renderTray(); };

/** Bỏ khoản: để lại vài giây cho lỡ tay thì lấy lại được, rồi mới mất hẳn. */
const GONE_MS = 3500;
function drop(job) {
  Object.assign(job, { was: job.state, state: 'gone', goneAt: Date.now() });
  job.goneTimer = setTimeout(() => remove(job), GONE_MS);
  renderTray();
}
function takeBack(job) {
  clearTimeout(job.goneTimer);
  job.state = job.was;
  renderTray();
}
const resend = (job, amount) => {
  job.entry = { ...job.entry, amount };
  job.error = undefined;
  job.state = 'wait';
  renderTray();
  pump();
};

/** Đưa khoản lỗi về ô nhập để sửa. */
function edit(job) {
  if ($('amount').value || $('description').value) { toast('Lưu hoặc xoá khoản đang nhập trước đã.'); return; }
  const e = job.entry;
  $('amount').value = e.amount;
  $('description').value = e.description;
  pick('category', e.category);
  pick('source', e.source);
  const day = ['0', '1'].find((back) => vnDate(Number(back)) === e.date) || 'other';
  pick('day', day);
  $('date').value = e.date;
  showDay();
  syncSources();
  remove(job);
  location.hash = '#ghi';
  $('amount').focus();
}

function action(text, run) {
  const b = el('button', '', text);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}

let showAll = false;
let room = 0;

/** Lời báo khi không có khoản nào phải xem. */
function trayText(waiting) {
  if (offline && waiting.length) return 'Mất mạng, ' + waiting.length + ' khoản chờ gửi';
  if (waiting.length) return 'Đang ghi ' + waiting[0].entry.description;
  const done = having('done');
  const held = done.filter((j) => j.result === 'queued').length;
  if (held) return 'OneDrive lỗi, bot giữ ' + held + ' khoản và tự ghi lại sau';
  if (done.some((j) => j.result === 'duplicate')) return 'Máy chủ đã nhận từ trước. Xem tin ✅ trong Telegram.';
  return 'Đã ghi xong';
}

const amountOf = (e) => (typeof e.amount === 'number' ? money(e.amount) : e.amount);
const badgeOf = (job) => categoryBadge(nameOf('category-' + job.entry.category));
/** Tên khoản và lời kèm trên một dòng, dài quá thì "…"; chạm vào là hiện đủ, chạm nữa thì gọn lại. */
function what(job, note, kind) {
  const text = el('span', 'what cut' + (job.full ? ' full' : ''), el('b', '', job.entry.description),
    ...(note ? [el('small', kind || '', note)] : []));
  text.addEventListener('click', () => { job.full = !job.full; renderTray(); });
  return text;
}

/** "2k", "1k5", "2tr", "1tr5" như cách gõ; số lẻ hơn thì viết đủ. */
function brief(n) {
  const [unit, name] = n < 1e6 ? [1e3, 'k'] : [1e6, 'tr'];
  const tenths = n / (unit / 10);
  if (!Number.isInteger(tenths)) return money(n);
  return Math.floor(tenths / 10) + name + (tenths % 10 || '');
}

const bin = () => $('bin').content.firstElementChild.cloneNode(true);

/** Khoản cần xem gói trong một dòng: tên bên trái, nút bên phải. */
function stuckLine(job) {
  if (job.state === 'gone') {
    const back = action('Lấy lại', () => takeBack(job));
    back.className = 'back';
    // Vẽ lại giữa chừng thì vạch đếm ngược chạy tiếp, không chạy lại từ đầu.
    const delay = (job.goneAt - Date.now()) + 'ms';
    const text = el('span', 'what cut gone', el('b', '', job.entry.description));
    const mark = el('i', 'binned', bin());
    for (const e of [back, text.firstChild, mark]) e.style.setProperty('--delay', delay);
    return [mark, text, back];
  }
  const cross = action('', () => drop(job));
  cross.append(bin());
  cross.setAttribute('aria-label', 'Bỏ khoản ' + titleOf(job.entry));
  cross.className = 'cross';
  // Đang hỏi số tiền thì hai nút đã nêu số, không nhắc lại số vừa gõ.
  const text = what(job, job.state === 'ask' ? '' : job.error || amountOf(job.entry), 'why');
  return [badgeOf(job), text,
    ...(job.state === 'ask' ? job.choices.map((n) => { const b = action(brief(n), () => resend(job, n)); b.className = 'sum'; return b; })
      : job.invalid ? [action('Sửa', () => edit(job))]
        : [action('Thử lại', () => resend(job, job.entry.amount))]),
    cross];
}

/** Một dòng cho khoản đang chờ; khoản ghi được rồi thì rời khỏi thanh. "+n" mở các khoản còn lại. */
function renderTray() {
  clearTimeout(clearTimer);
  const waiting = having('wait', 'send');
  const stuck = having('ask', 'fail', 'gone');
  const opening = $('tray').hidden;
  $('tray').hidden = !jobs.length || !$('login').hidden;
  if (opening && !$('tray').hidden) motion($('tray'), [{ opacity: 0, translate: '0 10px' }, {}], 200, { easing: 'ease-out' });
  if (jobs.length) {
    const left = [...stuck, ...waiting];
    const rest = offline && !stuck.length ? left : left.slice(1);
    $('tray').className = offline && waiting.length ? 'warn' : waiting.length ? 'busy' : stuck.length ? 'warn' : 'ok';
    const part = jobs.length - left.length + (having('send').length ? 0.5 : 0);
    $('tray-bar').style.width = (100 * part / jobs.length) + '%';
    const line = stuck.length ? stuckLine(stuck[0]) : [
      el('i', 'mark'), el('span', waiting.length && !offline ? 'what cut' : 'what', el('b', '', trayText(waiting)),
        ...(waiting.length && !offline ? [el('small', '', amountOf(waiting[0].entry))] : []))];
    if (rest.length) {
      const more = action('+' + rest.length, () => { showAll = !showAll; renderTray(); });
      more.className = showAll ? 'more open' : 'more';
      more.setAttribute('aria-label', showAll ? 'Thu gọn' : 'Xem ' + rest.length + ' khoản còn lại');
      line.push(more);
    } else showAll = false;
    $('tray-line').replaceChildren(...line);
    $('tray-list').replaceChildren(...(showAll ? rest : []).map((job) => el('li', '',
      ...(stuck.includes(job) ? stuckLine(job) : [badgeOf(job), what(job, amountOf(job.entry)), el('small', '', 'chờ')]))));
    if (!left.length) {
      const plain = having('done').every((j) => j.result === 'written');
      clearTimer = setTimeout(() => { jobs = []; renderTray(); }, plain ? 2000 : 8000);
    }
  }
  // Chừa chỗ để thanh này không đè lên nút Lưu và cuối trang.
  // Đang mở danh sách thì giữ chỗ cao nhất: từng khoản ghi xong rút đi, nút Lưu vẫn đứng yên tới khi thu gọn.
  const height = $('tray').offsetHeight;
  room = showAll && height ? Math.max(room, height) : height;
  document.documentElement.style.setProperty('--tray', room + 'px');
}

$('entry-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const day = picked('day').value;
  const typing = document.activeElement.classList.contains('line');
  enqueue({
    amount: $('amount').value.trim(),
    description: $('description').value.trim(),
    category: picked('category').value,
    source: picked('source').value || null,
    date: day === 'other' ? $('date').value : vnDate(Number(day)),
  });
  $('amount').value = '';
  $('description').value = '';
  // "Ngày khác" thì giữ cả ngày đã chọn, để ghi bù nhiều khoản của một ngày cũ.
  if (day !== 'other') pick('day', '0');
  showDay();
  animatePicks();
  // Đang gõ phím thì về ô tiền để nhập tiếp; bấm nút trên điện thoại thì đừng bật bàn phím lên.
  if (typing || wide.matches) $('amount').focus();
});

/** Điền sẵn khoản hay ghi, chưa lưu: người dùng còn chọn ngày rồi mới bấm Lưu. Ngày đang chọn giữ nguyên. */
function fill(f) {
  // Dưới 1.000đ phải kèm "k", vì số trần nhỏ được hiểu là nghìn.
  $('amount').value = f.amount < 1000 ? f.amount / 1000 + 'k' : brief(f.amount);
  $('description').value = f.description;
  pick('category', f.category);
  syncSources();
  pick('source', f.source);
  animatePicks();
  for (const id of ['amount', 'description']) motion($(id), [{}, { scale: 1.04, offset: .4 }, {}], 300);
}

async function loadFrequent() {
  let list;
  const version = orderVersion;
  try { list = await api('frequent'); } catch (err) { if (!err.offline) console.error(err); return; }
  // Đang kéo, hoặc vừa kéo xong mà câu trả lời còn theo thứ tự cũ: bỏ, dropHeld sẽ tải lại.
  if (held || version !== orderVersion) return;
  $('frequent').hidden = !list.length;
  $('frequent-list').replaceChildren(...list.map((f) => {
    const label = nameOf('category-' + f.category);
    const source = f.source ? ' · ' + nameOf('source-' + f.source) : '';
    const b = el('button', '', categoryBadge(label),
      el('span', '', el('b', '', f.description), el('small', '', money(f.amount) + source)));
    b.title = label + ', giữ để đổi vị trí';
    b.type = 'button';
    b.dataset.id = f.id;
    b.addEventListener('click', () => fill(f));
    return b;
  }));
}

// ── Ấn giữ để đổi vị trí ───────────────────────────────────
// Nút đang giữ đi theo ngón tay, các nút khác dạt ra. Nút đang giữ không bao giờ bị gỡ khỏi trang giữa
// chừng (chỉ dời các nút quanh nó), vì gỡ ra là trình duyệt ngắt luôn cú chạm.
const HOLD_MS = 400;
const SLOP = 8;
const quick = $('frequent-list');
let press = null;
let held = null;
let swallowClick = false;
let orderVersion = 0;

const orderNow = () => [...quick.children].map((b) => b.dataset.id);

function lift() {
  const { b, x, y } = press;
  press = null;
  if (!b.isConnected) return;
  const box = quick.getBoundingClientRect();
  held = {
    b, x, y, before: orderNow().join(),
    // Ngón tay nằm ở đâu trên nút thì giữ nguyên chỗ đó.
    gripX: x - (box.left + b.offsetLeft - quick.scrollLeft), gripY: y - (box.top + b.offsetTop),
  };
  // Thả tay ra trình duyệt vẫn bắn "click": không được để nó thành một khoản.
  swallowClick = true;
  b.classList.add('held');
  if (navigator.vibrate) navigator.vibrate(15);
  requestAnimationFrame(edgeScroll);
}

/** Dời các nút giữa nút đang giữ và nút dưới ngón tay sang phía bên kia. */
function makeRoom(x, y) {
  const all = [...quick.children];
  const from = all.indexOf(held.b);
  const last = all[all.length - 1];
  const row = Math.max(0, Math.min(y, last.offsetTop + last.offsetHeight - 1));
  const to = all.findIndex((n) => {
    if (n === held.b || row < n.offsetTop - 8 || row >= n.offsetTop + n.offsetHeight) return false;
    const middle = n.offsetLeft + n.offsetWidth / 2;
    return all.indexOf(n) > from ? x > middle && x < n.offsetLeft + n.offsetWidth + 8 : x < middle && x > n.offsetLeft - 8;
  });
  if (to < 0) return;
  const moving = to > from ? all.slice(from + 1, to + 1) : all.slice(to, from);
  const was = all.map((n) => [n.offsetLeft, n.offsetTop]);
  if (to > from) held.b.before(...moving); else held.b.after(...moving);
  all.forEach((n, i) => {
    const dx = was[i][0] - n.offsetLeft;
    const dy = was[i][1] - n.offsetTop;
    if (n !== held.b && (dx || dy)) motion(n, [{ translate: dx + 'px ' + dy + 'px' }, {}], 220);
  });
}

function follow() {
  const box = quick.getBoundingClientRect();
  const x = held.x - box.left + quick.scrollLeft;
  const y = held.y - box.top;
  makeRoom(x, y);
  const dy = wide.matches ? y - held.gripY - held.b.offsetTop : 0;
  held.b.style.translate = (x - held.gripX - held.b.offsetLeft) + 'px ' + dy + 'px';
}

/** Giữ ở mép trái hoặc phải thì hàng nút tự cuộn. */
function edgeScroll() {
  if (!held) return;
  const box = quick.getBoundingClientRect();
  const push = held.x > box.right - 44 ? 7 : held.x < box.left + 44 ? -7 : 0;
  const was = quick.scrollLeft;
  // Nút đang kéo ló ra ngoài làm hàng dài thêm: chặn ở mép thật của nút cuối.
  const last = quick.lastElementChild;
  const most = Math.max(0, last.offsetLeft + last.offsetWidth + 14 - quick.clientWidth);
  if (push) quick.scrollLeft = Math.max(0, Math.min(most, was + push));
  if (quick.scrollLeft !== was) follow();
  requestAnimationFrame(edgeScroll);
}

async function dropHeld() {
  clearTimeout(press && press.timer);
  press = null;
  if (!held) return;
  const { b, before } = held;
  held = null;
  motion(b, [{ translate: b.style.translate || '0 0' }, { translate: '0 0' }], 200);
  b.style.translate = '';
  b.classList.remove('held');
  const ids = orderNow();
  if (b.isConnected && ids.join() !== before) {
    const mine = ++orderVersion;
    try { await api('order', { ids }); } catch (err) {
      if ($('login').hidden) toast(err.offline ? 'Mất mạng, chưa lưu được vị trí mới.' : 'Chưa lưu được vị trí mới.');
    }
    // Đã kéo tiếp trong lúc chờ thì để lượt sau tải lại.
    if (mine !== orderVersion) return;
  }
  if ($('login').hidden) loadFrequent();
}

quick.addEventListener('pointerdown', (e) => {
  swallowClick = false;
  const b = e.target.closest('button');
  if (!b || held || !e.isPrimary || e.button) return;
  if (press) clearTimeout(press.timer);
  press = { b, x: e.clientX, y: e.clientY, timer: setTimeout(lift, HOLD_MS) };
});
addEventListener('pointermove', (e) => {
  if (!e.isPrimary) return;
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) { clearTimeout(press.timer); press = null; }
  if (held) { held.x = e.clientX; held.y = e.clientY; follow(); }
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => { if (e.isPrimary) dropHeld(); });
quick.addEventListener('touchmove', (e) => { if (held) e.preventDefault(); }, { passive: false });
quick.addEventListener('contextmenu', (e) => { if (press || held) e.preventDefault(); });
// detail = 0 là bấm bằng bàn phím, không dính gì tới cú giữ trước đó.
quick.addEventListener('click', (e) => { if (swallowClick && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);

// ── Tháng này ──────────────────────────────────────────────
const pair = (tag, label, value) => el(tag, 'pair', el('span', '', label), el('b', '', value));

function compareText(m) {
  const p = m.previous;
  if (!p) return 'Chưa so được với tháng trước.';
  const diff = Math.round(p.now - p.before);
  const range = (m.day > 1 ? '1–' : '') + m.day + ' tháng ' + p.month;
  if (!diff) return 'Bằng ' + range;
  return (diff > 0 ? 'Nhiều hơn ' : 'Ít hơn ') + money(Math.abs(diff)) + ' so với ' + range;
}

function dueText(d) {
  const when = d.days === 0 ? 'hôm nay' : 'còn ' + d.days + ' ngày';
  const share = d.statement === null ? '' : ': ' + money(d.statement) + (d.closed ? '' : ', chưa chốt');
  return 'Hạn ' + d.due + ' (' + when + ')' + share;
}

let loading = false;
let again = false;
// Đăng xuất trong lúc đang tải thì số liệu về muộn không được hiện lên trang đăng nhập.
const mustBeIn = () => { if (!$('login').hidden) throw new Error('Đã đăng xuất.'); };
async function loadMonth() {
  // Vừa ghi thêm khoản trong lúc đang tải: tải xong thì tải lại, không thì tổng thiếu khoản đó.
  if (loading) { again = true; return; }
  loading = true;
  again = false;
  $('reload').disabled = true;
  try {
    // Lần lượt, không song song: hai lượt cùng làm mới quyền OneDrive thì một lượt hỏng.
    const m = await api('month');
    mustBeIn();
    $('month-title').textContent = 'Đã chi ' + m.title.toLowerCase();
    $('total').textContent = money(m.total);
    $('compare').textContent = compareText(m);
    const max = Math.max(...m.spend.map((s) => s[1]));
    $('spend').replaceChildren(...m.spend.map(([label, n]) => {
      const bar = el('i');
      bar.style.width = (100 * n / max) + '%';
      const li = el('li', '', categoryBadge(label),
        el('div', 'grow', pair('div', label, money(n)), el('div', 'track', bar)));
      li.title = Math.round(100 * n / m.total) + '% tổng chi';
      return li;
    }));
    if (!m.spend.length) $('spend').append(el('li', '', 'Tháng này chưa có khoản chi nào.'));
    $('others').replaceChildren(...[['Thu nhập', m.income], ...m.others].map(([l, n]) =>
      el('div', '', categoryBadge(l), pair('div', l, money(n)))));

    const due = await api('due');
    mustBeIn();
    $('due').replaceChildren(...due.map((d) => {
      const note = el('small', d.unpaid && d.days <= 3 ? 'soon' : '', dueText(d));
      const box = el('div', 'grow', pair('div', d.label, d.unpaid === null ? 'chưa đọc được' : money(d.unpaid)), note);
      if (d.undated) box.append(el('small', '', 'Chưa tính ' + money(d.undated) + ' của các khoản thiếu ngày.'));
      return el('li', '', el('span', 'badge ' + d.source, el('i', 'dot')), box);
    }));
    if (!due.length) $('due').append(el('li', '', 'Chưa đặt hạn trả nào. Gửi /han cho bot để đặt.'));
    else $('due').append(el('li', '', el('small', '', 'Cộng từ khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.')));
  } catch (err) {
    toast(err.message);
  }
  loading = false;
  $('reload').disabled = false;
  if (again && $('login').hidden) loadMonth();
}
$('reload').addEventListener('click', loadMonth);

// ── Chuyển trang ───────────────────────────────────────────
/** Màn hình rộng thì hai trang nằm cạnh nhau, khớp với cỡ trong style.css. */
const wide = matchMedia('(min-width:900px)');

function route() {
  if (!$('login').hidden || location.hash.startsWith('#ma-')) { showLogin(); return; }
  const month = location.hash === '#thang';
  const old = document.querySelector('#tabs [aria-current]');
  $('add').hidden = month && !wide.matches;
  $('month').hidden = !month && !wide.matches;
  for (const [id, on] of [['tab-ghi', !month], ['tab-thang', month]]) {
    if (on) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  }
  const tab = $(month ? 'tab-thang' : 'tab-ghi');
  if (old && old !== tab && !wide.matches) {
    // Trang mới trồi lên chứ không lướt ngang: lướt ngang làm trình duyệt điện thoại nới khung, đẩy lệch thanh dưới.
    slide(old, tab);
    hop(tab.querySelector('svg'));
    motion($(month ? 'month' : 'add'), [{ opacity: 0, translate: '0 14px' }, {}], 260, { easing: 'ease-out' });
  }
  $('toast').hidden = true;
  scrollTo(0, 0);
  if (month || wide.matches) loadMonth();
}
addEventListener('hashchange', route);
wide.addEventListener('change', route);

async function start() {
  if (location.hash.startsWith('#ma-')) { showLogin(); return; }
  $('login').hidden = true;
  $('tabs').hidden = false;
  route();
  pump();
  await loadFrequent();
}
syncSources();
start();
}
`;
