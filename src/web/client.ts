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
  try {
    res = await fetch('/web/api/' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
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
  try { await api('logout', {}); showLogin(); } catch (err) { toast(err.message); }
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

// Rớt mạng sau khi bấm Lưu thì không biết máy chủ đã nhận chưa. Gửi lại đúng khoản đó với đúng id
// cũ: máy chủ nhận ra và không ghi thành hai dòng.
let unsure = null;
let busy = false;

async function save(entry, done) {
  if (busy) return;
  busy = true;
  const buttons = document.querySelectorAll('#entry-form button');
  for (const b of buttons) b.disabled = true;
  $('save').textContent = 'Đang ghi…';
  $('choices').hidden = true;
  const key = JSON.stringify(entry);
  const id = unsure && unsure.key === key ? unsure.id : crypto.randomUUID();
  unsure = { key, id };
  try {
    const r = await api('entry', { ...entry, id });
    if (r.choices) {
      unsure = null;
      askAmount(entry, r.choices, done);
    } else {
      unsure = null;
      done();
      toast({
        written: 'Đã ghi ' + entry.description + '. Muốn hoàn tác thì bấm nút dưới tin ✅ trong Telegram.',
        queued: 'OneDrive chưa ghi được. Bot đã giữ khoản này và tự thử lại mỗi 5 phút.',
        duplicate: 'Khoản này đã được nhận từ lần bấm trước, không ghi thêm.',
      }[r.status]);
      loadFrequent();
      if (wide.matches) loadMonth();
    }
  } catch (err) {
    toast(err.offline
      ? 'Mất mạng nên chưa rõ đã ghi chưa. Có mạng lại thì bấm Lưu lần nữa, không bị ghi hai lần.'
      : err.message);
  }
  busy = false;
  for (const b of buttons) b.disabled = false;
  $('save').textContent = 'Lưu';
}

function askAmount(entry, choices, done) {
  $('choice-list').replaceChildren(...choices.map((n) => {
    const b = el('button', '', el('b', '', money(n)));
    b.type = 'button';
    b.addEventListener('click', () => save({ ...entry, amount: n }, done));
    return b;
  }));
  $('choices').hidden = false;
  $('choices').scrollIntoView({ block: 'center' });
}

$('entry-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const day = picked('day').value;
  save({
    amount: $('amount').value.trim(),
    description: $('description').value.trim(),
    category: picked('category').value,
    source: picked('source').value || null,
    date: day === 'other' ? $('date').value : vnDate(Number(day)),
  }, () => {
    $('amount').value = '';
    $('description').value = '';
    pick('day', '0');
    $('date').hidden = true;
  });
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
    b.disabled = busy;
    b.addEventListener('click', () => save({
      amount: f.amount, description: f.description, category: f.category,
      source: f.source, date: vnDate(0),
    }, () => {}));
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
  await loadFrequent();
}
syncSources();
start();
}
`;
