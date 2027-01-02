/**
 * Mã chạy trong trình duyệt, gửi nguyên văn ở /web/app.js. Nằm trong một chuỗi vì cách deploy của
 * dự án chỉ có một module. Không dùng dấu ` và ${ ở trong.
 *
 * Mọi chữ lấy từ máy chủ đi qua `textContent`: không có innerHTML, CSP cũng chặn. Không lưu gì
 * vào localStorage, trừ lựa chọn ẩn cột tháng này, ẩn số đã chi hay tiền vào, cách xem tab Ảnh và chiều cao bàn phím của máy.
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

async function api(path, body, more) {
  let res;
  const sentAt = unlocks;
  // Mạng chập chờn có thể treo mãi không báo lỗi, làm kẹt các khoản đang chờ phía sau.
  const signal = AbortSignal.timeout(60000);
  try {
    res = await fetch('/web/api/' + path, body === undefined ? { signal } : {
      // keepalive: đóng trang ngay sau khi bấm thì yêu cầu vẫn đi tới nơi.
      signal, keepalive: true, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...more,
    });
  } catch {
    throw Object.assign(new Error(OFFLINE), { offline: true });
  }
  const data = await res.json().catch(() => ({ error: 'Máy chủ đang lỗi. Bạn thử lại sau ít phút.' }));
  if (res.status === 401 && path !== 'login') { showLogin(); throw new Error(data.error); }
  // Câu trả lời về muộn của yêu cầu gửi trước lần mở khoá vừa rồi thì không tính. Đang ở trang
  // không khoá mà vẫn bị chặn: máy khác vừa bật khoá cho trang này, nên hỏi lại.
  if (res.status === 423) { if (sentAt === unlocks && (!locked || inside())) relock(false); throw Object.assign(new Error(data.error), { shut: true }); }
  if (!res.ok && !data.choices) throw Object.assign(new Error(data.error), { status: res.status, twin: data.twin });
  return data;
}

let toastTimer;
function toast(text, ...more) {
  // Thông báo mới đè lên thông báo cũ thì nhún nhẹ để biết là đã đổi.
  if (!$('toast').hidden) motion($('toast'), [{}, { scale: 1.03, offset: .4 }, {}], 260);
  $('toast').replaceChildren(text, ...more);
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
function clearMonth() {
  clearDues();
  for (const id of ['spend', 'others', 'entries', 'past-steps', 'owing', 'owe-names']) $(id).replaceChildren();
  $('owing').hidden = $('owe').hidden = true;
  $('owe-amount').value = $('owe-other').value = $('owe-paid').firstElementChild.textContent = $('owe-paid').children[1].textContent = '';
  onlyOwing = false;
  oweNames = [];
  $('history').hidden = true;
  $('past-title').textContent = $('past-now').textContent = '';
  if ($('past').matches(':popover-open')) $('past').hidePopover();
  past = null;
  counting++;
  $('total').textContent = '…';
  delete $('total').dataset.value;
  $('compare').textContent = '';
}
function clearFrequent() {
  $('frequent-list').replaceChildren();
  $('frequent').hidden = true;
}
function clearSlips() {
  if ($('photo-big').matches(':popover-open')) $('photo-big').hidePopover();
  for (const s of slips) clearTimeout(s.leaveTimer);
  // Chỉ giữ ảnh chưa gửi được: đăng nhập lại là gửi tiếp.
  slips = slips.filter((s) => s.local);
  slipsLoaded = false;
  if (byDay) at = null;
  dropSheet();
  homeSlip();
  $('slip-days').replaceChildren();
  daySections.clear();
  $('slips-sum').textContent = '';
  for (const id of ['slips', 'slip-cats', 'slip-sources', 'slip-choices']) { $(id).replaceChildren(); $(id).dataset.key = ''; }
  $('slip-pic').replaceChildren();
  for (const id of ['slip-amount', 'slip-description']) { $(id).value = ''; delete $(id).dataset.was; }
  $('slip-day').lastChild.textContent = '';
  $('slips-count').textContent = '';
  $('photo-big').firstElementChild.width = 1;
}

/** Phần nào của màn hình ngoài cửa đang hiện: vân tay, ô nhập mã, hay lời mời cài vân tay. */
function door(...parts) {
  for (const id of ['lock', 'login-code', 'enrol']) $(id).hidden = !parts.includes(id);
}

function showLogin() {
  dropPane();
  for (const n of document.querySelectorAll('.leaving')) n.remove();
  clearMonth();
  clearFrequent();
  clearSlips();
  locked = false;
  door('login-code');
  $('login-error').textContent = '';
  $('toast').hidden = true;
  $('toast').replaceChildren();
  if (cal.matches(':popover-open')) cal.hidePopover();
  for (const id of ['add', 'month', 'inbox', 'settings', 'tabs', 'month-fold']) $(id).hidden = true;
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
    // Đang khoá mà mở bằng mã thì về đúng chỗ đang xem.
    if (!locked || !PAGES[location.hash.slice(1)]) history.replaceState(null, '', slips.length ? '/web#anh' : '/web#ghi');
    showLogin();
    // Mã /web là đường dự phòng của vân tay, nên vào bằng mã thì hai con mắt hiện số lại.
    spentEye.show();
    savedEye.show();
    rule = await api('lock');
    if (canScan && rule.minutes !== null) { $('login-error').textContent = ''; door('enrol'); } else enter();
  } catch (err) {
    $('login-error').textContent = err.message;
  }
  button.disabled = false;
});

// ── Khoá bằng vân tay ──────────────────────────────────────
// Máy chủ mới là nơi giữ khoá; ở đây chỉ che số liệu và hỏi vân tay. Đang khoá thì vẫn gửi được ảnh vào hàng chờ,
// còn khoản chờ ghi và chữ đang gõ dở thì giữ nguyên tới khi mở khoá.
const canScan = !!window.PublicKeyCredential;
const MINUTE = 60000;
let locked = false;
/** Cài đặt khoá: minutes (null = tắt), mine (máy này đã cài vân tay), any (có máy nào đó đã cài),
    free (trang không cần vân tay). */
let rule = { minutes: 5, free: [] };
let lastTouch = 0;
let lastStay = 0;
let leftAt = 0;
let scanning = false;
/** Số lần đã vào trang. */
let unlocks = 0;
/** Lời báo rời trang đang trên đường tới máy chủ. */
let leaving = null;
/** Lần hỏi khoá mới nhất, và đã quá giờ mà chưa kịp bảo máy chủ khoá. */
let asks = 0;
let overdue = false;
/** Đang xem một trang, không phải đứng ở màn hình đăng nhập hay màn hình khoá. */
const inside = () => $('login').hidden;
/** Dùng được trang này không. Đang khoá thì chỉ dùng được trang đã bỏ khoá; máy chủ cũng chặn đúng như vậy. */
const may = (page) => !locked || rule.free.includes(page);

const bytesOf = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const textOf = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const keyList = (keys) => keys.map((k) => ({ type: 'public-key', id: bytesOf(k.id), ...(k.transports.length ? { transports: k.transports } : {}) }));

/** Hỏi vân tay. Trả về thứ máy chủ cần để kiểm. */
async function scan() {
  scanning = true;
  // Đề bài kèm sẵn trong lần hỏi khoá. Dùng một lần; để lâu thì thẻ khác có thể đã xin đề mới, nên xin lại.
  const start = rule.start && Date.now() - rule.at < 10000 ? rule.start : null;
  rule.start = null;
  try {
    const { challenge, ask } = start || await api('key-start', {});
    const { id, response: r } = await navigator.credentials.get({ publicKey: {
      challenge: bytesOf(challenge), allowCredentials: keyList(ask), userVerification: 'required', timeout: 120000 } });
    return { id, auth: textOf(r.authenticatorData), client: textOf(r.clientDataJSON), signature: textOf(r.signature) };
  } finally { scanning = false; }
}
/** Lời của trình duyệt bằng tiếng Anh, nên chỉ dùng lời của mình. */
const scanError = (err) => (err instanceof DOMException ? 'Chưa quét được vân tay. Bạn thử lại, hoặc dùng mã /web.' : err.message);

async function unlock() {
  if (scanning) return;
  $('lock-open').disabled = true;
  $('login-error').textContent = '';
  try {
    await api('unlock', await scan());
    if (locked) { rule.mine = rule.any = true; enter(true); }
  } catch (err) { if (locked) $('login-error').textContent = scanError(err); }
  $('lock-open').disabled = false;
}

/** Cài vân tay cho máy này. Máy đã cài từ trước thì chỉ cần quét để nhận lại. */
async function enrol() {
  scanning = true;
  try {
    const { challenge, all } = await api('key-start', {});
    const here = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    const { id, response: r } = await navigator.credentials.create({ publicKey: {
      challenge: bytesOf(challenge), rp: { name: 'Chi tiêu' }, attestation: 'none', timeout: 120000,
      user: { id: new TextEncoder().encode('chi-tieu'), name: 'Chi tiêu', displayName: 'Chi tiêu' },
      pubKeyCredParams: [-7, -257].map((alg) => ({ type: 'public-key', alg })), excludeCredentials: keyList(all),
      authenticatorSelection: { userVerification: 'required', residentKey: 'discouraged', ...(here ? { authenticatorAttachment: 'platform' } : {}) } } });
    await api('key-add', { id, key: textOf(r.getPublicKey()), alg: r.getPublicKeyAlgorithm(), auth: textOf(r.getAuthenticatorData()),
      client: textOf(r.clientDataJSON), transports: r.getTransports() });
  } catch (err) {
    if (err.name !== 'InvalidStateError') throw err;
    await api('unlock', await scan());
  } finally { scanning = false; }
  rule.mine = rule.any = true;
}
$('enrol-ok').addEventListener('click', async () => {
  if (scanning) return;
  $('login-error').textContent = '';
  try { await enrol(); if (!$('enrol').hidden) enter(); } catch (err) {
    if (!$('enrol').hidden) $('login-error').textContent = err instanceof DOMException ? 'Chưa cài được. Bạn thử lại, hoặc để sau.' : err.message;
  }
});
$('enrol-skip').addEventListener('click', () => { if (!scanning) enter(); });
$('lock-open').addEventListener('click', unlock);
$('lock-code').addEventListener('click', () => { door('login-code'); $('code').focus(); });

function showLock() {
  showLogin();
  locked = true;
  door();
  // Còn trang không khoá thì thanh dưới vẫn ở đó để sang.
  $('tabs').hidden = !rule.free.length;
}
/** Khoá trong lúc đang ở trang không cần vân tay: trang này giữ nguyên, số liệu các trang khác thì xoá đi. */
function lockRest() {
  locked = true;
  if (!may('thang')) clearMonth();
  if (!may('ghi')) clearFrequent();
  if (!may('anh')) clearSlips();
  // Lời nhắc trùng nêu nội dung khoản trong sổ. Lời báo đang hiện cũng có thể chép lại nó.
  for (const s of slips) s.twin = seenTwin(s.twin);
  $('toast').hidden = true;
  $('toast').replaceChildren();
  // Ở kiểu xem theo ngày thì ô này bị che chứ không được vẽ lại.
  $('slip-note').textContent = '';
  drawSlips();
  layout(pageNow());
  markTab();
  renderTray();
}
/**
 * Che ngay, rồi hỏi máy chủ xem còn mở không. "auto": hỏi vân tay luôn, khỏi phải bấm nút.
 * "due": đã biết chắc là hết giờ. Lời báo "đã rời trang" có thể đã rớt mạng, nên bảo máy chủ khoá luôn.
 */
async function relock(auto, due) {
  const mine = ++asks;
  if (due) overdue = true;
  // Việc vừa bấm phải lên đường trước khi màn hình bị xoá, kể cả tờ còn trong mấy giây chờ hoàn tác.
  if (inside()) { readLines(); commitAll(); }
  const sent = settle();
  if (inside() && rule.free.includes(pageNow())) lockRest(); else showLock();
  await sent;
  // Lời báo rời trang mà tới sau lần quét sắp tới thì máy chủ khoá lại ngay sau khi vừa mở.
  await Promise.race([leaving, new Promise((done) => setTimeout(done, 5000))]);
  try {
    if (mine !== asks) return;
    const now = await api('lock');
    if (mine !== asks) return;
    rule = now;
    rule.at = Date.now();
    // Đặt 0 phút: tải lại trang cũng phải quét.
    if (rule.open && (rule.minutes === 0 || (overdue && rule.minutes !== null))) { await api('lock-now', {}); rule.open = false; }
    overdue = false;
  } catch (err) {
    if (!locked || mine !== asks || inside()) return;
    $('login-error').textContent = err.message;
    door('lock');
    $('lock-open').hidden = true;
    $('lock-retry').hidden = false;
    return;
  }
  if (!locked || mine !== asks) return;
  if (rule.open) { enter(); return; }
  if (may(pageNow())) { if (inside()) lockRest(); else show(); return; }
  // Máy khác vừa bật khoá cho trang đang xem.
  if (inside()) showLock();
  $('tabs').hidden = !rule.free.length;
  markTab();
  const scannable = canScan && rule.any;
  door(scannable ? 'lock' : 'login-code');
  $('lock-open').hidden = !scannable;
  $('lock-retry').hidden = true;
  const left = having('wait').length;
  if (left) $('login-error').textContent = 'Còn ' + left + ' khoản chờ ghi. Mở khoá là gửi tiếp, đừng đóng trang.';
  if (auto && scannable && rule.mine && !document.hidden) unlock();
}
$('lock-retry').addEventListener('click', () => relock(true, true));

/** Chờ các việc vừa bấm đi tới máy chủ, để khoá không chặn mất chúng. */
const settle = () => Promise.race([
  Promise.allSettled([pumpRun, ...slips.flatMap((s) => [s.saving, s.commitRun])]), new Promise((done) => setTimeout(done, 15000))]);

/** Người dùng vừa chạm vào trang: mỗi phút báo máy chủ một lần. */
function touch() {
  const now = Date.now();
  if (locked || !inside() || document.hidden || now - lastTouch > idleLimit()) return;
  lastTouch = now;
  if (rule.minutes === null || now - lastStay < MINUTE) return;
  lastStay = now;
  api('stay', {}).then((r) => { rule.minutes = r.minutes; }, () => { lastStay = now - MINUTE + 10000; });
}
const idleLimit = () => (rule.minutes === null ? Infinity : Math.max(rule.minutes, 5) * MINUTE);
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll']) addEventListener(type, touch, { capture: true, passive: true });

// Để yên không ai chạm: hỏi máy chủ trước, vì có thể đang dùng trang này ở một thẻ khác.
setInterval(async () => {
  if (locked || !inside() || document.hidden || scanning || Date.now() - lastTouch <= idleLimit()) return;
  readLines();
  try { if ((await api('lock')).open) return; } catch { /* mất mạng: cứ khoá */ }
  if (inside() && !locked) relock(false);
}, 30000);

async function leavePage() {
  if (rule.minutes === null || locked || !inside()) return;
  leftAt = Date.now();
  // Ảnh thu nhỏ của app lúc chuyển ứng dụng cũng không được lộ số.
  if (rule.minutes === 0 && Object.entries(PAGES).some(([page, id]) => !$(id).hidden && !rule.free.includes(page))) document.documentElement.classList.add('away');
  await settle();
  // Khung quét vân tay của máy cũng có thể che trang: đó không phải là rời trang.
  if (document.hidden && !scanning) leaving = api('stay', { left: true }).catch(() => {});
}
/** true = đã khoá trang đang xem, không cần tải lại gì nữa. */
function comeBack() {
  const away = leftAt && Date.now() - leftAt;
  const due = leftAt && !scanning && !locked && inside() && rule.minutes !== null && away >= rule.minutes * MINUTE;
  leftAt = 0;
  if (due) relock(true, true); else if (inside()) { lastTouch = Date.now(); lastStay = 0; touch(); }
  document.documentElement.classList.remove('away');
  return due && !inside();
}

// ── Cài đặt khoá ───────────────────────────────────────────
const LOCKABLE = ['ghi', 'anh', 'thang'];
function drawRule() {
  for (const page of LOCKABLE) $('lock-' + page).disabled = !$('lock-on').checked;
  $('lock-minutes').disabled = !$('lock-on').checked;
  $('lock-device').hidden = !canScan;
  $('lock-device').firstElementChild.textContent = rule.mine ? 'Máy này đã cài vân tay.'
    : rule.add ? 'Máy này chưa cài vân tay.' : 'Máy này chưa cài vân tay. Muốn cài thì đăng xuất rồi vào lại bằng mã /web.';
  $('lock-enrol').hidden = rule.mine || !rule.add;
}
function fillRule() {
  $('lock-on').checked = rule.minutes !== null;
  $('lock-minutes').value = rule.minutes === null ? 5 : rule.minutes;
  for (const page of LOCKABLE) $('lock-' + page).checked = !rule.free.includes(page);
  drawRule();
}
const freeTyped = () => LOCKABLE.filter((page) => !$('lock-' + page).checked);
const ruleTyped = () => [$('lock-on').checked, $('lock-minutes').value, ...freeTyped()].join();
/** Hiện ngay cài đặt đang biết, rồi hỏi lại máy chủ vì máy khác có thể vừa đổi. Đang sửa dở thì giữ chỗ đang sửa. */
async function openSettings() {
  $('lock-note').textContent = '';
  loadDueSet();
  fillRule();
  const before = ruleTyped();
  try { rule = await api('lock'); } catch (err) { if (inside()) toast(err.message); return; }
  if (ruleTyped() === before) fillRule(); else drawRule();
}
$('lock-on').addEventListener('change', drawRule);
$('lock-enrol').addEventListener('click', async () => {
  if (scanning) return;
  $('lock-note').textContent = '';
  try { await enrol(); $('lock-note').textContent = 'Đã cài vân tay cho máy này.'; } catch (err) {
    $('lock-note').textContent = err instanceof DOMException ? 'Chưa cài được. Bạn thử lại giúp.' : err.message;
  }
  drawRule();
});
$('lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (scanning) return;
  const text = $('lock-minutes').value.trim();
  const minutes = $('lock-on').checked ? Number(text) : null;
  const free = freeTyped();
  if (minutes !== null && (!/^\d+$/.test(text) || minutes > 1440)) { $('lock-note').textContent = 'Nhập số phút từ 0 đến 1440.'; return; }
  $('lock-save').disabled = true;
  $('lock-note').textContent = '';
  try {
    // Tắt, nới dài hay bỏ khoá một trang thì máy chủ đòi quét ngay lúc này, để người cầm máy đang mở không tự tắt được.
    const weaker = rule.minutes !== null && (minutes === null || minutes > rule.minutes || free.some((p) => !rule.free.includes(p)));
    if (weaker && rule.any && !canScan) throw new Error('Trình duyệt này không quét được vân tay. Bạn đổi trên máy đã cài vân tay giúp.');
    await api('lock-set', { minutes, free, ...(weaker && rule.any ? await scan() : {}) });
    Object.assign(rule, { minutes, free });
    lastTouch = Date.now();
    if (inside()) toast(minutes === null ? 'Đã tắt khoá vân tay.' : minutes ? 'Đã lưu. Rời trang ' + minutes + ' phút là khoá.' : 'Đã lưu. Rời màn hình là khoá ngay.');
  } catch (err) { $('lock-note').textContent = err instanceof DOMException ? 'Cần quét vân tay để đổi. Bạn thử lại giúp.' : err.message; }
  $('lock-save').disabled = false;
});

$('logout').addEventListener('click', async () => {
  const left = having('wait', 'send', 'ask', 'fail').length + slips.filter((s) => s.local).length;
  if (left && !confirm('Còn ' + left + ' khoản hoặc ảnh chưa gửi xong. Đăng xuất sẽ bỏ các khoản đó. Vẫn đăng xuất?')) return;
  await Promise.all(slips.filter((s) => s.leaving).map(commit));
  for (const s of slips) if (s.local) goneSlips.add(s.id);
  slips = slips.filter((s) => !s.local);
  await sendRun;
  try { await api('logout', {}); jobs = []; talk = []; slips = []; $('amount').value = $('description').value = $('say').value = ''; showLogin(); } catch (err) { toast(err.message); }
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

const GLIDE = 'cubic-bezier(.2,.8,.3,1)';
const seen = (n) => n.isConnected && n.getClientRects().length > 0;
/** Hiện dần, đi từ "from" tới. Hai phần tách nhau để "flow" bẻ lái được đường đi mà không làm chớp độ mờ. */
function arrive(node, from = '0 10px', scale = 1) {
  motion(node, [{ opacity: 0, scale }, {}], 220, { easing: 'ease-out' });
  motion(node, [{ translate: from }, {}], 260, { easing: GLIDE, id: 'flow' });
}
/**
 * Chạy "change" rồi cho mọi thứ trong "nodes" trượt từ chỗ cũ tới chỗ mới; cái mới thì hiện dần. Đang trượt dở mà đổi tiếp
 * thì đi tiếp từ chỗ đang đứng. "key": nút dựng lại vẫn nhận ra là nút cũ. "out": cái biến mất thì mờ dần tại chỗ.
 */
function flow(nodes, change, { key = (n) => n, fresh = (n) => arrive(n), out = false } = {}) {
  if (calm.matches) { change(); return; }
  const was = new Map();
  for (const n of nodes()) if (seen(n)) was.set(key(n), { n, box: n.getBoundingClientRect(), home: n.parentNode });
  for (const { n } of was.values()) for (const a of n.getAnimations()) if (a.id === 'flow') a.cancel();
  change();
  const now = nodes().filter(seen).map((n) => [n, was.get(key(n)), n.getBoundingClientRect()]);
  for (const [n, old, box] of now) {
    was.delete(key(n));
    if (!old) { fresh(n); continue; }
    const dx = old.box.left - box.left;
    const dy = old.box.top - box.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) motion(n, [{ translate: dx + 'px ' + dy + 'px' }, {}], 260, { easing: GLIDE, id: 'flow' });
  }
  if (out) for (const { n, box, home } of was.values()) if (seen(home)) fadeAway(n, box, home);
}
/** Hình chụp mờ dần của thứ vừa biến mất. Nằm cùng chỗ với bản thật để giữ kiểu dáng; ô chọn trong đó không được tính. */
function fadeAway(node, box, home) {
  const copy = node.cloneNode(true);
  for (const i of copy.querySelectorAll('input')) { i.removeAttribute('name'); i.removeAttribute('id'); }
  copy.hidden = false;
  copy.inert = true;
  copy.classList.add('leaving');
  Object.assign(copy.style, { left: '0px', top: '0px', width: box.width + 'px', height: box.height + 'px' });
  home.append(copy);
  const at = copy.getBoundingClientRect();
  Object.assign(copy.style, { left: box.left - at.left + 'px', top: box.top - at.top + 'px' });
  copy.animate([{}, { opacity: 0, scale: .94 }], { duration: 150, easing: 'ease-in', fill: 'forwards' }).onfinish = () => copy.remove();
}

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
  if (ok === $('sources').hidden) flow(() => [$('sources'), $('days'), $('save')], () => { $('sources').hidden = !ok; }, { out: true });
  if (!ok) pick('source', '');
  animatePicks();
}

/** Nút "Ngày khác" đang chọn thì hiện chính ngày đó, vd. "CN 20/12". */
function showDay() {
  const other = picked('day').value === 'other';
  if (other && !$('date').value) $('date').value = vnDate(0);
  const [y, m, d] = $('date').value.split('-').map(Number);
  const face = document.querySelector('#day-other+span em');
  const before = face.textContent;
  face.textContent = other
    ? ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ' ' + d + '/' + m
    : 'Ngày khác';
  if (face.textContent !== before) appear(face);
}
function pickDate(iso) {
  pick('day', ['0', '1'].find((back) => vnDate(Number(back)) === iso) || 'other');
  $('date').value = iso;
  showDay();
}
$('entry-form').addEventListener('change', () => { syncSources(); showDay(); });

// ── Bấm ra ngoài khung đang mở ─────────────────────────────
// Trình duyệt đóng khung (lịch, ảnh lớn, lịch sử khoản) nhưng vẫn cho cú bấm đó trúng thứ nằm dưới: mở ảnh, xoá tờ,
// đổi tab. Ở đây cú bấm ra ngoài chỉ để đóng. Trừ thông báo, vì nút Hoàn tác chỉ hiện vài giây.
let outsideTap = false;
addEventListener('pointerdown', (e) => {
  const open = document.querySelector(':popover-open');
  outsideTap = !!open && !open.contains(e.target) && !e.target.closest('#toast');
  if (outsideTap) e.stopPropagation();
}, true);
// mousedown: không để con trỏ nhảy vào ô nhập và bật bàn phím. detail = 0 là bấm bằng bàn phím, không chặn.
for (const type of ['mousedown', 'click']) addEventListener(type, (e) => {
  if (!outsideTap || !e.detail) return;
  e.preventDefault();
  e.stopPropagation();
}, true);

// ── Lịch chọn ngày ─────────────────────────────────────────
// Lịch của trang, không dùng lịch của trình duyệt: mỗi máy một kiểu, không chỉnh được cho hợp với trang.
// popover lo phần bấm ra ngoài hoặc Esc thì đóng. Đóng mà chưa chọn ngày thì không đổi gì.
const cal = $('cal');
const calFace = document.querySelector('#day-other+span');
let calMonth = '';
/** Lịch đang chọn ngày cho ai: ngày đang có, nút để đứng cạnh, và việc làm khi chọn xong. */
let calFor = null;
const utc = (iso) => new Date(iso + 'T00:00:00Z');
const isoOf = (date) => date.toISOString().slice(0, 10);
const addDays = (iso, n) => { const t = utc(iso); t.setUTCDate(t.getUTCDate() + n); return isoOf(t); };
const addMonths = (month, n) => { const t = utc(month + '-01'); t.setUTCMonth(t.getUTCMonth() + n); return isoOf(t).slice(0, 7); };

/** Luôn đủ 6 tuần để lịch không đổi chiều cao khi qua tháng khác. "day" là ngày phím Tab dừng lại. */
function drawCal(month, day = month + '-01') {
  const from = calMonth;
  calMonth = month;
  const [y, m] = month.split('-').map(Number);
  $('cal-title').textContent = 'Tháng ' + m + ', ' + y;
  const today = vnDate(0);
  const chosen = calFor.date;
  const first = month + '-01';
  const start = addDays(first, -((utc(first).getUTCDay() + 6) % 7));
  $('cal-days').replaceChildren(...Array.from({ length: 42 }, (_, i) => {
    const iso = addDays(start, i);
    const b = el('button', (iso.slice(0, 7) === month ? '' : 'out ') + (iso > today ? 'later ' : '') + (iso === today ? 'today' : ''), String(Number(iso.slice(8))));
    b.type = 'button';
    b.dataset.date = iso;
    b.tabIndex = iso === day ? 0 : -1;
    b.setAttribute('aria-label', 'Ngày ' + iso.split('-').reverse().map(Number).join('/'));
    if (iso === chosen) b.setAttribute('aria-current', 'date');
    return b;
  }));
  if (from && from !== month) motion($('cal-days'), [{ opacity: 0, translate: (month > from ? 16 : -16) + 'px 0' }, {}], 200, { easing: 'ease-out' });
}
const focusDay = (iso) => cal.querySelector('[data-date="' + iso + '"]').focus();

/** Máy tính: lịch nằm sát nút. Điện thoại: style.css đặt ở cuối màn hình, vừa tầm ngón cái. */
function placeCal() {
  cal.style.left = cal.style.top = '';
  if (!wide.matches) return;
  const at = calFor.at.getBoundingClientRect();
  const below = at.bottom + 8;
  const fits = below + cal.offsetHeight <= innerHeight - 8;
  cal.style.left = Math.max(8, at.right - cal.offsetWidth) + 'px';
  cal.style.top = (fits ? below : Math.max(8, at.top - cal.offsetHeight - 8)) + 'px';
}

function openCal(byKey, ask = { date: typed().date, at: calFace, done: chooseDay }) {
  calFor = ask;
  const chosen = ask.date;
  // Cất bàn phím điện thoại đi, không thì lịch bị che.
  document.activeElement.blur();
  calMonth = '';
  cal.showPopover();
  drawCal(chosen.slice(0, 7), chosen);
  placeCal();
  if (byKey) focusDay(chosen);
  motion(cal, [{ opacity: 0, translate: wide.matches ? '0 -8px' : '0 40px' }, {}], 220, { easing: 'ease-out' });
}

function chooseDay(iso) {
  $('date').value = iso;
  // Trúng hôm nay hay hôm qua thì vẫn ở mục này và hiện đúng ngày vừa chọn.
  pick('day', 'other');
  animatePicks();
  showDay();
}

calFace.addEventListener('click', (e) => {
  // Mục này chỉ được chọn khi đã có ngày. Bấm lại lúc lịch đang mở thì outsideTap lo, chỉ đóng.
  e.preventDefault();
  openCal();
});
$('day-other').addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); openCal(true); }
});
$('cal-prev').addEventListener('click', () => drawCal(addMonths(calMonth, -1)));
$('cal-next').addEventListener('click', () => drawCal(addMonths(calMonth, 1)));
$('cal-days').addEventListener('click', (e) => { if (!e.target.dataset.date) return; cal.hidePopover(); calFor.done(e.target.dataset.date); });
$('cal-days').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (!step || !e.target.dataset.date) return;
  e.preventDefault();
  const iso = addDays(e.target.dataset.date, step);
  drawCal(iso.slice(0, 7), iso);
  focusDay(iso);
});
for (const type of ['resize', 'scroll']) addEventListener(type, () => { if (cal.matches(':popover-open')) placeCal(); });

// ── Hàng chờ gửi ───────────────────────────────────────────
// Bấm Lưu là xong phần người dùng; khoản được gửi ở nền, lần lượt từng khoản để hai lượt ghi không
// tranh nhau file Excel. Mỗi khoản giữ một id: gửi lại sau khi rớt mạng không ra hai dòng.
// state: wait (chờ gửi), send (đang gửi), done, ask (phải chọn số tiền), fail, gone (vừa bỏ, còn lấy lại được).
let jobs = [];
let pumpRun = null;
let offline = false;
let retryTimer;
let clearTimer;

/** Khoản nhắn ở ô chat đang mở thì xem ngay trong đó, thanh khoản chờ không nhắc lại. */
const inTray = (j) => !(j.say && chatting());
const titleOf = (e) => e.description + ' ' + amountOf(e);
const having = (...states) => jobs.filter((j) => states.includes(j.state));

function enqueue(entry, say) {
  // Đợt trước đã xong hết thì thanh tiến trình đếm lại từ đầu.
  if (!having('wait', 'send').length) jobs = jobs.filter((j) => j.state !== 'done');
  const job = { entry, id: crypto.randomUUID(), state: 'wait', say };
  jobs.push(job);
  if (say) talk.push(job);
  renderTray();
  pump();
}

const pump = () => (pumpRun ||= pumpAll().finally(() => { pumpRun = null; }));
async function pumpAll() {
  clearTimeout(retryTimer);
  let wrote = false;
  let job;
  while (inside() && may('ghi') && (job = having('wait')[0])) {
    job.state = 'send';
    renderTray();
    try {
      const r = await api('entry', { ...job.entry, id: job.id });
      offline = false;
      if (r.choices) Object.assign(job, { state: 'ask', choices: r.choices });
      else { Object.assign(job, { state: 'done', result: r.status, read: r.entry }); wrote = true; }
      // Đã trả lời ngay dưới tin thì đổi trang khác thanh khoản chờ khỏi báo lại.
      if (job.state === 'done' && job.say && chatting()) jobs = jobs.filter((j) => j !== job);
    } catch (err) {
      offline = !!err.offline;
      // Mất mạng hoặc hết phiên: chưa rõ đã ghi chưa, giữ lại để gửi tiếp với đúng id này.
      if (offline || err.shut || !inside()) { job.state = 'wait'; break; }
      Object.assign(job, { state: 'fail', error: err.message, invalid: err.status === 422 });
      // Tin gõ sai thì câu trả lời nằm trong ô chat như ở Telegram, không còn là khoản chờ.
      if (job.say && job.invalid) { jobs = jobs.filter((j) => j !== job); if (!chatting()) toast(job.entry.text + ': ' + err.message); }
    }
  }
  const left = having('wait').length;
  if (left && !$('login').hidden) $('login-error').textContent = 'Còn ' + left + ' khoản chờ ghi. ' + (locked ? 'Mở khoá' : 'Đăng nhập lại') + ' là gửi tiếp, đừng đóng trang.';
  if (offline) retryTimer = setTimeout(pump, 15000);
  renderTray();
  if (wrote && $('login').hidden) {
    if (!$('month').hidden) loadMonth();
    flush();
  }
}

/** Khoản đã lưu ở máy chủ. Trang còn mở thì nhờ máy chủ chuyển vào Excel ngay; hỏng thì thôi, bot tự làm sau. */
let flushing = false;
let flushAgain = false;
async function flush() {
  if (!may('ghi') && !may('anh')) return;
  if (flushing) { flushAgain = true; return; }
  flushing = true;
  let left = Infinity;
  try {
    do {
      flushAgain = false;
      const before = left;
      ({ left } = await api('flush', {}, { keepalive: false }));
      if (left >= before) break;
    } while ($('login').hidden && (left || flushAgain));
  } catch (err) { console.error(err); }
  flushing = false;
  if (flushAgain && $('login').hidden) return flush();
  if ($('login').hidden) { loadFrequent(); if (!$('month').hidden) loadEntries(); }
}
addEventListener('online', pump);
addEventListener('beforeunload', (e) => { if (having('wait', 'send', 'ask', 'fail').length || slips.some((s) => s.local)) e.preventDefault(); });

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
  setMode(false);
  const e = job.entry;
  $('amount').value = e.amount;
  $('description').value = e.description;
  pick('category', e.category);
  pick('source', e.source);
  pickDate(e.date);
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
let trayKey = '';

/** Lời báo khi không có khoản nào phải xem. */
function trayText(waiting) {
  if (offline && waiting.length) return 'Mất mạng, ' + waiting.length + ' khoản chờ gửi';
  if (waiting.length) return 'Đang lưu ' + waiting[0].entry.description;
  const done = having('done');
  if (done.some((j) => j.result === 'duplicate')) return 'Máy chủ đã nhận từ trước. Xem tin ✅ trong Telegram.';
  return 'Đã lưu';
}

const amountOf = (e) => (typeof e.amount === 'number' ? money(e.amount) : e.amount || '');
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
  drawTalk();
  const mine = jobs.filter(inTray);
  const waiting = having('wait', 'send').filter(inTray);
  const stuck = having('ask', 'fail', 'gone').filter(inTray);
  const opening = $('tray').hidden;
  const tall = opening ? 0 : $('tray').offsetHeight;
  $('tray').hidden = !mine.length || !inside() || !may('ghi');
  if (opening && !$('tray').hidden) motion($('tray'), [{ opacity: 0, translate: '0 10px' }, {}], 200, { easing: 'ease-out' });
  if (mine.length) {
    const left = [...stuck, ...waiting];
    const rest = offline && !stuck.length ? left : left.slice(1);
    $('tray').className = offline && waiting.length ? 'warn' : waiting.length ? 'busy' : stuck.length ? 'warn' : 'ok';
    const part = mine.length - left.length + (having('send').some(inTray) ? 0.5 : 0);
    $('tray-bar').style.width = (100 * part / mine.length) + '%';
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
    // Dòng đầu chuyển sang khoản khác hay trạng thái khác thì hiện dần; vẽ lại y như cũ thì đứng yên.
    const key = left.length ? left[0].id + left[0].state : 'done';
    if (key !== trayKey && !opening) for (const n of line.slice(0, 2)) appear(n);
    trayKey = key;
    $('tray-list').replaceChildren(...(showAll ? rest : []).map((job) => el('li', '',
      ...(stuck.includes(job) ? stuckLine(job) : [badgeOf(job), what(job, amountOf(job.entry)), el('small', '', 'chờ')]))));
    if (!left.length) {
      const plain = having('done').filter(inTray).every((j) => j.result === 'saved');
      clearTimer = setTimeout(() => { jobs = jobs.filter((j) => j.state !== 'done'); renderTray(); }, plain ? 2000 : 8000);
    }
  }
  // Chừa chỗ để thanh này không đè lên nút Lưu và cuối trang.
  // Đang mở danh sách thì giữ chỗ cao nhất: từng khoản ghi xong rút đi, nút Lưu vẫn đứng yên tới khi thu gọn.
  // Đang mờ dần để ẩn thì nó vẫn còn chiều cao, nhưng không tính nữa.
  const height = $('tray').hidden ? 0 : $('tray').offsetHeight;
  if (tall && height && tall !== height) motion($('tray'), [{ height: tall + 'px' }, { height: height + 'px' }], 220, { easing: GLIDE });
  const lower = room;
  room = showAll && height ? Math.max(room, height) : height;
  document.documentElement.style.setProperty('--tray', room + 'px');
  if (lower !== room && chatting() && !raised && !pane && !wide.matches) motion($('chat'), [{ transform: 'translateY(' + (room - lower) + 'px)' }, {}], 220, { easing: GLIDE });
  fitKeyboard();
}

$('description-clear').addEventListener('click', () => {
  $('description').value = '';
  $('description').focus();
});

/** Khoản đang nằm trong các ô nhập. */
const typed = () => ({
  amount: $('amount').value.trim(),
  description: $('description').value.trim(),
  category: picked('category').value,
  source: picked('source').value || null,
  date: picked('day').value === 'other' ? $('date').value : vnDate(Number(picked('day').value)),
});

$('entry-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const day = picked('day').value;
  const typing = document.activeElement.classList.contains('line');
  enqueue(typed());
  $('amount').value = '';
  $('description').value = '';
  // "Ngày khác" thì giữ cả ngày đã chọn, để ghi bù nhiều khoản của một ngày cũ.
  if (day !== 'other') pick('day', '0');
  showDay();
  animatePicks();
  // Đang gõ phím thì về ô đầu tiên để nhập tiếp; bấm nút trên điện thoại thì đừng bật bàn phím lên.
  if (typing || wide.matches) $('description').focus();
});

/** Số đồng viết như người dùng gõ. Dưới 1.000đ phải kèm "k", vì số trần nhỏ được hiểu là nghìn. */
const asTyped = (n) => (n < 1000 ? n / 1000 + 'k' : brief(n));

/** Điền sẵn khoản hay ghi, chưa lưu: người dùng còn chọn ngày rồi mới bấm Lưu. Ngày đang chọn giữ nguyên. */
function fill(f) {
  if (chatMode) { compose(asText(f)); return; }
  $('amount').value = asTyped(f.amount);
  $('description').value = f.description;
  pick('category', f.category);
  syncSources();
  pick('source', f.source);
  animatePicks();
  for (const id of ['amount', 'description']) motion($(id), [{}, { scale: 1.04, offset: .4 }, {}], 300);
}

// ── Ghi bằng tin nhắn ──────────────────────────────────────
// Gõ như trong Telegram; máy chủ đọc tin bằng đúng luật của bot rồi trả lời ngay dưới tin. Khoản đi chung hàng chờ với
// kiểu chọn từng ô, nên mất mạng hay đang khoá thì cũng được giữ và gửi lại. Tin đã ghi nằm ở máy chủ, xem loadTalk.
let chatMode = true;
/** Kiểu chọn từng ô đang ẩn, xem PICK_FIELDS trong page.ts. */
const solo = $('add').classList.contains('solo');
let talk = [];
/** Mốc để tải tiếp các tin cũ hơn; null = đã hết. */
let talkFrom = null;
let talkRun = 0;
let talkBusy = false;
/** Tin cũ là danh sách khoản đã ghi, nên cần đúng quyền xem trang Tháng này. Máy chủ cũng chặn như vậy. */
const mayRecall = () => inside() && may('ghi') && may('thang');
const chatting = () => chatMode && inside() && !$('add').hidden;
const commandOf = (text) => (/^\s*\/([^\s@]*)/.exec(text) || [])[1];

/** Mỗi lần mở trang đều bắt đầu ở ô chat; đổi kiểu chỉ có tác dụng tới khi tải lại. */
function setMode(chat, sliding) {
  if (chat === chatMode) return;
  if (!sliding) dropPane();
  chatMode = chat;
  $('add').classList.toggle('chatting', chat);
  scrollTo(0, 0);
  $('chat').hidden = !chat;
  $('entry-form').hidden = chat;
  if (!sliding) markMode();
  placeFrequent();
  fitKeyboard();
  renderTray();
  if (chat) toLast();
  if (wide.matches) $(chat ? 'say' : 'description').focus();
}
/** Hàng khoản hay ghi dùng chung cho cả hai kiểu. */
const placeFrequent = () => (chatMode ? $('cmds') : $('groups')).before($('frequent'));
placeFrequent();

/** Đặt chữ vào ô tin nhắn, con trỏ ở cuối để gõ tiếp. */
function compose(text) {
  const box = $('say');
  box.value = text;
  box.focus();
  box.setSelectionRange(text.length, text.length);
  box.scrollLeft = box.scrollWidth;
  motion(box, [{}, { scale: 1.02, offset: .4 }, {}], 260);
  drawCmds();
}
/** Khoản hay ghi viết thành tin. Số tiền đứng cuối vì bot lấy số cuối cùng; mô tả có sẵn chữ giống ngày thì nói rõ là hôm nay. */
const asText = (f) => ['/' + f.category, ...(/(^|\s)\d{1,2}[/-]\d{1,2}/.test(f.description) ? ['hnay'] : []), f.description,
  ...(f.source ? [f.source] : []), asTyped(f.amount)].join(' ');

/** Đang gõ dở tên nhóm thì chỉ hiện các nhóm khớp; gõ xong thì tô nhóm đó. */
function drawCmds() {
  const text = $('say').value;
  const cmd = (commandOf(text) || '').toLowerCase();
  const all = [...$('cmds').children].filter((b) => !b.classList.contains('leaving'));
  const half = /^\s*\/\S+$/.test(text) && !all.some((b) => b.value === cmd);
  const some = half && all.some((b) => b.value.startsWith(cmd));
  for (const b of all) b.setAttribute('aria-pressed', b.value === cmd);
  const hide = (b) => some && !b.value.startsWith(cmd);
  if (all.some((b) => b.hidden !== hide(b))) flow(() => all, () => { for (const b of all) b.hidden = hide(b); }, { fresh: (b) => arrive(b, '0 0', .9), out: true });
}
// Ô nhiều dòng nhưng chỉ dùng một dòng: Chrome trên Android gắn thêm dải mật khẩu, thẻ, địa chỉ trên bàn phím cho ô một dòng,
// dải đó lên sau bàn phím và che mất ô. Enter vẫn là gửi; chữ dán có xuống dòng thì nối lại.
$('say').addEventListener('beforeinput', (e) => {
  if (e.inputType !== 'insertLineBreak' || !e.cancelable) return;
  e.preventDefault();
  $('say-form').requestSubmit();
});
$('say').addEventListener('input', (e) => {
  const box = $('say');
  if (box.value.includes('\n')) {
    box.value = box.value.replace(/\s*\n\s*/g, ' ');
    if (e.inputType === 'insertLineBreak') { $('say-form').requestSubmit(); return; }
  }
  drawCmds();
});
$('cmds').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) compose('/' + b.value + ' ' + $('say').value.replace(/^\s*(\/\S*)?\s*/, ''));
});
// Bấm nút mà ô nhập mất con trỏ thì bàn phím điện thoại cụp xuống rồi lại bật lên, và nút chạy khỏi ngón tay.
$('chat').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

$('say-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('say').value.trim();
  if (!text) return;
  const cmd = (commandOf(text) || '').toLowerCase();
  $('say').value = '';
  motion($('say-send').firstElementChild, [{}, { translate: '0 -26px', opacity: 0, offset: .4 }, { translate: '0 22px', opacity: 0, offset: .41 }, {}], 380, { easing: 'ease-in-out' });
  drawCmds();
  // "description" và "category" chỉ để thanh khoản chờ có cái mà hiện khi đang ở trang khác.
  enqueue({ text, at: Date.now(), description: text, category: allCats().includes(cmd) ? cmd : 'other' }, true);
});

/** Câu trả lời dưới một tin. */
function answer(job) {
  const acts = (...buttons) => el('div', 'acts', ...buttons);
  const again = () => action('Sửa', () => compose(job.entry.text));
  switch (job.state) {
    case 'wait': return [offline ? 'Mất mạng. Có mạng là tự gửi, đừng đóng trang.' : 'Đang chờ gửi…'];
    case 'send': return ['Đang lưu…'];
    case 'ask': return ['Số tiền là?', acts(...job.choices.map((n) => action(money(n), () => resend(job, n))), action('Bỏ', () => drop(job)))];
    case 'gone': return ['Đã bỏ, chưa ghi khoản này.', acts(again())];
    case 'fail': return [job.error, acts(...(job.invalid ? [again()]
      : [action('Thử lại', () => resend(job, job.entry.amount)), action('Bỏ', () => drop(job))]))];
  }
  const { category, description, amount, source, date: { y, m, d } } = job.read;
  const iso = [y, m, d].map((n) => String(n).padStart(2, '0')).join('-');
  const day = dayName(iso) + (iso === vnDate(0) || iso === vnDate(1) ? '' : ' ' + d + '/' + m + (iso.slice(0, 4) === vnDate(0).slice(0, 4) ? '' : '/' + y));
  const off = job.status && job.status !== 'excel' && job.status !== 'waiting';
  return [el('b', off ? 'off' : '', (off ? '' : '✓ ') + description + ' ' + money(amount)),
    el('small', '', [nameOf('category-' + category), day, ...(source ? [nameOf('source-' + source)] : []), ...(off ? [STATUS[job.status]] : [])].join(' · ')),
    ...(job.result === 'duplicate' ? [el('small', '', 'Máy chủ đã nhận từ trước, không ghi thêm.')] : [])];
}

/** Vạch ngày giữa các tin, giữ lại để vẽ lại không nháy. */
const dayMarks = new Map();
function dayMark(iso) {
  if (!dayMarks.has(iso)) dayMarks.set(iso, el('div', 'day'));
  const mark = dayMarks.get(iso);
  const [y, m, d] = iso.split('-').map(Number);
  const name = dayName(iso) + (iso === vnDate(0) || iso === vnDate(1) ? '' : ' ' + d + '/' + m + (y === Number(vnDate(0).slice(0, 4)) ? '' : '/' + y));
  if (mark.textContent !== name) mark.textContent = name;
  return mark;
}
const toLast = () => { $('talk').scrollTop = $('talk').scrollHeight; };
/** Khung tin sắp đổi cỡ: đang ở tin cuối thì vẫn ở tin cuối. */
function keepLast(change) {
  const box = $('talk');
  const last = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  change();
  if (last) toLast();
}

/** "quiet": tin cũ vừa tải về, đặt thẳng vào chỗ và giữ nguyên chỗ đang xem. */
function drawTalk(quiet) {
  // Khoá hay đăng xuất thì tin đã xong không được nằm lại; khoản chưa gửi thì giữ.
  if (!inside() || !may('ghi')) talk = talk.filter((j) => jobs.includes(j) && j.state !== 'done');
  if (!mayRecall()) {
    talkRun++;
    talkBusy = false;
    talkFrom = null;
    talk = talk.filter((j) => !j.old || j.state !== 'done');
  }
  const nodes = [$('talk').firstElementChild];
  if (inside() && may('ghi') && !mayRecall()) nodes.push(talkLock);
  const fresh = [];
  let day;
  for (const job of talk) {
    const iso = new Date(job.entry.at + 7 * 3600e3).toISOString().slice(0, 10);
    if (iso !== day) nodes.push(dayMark(day = iso));
    job.nodes ||= [el('div', 'me', job.entry.text), el('div')];
    const [me, bot] = job.nodes;
    const r = job.read;
    const key = [job.state, job.error, job.state === 'wait' && offline, job.status,
      ...(r ? [r.amount, r.category, r.source, r.date.y, r.date.m, r.date.d, r.description] : [])].join();
    if (bot.dataset.key !== key) fresh.push(() => { fillNode(bot, key, () => answer(job)); if (seen(bot)) for (const n of bot.children) motion(n, [{ opacity: 0 }, {}], 240, { easing: 'ease-out' }); });
    bot.className = 'bot ' + (['wait', 'send'].includes(job.state) ? 'wait' : ['fail', 'ask'].includes(job.state) ? 'bad' : '');
    nodes.push(me, bot);
  }
  const same = nodes.length === $('talk').children.length && nodes.every((n, i) => n === $('talk').children[i]);
  if (same && !fresh.length) return;
  if (quiet) {
    const box = $('talk');
    const below = box.scrollHeight - box.scrollTop;
    const last = below - box.clientHeight < 60;
    for (const fill of fresh) fill();
    if (!same) box.replaceChildren(...nodes);
    box.scrollTop = box.scrollHeight - (last ? 0 : below);
    return;
  }
  flow(() => [...$('talk').children], () => {
    for (const fill of fresh) fill();
    if (!same) $('talk').replaceChildren(...nodes);
    if (fresh.length) $('talk').scrollTop = $('talk').scrollHeight;
  }, { fresh: (n) => (n.className === 'me' ? arrive(n, '0 44px', .92) : arrive(n, '-10px 16px', .92)) });
}

/** Tin đã gõ những lần trước, ở máy này hay máy khác. "more" = tải thêm tin cũ hơn; không thì làm mới các tin gần nhất. */
async function loadTalk(more) {
  if (!mayRecall() || (more && (talkBusy || !talkFrom))) return;
  const mine = ++talkRun;
  talkBusy = true;
  try {
    const r = await api('said' + (more ? '?before=' + talkFrom : ''));
    if (mine !== talkRun || !mayRecall()) return;
    const ids = new Set(r.said.map((m) => m.id));
    // Trang mới nhất không còn tin nào chung với các tin cũ đang có thì ở giữa có thể thiếu tin: bỏ các tin cũ.
    const joined = more || talk.some((j) => j.old && ids.has(j.id));
    const got = r.said.map((m) => {
      const job = talk.find((j) => j.id === m.id) || { id: m.id, entry: { text: m.text, at: m.at }, state: 'done' };
      job.old = true;
      return job.state === 'done' ? Object.assign(job, { read: m.now, status: m.status }) : job;
    });
    const rest = talk.filter((j) => !ids.has(j.id));
    talk = more ? [...got, ...rest] : [...(joined ? rest.filter((j) => j.old) : []), ...got, ...rest.filter((j) => !j.old)];
    if (more || !joined) talkFrom = r.next;
    drawTalk(true);
  } catch (err) { if (!err.offline) console.error(err); } finally { if (mine === talkRun) talkBusy = false; }
}
$('talk').addEventListener('scroll', () => { if ($('talk').scrollTop < 300) loadTalk(true); }, { passive: true });

/** Trang Ghi khoản không khoá nhưng trang đang khoá: quét để xem tin cũ. */
const talkLock = $('talk-lock');
talkLock.remove();
talkLock.hidden = false;
talkLock.addEventListener('click', async () => {
  if (scanning) return;
  // Máy không quét được thì đi qua màn hình khoá của Tháng này, ở đó nhập được mã.
  if (!canScan || !rule.mine) { location.hash = '#thang'; return; }
  try { await api('unlock', await scan()); if (locked) enter(true); } catch (err) { if (inside()) toast(scanError(err)); }
});

// Bàn phím điện thoại che phần dưới trang. Làm như app Telegram: không đoán trước, đợi máy báo bàn phím cao bao nhiêu rồi trượt
// ô tin nhắn lên đúng chừng đó, cùng thời gian và nhịp với bàn phím. Chrome Android báo ngay lúc bàn phím bắt đầu trượt (Android
// xếp lại màn hình theo chỗ đứng cuối cùng trước khi trượt), miễn là trang nhận tự lo phần bị che ("overlaysContent").
// Nâng bằng "translate" (xem --rise trong style.css), không xếp lại trang, để không giật lúc bàn phím đang trượt lên.
const view = window.visualViewport;
/** Trình duyệt khác, hay trang nằm trong khung của trang khác, thì không có: đo bằng phần nhìn thấy như trước. */
const keys = window.parent === window ? navigator.virtualKeyboard : undefined;
/** Trong lúc trượt, Chrome có khi báo một chiều cao khác rồi quay lại ngay: con số đứng yên chừng này ms mới theo. */
const SETTLE = 120;
/** Bàn phím cao bao nhiêu theo lần báo gần nhất. Rời ô chat thì Chrome thôi báo, nên phải quên đi, không thì lần sau ô bị nâng sẵn. */
let tallKeys = 0;
/** Bàn phím đóng xong thì trang mới giãn lại; chờ chừng này rồi mới coi là trang nhỏ thật. */
const CLOSE_WAIT = 700;
/** Ô phải đứng cách đáy màn hình bao nhiêu, và chỗ đứng khi không nâng (trang co lại thì chỗ này cao lên). */
let raised = 0;
let stood = 0;
let covered = false;
let closeTimer;
let closed = false;
let settleTimer;
/**
 * Kích thước lúc chưa có bàn phím. "height" chỉ để biết bàn phím đã lên chưa: ở trang đã cài trên máy thật, nó dài hơn phần
 * nhìn thấy khoảng 56px khi chưa có bàn phím, mà có bàn phím thì lại đúng. Chỗ đứng của ô tính từ "page", chiều cao trang.
 */
let full = { width: 0, height: 0, page: 0 };

/**
 * Đang ở ô chat thì xin trình duyệt để bàn phím đè lên trang, trang tự nâng ô. Máy không có cách đó thì xin co trang lại, thay
 * vì che rồi đẩy trang: đẩy thì trang chạy trước, mã chạy theo sau một nhịp nên giật. Các ô khác trên trang vẫn theo cách cũ,
 * để nút Lưu không nhảy lên trên bàn phím.
 */
function askKeyboard() {
  const mine = chatting() && !wide.matches;
  if (keys) { if (keys.overlaysContent !== mine) { tallKeys = 0; keys.overlaysContent = mine; } return; }
  const meta = document.querySelector('meta[name=viewport]');
  const [plain] = meta.content.split(',interactive-widget');
  const want = plain + (mine ? ',interactive-widget=resizes-content' : '');
  if (meta.content !== want) meta.content = want;
}

function fitKeyboard(settled) {
  if (!view) return;
  askKeyboard();
  const page = document.documentElement.clientHeight;
  if (full.width !== view.width || view.height > full.height) full = { width: view.width, height: view.height, page };
  const real = view.scale === 1 && full.height - view.height > 120;
  if (!real && Math.abs(full.page - page) < 120) full.page = page;
  const mine = chatting() && !wide.matches;
  const shrink = Math.max(0, full.page - page);
  const root = document.documentElement;
  const rest = mine ? parseFloat(getComputedStyle($('add')).bottom) || 0 : 0;
  // Bàn phím che bao nhiêu, tính từ đáy trang lúc đầu. Chrome không tính thanh điều hướng của máy vào chiều cao bàn phím, nên
  // trang nằm đè lên thanh đó thì cộng thêm phần chừa (44 là thanh tab dưới).
  const tall = mine ? tallKeys : 0;
  const goal = tall ? shrink + tall + Math.max(0, rest - 44 - room) : mine && real && document.activeElement === $('say') ? full.page - view.height : 0;
  const up = goal > 0;
  const pan = up && !tall ? view.offsetTop : 0;
  // Vừa thôi gõ mà trang chưa giãn lại: giữ ô sát bàn phím, đợi trang giãn rồi trượt xuống một lần.
  clearTimeout(closeTimer);
  const closing = !up && covered && mine && shrink > 120 && !closed;
  if (closing) closeTimer = setTimeout(() => { closed = true; fitKeyboard(); closed = false; }, CLOSE_WAIT);
  const was = covered;
  covered = up || closing;
  root.classList.toggle('typing', covered);
  root.classList.toggle('tall', full.page > 700);
  const moved = shrink + rest !== stood;
  // Trang vừa co giãn, hay thanh khoản chờ vừa hiện ẩn, là ô nhảy ngay theo. Đặt nó về đúng chỗ mắt đang thấy, rồi mới trượt tiếp.
  if (moved && (was || covered)) {
    const chat = $('chat');
    const now = -(parseFloat(getComputedStyle(chat).translate.split(' ')[1]) || 0);
    chat.style.transition = 'none';
    root.style.setProperty('--rise', now + stood - shrink - rest + 'px');
    void chat.offsetTop;
    getComputedStyle(chat).translate;
    chat.style.transition = '';
  }
  stood = shrink + rest;
  clearTimeout(settleTimer);
  if (!up || !was || settled === true) raised = goal;
  else if (goal !== raised) settleTimer = setTimeout(() => fitKeyboard(true), SETTLE);
  // Âm là đi xuống: thanh tab dưới đã ẩn, ô tin nhắn nằm luôn vào chỗ của nó.
  const rise = covered ? raised - stood : 0;
  if (!moved && root.style.getPropertyValue('--rise') === rise + 'px' && root.style.getPropertyValue('--pan') === pan + 'px') return;
  // Đệm trên của khung tin đổi theo, nên giữ nguyên khoảng cách tới tin cuối; bàn phím vừa lên thì về tin cuối.
  const box = $('talk');
  const below = up && (moved || !was) ? 0 : box.scrollHeight - box.scrollTop;
  root.style.setProperty('--rise', rise + 'px');
  root.style.setProperty('--pan', pan + 'px');
  box.scrollTop = box.scrollHeight - below;
}
if (keys) keys.addEventListener('geometrychange', () => { tallKeys = keys.boundingRect.height; fitKeyboard(); });
if (view) for (const type of ['resize', 'scroll']) view.addEventListener(type, () => fitKeyboard());
for (const type of ['focus', 'blur']) $('say').addEventListener(type, () => fitKeyboard());

// ── Trượt giữa hai kiểu ghi ────────────────────────────────
// Nhắn tin nằm bên trái, Chọn từng ô bên phải. Trang chỉ có một kiểu thật đang hiện; lúc trượt, "pane" là hình chụp của
// kiểu kia, không bấm được, xong là bỏ. Máy tính không đủ lề để trượt cả khung nên chỉ lướt nhẹ.
let pane = null;
let paneSide = 0;
const modePart = () => $(chatMode ? 'chat' : 'entry-form');
function dropPane() {
  dropSweep();
  if (pane) pane.remove();
  pane = null;
  $('add').classList.remove('sliding');
  for (const id of ['chat', 'entry-form']) {
    $(id).style.transform = '';
    for (const a of $(id).getAnimations()) if (a.id === 'mode') a.cancel();
  }
}
/** Chụp kiểu đang hiện rồi đổi sang kiểu kia. Thanh chọn ở trên chưa đổi, xem markMode. */
function swapMode() {
  if (document.activeElement === $('say')) $('say').blur();
  dropPane();
  const old = modePart();
  const copy = old.cloneNode(true);
  const box = $('add').cloneNode(false);
  const top = chatMode ? old.offsetTop : old.getBoundingClientRect().top;
  const scrolled = $('talk').scrollTop;
  box.classList.add('pane');
  box.inert = true;
  box.setAttribute('aria-hidden', true);
  box.style.top = top + 'px';
  box.append(copy);
  // Đặt sau phần thật: trùng id thì trang luôn tìm thấy phần thật trước.
  $('add').after(box);
  if (chatMode) copy.querySelector('#talk').scrollTop = scrolled;
  for (const id of ['#cmds', '#frequent-list']) { const n = copy.querySelector(id); if (n) n.scrollLeft = old.querySelector(id).scrollLeft; }
  pane = box;
  paneSide = chatMode ? 1 : -1;
  setMode(!chatMode, true);
  $('add').classList.add('sliding');
}
function hangPanes(dx) {
  pane.firstChild.style.transform = 'translateX(' + dx + 'px)';
  modePart().style.transform = 'translateX(' + (dx + paneSide * $('add').offsetWidth) + 'px)';
}
function landPanes(ms) {
  if (!pane) return;
  if (calm.matches) { dropPane(); return; }
  const gone = pane;
  const now = modePart();
  const how = { duration: ms, easing: 'cubic-bezier(.2,.8,.3,1)', id: 'mode' };
  const from = now.style.transform;
  now.style.transform = '';
  now.animate([{ transform: from }, { transform: 'none' }], how);
  gone.firstChild.animate([{}, { transform: 'translateX(' + -paneSide * $('add').offsetWidth + 'px)' }], { ...how, fill: 'forwards' })
    .onfinish = () => { if (pane === gone) dropPane(); };
}
function markMode() {
  const [chat, form] = $('add-mode').children;
  const [now, before] = chatMode ? [chat, form] : [form, chat];
  if (now.getAttribute('aria-pressed') === 'true') return;
  before.setAttribute('aria-pressed', false);
  now.setAttribute('aria-pressed', true);
  slide(before, now);
}
$('add-mode').addEventListener('click', (e) => {
  const chat = e.target.value === 'chat';
  if (!e.target.value || chat === chatMode || swipe) return;
  if (wide.matches) {
    setMode(chat);
    motion(modePart(), [{ opacity: 0, transform: 'translateX(' + (chat ? -24 : 24) + 'px)' }, {}], 260, { easing: 'ease-out' });
    return;
  }
  swapMode();
  markMode();
  hangPanes(0);
  landPanes(300);
});

// Vuốt trên điện thoại. Hai hàng nút cuộn ngang và ô đang có chữ thì giữ cách vuốt riêng của chúng.
// Nghe ở cả trang: khoảng trống dưới nút Lưu không thuộc #add nhưng vuốt ở đó cũng phải ăn.
let swipe = null;
const onAdd = (target) => !$('add').hidden && ($('add').contains(target) || target === document.body || target === document.documentElement);
document.addEventListener('pointerdown', (e) => {
  if (swipe && swipe.on) return;
  swipe = !solo && !wide.matches && onAdd(e.target) && e.isPrimary && e.pointerType !== 'mouse' && !e.target.closest('#frequent,#cmds,#add-mode') && !e.target.value
    ? { x: e.clientX, id: e.pointerId, lastX: e.clientX, lastT: e.timeStamp, speed: 0, on: false } : null;
});
document.addEventListener('pointermove', (e) => {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  if (!swipe.on) {
    if (Math.abs(dx) < 10) return;
    if (dx < 0 !== chatMode) { swipe = null; return; }
    $('add').setPointerCapture(e.pointerId);
    swapMode();
    swipe.on = true;
  }
  if (e.timeStamp > swipe.lastT) swipe.speed = (e.clientX - swipe.lastX) / (e.timeStamp - swipe.lastT);
  swipe.lastX = e.clientX;
  swipe.lastT = e.timeStamp;
  // Kéo ngược quá chỗ bắt đầu thì đứng yên, bên đó không có gì.
  if (pane) hangPanes(paneSide > 0 ? Math.min(0, dx) : Math.max(0, dx));
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (e) => {
  if (!swipe || e.pointerId !== swipe.id) return;
  const { x, speed, on } = swipe;
  swipe = null;
  if (!on || !pane) return;
  const dx = Math.min(0, (e.clientX - x) * paneSide);
  const go = type === 'pointerup' && (dx < -80 || (dx < -20 && speed * paneSide < -.35));
  if (!go) {
    // Kéo chưa đủ: đổi vai, kiểu cũ lại thành kiểu thật rồi trượt về.
    const shift = dx * paneSide + paneSide * $('add').offsetWidth;
    swapMode();
    hangPanes(shift);
  }
  markMode();
  landPanes(260);
});

// ── Vuốt từ Ghi khoản sang tab Ảnh ─────────────────────────
// Chỉ khi kiểu chọn từng ô đang ẩn. Vuốt sang phải hay sang trái đều được: Ghi khoản đi theo ngón tay, Ảnh vào từ phía kia.
let sweep = null;
function dropSweep() {
  const old = sweep;
  sweep = null;
  if (!old || !old.on) return;
  $('add').classList.remove('sliding');
  $('chat').style.transform = '';
  $('inbox').classList.remove('sliding');
  $('inbox').style.removeProperty('--sweep');
  for (const a of old.moves || []) a.cancel();
  if (pageNow() === 'ghi') $('inbox').hidden = true;
}
function hangSweep(dx) {
  sweep.dx = sweep.side > 0 ? Math.min(0, dx) : Math.max(0, dx);
  $('chat').style.transform = 'translateX(' + sweep.dx + 'px)';
  $('inbox').style.setProperty('--sweep', sweep.dx + sweep.side * innerWidth + 'px');
}
/** Thả tay: trượt nốt sang Ảnh, hoặc trượt về. */
async function landSweep(go) {
  const mine = sweep;
  mine.landing = true;
  if (go && !may('anh')) { dropSweep(); location.hash = '#anh'; return; }
  if (go) {
    const old = document.querySelector('#tabs [aria-current]');
    history.pushState(null, '', '/web#anh');
    const tab = markTab();
    slide(old, tab);
    hop(tab.querySelector('svg'));
  }
  if (!calm.matches) {
    const how = { duration: 240, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' };
    const to = (x) => [{}, { transform: 'translateX(' + x + 'px)' }];
    mine.moves = [$('chat').animate(to(go ? -mine.side * innerWidth : 0), how),
      ...[...$('inbox').children].map((n) => n.animate(to(go ? 0 : mine.side * innerWidth), how))];
    await mine.moves[0].finished.catch(() => {});
  }
  if (sweep !== mine) return;
  if (go) route(); else dropSweep();
}
document.addEventListener('pointerdown', (e) => {
  if (sweep && sweep.on) return;
  sweep = solo && !wide.matches && onAdd(e.target) && e.isPrimary && e.pointerType !== 'mouse' && !e.target.closest('#frequent,#cmds') && !e.target.value
    ? { x: e.clientX, id: e.pointerId, lastX: e.clientX, lastT: e.timeStamp, speed: 0, on: false } : null;
});
document.addEventListener('pointermove', (e) => {
  if (!sweep || sweep.landing || e.pointerId !== sweep.id) return;
  const dx = e.clientX - sweep.x;
  if (!sweep.on) {
    if (Math.abs(dx) < 10) return;
    $('add').setPointerCapture(e.pointerId);
    if (document.activeElement === $('say')) $('say').blur();
    sweep.on = true;
    sweep.side = dx < 0 ? 1 : -1;
    $('add').classList.add('sliding');
    if (may('anh')) {
      $('inbox').classList.add('sliding');
      $('inbox').hidden = false;
      drawSlips();
    }
  }
  if (e.timeStamp > sweep.lastT) sweep.speed = (e.clientX - sweep.lastX) / (e.timeStamp - sweep.lastT);
  sweep.lastX = e.clientX;
  sweep.lastT = e.timeStamp;
  hangSweep(dx);
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (e) => {
  if (!sweep || sweep.landing || e.pointerId !== sweep.id) return;
  if (!sweep.on) { sweep = null; return; }
  const far = -sweep.dx * sweep.side;
  landSweep(type === 'pointerup' && (far > 80 || (far > 20 && -sweep.speed * sweep.side > .35)));
});

// ── Ảnh biên lai ───────────────────────────────────────────
// Ảnh tới bằng nút Chia sẻ của app khác (qua sw.js), dán, kéo vào trang, hoặc nút Thêm ảnh. Máy chủ giữ ảnh và cho
// AI đọc; tờ nằm chờ ở đây tới khi người dùng xác nhận. Không ảnh nào được lưu trên máy này.
// Tờ có "local" = chưa gửi được tới máy chủ. "leaving" = vừa xác nhận hay xoá, còn vài giây để hoàn tác.
const PHOTO_SIDE = 1600;
const THUMB = [102, 132];
const UNDO_MS = 5000;
let slips = [];
let at = null;
let moreCats = false;
let topCats = ['food', 'eat_out', 'force'];
let sendTimer;
let pollTimer;
let polls = 0;
let slipsLoaded = false;
const goneSlips = new Set();
const waitingSlips = () => slips.filter((s) => !s.leaving);
const slipNow = () => slips.find((s) => s.id === at && !s.leaving);

function canvasOf(w, h, draw) {
  const c = el('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const paint = c.getContext('2d');
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, c.width, c.height);
  draw(paint, c);
  return c;
}
/** Vẽ lại ảnh cho nhỏ đi. Việc này cũng bỏ luôn vị trí chụp và thông tin máy nằm trong file. */
function shrink(bitmap) {
  const { width: w, height: h } = bitmap;
  const scale = Math.min(1, PHOTO_SIDE / Math.max(w, h));
  const big = canvasOf(w * scale, h * scale, (p, c) => p.drawImage(bitmap, 0, 0, c.width, c.height));
  const small = canvasOf(...THUMB, (p, c) => {
    const k = Math.max(c.width / w, c.height / h);
    p.drawImage(bitmap, (c.width - w * k) / 2, 0, w * k, h * k);
  });
  return { big, small };
}
/** CSP chặn ảnh dạng data: và blob:, nên giải mã rồi vẽ ra canvas. */
async function paintJpeg(dataUrl) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const c = canvasOf(bitmap.width, bitmap.height, (p) => p.drawImage(bitmap, 0, 0));
  bitmap.close();
  return c;
}

async function takePhotos(files) {
  location.hash = '#anh';
  readLines();
  for (const file of files) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { toast('Không mở được ảnh này.'); continue; }
    const { big, small } = shrink(bitmap);
    bitmap.close();
    slips.unshift({ id: crypto.randomUUID(), local: true, state: 'reading', big, small, image: true,
      body: { image: big.toDataURL('image/jpeg', 0.85), thumb: small.toDataURL('image/jpeg', 0.7) } });
    if (!byDay) at = slips[0].id;
  }
  drawSlips();
  sendSlips();
}

/** Người dùng bỏ tờ này đúng lúc ảnh đang trên đường đi: máy chủ có thể vẫn đã giữ ảnh. */
const dropAgain = (id) => api('slip-drop', { id }).catch(console.error);
let sendRun = null;
const sendSlips = () => (sendRun ||= sendAll().finally(() => { sendRun = null; }));
/** Đang khoá vẫn gửi ảnh vào hàng chờ được, chỉ chưa đăng nhập thì không. */
const canSend = () => $('login').hidden || locked;
async function sendAll() {
  if (!canSend()) return;
  clearTimeout(sendTimer);
  let slip;
  let sent = 0;
  while (canSend() && (slip = slips.findLast((s) => s.local && !s.leaving))) {
    try {
      // Trình duyệt chỉ cho keepalive tới 64 KB, ảnh lớn hơn thế.
      await api('slip', { id: slip.id, ...slip.body }, { keepalive: false });
      Object.assign(slip, { local: false, body: null, note: '' });
      sent++;
      if (goneSlips.has(slip.id)) await dropAgain(slip.id);
    } catch (err) {
      // Lỗi mạng không có nghĩa là máy chủ chưa nhận ảnh.
      if (goneSlips.has(slip.id)) { await dropAgain(slip.id); continue; }
      if (!canSend()) break;
      if (err.status === 400 || err.status === 422) { slips = slips.filter((s) => s !== slip); toast(err.message); continue; }
      for (const s of slips) if (s.local) s.note = (err.offline ? 'Mất mạng' : 'Máy chủ đang bận') + ', trang sẽ tự gửi lại. Đừng đóng trang.';
      if (locked) toast('Ảnh chưa gửi được. ' + slip.note);
      sendTimer = setTimeout(sendSlips, 15000);
      break;
    }
  }
  drawSlips();
  if (sent && !slips.some((s) => s.local)) toast('Đã nhận ' + (sent > 1 ? sent + ' ảnh' : 'ảnh') + '. Bạn quay lại app ngân hàng được rồi.');
  polls = 0;
  pollSlips();
}
addEventListener('online', sendSlips);

/** Còn tờ đang đọc thì hỏi lại, thưa dần: AI thường xong trong vài giây, hỏng thì máy chủ tự đọc lại sau. */
function pollSlips() {
  clearTimeout(pollTimer);
  if (document.hidden || !inside() || !slips.some((s) => !s.local && s.state === 'reading')) return;
  pollTimer = setTimeout(() => loadSlips(true), polls++ < 15 ? 2000 : 20000);
}

async function loadSlips(brief) {
  if (!may('anh')) return;
  let list;
  try { list = await api(brief ? 'slips?brief' : 'slips'); } catch (err) {
    if (!err.offline) console.error(err);
    pollSlips();
    return;
  }
  if (!inside() || !may('anh')) return;
  slipsLoaded = true;
  for (const r of list) if (goneSlips.has(r.id)) dropAgain(r.id);
  const known = new Map(slips.map((s) => [s.id, s]));
  // Tờ gửi từ máy khác: danh sách gọn không kèm ảnh nhỏ của nó.
  if (brief && list.some((r) => !known.has(r.id) && !goneSlips.has(r.id))) { loadSlips(); return; }
  const fresh = list.filter((r) => !goneSlips.has(r.id)).map(({ thumb, ...r }) => {
    const s = known.get(r.id) || { id: r.id };
    // Đang sửa dở thì giữ của người dùng, máy chủ sẽ nhận sau.
    if (!s.unsent && !s.saving) Object.assign(s, r, { saved: r.entry, twin: seenTwin(r.twin) }); else s.state = 'ready';
    if (thumb && !s.small) paintJpeg(thumb).then((c) => { s.small = c; drawSlips(); }, console.error);
    return s;
  });
  const ids = new Set(fresh.map((s) => s.id));
  slips = [...slips.filter((s) => !ids.has(s.id) && s.local), ...fresh];
  drawSlips();
  pollSlips();
}

/** Tải ảnh lớn của tờ đang xem và tờ kế; các tờ khác thì bỏ bớt cho nhẹ máy. */
async function loadBig(slip) {
  if (!slip || slip.big || slip.loading || slip.local || !slip.image) return;
  slip.loading = true;
  try {
    const { image } = await api('slip-image?id=' + slip.id);
    slip.big = await paintJpeg(image);
  } catch (err) { console.error(err); }
  slip.loading = false;
  if (slip === slipNow()) drawSlips();
}

/** Tờ kế (step 1) hay tờ trước (step -1), hết thì quay vòng. */
const nextSlip = (slip, step = 1) => { const l = waitingSlips(); return l[(l.indexOf(slip) + step + l.length) % l.length]; };
const copyOf = (c) => canvasOf(c.width, c.height, (p) => p.drawImage(c, 0, 0));
const busySlip = (s) => s.local || s.state === 'reading';

function slipText(s) {
  if (s.local) return s.note || 'Đang gửi ảnh…';
  if (s.state === 'reading') return 'Đang đọc ảnh…';
  if (s.state === 'stuck') return s.error;
  return twinText(s);
}
/** Tờ nghi trùng: nêu khoản kia để người dùng tự quyết. Trang Tháng này đang khoá thì máy chủ không cho biết nội dung. */
/** Tháng này đang khoá thì chỉ giữ mã, kể cả khi câu trả lời lên đường trước lúc khoá mà tới sau. */
const seenTwin = (twin) => (twin && !twin.waiting && !may('thang') ? { id: twin.id } : twin);
function twinText({ twin }) {
  if (!twin) return '';
  if (twin.waiting) return 'Giống một tờ khác đang chờ';
  if (!twin.description) return 'Giống một khoản đã ghi';
  const [, m, d] = twin.date.split('-').map(Number);
  // Mô tả đứng cuối: dài quá thì cắt mô tả, không cắt mất ngày.
  return 'Giống khoản đã ghi ' + ([vnDate(0), vnDate(1)].includes(twin.date) ? dayName(twin.date).toLowerCase() : 'ngày ' + d + '/' + m) + ': ' + twin.description;
}
/** Số từ chục triệu thì chữ nhỏ lại, để không bị che mất số cuối. */
const fitAmount = () => $('slip-amount').classList.toggle('long', $('slip-amount').value.length > 9);
$('slip-amount').addEventListener('input', fitAmount);
/** Mô tả của tờ. "blank": vừa bấm × xoá, chưa gõ lại. */
const descOf = (s) => (s.blank ? '' : s.entry.description);
/** Chỗ phải xem kỹ. Kiểu từng tờ thì chính ô đó hiện màu cam, không tốn thêm một dòng chữ. */
const lookAt = (s) => (s.state === 'stuck' ? 'Chưa đọc được ảnh' : !s.entry.amount ? 'Chưa có số tiền' : !descOf(s) ? 'Chưa có mô tả'
  : s.twin ? twinText(s) : s.entry.unsure.includes('date') ? 'Chưa rõ ngày' : '');
/** Chỉ dựng lại nút khi nội dung đổi: đang bấm mà nút bị thay thì cú bấm mất. */
function fillNode(node, key, make) {
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  node.replaceChildren(...make());
}
const fillOnce = (id, key, make) => fillNode($(id), key, make);
const setLine = (id, value) => { const i = $(id); if (document.activeElement !== i) i.value = i.dataset.was = value; };

const allCats = () => [...document.querySelectorAll('input[name=category]')].map((i) => i.value);
/** Nút chọn một nhóm cho tờ. */
function catFace(slip, c) {
  const b = action('', () => spread(() => { moreCats = false; picking = null; editSlip(slip, { category: c }); }));
  b.className = 'cat ' + c;
  b.append(catIcon(c), nameOf('category-' + c));
  b.setAttribute('aria-pressed', c === slip.entry.category);
  return b;
}
/** Mở đủ chín nhóm hay gọn lại: các nút và phần dưới trượt tới chỗ mới. */
const spread = (change) => flow(() => [...$('slip-cats').children, $('slip-sources'), $('slip-act')], change, { key: (n) => n.id || n.className, fresh: (n) => arrive(n, '0 0', .9) });
const catIcon = (c) => $('category-' + c).nextElementSibling.querySelector('svg').cloneNode(true);
const dayName = (iso) => (iso === vnDate(0) ? 'Hôm nay' : iso === vnDate(1) ? 'Hôm qua'
  : ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][new Date(iso).getUTCDay()]);

function drawSlips() {
  if (!$('login').hidden) return;
  const list = waitingSlips();
  let slip = slipNow();
  if (!slip && list.length && !byDay) { slip = list[0]; at = slip.id; moreCats = false; }
  if ($('slips-count').textContent !== String(list.length || '')) {
    $('slips-count').textContent = list.length || '';
    motion($('slips-count'), [{ scale: .5 }, {}], 320);
  }
  $('slips-title').textContent = list.length ? 'Còn ' + list.length + ' tờ' : 'Ảnh biên lai';
  $('slips-none').hidden = !!list.length || !slipsLoaded;
  $('slips-view').hidden = !list.length;
  for (const b of $('slips-view').children) b.setAttribute('aria-pressed', (b.value === 'ngay') === byDay);
  $('slips').hidden = !list.length || byDay;
  $('slips-sum').hidden = $('slip-days').hidden = !list.length || !byDay;
  if (byDay) drawDays(list, slip); else homeSlip();
  $('slip').hidden = $('slip-act').hidden = !slip;
  if (byDay) { if (slip) drawSlip(slip); return; }
  for (const s of list) {
    s.button ||= action('', () => { const l = waitingSlips(); if (s !== slipNow()) turnTo(s, l.indexOf(s) < l.indexOf(slipNow()) ? -1 : 1); });
    if (s.small && s.button.firstChild !== s.small) s.button.replaceChildren(s.small);
    s.button.className = (s === slip ? 'on' : '') + (!busySlip(s) && lookAt(s) ? ' flag' : '');
    s.button.setAttribute('aria-label', (s.entry && s.entry.description) || 'Tờ chưa rõ mô tả');
    s.button.setAttribute('aria-pressed', s === slip);
  }
  const order = list.map((s) => s.id).join();
  if ($('slips').dataset.key !== order) flow(() => [...$('slips').children], () => fillOnce('slips', order, () => list.map((s) => s.button)), { fresh: (n) => arrive(n, '0 0', .6) });
  if (slip) drawSlip(slip);
}

/** Các ô của tờ đang xem. */
function drawSlip(slip) {
  // Ảnh nhỏ đang nằm ở hàng trên cùng, nên trong lúc chờ ảnh lớn thì hiện bản chép của nó.
  const big = slip.big || (slip.small && (slip.stand ||= copyOf(slip.small)));
  if ($('slip-pic').firstChild !== big) $('slip-pic').replaceChildren(...(big ? [big] : []));
  $('slip-pic').hidden = !slip.image;
  $('slip-pic').style.setProperty('--tall', slip.big ? slip.big.height / slip.big.width : 2);
  // Giữ sẵn ảnh hai bên để vuốt hướng nào cũng có ngay.
  const near = byDay ? [] : [nextSlip(slip), nextSlip(slip, -1)];
  for (const s of slips) if (s.big && !s.local && s !== slip && !near.includes(s)) s.big = null;
  loadBig(slip).then(async () => { for (const s of near) if (slip === slipNow()) await loadBig(s); });

  const busy = busySlip(slip);
  $('slip-note').textContent = slip.choices ? 'Số tiền là' : slipText(slip);
  $('slip-note').className = busy ? 'busy' : 'warn';
  $('slip-again').hidden = busy || slip.state !== 'stuck' || !slip.image;
  fillOnce('slip-choices', slip.id + (slip.choices || ''), () => (slip.choices || []).map((n) => action(money(n), () => { slip.choices = null; editSlip(slip, { amount: n }); })));
  $('slip-fields').hidden = busy;
  $('slip-ok').disabled = busy;
  if (busy) return;
  const e = slip.entry;
  if (!slip.choices) setLine('slip-amount', e.amount ? VND.format(e.amount) : '');
  fitAmount();
  setLine('slip-description', descOf(slip) || '');
  // Một dòng: ba nhóm hay ghi nhất, rồi nút mở đủ chín nhóm. Nhóm đang chọn nằm ngoài ba nhóm đó thì hiện ở nút này.
  const face = (c) => catFace(slip, c);
  $('slip-cats').className = moreCats ? '' : 'few';
  fillOnce('slip-cats', [slip.id, e.category, moreCats, topCats].join(), () => {
    if (moreCats) return allCats().map(face);
    const more = action(topCats.includes(e.category) ? 'Khác' : nameOf('category-' + e.category), () => spread(() => { moreCats = true; drawSlips(); }));
    more.classList.add('more');
    more.setAttribute('aria-label', 'Nhóm khác');
    if (!topCats.includes(e.category)) { more.classList.add('cat', e.category); more.setAttribute('aria-pressed', true); more.setAttribute('aria-label', nameOf('category-' + e.category) + ', bấm để đổi nhóm'); }
    return [...topCats.map(face), more];
  });
  $('slip-sources').hidden = !('deferred' in $('category-' + e.category).dataset);
  fillOnce('slip-sources', slip.id + e.source, () => [...document.querySelectorAll('input[name=source]')].map(({ id, value }) => {
    const b = action('', () => editSlip(slip, { source: value || null }));
    b.append(el('i', 'dot ' + value), nameOf(id));
    b.setAttribute('aria-pressed', value === (e.source || ''));
    return b;
  }));
  const [, m, d] = e.date.split('-').map(Number);
  const guess = e.unsure.includes('date');
  const name = guess ? 'Chưa rõ' : dayName(e.date);
  $('slip-day').lastChild.replaceChildren(el('small', '', name), d + '/' + m);
  $('slip-day').className = guess ? 'guess' : '';
  $('slip-day').setAttribute('aria-label', 'Ngày ' + d + '/' + m + (guess ? ', chưa rõ' : '') + ', bấm để đổi');
}

function showSlip(slip) {
  if (!slip) return;
  readLines();
  at = slip.id;
  moreCats = false;
  drawSlips();
  const on = $('slips').querySelector('.on');
  if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
}

// ── Lật tờ ─────────────────────────────────────────────────
// Vuốt hay bấm đều lật như thư viện ảnh: tờ cũ trượt ra, tờ mới trượt vào sát bên cạnh, tới cuối thì quay vòng.
// Trang chỉ có một tờ thật (#slip). Lúc lật thì "sheet" là hình chụp của tờ kia, không bấm được, xong là bỏ.
const GAP = 14;
let sheet = null;
let sheetSide = 0;
function dropSheet() {
  if (sheet) sheet.remove();
  sheet = null;
  $('slip').style.translate = '';
  for (const a of $('slip').getAnimations()) if (a.id === 'turn') a.cancel();
}
/** Chụp tờ đang hiện, rồi đưa tờ khác vào chỗ của nó. */
function turnOver(slip) {
  const card = $('slip');
  // Đang gõ dở thì rời ô trước, không thì chữ của tờ cũ dính sang tờ mới.
  if (card.contains(document.activeElement)) document.activeElement.blur();
  dropSheet();
  const now = card.cloneNode(true);
  for (const i of card.querySelectorAll('input')) now.querySelector('#' + i.id).value = i.value;
  const pic = now.querySelector('#slip-pic');
  pic.replaceChildren(...$('slip-pic').childNodes);
  now.classList.add('sheet');
  now.inert = true;
  now.setAttribute('aria-hidden', true);
  Object.assign(now.style, { top: card.offsetTop + 'px', left: card.offsetLeft + 'px', width: card.offsetWidth + 'px', height: card.offsetHeight + 'px' });
  // Đặt sau tờ thật: trùng id thì trang luôn tìm thấy tờ thật trước.
  card.after(now);
  sheet = now;
  showSlip(slip);
}
/** "dx": ngón tay đã kéo bao xa. Tờ mới nằm bên phải (side 1) hay bên trái (side -1). */
function hangSheets(dx, side) {
  sheet.style.translate = dx + 'px';
  $('slip').style.translate = dx + side * ($('slip').offsetWidth + GAP) + 'px';
}
/** Thả tay: tờ thật trượt về chỗ, tờ kia trượt ra. */
function landSheets(ms) {
  if (!sheet || calm.matches) { dropSheet(); return; }
  const gone = sheet;
  const from = $('slip').style.translate;
  const out = parseFloat(gone.style.translate) - parseFloat(from);
  const how = { duration: ms, easing: 'cubic-bezier(.2,.8,.3,1)', id: 'turn' };
  $('slip').style.translate = '';
  $('slip').animate([{ translate: from }, { translate: '0px' }], how);
  gone.animate([{}, { translate: out + 'px' }], { ...how, fill: 'forwards' }).onfinish = () => { if (sheet === gone) dropSheet(); else gone.remove(); };
}
function turnTo(slip, side) {
  if (!slip || slip === slipNow()) return;
  turnOver(slip);
  hangSheets(0, side);
  landSheets(320);
}

// ── Xem theo ngày ──────────────────────────────────────────
// Mỗi tờ một dòng, gom theo ngày chi. Bấm vào dòng thì tờ (#slip) mở ra ngay dưới dòng đó để xem ảnh và sửa.
const VIEW = 'xem-anh';
let byDay = false;
try { byDay = localStorage.getItem(VIEW) === 'ngay'; } catch { /* trình duyệt chặn: mỗi lần mở lại xem từng tờ */ }
/** Tờ đang mở bảng chọn nhóm ngay tại dòng. */
let picking = null;
const daySections = new Map();
/** Giữ sẵn: dòng chưa gắn vào trang mà tờ nằm trong đó thì tìm theo id không ra. */
const slipParts = [$('slip'), $('slip-act')];
/** Đưa tờ về chỗ của kiểu xem từng tờ. */
function homeSlip() {
  if (slipParts[0].parentNode !== $('inbox')) $('slips-none').before(...slipParts);
}
const slipDate = (s) => (busySlip(s) ? vnDate(0) : s.entry.date);
/** Đủ thông tin và không còn gì phải hỏi, xác nhận một lượt được. */
const sureSlip = (s) => !busySlip(s) && !lookAt(s) && !s.choices && !s.unsent && !s.saving;

function openRow(slip) {
  readLines();
  at = slip && slip.id !== at ? slip.id : null;
  picking = null;
  moreCats = false;
  drawSlips();
  if (at) slip.row.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
}

function drawRow(s, open) {
  s.row ||= el('article', 'day-row');
  const busy = busySlip(s);
  const e = s.entry;
  const look = busy ? '' : lookAt(s);
  s.row.className = 'day-row' + (look ? ' flag' : '') + (open ? ' open' : '');
  s.line ||= el('div', 'day-line');
  if (s.line.parentNode !== s.row) s.row.prepend(s.line);
  fillNode(s.line, [busy ? slipText(s) : [e.amount, descOf(s), e.category, e.source, look].join('|'), !!s.small, open, picking === s.id].join('|'), () => {
    const pic = s.small ? copyOf(s.small) : el('i', 'day-blank');
    if (busy) return [pic, el('p', 'day-wait', slipText(s))];
    const name = descOf(s) || 'Chưa có mô tả';
    const main = action('', () => openRow(s));
    main.className = 'day-main';
    main.append(pic, el('span', '', el('b', '', name), el('small', '', look || nameOf('source-' + (e.source || 'none')))));
    main.setAttribute('aria-expanded', open);
    const chip = action('', () => { readLines(); picking = picking === s.id ? null : s.id; at = null; drawSlips(); });
    chip.className = 'day-cat ' + e.category;
    chip.append(catIcon(e.category), nameOf('category-' + e.category));
    chip.setAttribute('aria-expanded', picking === s.id);
    chip.setAttribute('aria-label', 'Nhóm ' + nameOf('category-' + e.category) + ', bấm để đổi');
    const ok = action('', () => confirmSlip(s));
    ok.className = 'day-ok';
    ok.setAttribute('aria-label', 'Xác nhận ' + name);
    return [main, el('div', 'day-side', el('b', '', e.amount ? money(e.amount) : '?'), chip), ok];
  });
  if (picking === s.id && !busy) {
    if (!s.cats) { s.cats = el('div', 'day-cats'); s.line.after(s.cats); appear(s.cats); }
    fillNode(s.cats, e.category, () => allCats().map((c) => catFace(s, c)));
  } else if (s.cats) { s.cats.remove(); s.cats = null; }
  if (open && slipParts[0].parentNode !== s.row) { s.row.append(...slipParts); appear(slipParts[0]); }
  return s.row;
}

/** Xếp đúng thứ tự, chỉ động vào chỗ lệch: gỡ cả dòng ra gắn lại thì mất con trỏ đang gõ, và mất luôn #slip nằm trong. */
function put(parent, nodes) {
  nodes.forEach((n, i) => { if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] || null); });
}

function drawDays(list, slip) {
  const box = $('slip-days');
  const rows = () => [...box.querySelectorAll('.day-row,.day-head')];
  const was = new Map($('inbox').hidden || calm.matches ? [] : rows().map((r) => [r, r.getBoundingClientRect()]));
  const sum = (l) => l.reduce((n, s) => n + (busySlip(s) || s.entry.category === 'income' ? 0 : s.entry.amount || 0), 0);
  $('slips-sum').textContent = list.length + ' tờ, ' + money(sum(list));
  if (!slip) homeSlip();
  const live = [];
  const days = [...new Set(list.map(slipDate))].sort().reverse();
  for (const day of daySections.keys()) if (!days.includes(day)) daySections.delete(day);
  for (const day of days) {
    let sec = daySections.get(day);
    if (!sec) { sec = el('section', 'day', el('header', 'day-head')); daySections.set(day, sec); }
    const mine = list.filter((s) => slipDate(s) === day);
    const sure = mine.filter(sureSlip);
    const [, m, d] = day.split('-').map(Number);
    fillNode(sec.firstChild, [dayName(day), sum(mine), sure.map((s) => s.id)].join(), () => [
      el('h2', '', dayName(day) + ', ' + d + '/' + m, el('small', '', money(sum(mine)))),
      ...(sure.length > 1 ? [action('Xác nhận ' + sure.length + ' tờ', () => { readLines(); leave(sure.filter((s) => sureSlip(s) && !s.leaving), 'slip-save'); })] : [])]);
    const want = mine.map((s) => drawRow(s, s === slip));
    put(sec, [sec.firstChild, ...want]);
    live.push(...want);
  }
  const secs = days.map((day) => daySections.get(day));
  put(box, secs);
  for (const node of [...box.children, ...box.querySelectorAll('.day-row')]) if (!secs.includes(node) && !live.includes(node)) node.remove();
  if (!was.size) return;
  // Dòng còn lại trượt tới chỗ mới thay vì nhảy.
  for (const r of rows()) {
    const old = was.get(r);
    if (!old) { appear(r); continue; }
    const now = r.getBoundingClientRect();
    if (Math.abs(old.top - now.top) > 1 || Math.abs(old.left - now.left) > 1) motion(r, [{ translate: old.left - now.left + 'px ' + (old.top - now.top) + 'px' }, {}], 260, { easing: 'cubic-bezier(.2,.8,.3,1)' });
  }
}

for (const b of $('slips-view').children) b.addEventListener('click', () => {
  if ((b.value === 'ngay') === byDay) return;
  readLines();
  dropSheet();
  byDay = !byDay;
  try { if (byDay) localStorage.setItem(VIEW, 'ngay'); else localStorage.removeItem(VIEW); } catch { /* như trên */ }
  if (byDay) at = null;
  picking = null;
  moreCats = false;
  drawSlips();
  $('inbox').scrollTop = 0;
  motion(byDay ? $('slip-days') : $('slip'), [{ opacity: 0, translate: (byDay ? 24 : -24) + 'px 0' }, {}], 260, { easing: 'ease-out' });
});

/** Lưu chỗ vừa sửa lên máy chủ, để để lại mai xem tiếp vẫn còn. Chưa ghi khoản. */
function editSlip(slip, patch) {
  slip.unsent = { ...slip.unsent, ...patch };
  slip.bad = false;
  if ('description' in patch) slip.blank = false;
  const { amount: _amount, ...rest } = patch;
  Object.assign(slip.entry, rest);
  if ('category' in patch && !('deferred' in $('category-' + patch.category).dataset)) slip.entry.source = null;
  slip.entry.unsure = slip.entry.unsure.filter((k) => !(k in patch));
  slip.saving ||= pushEdits(slip).finally(() => { slip.saving = null; drawSlips(); });
  drawSlips();
}
async function pushEdits(slip) {
  while (slip.unsent) {
    const patch = slip.unsent;
    slip.unsent = null;
    try {
      const r = await api('slip-edit', { id: slip.id, ...patch });
      if (r.choices) {
        slip.choices = r.choices;
        // Số tiền còn phải hỏi, các ô khác gửi cùng lượt thì gửi lại riêng.
        const { amount: _amount, ...rest } = patch;
        if (Object.keys(rest).length) slip.unsent = { ...rest, ...slip.unsent };
      } else {
        if ('amount' in patch) slip.choices = null;
        slip.state = 'ready';
        const { twin, ...entry } = r;
        slip.saved = entry;
        slip.twin = seenTwin(twin);
        if (!slip.unsent) slip.entry = entry;
      }
    } catch (err) {
      if (err.status === 422) {
        // Máy chủ không nhận chỗ vừa sửa: về bản đang lưu.
        toast(err.message);
        slip.bad = true;
        slip.entry = { ...slip.saved };
        continue;
      }
      if (err.status !== 404) slip.unsent = { ...patch, ...slip.unsent };
      if ($('login').hidden) toast(err.offline ? 'Mất mạng, chỗ vừa sửa chưa được lưu.' : err.message);
      return;
    }
  }
}
/** Chữ đang gõ dở trong hai ô. */
function readLines() {
  const slip = slipNow();
  if (!slip || $('slip-fields').hidden) return;
  const patch = {};
  for (const [id, key] of [['slip-amount', 'amount'], ['slip-description', 'description']]) {
    const now = $(id).value.trim();
    if (now && now !== $(id).dataset.was) patch[key] = now;
    $(id).dataset.was = now;
  }
  if (Object.keys(patch).length) editSlip(slip, patch);
}
for (const id of ['slip-amount', 'slip-description']) {
  $(id).addEventListener('change', readLines);
  // Rời ô mà để trống thì hiện lại chữ cũ.
  $(id).addEventListener('blur', () => setTimeout(drawSlips));
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(id).blur(); });
}

// Bấm × là chủ ý bỏ mô tả cũ: ô để trống và tờ chưa ghi được tới khi gõ mô tả mới, không tự hiện lại chữ cũ.
$('slip-clear').addEventListener('mousedown', (e) => e.preventDefault());
$('slip-clear').addEventListener('click', () => {
  slipNow().blank = true;
  $('slip-description').value = $('slip-description').dataset.was = '';
  $('slip-description').focus();
  drawSlips();
});

/** Cho các tờ rời màn hình ngay, nhưng vài giây sau mới báo máy chủ, để lỡ tay thì còn hoàn tác được. */
function leave(list, path) {
  if (!list.length) return;
  const save = path === 'slip-save';
  const seen = slipNow();
  dropSheet();
  if (byDay) flyRows(list, save);
  for (const slip of list) {
    if (slip === slipNow()) {
      const next = nextSlip(slip);
      at = !byDay && next !== slip ? next.id : null;
      moreCats = false;
    }
    slip.leaving = path;
    // Lời nhắc người dùng thấy lúc bấm. Trong vài giây chờ mà có khoản giống khác thì máy chủ trả tờ về để nhắc.
    slip.told = slip.twin ? slip.twin.id : null;
    slip.leaveTimer = setTimeout(() => commit(slip), UNDO_MS);
  }
  if (!byDay) {
    motion($('slip'), [{ opacity: 0, translate: (save ? -24 : 0) + 'px ' + (save ? 0 : 14) + 'px' }, {}], 220, { easing: 'ease-out' });
    $('inbox').scrollTop = 0;
    scrollTo(0, 0);
  }
  drawSlips();
  const name = list.length > 1 ? list.length + ' tờ' : (list[0].entry && list[0].entry.description) || 'một tờ';
  toast((save ? 'Đã xác nhận ' : 'Đã xoá ') + name + '.', action('Hoàn tác', () => {
    const back = list.filter((s) => s.leaving && !s.committing);
    if (!back.length) return;
    for (const s of back) { clearTimeout(s.leaveTimer); s.leaving = null; }
    if (!byDay) at = back[0].id; else if (back.includes(seen)) at = seen.id;
    $('toast').hidden = true;
    drawSlips();
  }));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, UNDO_MS - 200);
}
/** Dòng vừa xác nhận trượt sang phải, dòng bị xoá trượt sang trái, rồi các dòng dưới dồn lên. */
function flyRows(list, save) {
  if (calm.matches) return;
  for (const { row } of list) {
    if (!row || !row.isConnected) continue;
    const ghost = row.querySelector('.day-line').cloneNode(true);
    const pic = row.querySelector('.day-line canvas');
    if (pic) ghost.querySelector('canvas').replaceWith(copyOf(pic));
    const at = row.getBoundingClientRect();
    const box = $('inbox').getBoundingClientRect();
    ghost.classList.add('day-gone');
    ghost.inert = true;
    Object.assign(ghost.style, { top: at.top - box.top + $('inbox').scrollTop + 'px', left: at.left - box.left + 'px', width: at.width + 'px' });
    $('inbox').append(ghost);
    ghost.animate([{}, { opacity: 0, translate: (save ? 90 : -90) + 'px 0' }], { duration: 240, easing: 'ease-in', fill: 'forwards' }).onfinish = () => ghost.remove();
  }
}
const commit = (slip) => (slip.committing ? slip.commitRun : (slip.commitRun = commitNow(slip)));
async function commitNow(slip) {
  const path = slip.leaving;
  if (!path || slip.committing) return;
  clearTimeout(slip.leaveTimer);
  slip.committing = true;
  try {
    if (!slip.local) await api(path, { id: slip.id, ...(path === 'slip-save' ? { twin: slip.told } : {}) });
    goneSlips.add(slip.id);
    slips = slips.filter((s) => s !== slip);
    if (path === 'slip-save') {
      // Tờ còn lại có thể giống khoản vừa ghi.
      if (!slips.some((s) => s.leaving)) loadSlips(true);
      flush();
      if (wide.matches && !$('month').hidden) loadMonth();
    }
  } catch (err) {
    if (err.status === 404) { goneSlips.add(slip.id); slips = slips.filter((s) => s !== slip); return; }
    slip.committing = false;
    slip.leaving = null;
    // Vừa có khoản giống tờ này được ghi: đưa tờ về, kèm lời nhắc, bấm xác nhận lần nữa thì ghi.
    if (err.twin) {
      slip.twin = seenTwin(err.twin);
      if (!byDay) at = slip.id;
      if ($('login').hidden) toast(twinText(slip) + '. Vẫn muốn ghi thì xác nhận lần nữa.');
    } else if ($('login').hidden) toast(((slip.entry && slip.entry.description) || 'Tờ này') + ' vẫn còn chờ. ' + err.message);
  }
  drawSlips();
}
const commitAll = () => { for (const s of slips) if (s.leaving) commit(s); };
addEventListener('pagehide', commitAll);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { readLines(); commitAll(); leavePage(); }
  else if (!comeBack() && inside()) { polls = 0; loadSlips(true); }
});

let confirming = false;
async function confirmSlip(slip = slipNow()) {
  if (!slip || confirming || dragging || busySlip(slip)) return;
  readLines();
  confirming = true;
  if (slip.unsent && !slip.saving) editSlip(slip, {});
  await slip.saving;
  confirming = false;
  const bad = slip.bad;
  slip.bad = false;
  if (slip.leaving || (!byDay && slip !== slipNow()) || slip.unsent || bad) return;
  // Bấm dấu tích ở dòng mà còn thiếu thì mở dòng đó ra.
  if (slip !== slipNow() && (slip.choices || !slip.entry.amount || !descOf(slip))) openRow(slip);
  if (slip.choices) return;
  if (!slip.entry.amount || !descOf(slip)) {
    const missing = slip.entry.amount ? 'slip-description' : 'slip-amount';
    toast(slip.entry.amount ? 'Tờ này chưa có mô tả.' : 'Tờ này chưa có số tiền.');
    $(missing).focus();
    return;
  }
  leave([slip], 'slip-save');
}
$('slip-ok').addEventListener('click', () => confirmSlip());
$('slip-later').addEventListener('click', () => { if (!dragging) turnTo(nextSlip(slipNow()), 1); });
$('slip-drop').addEventListener('click', () => { if (slipNow() && !dragging) leave([slipNow()], 'slip-drop'); });
$('slip-again').addEventListener('click', async () => {
  const slip = slipNow();
  Object.assign(slip, { state: 'reading', error: null });
  drawSlips();
  try { await api('slip-read', { id: slip.id }); } catch (err) { if ($('login').hidden) toast(err.message); }
  polls = 0;
  loadSlips(true);
});
$('slip-day').addEventListener('click', (e) => {
  const slip = slipNow();
  openCal(!e.detail, { date: slip.entry.date, at: $('slip-day'), done: (date) => editSlip(slip, { date }) });
});
$('slip-pic').addEventListener('click', () => {
  const slip = slipNow();
  const from = slip && (slip.big || slip.small);
  if (!from) return;
  const c = $('photo-big').firstElementChild;
  c.width = from.width;
  c.height = from.height;
  c.getContext('2d').drawImage(from, 0, 0);
  $('photo-big').showPopover();
});
$('photo-big').addEventListener('click', () => $('photo-big').hidePopover());

// Kéo ngón tay sang trái là tờ kế, sang phải là tờ trước. Xác nhận thì phải bấm nút.
let touch0 = null;
let dragging = false;
let swiped = false;
$('slip').addEventListener('pointerdown', (e) => {
  if (dragging) return;
  swiped = false;
  touch0 = !byDay && e.isPrimary && e.pointerType !== 'mouse' && !e.target.closest('input') ? { x: e.clientX, id: e.pointerId, lastX: e.clientX, lastT: e.timeStamp, speed: 0 } : null;
});
$('slip').addEventListener('pointermove', (e) => {
  if (!touch0 || e.pointerId !== touch0.id) return;
  const dx = e.clientX - touch0.x;
  if (!dragging) {
    if (Math.abs(dx) < 10 || !slipNow()) return;
    $('slip').setPointerCapture(e.pointerId);
    dragging = swiped = true;
    touch0.from = slipNow();
    dropSheet();
  }
  if (e.timeStamp > touch0.lastT) touch0.speed = (e.clientX - touch0.lastX) / (e.timeStamp - touch0.lastT);
  touch0.lastX = e.clientX;
  touch0.lastT = e.timeStamp;
  // Chỉ có một tờ thì kéo nặng tay rồi bật về.
  if (waitingSlips().length < 2) { $('slip').style.translate = dx / 4 + 'px'; return; }
  const side = dx < 0 ? 1 : -1;
  if (!sheet || sheetSide !== side) {
    const to = nextSlip(touch0.from, side);
    if (sheet) showSlip(to); else turnOver(to);
    sheetSide = side;
  }
  hangSheets(dx, side);
});
for (const type of ['pointerup', 'pointercancel']) {
  $('slip').addEventListener(type, (e) => {
    if (!touch0 || e.pointerId !== touch0.id) return;
    const { x, speed, from } = touch0;
    const dx = e.clientX - x;
    touch0 = null;
    if (!dragging) return;
    dragging = false;
    if (!sheet) {
      const now = $('slip').style.translate;
      $('slip').style.translate = '';
      motion($('slip'), [{ translate: now }, {}], 260);
      return;
    }
    const go = type === 'pointerup' && (Math.abs(dx) > 80 || (Math.abs(dx) > 20 && speed * dx > 0 && Math.abs(speed) > .35));
    if (!go && !from.leaving) {
      // Kéo chưa đủ: đổi vai, tờ cũ lại thành tờ thật rồi trượt về.
      const shift = parseFloat(sheet.style.translate);
      turnOver(from);
      sheet.style.translate = shift + sheetSide * ($('slip').offsetWidth + GAP) + 'px';
      $('slip').style.translate = shift + 'px';
    }
    landSheets(260);
  });
}
// Vuốt bắt đầu ngay trên một nút thì không tính là bấm nút đó.
$('slip').addEventListener('click', (e) => { if (swiped && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);

for (const b of document.querySelectorAll('.slips-add')) b.addEventListener('click', () => $('slips-file').click());
$('slips-file').addEventListener('change', () => { takePhotos([...$('slips-file').files]); $('slips-file').value = ''; });
const imagesIn = (data) => [...data.files].filter((f) => f.type.startsWith('image/'));
addEventListener('paste', (e) => {
  const files = $('login').hidden ? imagesIn(e.clipboardData) : [];
  if (files.length) { e.preventDefault(); takePhotos(files); }
});
// Thả trượt ra ngoài mà không chặn thì trình duyệt mở luôn file đó, mất trang đang nhập.
addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!$('login').hidden) return;
  const files = imagesIn(e.dataTransfer);
  if (files.length) takePhotos(files); else toast('Chỉ đọc được ảnh.');
});

const sw = navigator.serviceWorker;
if (sw) {
  // "image": sw.js bản cũ còn chạy ở lần chia sẻ đầu tiên sau khi trang đổi bản.
  sw.addEventListener('message', (e) => { const files = e.data.images || (e.data.image ? [e.data.image] : []); if (files.length) takePhotos(files); });
  sw.startMessages();
  if (sw.controller) sw.controller.postMessage('lay-anh');
  const url = '/web/sw.js';
  const script = window.trustedTypes ? trustedTypes.createPolicy('sw', { createScriptURL: () => url }).createScriptURL('') : url;
  sw.register(script, { scope: '/web' }).catch(console.error);
}

async function loadTopCats() {
  if (!may('ghi') && !may('anh')) return;
  try { topCats = await api('top-categories'); drawSlips(); } catch (err) { if (!err.offline) console.error(err); }
}

async function loadFrequent() {
  if (!may('ghi')) return;
  let list;
  const version = orderVersion;
  try { list = await api('frequent'); } catch (err) { if (!err.offline) console.error(err); return; }
  if (!may('ghi')) return;
  // Đang kéo, hoặc vừa kéo xong mà câu trả lời còn theo thứ tự cũ: bỏ, dropHeld sẽ tải lại.
  if (held || version !== orderVersion) return;
  const first = $('frequent').hidden;
  const rows = list.map((f) => {
    const label = nameOf('category-' + f.category);
    const source = f.source ? ' · ' + nameOf('source-' + f.source) : '';
    const b = el('button', '', categoryBadge(label),
      el('span', '', el('b', '', f.description), el('small', '', money(f.amount) + source)));
    b.title = label + ', giữ để đổi vị trí hoặc xoá';
    b.type = 'button';
    b.dataset.id = f.id;
    b.addEventListener('click', () => fill(f));
    return b;
  });
  const moving = () => (first ? [$('frequent'), ...(chatMode ? $('talk').children : [$('groups'), $('sources'), $('days')])] : [...$('frequent-list').children]);
  flow(moving, () => keepLast(() => { $('frequent').hidden = false; $('frequent-list').replaceChildren(...rows); }),
    { key: (n) => n.dataset.id || n, fresh: (n) => arrive(n, '0 0', .8) });
}

/** Nút "+": đưa khoản đang nhập vào hàng ghi nhanh. Chỉ thêm nút, chưa ghi khoản. */
$('quick-add').addEventListener('click', async () => {
  const entry = chatMode ? { text: $('say').value.trim() } : typed();
  if (chatMode ? !entry.text : !entry.amount || !entry.description) {
    toast(chatMode ? 'Gõ một tin như /food ăn trưa 40k rồi bấm + để thêm vào hàng này.' : 'Nhập số tiền, mô tả và chọn nhóm, rồi bấm + để thêm vào hàng này.');
    return;
  }
  $('quick-add').disabled = true;
  try {
    // Nút không gắn với ngày nào: gửi hôm nay chỉ để qua được bước kiểm khoản.
    const r = await api('quick', { ...entry, date: vnDate(0), id: crypto.randomUUID() });
    if (r.choices) toast('Số tiền là ' + r.choices.map(money).join(' hay ') + '? Gõ ' + r.choices.map(brief).join(' hoặc ') + ' rồi bấm + lại.');
    else {
      orderVersion++;
      await loadFrequent();
      const b = [...quick.children].find((n) => n.dataset.id === r.id);
      if (b) {
        b.scrollIntoView({ inline: 'end', block: 'nearest' });
        motion(b, [{ scale: .6, opacity: 0 }, {}], 320);
      }
      toast(r.status === 'exists' ? 'Khoản này có sẵn trong hàng rồi.' : 'Đã thêm nút, chưa ghi khoản này.');
    }
  } catch (err) {
    if ($('login').hidden) toast(err.offline ? 'Mất mạng, chưa thêm được.' : err.message);
  }
  $('quick-add').disabled = false;
});

// ── Ấn giữ để đổi vị trí hoặc xoá ──────────────────────────
// Bản sao của nút đi theo ngón tay; nút thật nằm mờ tại chỗ sẽ thả, các nút khác dạt ra. Nút thật không bao
// giờ bị gỡ khỏi trang giữa chừng (chỉ dời các nút quanh nó), vì gỡ ra là trình duyệt ngắt luôn cú chạm.
const HOLD_MS = 400;
const SLOP = 8;
/** Ngón tay rời hàng nút quá chừng này (đang đi tới thùng rác) thì thôi đổi chỗ. */
const NEAR = 60;
const quick = $('frequent-list');
const trash = $('trash');
trash.prepend(bin());
let press = null;
let held = null;
let swallowClick = false;
let orderVersion = 0;

const orderNow = () => [...quick.children].map((b) => b.dataset.id);

function lift() {
  const { b, x, y } = press;
  press = null;
  if (!b.isConnected) return;
  const at = b.getBoundingClientRect();
  const ghost = b.cloneNode(true);
  ghost.className = 'ghost';
  ghost.setAttribute('aria-hidden', 'true');
  for (const side of ['left', 'top', 'width']) ghost.style[side] = at[side] + 'px';
  document.body.append(ghost);
  held = { b, ghost, x, y, fromX: x, fromY: y, hot: false, before: orderNow().join() };
  // Thả tay ra trình duyệt vẫn bắn "click": không được để nó thành một cú bấm.
  swallowClick = true;
  b.classList.add('held');
  trash.className = '';
  trash.lastElementChild.textContent = 'Kéo vào đây để xoá';
  trash.hidden = false;
  motion(trash, [{ opacity: 0, translate: '0 24px' }, {}], 220);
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
    if (dx || dy) motion(n, [{ translate: dx + 'px ' + dy + 'px' }, {}], 220);
  });
}

const nearRow = (box) => held.y > box.top - NEAR && held.y < box.bottom + NEAR;

function follow() {
  const { ghost, x, y } = held;
  ghost.style.translate = (x - held.fromX) + 'px ' + (y - held.fromY) + 'px';
  const box = quick.getBoundingClientRect();
  if (nearRow(box)) makeRoom(x - box.left + quick.scrollLeft, y - box.top);
  const goal = trash.getBoundingClientRect();
  const hot = y > goal.top - 16 && x > goal.left - 16 && x < goal.right + 16;
  if (hot === held.hot) return;
  held.hot = hot;
  trash.className = ghost.className = hot ? 'hot' : '';
  ghost.classList.add('ghost');
  trash.lastElementChild.textContent = hot ? 'Thả ra để xoá' : 'Kéo vào đây để xoá';
  if (hot && navigator.vibrate) navigator.vibrate(10);
}

/** Giữ ở mép trái hoặc phải thì hàng nút tự cuộn. */
function edgeScroll() {
  if (!held) return;
  const box = quick.getBoundingClientRect();
  const push = !nearRow(box) ? 0 : held.x > box.right - 44 ? 7 : held.x < box.left + 44 ? -7 : 0;
  const was = quick.scrollLeft;
  if (push) quick.scrollLeft += push;
  if (quick.scrollLeft !== was) follow();
  requestAnimationFrame(edgeScroll);
}

/** Bản sao bay về chỗ của nút, hoặc chui vào thùng rác, rồi biến mất. */
function land(ghost, goal, end) {
  const from = ghost.getBoundingClientRect();
  const [x, y] = ghost.style.translate ? ghost.style.translate.split(' ').map(parseFloat) : [0, 0];
  const dx = goal.left + goal.width / 2 - from.left - from.width / 2;
  const dy = goal.top + goal.height / 2 - from.top - from.height / 2;
  if (calm.matches) { ghost.remove(); return; }
  ghost.animate([{}, { translate: (x + dx) + 'px ' + ((y || 0) + dy) + 'px', ...end }], { duration: 200, easing: 'ease-in-out', fill: 'forwards' })
    .finished.finally(() => ghost.remove());
}

async function removeQuick(b) {
  const id = b.dataset.id;
  const name = b.querySelector('b').textContent;
  orderVersion++;
  b.remove();
  try {
    await api('quick-hide', { id });
    const back = action('Lấy lại', async () => {
      $('toast').hidden = true;
      orderVersion++;
      try { await api('quick-hide', { id, undo: true }); } catch (err) {
        if ($('login').hidden) toast(err.offline ? 'Mất mạng, chưa lấy lại được.' : err.message);
      }
      if ($('login').hidden) loadFrequent();
    });
    toast('Đã xoá nút ' + name + '.', back);
  } catch (err) {
    if ($('login').hidden) toast(err.offline ? 'Mất mạng, chưa xoá được.' : 'Chưa xoá được.');
  }
  if ($('login').hidden) loadFrequent();
}

async function dropHeld(kept) {
  clearTimeout(press && press.timer);
  press = null;
  if (!held) return;
  const { b, ghost, before, hot } = held;
  held = null;
  b.classList.remove('held');
  const gone = hot && kept && b.isConnected;
  land(ghost, (gone ? trash.firstElementChild : b).getBoundingClientRect(), gone ? { scale: .2, opacity: 0 } : { scale: 1 });
  setTimeout(() => { if (!held) trash.hidden = true; }, gone ? 260 : 0);
  if (gone) { removeQuick(b); return; }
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
// Trình duyệt tự ngắt cú chạm (pointercancel) thì không xoá gì.
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => { if (e.isPrimary) dropHeld(type === 'pointerup'); });
// Không kéo được bằng bàn phím thì dùng phím Delete.
quick.addEventListener('keydown', (e) => { if (e.key === 'Delete' && !held) removeQuick(e.target.closest('button')); });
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

// ── Thẻ và ví ──────────────────────────────────────────────
const dot = (d) => el('span', 'badge ' + d.source, el('i', 'dot'));
const sumText = (n) => (n === null ? 'chưa đọc được' : money(n));
const leftText = (s) => (s.days === 0 ? 'hôm nay' : 'còn ' + s.days + ' ngày');
function dueRow(d, notes, tail, onClick) {
  const b = el('button', 'due-row', dot(d), el('span', 'grow', el('b', '', d.label), ...notes), ...tail, el('i', 'turn'));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function drawDues(dues) {
  const set = dues.filter((d) => d.rule);
  $('due').replaceChildren(...set.map((d) => {
    // Số to là toàn bộ nợ chưa trả. Kỳ đã chốt mà trả xong thì nói hạn của kỳ đang chạy, không để số 0 gây hiểu nhầm.
    const [first, running] = d.statements;
    const unread = first.amount === null;
    const s = first.closed && first.amount === 0 && running ? running : first;
    const notes = [el('small', s.closed && s.amount && s.days <= 3 ? 'soon' : '',
      !s.closed ? 'Chưa chốt, hạn ' + s.due
        : (s.amount ? 'Cần trả ' + money(s.amount) + ', hạn ' : 'Hạn ') + s.due + ', ' + leftText(s))];
    if (d.older) notes.push(el('small', 'soon', 'Kỳ trước còn ' + money(d.older)));
    const total = unread ? null : d.statements.reduce((sum, one) => sum + one.amount, d.older + d.later);
    return el('li', '', dueRow(d, notes, [el('b', 'sum', sumText(total))], () => openDue(d)));
  }), el('li', 'note', el('small', '', set.length ? 'Cộng từ khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.'
    : 'Chưa đặt ngày sao kê nào. Bạn đặt ở trang Cài đặt.')));
}
/** Từng kỳ của một thẻ hay ví. Vạch đen là hôm nay, phần cam là từ ngày chốt tới hạn trả. */
function openDue(d) {
  const sheet = $('due-sheet');
  const name = el('b', 'grow', d.label);
  name.id = 'due-name';
  const close = action('Xong', () => sheet.hidePopover());
  const periods = d.statements.map((s) => {
    const done = el('i');
    const now = el('em');
    done.style.width = s.cutAt + '%';
    now.style.left = s.nowAt + '%';
    return el('div', 'period', pair('div', s.closed ? 'Đã chốt, cần trả' : 'Đang chạy, chưa chốt', sumText(s.amount)),
      el('div', 'track', done, now), el('div', '', el('small', '', s.first), el('small', '', 'chốt ' + s.last), el('small', '', 'hạn ' + s.due)));
  });
  const notes = [];
  if (d.older) notes.push('Các kỳ trước còn ' + money(d.older) + '. Trả rồi thì gửi /han cho bot và bấm Đã trả hết.');
  const later = d.later ? [el('div', 'later', unpostedTag(), el('small', '', 'tính sang kỳ sau'), el('b', 'sum', money(d.later)))] : [];
  if (d.undated) notes.push('Chưa tính ' + money(d.undated) + ' của các khoản thiếu ngày.');
  const go = action('Sửa ngày sao kê', () => { sheet.hidePopover(); dueOpen = d.source; location.hash = '#cai-dat'; });
  go.className = 'due-go';
  sheet.replaceChildren(el('div', 'past-head', dot(d), name, close), ...periods, ...later, ...notes.map((t) => el('small', '', t)), go);
  sheet.showPopover();
  motion(sheet, [{ opacity: 0, translate: wide.matches ? '0 10px' : '0 40px' }, {}], 220, { easing: 'ease-out' });
}
function clearDues() {
  if ($('due-sheet').matches(':popover-open')) $('due-sheet').hidePopover();
  for (const id of ['due', 'due-set', 'due-sheet']) $(id).replaceChildren();
}

/** Cài đặt: nguồn đang mở chỗ sửa. */
let dueOpen = null;
let dueAsk = 0;
/** Các lần lưu đi lần lượt, để lần bấm sau cùng luôn là lần được giữ. */
let dueSaves = Promise.resolve();
const ruleText = (r) => (r ? 'Sao kê ngày ' + r.cutoffDay + ', ' + (r.freeDays ? 'miễn lãi ' + r.freeDays + ' ngày' : 'hạn ngày ' + r.dueDay) : 'Chưa đặt');
const inSettings = () => inside() && !locked && !$('settings').hidden;
async function loadDueSet() {
  const mine = ++dueAsk;
  try {
    const dues = await api('due');
    // Đang gõ dở hay vừa rời trang thì để yên.
    if (mine === dueAsk && inSettings() && !$('due-set').contains(document.activeElement)) drawDueSet(dues);
  } catch (err) { if (inSettings()) toast(err.message); }
}
function drawDueSet(dues) {
  $('due-set').replaceChildren(...dues.map((d, i) => {
    const open = dueOpen === d.source;
    const note = el('small', '', ruleText(d.rule));
    const b = dueRow(d, [note], [], () => {
      dueOpen = open ? null : d.source;
      drawDueSet(dues);
      $('due-set').children[i].firstElementChild.focus({ preventScroll: true });
    });
    b.setAttribute('aria-expanded', open);
    return el('li', '', b, ...(open ? [dueEditor(d, (saved) => { dueAsk++; Object.assign(d, saved); note.textContent = ruleText(d.rule); })] : []));
  }));
}
function dayRow(label, value, onDay) {
  const input = el('input');
  input.inputMode = 'numeric';
  input.maxLength = 2;
  input.placeholder = '?';
  input.autocomplete = 'off';
  input.value = value || '';
  input.addEventListener('focus', () => input.select());
  // Đang gõ "20" thì đừng lưu số 2: đợi ngừng tay một chút.
  let timer;
  const read = () => { clearTimeout(timer); onDay(/^\d+$/.test(input.value.trim()) ? Number(input.value) : null); };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(read, 700); });
  input.addEventListener('change', read);
  return el('label', 'lock-row', el('span', '', label), input);
}
/** Đổi là lưu luôn, rồi hiện kỳ và hạn máy chủ tính ra để người dùng so với sao kê thật. */
function dueEditor(d, onSaved) {
  const now = d.rule ? { ...d.rule } : { cutoffDay: null, freeDays: 45 };
  let sent = JSON.stringify(d.rule);
  const say = el('p', 'due-say');
  say.setAttribute('role', 'status');
  const show = () => {
    const s = d.statements[0];
    if (!s) { say.textContent = 'Nhập ngày sao kê để bắt đầu.'; return; }
    say.replaceChildren('Kỳ ' + s.first + ' đến ' + s.last + ', hạn ', el('b', '', s.due), ...(s.amount === null ? [] : [': ', el('b', '', money(s.amount))]));
  };
  const day = (n) => n >= 1 && n <= 31;
  const save = () => {
    if (!day(now.cutoffDay) || !(now.freeDays || day(now.dueDay))) {
      say.textContent = (day(now.cutoffDay) ? 'Nhập ngày đến hạn' : 'Nhập ngày sao kê') + ' từ 1 đến 31.';
      return;
    }
    const want = JSON.stringify(now);
    if (want === sent) { show(); return; }
    sent = want;
    say.textContent = 'Đang lưu…';
    dueSaves = dueSaves.then(async () => {
      try {
        const saved = await api('due-set', { source: d.source, ...JSON.parse(want) });
        onSaved(saved);
        if (sent === want) show();
      } catch (err) {
        if (sent !== want) return;
        sent = '';
        if (inSettings()) say.textContent = 'Chưa lưu được. ' + err.message;
      }
    });
  };
  const due = dayRow('Ngày đến hạn', now.dueDay, (n) => { if (!now.freeDays) { now.dueDay = n; save(); } });
  due.hidden = !!now.freeDays;
  const kinds = [['45 ngày', 45], ['55 ngày', 55], ['Ngày cố định', undefined]];
  const buttons = kinds.map(([text, freeDays]) => {
    const b = action(text, () => {
      if (now.freeDays === freeDays) return;
      now.freeDays = freeDays;
      const input = due.querySelector('input');
      now.dueDay = freeDays ? undefined : Number(input.value) || null;
      due.hidden = !!freeDays;
      mark();
      save();
      if (!freeDays) input.focus();
    });
    b.className = '';
    return b;
  });
  const mark = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', now.freeDays === kinds[i][1]));
  const kind = el('div', 'segment', ...buttons);
  kind.setAttribute('role', 'group');
  kind.setAttribute('aria-label', 'Hạn trả');
  mark();
  show();
  return el('div', 'due-edit', dayRow('Ngày sao kê', now.cutoffDay, (n) => { now.cutoffDay = n; save(); }), el('p', '', 'Hạn trả'), kind, due, say);
}

// ── Con mắt ẩn hiện số ─────────────────────────────────────
// Mỗi con mắt giữ các số trong "nodes". Máy chỉ nhớ đang ẩn hay hiện, không nhớ số tiền.
const MASK = '••••••';
function makeEye(key, name, button, nodes) {
  let off = false;
  try { off = localStorage.getItem(key) === '1'; } catch { /* trình duyệt chặn: mỗi lần mở lại hiện như thường */ }
  const eye = {
    get off() { return off; },
    draw() {
      button.setAttribute('aria-pressed', off);
      button.setAttribute('aria-label', 'Ẩn số ' + name);
      button.title = (off ? 'Hiện' : 'Ẩn') + ' số ' + name;
      // Chưa tải xong thì chưa có số, giữ nguyên chữ đang hiện.
      for (const n of nodes()) if (n.dataset.value) n.textContent = off ? MASK : money(n.dataset.value);
    },
  };
  const set = (want) => {
    off = want;
    try { if (off) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* như trên */ }
    eye.draw();
  };
  eye.show = () => set(false);
  // Ẩn thì ẩn ngay. Hiện lại thì phải quét vân tay, mỗi con mắt một lần quét.
  button.addEventListener('click', async () => {
    if (!off) { set(true); return; }
    if (scanning) return;
    try {
      if (!canScan) throw new Error('Trình duyệt này không quét được vân tay. Muốn hiện số thì đăng xuất rồi vào lại bằng mã /web.');
      if (!rule.any) throw new Error('Chưa cài vân tay. Bạn cài ở trang Cài đặt rồi bấm lại.');
      await api('finger', await scan());
      // Trang bị khoá hay đăng xuất trong lúc quét thì thôi.
      if (inside() && may('thang')) set(false);
    } catch (err) { if (inside() && may('thang')) toast(scanError(err)); }
  });
  eye.draw();
  return eye;
}
const spentEye = makeEye('an-chi', 'đã chi', $('eye-chi'), () => [$('total')]);
const savedEye = makeEye('an-thu', 'tiền vào và để dành', $('eye-thu'), () => $('others').querySelectorAll('b'));

/** Số tổng chạy từ số cũ tới số mới. */
let counting = 0;
function countTo(node, to) {
  const from = Number(node.dataset.value);
  const mine = ++counting;
  node.dataset.value = to;
  spentEye.draw();
  if (!from) { appear(node); return; }
  if (from === to || calm.matches || spentEye.off) return;
  const start = performance.now();
  (function step(now) {
    // Khoá hay đăng xuất giữa chừng thì số không được viết lại.
    if (mine !== counting || spentEye.off || !inside() || !may('thang')) return;
    const t = Math.min(1, Math.max(0, now - start) / 500);
    node.textContent = money(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  })(start);
}

let loading = false;
let again = false;
// Đăng xuất trong lúc đang tải thì số liệu về muộn không được hiện lên trang đăng nhập.
const mustBeIn = () => { if (!inside() || !may('thang')) throw new Error('Đã đăng xuất.'); };
async function loadMonth() {
  // Vừa ghi thêm khoản trong lúc đang tải: tải xong thì tải lại, không thì tổng thiếu khoản đó.
  if (loading) { again = true; return; }
  loading = true;
  again = false;
  $('reload').disabled = true;
  // Chỉ đọc D1 nên hiện ngay, không phải chờ OneDrive.
  loadEntries();
  try {
    // Lần lượt, không song song: hai lượt cùng làm mới quyền OneDrive thì một lượt hỏng.
    const m = await api('month');
    mustBeIn();
    $('month-title').textContent = 'Đã chi ' + m.title.toLowerCase();
    countTo($('total'), m.total);
    $('compare').textContent = compareText(m);
    const max = Math.max(...m.spend.map((s) => s[1]));
    const bars = new Map([...$('spend').children].map((li) => [li.dataset.id, parseFloat((li.querySelector('.track i') || li).style.width) || 0]));
    const spend = m.spend.map(([label, n]) => {
      const bar = el('i');
      bar.style.width = (100 * n / max) + '%';
      const li = el('li', '', categoryBadge(label),
        el('div', 'grow', pair('div', label, money(n)), el('div', 'track', bar)));
      li.title = Math.round(100 * n / m.total) + '% tổng chi';
      li.dataset.id = label;
      // Thanh dài ra từ độ dài cũ; lần đầu thì từ số không.
      const before = (bars.get(label) || 0) / (100 * n / max);
      if (Math.abs(before - 1) > .005) motion(bar, [{ transform: 'scaleX(' + before + ')' }, {}], 520, { easing: GLIDE });
      return li;
    });
    flow(() => [...$('spend').children], () => $('spend').replaceChildren(...spend), { key: (n) => n.dataset.id });
    if (!m.spend.length) $('spend').append(el('li', '', 'Tháng này chưa có khoản chi nào.'));
    const first = !$('others').children.length;
    $('others').replaceChildren(...[['Thu nhập', m.income], ...m.others].map(([l, n]) => {
      const row = pair('div', l, '');
      row.querySelector('b').dataset.value = n;
      return el('div', '', categoryBadge(l), row);
    }));
    savedEye.draw();
    if (first) for (const n of [...$('others').children, $('compare')]) arrive(n);

    const dues = await api('due');
    mustBeIn();
    const firstDue = !$('due').children.length;
    drawDues(dues);
    if (firstDue) for (const n of $('due').children) arrive(n);
  } catch (err) {
    if (may('thang')) toast(err.message);
  }
  loading = false;
  $('reload').disabled = false;
  if (again && $('login').hidden) loadMonth();
}
$('reload').addEventListener('click', loadMonth);

// ── Lịch sử của từng khoản ─────────────────────────────────
// Mọi bước lấy từ nhật ký của bot. Trang chỉ gửi khoản nào, bước nào; số tiền và nhóm do máy chủ tự tra.
let past = null;
let entriesAsk = 0;
let olderFrom = null;
let reverting = false;
let marking = false;
/** Chỉ xem các khoản đang nợ. */
let onlyOwing = false;
let oweNames = [];
/** Đang gửi; bấm tiếp trong lúc đó (sửa số rồi bấm luôn Đã trả) thì làm nốt ngay sau. */
let oweBusy = false;
let oweNext = null;
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
const timeOf = (at) => {
  const p = Object.fromEntries(clock.formatToParts(at).map((x) => [x.type, x.value]));
  return p.hour + ':' + p.minute + ' ' + p.day + '/' + p.month;
};
const groupName = (key) => nameOf('category-' + key);
const dayOf = (v) => v.date.d + '/' + v.date.m;
const sourceName = (v) => nameOf('source-' + (v.source || 'none'));
/** Số tiền và nhóm, thêm mô tả và ngày nếu khác với khoản đang mở. */
const versionName = (v, now = v) => [v.description !== now.description && v.description, money(v.amount), groupName(v.category),
  dayOf(v) !== dayOf(now) && dayOf(v)].filter(Boolean).join(' · ');
const STATUS = { waiting: 'đang chờ vào Excel', undone: 'đã hoàn tác', removed: 'đã xoá trong Excel', lost: 'chưa vào Excel được' };

function changeText(s) {
  const parts = (v) => [money(v.amount), groupName(v.category), v.description, dayOf(v), sourceName(v)];
  const to = parts(s.after);
  return parts(s.before).map((a, i) => (a === to[i] ? '' : a + ' → ' + to[i])).filter(Boolean).join(', ');
}
function stepText(s, now) {
  switch (s.action) {
    case 'received': return 'Ghi khoản: ' + versionName(s.after, now);
    case 'restored': return 'Lấy lại: ' + versionName(s.after, now);
    case 'written': return 'Đã vào Excel';
    case 'failed': return 'OneDrive lỗi' + (s.times > 1 ? ' ' + s.times + ' lần' : '') + ', bot giữ lại để thử tiếp';
    case 'gave_up': return 'Bot thôi thử ghi vào Excel';
    case 'amount': return 'Sửa tiền: ' + changeText(s);
    case 'category': return 'Đổi nhóm: ' + changeText(s);
    case 'reverted': return 'Quay lại bản trước: ' + changeText(s);
    case 'undone': return 'Hoàn tác';
    case 'excel_added': return 'Có lại trong Excel';
    case 'excel_edited': return 'Bạn sửa trong Excel' + (changeText(s) && ': ' + changeText(s));
    case 'excel_removed': return 'Bạn xoá trong Excel';
    default: return 'Sửa bị lỗi, nên mở Excel kiểm tra';
  }
}

const unpostedTag = () => el('span', 'unposted', $('past-mark').querySelector('svg').cloneNode(true), 'chưa bút toán');
function oweTag({ who, amount, paid }) {
  return el('span', 'unposted owe' + (paid ? ' paid' : ''), $('owe').querySelector('svg').cloneNode(true),
    (who && who + ' ') + (paid ? 'đã trả' : (who ? 'nợ ' : 'đang nợ ') + money(amount)));
}
function entryRow(e) {
  const edits = e.steps.filter((s) => s.before).length;
  // Đã bút toán là mặc định nên không ghi gì.
  const tags = [e.canMark && e.unposted && unpostedTag(), e.owe && oweTag(e.owe)].filter(Boolean).flatMap((t) => [' ', t]);
  const notes = [dayOf(e.now), STATUS[e.status], edits && 'đã sửa ' + edits + ' lần'].filter(Boolean).join(' · ');
  const b = el('button', e.status, categoryBadge(groupName(e.now.category)),
    el('span', 'grow', el('b', '', e.now.description), el('small', '', notes, ...tags)), el('span', 'sum', money(e.now.amount)));
  b.type = 'button';
  b.addEventListener('click', () => openPast(e));
  const li = el('li', '', b);
  li.dataset.id = e.id;
  return li;
}

/** "more" = nối thêm các khoản cũ hơn; không thì làm mới các khoản gần nhất, khoản cũ đã mở ra vẫn giữ. */
async function loadEntries(more) {
  const mine = ++entriesAsk;
  $('entries-more').disabled = true;
  try {
    const owing = onlyOwing;
    const r = await api('history' + (owing ? '?owe=1' : more ? '?before=' + olderFrom : ''));
    if (mine !== entriesAsk || !inside() || !may('thang')) return;
    if (r.owing) drawOwing(r.owing);
    // Khoản nợ cuối cùng vừa trả hay bỏ dấu: về lại danh sách đầy đủ.
    if (owing && !onlyOwing) { loadEntries(); return; }
    const rows = r.entries.map(entryRow);
    const ids = r.entries.map((e) => e.id);
    const old = [...$('entries').children];
    // Trang đầu mới không còn khoản nào chung với danh sách cũ thì ở giữa có thể thiếu khoản: bỏ danh sách cũ.
    const kept = owing || wasOwing ? [] : old.some((li) => ids.includes(li.dataset.id)) || more ? old.filter((li) => !ids.includes(li.dataset.id)) : [];
    wasOwing = owing;
    if (more || !kept.length) olderFrom = r.next;
    flow(() => [...$('entries').children, $('entries-more')], () => {
      $('entries').replaceChildren(...(more ? [...kept, ...rows] : [...rows, ...kept]));
      if (!$('entries').children.length) $('entries').append(el('li', '', 'Chưa có khoản nào.'));
      $('entries-more').hidden = !olderFrom;
      $('history').hidden = false;
    }, { key: (n) => n.dataset.id || n.id });
    // Đang mở lịch sử của khoản nào thì cho nó theo bản mới nhất.
    const open = past && !reverting && r.entries.find((e) => e.id === past.id);
    if (open) drawPast(open);
  } catch (err) {
    if (more && $('login').hidden) toast(err.message); else console.error(err);
  } finally {
    if (mine === entriesAsk) $('entries-more').disabled = false;
  }
}
$('entries-more').addEventListener('click', () => loadEntries(true));

/** Danh sách đang hiện là các khoản nợ, không nối tiếp được với danh sách đầy đủ. */
let wasOwing = false;
function drawOwing({ count, total, names }) {
  oweNames = names;
  if (!count) onlyOwing = false;
  $('owing').hidden = !count;
  $('owing').setAttribute('aria-pressed', onlyOwing);
  $('owing').replaceChildren($('owe').querySelector('svg').cloneNode(true), el('span', 'grow', 'Đang nợ bạn ' + money(total)),
    el('small', '', onlyOwing ? 'Xem tất cả' : 'Xem ' + count + ' khoản'));
}
$('owing').addEventListener('click', () => { onlyOwing = !onlyOwing; loadEntries(); });

function pastNote(text, bad) {
  $('past-note').className = bad ? 'bad' : '';
  $('past-note').textContent = text;
}
function drawPast(e) {
  past = e;
  $('past-title').textContent = e.now.description;
  $('past-now').textContent = [versionName(e.now), e.now.source && sourceName(e.now), STATUS[e.status]].filter(Boolean).join(' · ');
  $('past-mark').hidden = !e.canMark;
  if (!marking) $('unposted').checked = e.unposted;
  drawOwe(e);
  const steps = e.steps.map((s) => {
    const li = el('li', ['failed', 'gave_up', 'edit_failed'].includes(s.action) ? 'bad' : '',
      el('div', 'grow', stepText(s, e.now), el('small', '', timeOf(s.at) + (s.before ? ' · thành ' + versionName(s.after, e.now) : ''))));
    if (s.back) {
      const gone = e.status === 'undone' || e.status === 'removed';
      const b = action(gone ? 'Lấy lại' : 'Về bản này', () => goBack(s));
      b.setAttribute('aria-label', (gone ? 'Lấy lại khoản với ' : 'Về bản ') + versionName(s.after, e.now));
      b.disabled = reverting;
      li.append(b);
    }
    li.dataset.id = s.id;
    return li;
  });
  flow(() => [...$('past-steps').children], () => $('past-steps').replaceChildren(...steps), { key: (n) => n.dataset.id });
}
function openPast(e) {
  if (!reverting) pastNote('');
  drawPast(e);
  $('past').showPopover();
  $('past').scrollTop = 0;
  motion($('past'), [{ opacity: 0, translate: wide.matches ? '0 10px' : '0 40px' }, {}], 220, { easing: 'ease-out' });
}
$('past-close').addEventListener('click', () => $('past').hidePopover());
$('past').addEventListener('toggle', (e) => { if (e.newState === 'closed' && !reverting) past = null; });

/** Chưa bút toán thì khoản nằm ở kỳ sao kê sau; tổng chưa trả và sổ Excel không đổi. */
$('unposted').addEventListener('change', async () => {
  const e = past;
  if (!e || marking) return;
  const unposted = $('unposted').checked;
  marking = true;
  $('unposted').disabled = true;
  let error = '';
  try {
    await api('unposted', { id: e.id, unposted });
  } catch (err) {
    error = err.message;
  }
  marking = false;
  $('unposted').disabled = false;
  if (!inside() || !may('thang')) return;
  // Danh sách có thể vừa được làm mới trong lúc chờ: giữ bản mới nhất của khoản.
  const now = { ...(past && past.id === e.id ? past : e), unposted: error ? e.unposted : unposted };
  if (past && past.id === e.id) { drawPast(now); pastNote(error, Boolean(error)); }
  else { if (past) drawPast(past); if (error) toast(error); }
  if (error) return;
  const row = document.querySelector('#entries [data-id="' + e.id + '"]');
  if (row) row.replaceWith(entryRow(now));
  loadMonth();
});

/** Ai đang nợ khoản này. Bật là xong; tên và số nợ muốn ghi thì ghi, mặc định là cả khoản. */
function drawOwe(e) {
  const o = e.owe;
  const open = o && !o.paid;
  $('owe').hidden = !e.canOwe;
  $('owe').classList.toggle('on', Boolean(open));
  $('owe-on').parentNode.hidden = Boolean(o && o.paid);
  $('owe-more').hidden = !open;
  $('owe-paid').hidden = !o || open;
  if (!oweBusy) {
    for (const n of $('owe').querySelectorAll('button,input')) n.disabled = false;
    $('owe-on').checked = Boolean(o);
  }
  if (!o) return;
  const [title, note] = $('owe-paid').children;
  title.textContent = (o.who ? o.who + ' đã trả ' : 'Đã trả ') + money(o.amount);
  note.textContent = 'Đã thêm vào Thu nhập. Khoản chi giữ nguyên ' + money(e.now.amount) + '.';
  $('owe-part').textContent = o.amount === e.now.amount ? 'Cả khoản, chạm số để sửa' : 'Trong khoản ' + money(e.now.amount);
  // Danh sách tự làm mới trong lúc đang gõ thì giữ chữ đang gõ.
  if (document.activeElement !== $('owe-amount')) $('owe-amount').value = money(o.amount);
  const names = oweNames.includes(o.who) || !o.who ? oweNames : [o.who, ...oweNames].slice(0, 3);
  $('owe-names').replaceChildren(...names.map((n) => {
    // Chạm lại tên đang chọn thì bỏ tên.
    const b = action(n, () => changeOwe('owe', { on: true, who: n === o.who ? '' : n }));
    b.setAttribute('aria-pressed', n === o.who);
    return b;
  }));
}
async function changeOwe(path, change) {
  const e = past;
  if (!e) return;
  if (oweBusy) { oweNext = { id: e.id, path, change }; return; }
  oweBusy = true;
  const slow = change.paid === false;
  pastNote(slow ? 'Đang hoàn tác, có thể mất nửa phút…' : '');
  if ('paid' in change) for (const n of $('owe').querySelectorAll('button,input')) n.disabled = true;
  let now = null;
  let error = '';
  try {
    now = await api(path, { id: e.id, ...change });
  } catch (err) {
    error = err.offline && slow ? 'Mất kết nối, chưa rõ đã hoàn tác chưa. Bạn xem lại sau ít giây.' : err.message;
  }
  oweBusy = false;
  const next = oweNext;
  oweNext = null;
  if (!inside() || !may('thang')) return;
  if (past && past.id === e.id) { drawPast(now || past); pastNote(error, Boolean(error)); }
  else { if (past) drawPast(past); if (error) toast(error); }
  if (error) return;
  if (change.who && !oweNames.includes(change.who)) oweNames = [change.who, ...oweNames].slice(0, 3);
  const row = document.querySelector('#entries [data-id="' + e.id + '"]');
  if (row) row.replaceWith(entryRow(now));
  if (change.paid) { toast('Thu nhập thêm ' + money(now.owe.amount) + ', tiền hoàn' + (now.owe.who && ' ' + now.owe.who)); flush(); }
  // Trả hay hoàn tác thì thu nhập của tháng cũng đổi.
  if (next && past && past.id === next.id) { changeOwe(next.path, next.change); return; }
  if ('paid' in change) loadMonth(); else loadEntries();
}
$('owe-on').addEventListener('change', () => changeOwe('owe', { on: $('owe-on').checked }));
$('owe-pay').addEventListener('click', () => changeOwe('owe-paid', { paid: true }));
$('owe-unpay').addEventListener('click', () => changeOwe('owe-paid', { paid: false }));
$('owe-amount').addEventListener('focus', () => $('owe-amount').select());
$('owe-amount').addEventListener('change', () => changeOwe('owe', { on: true, amount: $('owe-amount').value.trim() || null }));
$('owe-other').addEventListener('change', () => {
  const who = $('owe-other').value.trim();
  $('owe-other').value = '';
  if (who) changeOwe('owe', { on: true, who });
});
for (const id of ['owe-amount', 'owe-other']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(id).blur(); });

async function goBack(s) {
  if (reverting) return;
  const gone = () => !inside() || !may('thang');
  reverting = true;
  const { id, now: { description } } = past;
  drawPast(past);
  pastNote('Đang đổi, có thể mất nửa phút…');
  $('past').scrollTop = 0;
  let text;
  let bad = false;
  try {
    ({ text } = await api('history-back', { id, step: s.id }));
  } catch (err) {
    bad = true;
    text = err.offline ? 'Mất kết nối, chưa rõ đã đổi xong chưa. Bạn xem lại sau ít giây.' : err.message;
  }
  reverting = false;
  if (gone()) return;
  if ($('past').matches(':popover-open') && past && past.id === id) pastNote(text, bad);
  else { past = null; toast(description + ': ' + text); }
  try {
    const e = await api('history?id=' + id);
    if (gone()) return;
    const row = document.querySelector('#entries [data-id="' + id + '"]');
    if (row) row.replaceWith(entryRow(e));
    if (past && past.id === id) drawPast(e);
  } catch (err) {
    console.error(err);
    if (past && past.id === id && !gone()) drawPast(past);
  }
  if (gone()) return;
  // Lấy lại khoản đã hoàn tác thì nó còn phải vào Excel.
  if (!bad) { flush(); loadMonth(); }
}

// ── Chuyển trang ───────────────────────────────────────────
/** Màn hình rộng thì hai trang nằm cạnh nhau, khớp với cỡ trong style.css. */
const wide = matchMedia('(min-width:900px)');

const PAGES = { ghi: 'add', anh: 'inbox', thang: 'month', 'cai-dat': 'settings' };
/** Máy tính: chỉ ghi tay và tháng này nằm cạnh nhau, các trang khác đứng riêng. */
const PAIR = ['ghi', 'thang'];

/** Máy tính: người dùng đang ẩn cột tháng này. Chỉ nhớ lựa chọn này trên máy, không nhớ số liệu nào. */
const FOLD = 'an-thang';
let folded = false;
try { folded = localStorage.getItem(FOLD) === '1'; } catch { /* trình duyệt chặn: mỗi lần mở lại hiện như thường */ }

let folding = false;
$('month-fold').addEventListener('click', async () => {
  if (!may('thang')) { location.hash = '#thang'; return; }
  if (folding) return;
  if (!$('month').hidden && !calm.matches) {
    folding = true;
    await $('month').animate([{}, { opacity: 0, translate: '24px 0' }], { duration: 160, easing: 'ease-in' }).finished.catch(() => {});
    folding = false;
    if (!inside() || !PAIR.includes(pageNow())) return;
  }
  folded = !$('month').hidden;
  try { if (folded) localStorage.setItem(FOLD, '1'); else localStorage.removeItem(FOLD); } catch { /* như trên */ }
  if (location.hash === '#thang') history.replaceState(null, '', '/web#ghi');
  const from = $('add').getBoundingClientRect();
  layout('ghi');
  const to = $('add').getBoundingClientRect();
  motion($('add'), [{ translate: (from.left + from.width / 2 - to.left - to.width / 2) + 'px 0' }, {}], 320, { easing: 'ease-out' });
  if (folded) return;
  motion($('month'), [{ opacity: 0, translate: '24px 0' }, {}], 320, { easing: 'ease-out' });
  loadMonth();
});

/** Trang nào đang hiện. */
function layout(now) {
  dropPane();
  for (const [name, id] of Object.entries(PAGES)) $(id).hidden = name !== now && !(wide.matches && PAIR.includes(now) && PAIR.includes(name) && may(name));
  // Mở thẳng "Xem tháng này" thì vẫn hiện, dù đang ẩn.
  if (wide.matches && now === 'ghi' && folded) $('month').hidden = true;
  $('month-fold').hidden = !wide.matches || !PAIR.includes(now) || !may('ghi');
  $('month-fold').querySelector('span').textContent = $('month').hidden ? 'Hiện tháng này' : 'Ẩn tháng này';
  // Ô chat vừa hiện hay vừa khuất: thanh khoản chờ đổi theo.
  renderTray();
}

const pageNow = () => (Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'ghi');

/** Đánh dấu mục đang chọn ở thanh dưới. */
function markTab() {
  const now = pageNow();
  // Máy tính: Tháng này nằm cạnh Ghi khoản nên không có mục riêng, trừ khi chỉ mình nó không khoá.
  const alone = !may('ghi') && may('thang');
  $('tab-thang').classList.toggle('alone', alone);
  for (const name in PAGES) $('tab-' + name).removeAttribute('aria-current');
  const tab = $('tab-' + (wide.matches && now === 'thang' && !alone ? 'ghi' : now));
  tab.setAttribute('aria-current', 'page');
  return tab;
}

function route() {
  if (location.hash.startsWith('#ma-')) { showLogin(); return; }
  const now = pageNow();
  if (!inside()) {
    if (!locked) return;
    if (may(now)) { show(); return; }
  }
  const old = document.querySelector('#tabs [aria-current]');
  const tab = markTab();
  if (!may(now)) { relock(true); return; }
  layout(now);
  if (old && old !== tab) {
    // Trang mới trồi lên chứ không lướt ngang: lướt ngang làm trình duyệt điện thoại nới khung, đẩy lệch thanh dưới.
    slide(old, tab);
    hop(tab.querySelector('svg'));
    motion($(PAGES[now]), [{ opacity: 0, translate: '0 14px' }, {}], 260, { easing: 'ease-out' });
  }
  $('toast').hidden = true;
  scrollTo(0, 0);
  if (!$('month').hidden) loadMonth();
  if (!$('add').hidden) { if (old !== tab) toLast(); loadTalk(); }
  if (now === 'cai-dat') openSettings();
  if (now === 'anh') { drawSlips(); polls = 0; loadSlips(); }
}
addEventListener('hashchange', route);
wide.addEventListener('change', () => { if (inside()) route(); });

/** Ảnh vừa chia sẻ không tới được trang. */
let lost = false;
function start() {
  if (location.hash.startsWith('#ma-')) { showLogin(); return; }
  // Vừa bấm Chia sẻ từ app khác: ảnh gửi được khi đang khoá, nên không bật khung vân tay lên che.
  const shared = location.hash === '#chia-se';
  lost = location.hash === '#anh-loi';
  if (shared || lost) history.replaceState(null, '', '/web#anh');
  relock(!shared);
}

/** Vào trang sau khi máy chủ đã cho. "fresh": máy chủ vừa tính giờ lại từ đầu. */
function enter(fresh) {
  locked = false;
  unlocks++;
  leftAt = 0;
  overdue = false;
  lastTouch = Date.now();
  lastStay = fresh ? lastTouch : 0;
  show();
}

/** Hiện trang đang chọn. Đang khoá mà trang đó không cần vân tay thì cũng vào bằng lối này. */
async function show() {
  const arriving = !inside();
  $('login').hidden = true;
  $('tabs').hidden = false;
  // Vào mà không phải quét thì giờ khoá vẫn đang đếm từ lần rời trang trước: báo ngay là đang dùng, không thì
  // tab đầu tiên cần số liệu sẽ bị đòi quét.
  touch();
  route();
  if (arriving && inside()) for (const id of Object.values(PAGES)) if (!$(id).hidden) motion($(id), [{ opacity: 0, translate: '0 14px' }, {}], 280, { easing: 'ease-out' });
  if (lost) toast('Chưa nhận được ảnh. Bạn chia sẻ lại lần nữa giúp.');
  lost = false;
  pump();
  sendSlips();
  if ($('inbox').hidden) loadSlips();
  loadTopCats();
  await loadFrequent();
}
syncSources();
start();
}
`;
