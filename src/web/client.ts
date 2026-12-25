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
  if (!res.ok && !data.choices) throw new Error(data.error);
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

/** Ngày ở Việt Nam, lùi "back" ngày, dạng 2026-12-25. */
const vnDate = (back) => new Date(Date.now() + 7 * 3600e3 - back * 86400e3).toISOString().slice(0, 10);

function syncSources() {
  const ok = 'deferred' in picked('category').dataset;
  $('sources').hidden = !ok;
  if (!ok) pick('source', '');
}
$('entry-form').addEventListener('change', () => {
  syncSources();
  const other = picked('day').value === 'other';
  if (other && $('date').hidden) $('date').value = vnDate(0);
  $('date').hidden = !other;
});

// ── Hàng chờ gửi ───────────────────────────────────────────
// Bấm Lưu là xong phần người dùng; khoản được gửi ở nền, lần lượt từng khoản để hai lượt ghi không
// tranh nhau file Excel. Mỗi khoản giữ một id: gửi lại sau khi rớt mạng không ra hai dòng.
// state: wait (chờ gửi), send (đang gửi), done, ask (phải chọn số tiền), fail.
let jobs = [];
let pumping = false;
let offline = false;
let retryTimer;
let clearTimer;

const titleOf = (e) => e.description + ' ' + (typeof e.amount === 'number' ? money(e.amount) : e.amount);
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
      Object.assign(job, { state: 'fail', error: err.message });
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

function trayText() {
  const waiting = having('wait', 'send').length;
  const stuck = having('ask', 'fail').length;
  if (offline && waiting) return 'Mất mạng. Có mạng lại là tự gửi ' + waiting + ' khoản.';
  if (waiting) return 'Đang ghi ' + waiting + ' khoản' + (stuck ? ', ' + stuck + ' khoản cần bạn xem' : '');
  if (stuck) return stuck + ' khoản cần bạn xem';
  const held = having('done').filter((j) => j.result === 'queued').length;
  if (held) return 'OneDrive đang lỗi. Bot giữ ' + held + ' khoản và tự ghi lại mỗi 5 phút.';
  if (having('done').some((j) => j.result === 'duplicate')) return 'Máy chủ đã nhận từ lần gửi trước. Xem tin ✅ trong Telegram.';
  return 'Đã ghi xong';
}

const drop = (job) => { jobs = jobs.filter((j) => j !== job); renderTray(); };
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
  pick('day', 'other');
  $('date').value = e.date;
  $('date').hidden = false;
  syncSources();
  drop(job);
  location.hash = '#ghi';
  $('amount').focus();
}

function action(text, run) {
  const b = el('button', '', text);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}

const STATE_TEXT = { send: 'đang ghi…', wait: 'chờ', ask: 'chọn số tiền', fail: 'chưa ghi được' };
const ROWS = 3;
let showAll = false;
let opened = null;

/** Một dòng trên thanh. Khoản cần xem bấm vào thì mở ra các nút, mỗi lúc chỉ mở một khoản. */
function trayRow(job) {
  const line = pair('span', titleOf(job.entry), STATE_TEXT[job.state]);
  if (job.state === 'wait' || job.state === 'send') return el('li', '', line);
  const head = action('', () => { opened = job; renderTray(); });
  head.className = 'row';
  head.append(line);
  if (job !== opened) return el('li', 'stuck', head);
  return el('li', 'stuck', head, el('small', '', job.error || 'Bạn muốn ghi bao nhiêu?'), el('div', '',
    ...(job.state === 'ask'
      ? job.choices.map((n) => action(money(n), () => resend(job, n)))
      : [action('Thử lại', () => resend(job, job.entry.amount)), action('Sửa', () => edit(job))]),
    action('Bỏ', () => drop(job))));
}

/** Chỉ liệt kê khoản chưa xong; khoản ghi được rồi thì rời khỏi thanh. */
function renderTray() {
  clearTimeout(clearTimer);
  const waiting = having('wait', 'send');
  const stuck = having('ask', 'fail');
  $('tray').hidden = !jobs.length || !$('login').hidden;
  if (jobs.length) {
    if (!stuck.includes(opened)) opened = stuck[0];
    const left = [...stuck, ...waiting];
    $('tray').className = offline && waiting.length ? 'warn' : waiting.length ? 'busy' : stuck.length ? 'warn' : 'ok';
    $('tray-text').textContent = trayText();
    const part = jobs.length - left.length + (having('send').length ? 0.5 : 0);
    $('tray-bar').style.width = (100 * part / jobs.length) + '%';
    const rows = (showAll ? left : left.slice(0, ROWS)).map(trayRow);
    if (left.length > ROWS) {
      const more = action(showAll ? 'Thu gọn' : 'Còn ' + (left.length - ROWS) + ' khoản nữa', () => { showAll = !showAll; renderTray(); });
      more.className = 'more';
      rows.push(el('li', '', more));
    } else showAll = false;
    $('tray-list').replaceChildren(...rows);
    if (!left.length) {
      const plain = having('done').every((j) => j.result === 'written');
      clearTimer = setTimeout(() => { jobs = []; renderTray(); }, plain ? 2500 : 8000);
    }
  }
  // Chừa chỗ để thanh này không đè lên nút Lưu và cuối trang.
  document.documentElement.style.setProperty('--tray', $('tray').offsetHeight + 'px');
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
  pick('day', '0');
  $('date').hidden = true;
  // Đang gõ phím thì về ô tiền để nhập tiếp; bấm nút trên điện thoại thì đừng bật bàn phím lên.
  if (typing || wide.matches) $('amount').focus();
});

async function loadFrequent() {
  let list;
  try { list = await api('frequent'); } catch (err) { if (!err.offline) console.error(err); return; }
  $('frequent').hidden = !list.length;
  $('frequent-list').replaceChildren(...list.map((f) => {
    const label = nameOf('category-' + f.category);
    const source = f.source ? ' · ' + nameOf('source-' + f.source) : '';
    const b = el('button', '', categoryBadge(label),
      el('span', '', el('b', '', f.description), el('small', '', money(f.amount) + source)));
    b.title = label;
    b.type = 'button';
    b.addEventListener('click', () => {
      // Khoá một nhịp: chạm đúp không được thành hai khoản.
      b.disabled = true;
      setTimeout(() => { b.disabled = false; }, 1000);
      enqueue({
        amount: f.amount, description: f.description, category: f.category,
        source: f.source, date: vnDate(0),
      });
    });
    return b;
  }));
}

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
  $('add').hidden = month && !wide.matches;
  $('month').hidden = !month && !wide.matches;
  for (const [id, on] of [['tab-ghi', !month], ['tab-thang', month]]) {
    if (on) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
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
