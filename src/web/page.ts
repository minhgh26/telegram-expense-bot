import { CATEGORIES, type CategoryKey, DEFERRED_SOURCES } from '../config';
import { DEFERRED_ALLOWED } from '../parse/message';

const THEME = '#0b5d63';
/** Nền trang ở giao diện sáng, trùng --bg. */
const PAPER = '#eef3f1';

/** Nét vẽ 24×24 của từng nhóm và của thanh dưới cùng. */
const ICONS: Record<CategoryKey | 'close' | 'add' | 'slip' | 'day' | 'bin' | 'chart' | 'pen' | 'left' | 'right' | 'gear' | 'send' | 'wait' | 'eye' | 'owe', string> = {
  owe: 'M4 8h14M14.5 4.5 18 8l-3.5 3.5M20 16H6M9.5 12.5 6 16l3.5 3.5',
  wait: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
  food: 'M3 11h18a9 9 0 0 1-18 0zM8 21h8M9 7.5c0-1.6 1-1.6 1-3.2M14 7.5c0-1.6 1-1.6 1-3.2',
  eat_out: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.4 1-4 4-4 7.5V14h4',
  transport: 'M4 17v-5l1.8-5.2A2 2 0 0 1 7.7 5.5h8.6a2 2 0 0 1 1.9 1.3L20 12v5zM4 12h16M6 17v2.5M18 17v2.5M7.5 14.5h.01M16.5 14.5h.01',
  force: 'M3.5 11.5 12 4l8.5 7.5M6 9.5V20h12V9.5M10 20v-5.5h4V20',
  other: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6',
  other_expense: 'M5.5 8h13l1 12.5h-15zM9 10.5V7a3 3 0 0 1 6 0v3.5',
  income: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
  invest: 'M3 17l6-6 4 4 8-8M15.5 7H21v5.5',
  saving: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6',
  add: 'M12 5v14M5 12h14',
  slip: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  day: 'M5 6h14v14H5zM5 10.5h14M8.5 3.5V7M15.5 3.5V7',
  bin: 'M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 9.5 7.4 20h9.2l.9-10.5M10.4 12.5v4.5M13.6 12.5v4.5',
  close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  left: 'M14.5 6l-6 6 6 6',
  right: 'M9.5 6l6 6-6 6',
  pen: 'M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5zM14.5 6l3 3',
  chart: 'M5 20v-9M12 20V4M19 20v-6',
  send: 'M12 19.5V5M5.5 11.5 12 5l6.5 6.5',
  eye: 'M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6',
  gear: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5M8 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5',
};
const icon = (name: keyof typeof ICONS) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

/** Con mắt ẩn hiện số; gạch chéo hiện khi đang ẩn. */
const eye = (id: string) =>
  `<button type="button" class="eye" id="${id}">${icon('eye').replace('</svg>', '<path class="slash" d="M4.5 4.5l15 15"/></svg>')}</button>`;

const radios = (name: string, items: [value: string, label: string, attrs?: string, mark?: string][]) =>
  items.map(([value, label, attrs = '', mark = ''], i) =>
    `<label class="pick ${value || 'now'}"><input type="radio" name="${name}" id="${name}-${value || 'none'}" value="${value}"${i ? '' : ' checked'}${attrs}><span>${mark}<em>${label}</em></span></label>`,
  ).join('');

/** "Thẻ HSBC" → "HSBC", "Ví trả sau ZaloPay" → "ZaloPay": năm nút nằm vừa một hàng. */
const shortSource = (label: string) => label.replace(/^(Thẻ|Ví trả sau) /, '');

/**
 * Kiểu ghi "Chọn từng ô" đang ẩn (30/12/2026). Đổi thành `true` rồi deploy là có lại thanh chọn kiểu, ô nhập và cách
 * vuốt đổi kiểu như trước; khi đó vuốt không sang tab Ảnh nữa.
 */
const PICK_FIELDS: boolean = false;

/** Khung trang, giống hệt nhau cho mọi người. Số liệu chỉ tới qua /web/api sau khi đăng nhập. */
export const HTML = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>Chi tiêu</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${THEME}">
<meta name="robots" content="noindex">
<link rel="manifest" href="/web/manifest.webmanifest">
<link rel="icon" href="/web/icon-192.png">
<link rel="apple-touch-icon" href="/web/icon-192.png">
<link rel="stylesheet" href="/web/style.css">
<script src="/web/app.js" defer></script>
</head>
<body>
<noscript>Trang này cần bật JavaScript.</noscript>

<main id="login" hidden>
  <form id="login-form" class="hero" autocomplete="off">
    <img src="/web/icon-192.png" alt="" width="72" height="72">
    <h1>Chi tiêu</h1>
    <div id="lock" hidden>
      <p>Trang đang khoá.</p>
      <button type="button" class="main" id="lock-open">Quét vân tay</button>
      <button type="button" class="main" id="lock-retry" hidden>Thử lại</button>
      <button type="button" class="quiet" id="lock-code">Dùng mã từ Telegram</button>
    </div>
    <div id="enrol" hidden>
      <p>Cài vân tay cho máy này, lần sau mở trang chỉ cần quét. Vân tay nằm lại trên máy, không gửi đi đâu.</p>
      <button type="button" class="main" id="enrol-ok">Cài vân tay</button>
      <button type="button" class="quiet" id="enrol-skip">Để sau</button>
    </div>
    <div id="login-code">
    <p>Gửi <b>/web</b> cho bot trên Telegram, chép mã rồi dán vào đây.</p>
    <label for="code">Mã đăng nhập</label>
    <input id="code" class="line" maxlength="20" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" placeholder="XXXX-XXXX-XXXX" required>
    <button class="main">Đăng nhập</button>
    </div>
    <p id="login-error" class="error" role="alert"></p>
  </form>
</main>

<main id="add" class="chatting${PICK_FIELDS ? '' : ' solo'}" hidden>
  <div id="add-mode" role="group" aria-label="Cách ghi"><button type="button" value="chat" aria-pressed="true">Nhắn tin</button><button type="button" value="o" aria-pressed="false">Chọn từng ô</button></div>
  <section id="chat" aria-label="Ghi bằng tin nhắn">
    <div id="talk" role="log"><div class="bot"><p>Nhắn như trong Telegram:<br><b>/food ăn trưa 40k</b></p><p>Thêm <b>hqua</b> hay <b>25/12</b> để ghi ngày khác, <b>hsbc</b>, <b>vpb</b>, <b>spl</b>, <b>zlp</b> nếu trả bằng thẻ hay ví.</p></div><button id="talk-lock" type="button" hidden>Mở khoá để xem tin cũ</button></div>
    <div id="cmds" role="group" aria-label="Nhóm">${
  Object.entries(CATEGORIES).map(([k, c]) => `<button type="button" class="${k}" value="${k}">${icon(k as CategoryKey)}<span><b>/${k}</b><small>${c.label}</small></span></button>`).join('')
}</div>
    <form id="say-form" autocomplete="off"><textarea id="say" rows="1" wrap="off" aria-label="Tin nhắn" maxlength="200" autocapitalize="none" autocomplete="off" enterkeyhint="send" placeholder="/food ăn trưa 40k"></textarea><button id="say-send" aria-label="Gửi" title="Gửi">${icon('send')}</button></form>
  </section>
  <form id="entry-form" autocomplete="off" hidden>
    <section class="hero duo">
      <div class="slip"><label class="cell">${icon('pen')}<input id="description" class="line" aria-label="Mô tả" maxlength="120" autocapitalize="none" placeholder="Mô tả" required><button type="button" id="description-clear" tabindex="-1" aria-label="Xoá mô tả" title="Xoá mô tả">${icon('close')}</button></label>
      <label class="cell"><i aria-hidden="true">₫</i><input id="amount" class="line" aria-label="Số tiền, 40 là 40k" maxlength="20" autocapitalize="off" spellcheck="false" placeholder="Số tiền" required></label></div>
    </section>
    <section id="frequent" aria-label="Khoản hay ghi, bấm để điền vào ô, ấn giữ để đổi vị trí hoặc xoá" hidden>
      <div id="frequent-list" class="quick"></div>
      <button type="button" id="quick-add" aria-label="Thêm khoản đang nhập vào hàng này" title="Thêm khoản đang nhập vào hàng này">${icon('add')}</button>
    </section>
    <fieldset id="groups"><legend>Nhóm</legend><div class="tiles">${
  radios('category', Object.entries(CATEGORIES).map(([k, c]) =>
    [k, c.label, DEFERRED_ALLOWED.has(k as CategoryKey) ? ' data-deferred' : '', icon(k as CategoryKey)]))
}</div></fieldset>
    <fieldset id="sources"><legend>Trả bằng</legend><div class="segment five">${
  radios('source', [['', 'Trả ngay'], ...Object.entries(DEFERRED_SOURCES)
    .map(([k, s]): [string, string, string, string] => [k, shortSource(s.label), '', '<i class="dot"></i>'])])
}</div></fieldset>
    <fieldset id="days"><legend>Ngày</legend><div class="segment">${
  radios('day', [['0', 'Hôm nay'], ['1', 'Hôm qua'], ['other', 'Ngày khác']])
}<input type="hidden" id="date"></div></fieldset>
    <button class="main" id="save">Lưu</button>
  </form>
</main>

<main id="inbox" hidden>
  <header><h1 id="slips-title">Ảnh biên lai</h1><div id="slips-view" role="group" aria-label="Cách xem" hidden><button type="button" value="tung-to">Từng tờ</button><button type="button" value="ngay">Theo ngày</button></div><p id="slips-sum" hidden></p><div id="slips" role="group" aria-label="Các tờ đang chờ"></div><button type="button" class="slips-add" aria-label="Thêm ảnh">${icon('add')}<span>Thêm ảnh</span></button></header>
  <input type="file" id="slips-file" accept="image/*" multiple hidden>
  <div id="slip-days" hidden></div>
  <article id="slip" hidden>
    <button type="button" id="slip-pic" aria-label="Xem ảnh cỡ lớn"></button>
    <div class="slip-body">
      <div class="slip-say"><p id="slip-note" role="status"></p><button type="button" id="slip-again">Đọc lại</button></div>
      <div id="slip-choices"></div>
      <div id="slip-fields">
        <div class="slip-top"><input id="slip-amount" aria-label="Số tiền, 40 là 40k" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Số tiền?"><button type="button" id="slip-day">${icon('day')}<span></span></button></div>
        <div class="slip-desc"><input id="slip-description" aria-label="Mô tả" maxlength="120" autocomplete="off" autocapitalize="none" placeholder="Mô tả?"><button type="button" id="slip-clear" tabindex="-1" aria-label="Xoá mô tả" title="Xoá mô tả">${icon('close')}</button></div>
        <div id="slip-cats" role="group" aria-label="Nhóm"></div>
        <div id="slip-sources" role="group" aria-label="Trả bằng"></div>
      </div>
    </div>
  </article>
  <div id="slip-act" hidden><button type="button" id="slip-drop" aria-label="Xoá tờ này" title="Xoá tờ này">${icon('bin')}</button><button type="button" id="slip-later">Để sau</button><button type="button" id="slip-ok">Đúng, ghi vào sổ</button></div>
  <div id="slips-none"><b>Không còn tờ nào chờ</b><p>Bấm Chia sẻ ở app ngân hàng rồi chọn Chi tiêu. Ảnh nằm chờ ở đây tới khi bạn xem lại.</p></div>
</main>

<main id="month" hidden>
  <section class="hero">
    <div class="eye-line"><h1 id="month-title">Tháng này</h1>${eye('eye-chi')}</div>
    <p id="total" class="total">…</p>
    <p id="compare"></p>
  </section>
  <section class="card"><h2>Thẻ và ví chưa trả</h2><ul id="due" class="dues"></ul></section>
  <section class="card"><h2>Theo nhóm</h2><ul id="spend" class="bars"></ul></section>
  <section class="card wide" id="history" hidden><h2>Khoản đã ghi</h2><button type="button" id="owing" hidden></button><ul id="entries"></ul><button type="button" id="entries-more" hidden>Xem thêm</button></section>
  <section class="card wide"><div class="eye-line"><h2>Tiền vào và để dành</h2>${eye('eye-thu')}</div><div id="others" class="rows"></div></section>
  <section class="foot"><button id="reload" type="button">Tải lại</button><button id="logout" type="button">Đăng xuất</button></section>
</main>

<main id="settings" hidden>
  <h1>Cài đặt</h1>
  <div id="due-card"><h2>Ngày sao kê và hạn trả</h2><ul id="due-set"></ul></div>
  <form id="lock-form" class="card" autocomplete="off">
    <h2>Khoá vân tay</h2>
    <label class="lock-row"><span>Hỏi vân tay khi mở trang</span><input type="checkbox" id="lock-on" role="switch"></label>
    <label class="lock-row"><span>Hỏi lại sau khi rời trang (phút)<small>0 là rời màn hình thì khoá ngay</small></span><input id="lock-minutes" inputmode="numeric" maxlength="4"></label>
    <fieldset id="lock-pages"><legend>Trang cần vân tay</legend>
      <label class="lock-row"><span>Ghi khoản</span><input type="checkbox" id="lock-ghi" role="switch"></label>
      <label class="lock-row"><span>Ảnh</span><input type="checkbox" id="lock-anh" role="switch"></label>
      <label class="lock-row"><span>Tháng này</span><input type="checkbox" id="lock-thang" role="switch"></label>
      <small>Trang nào tắt thì ai cầm máy cũng xem và sửa được trang đó. Cài đặt luôn cần vân tay.</small>
    </fieldset>
    <div class="lock-row" id="lock-device"><span></span><button type="button" id="lock-enrol">Cài vân tay</button></div>
    <p id="lock-note" role="status"></p>
    <button class="main" id="lock-save">Lưu cài đặt</button>
  </form>
</main>

<p id="toast" role="status" hidden></p>
<div id="tray" hidden><div class="track"><i id="tray-bar"></i></div><div id="tray-line" role="status"></div><ul id="tray-list"></ul></div>
<div id="trash" aria-hidden="true" hidden><span></span></div>
<div id="cal" popover role="dialog" aria-labelledby="cal-title">
<div class="cal-head"><button type="button" id="cal-prev" aria-label="Tháng trước">${icon('left')}</button><b id="cal-title" aria-live="polite"></b><button type="button" id="cal-next" aria-label="Tháng sau">${icon('right')}</button></div>
<div class="cal-week" aria-hidden="true">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => `<span>${d}</span>`).join('')}</div>
<div id="cal-days"></div>
</div>
<div id="past" popover role="dialog" aria-labelledby="past-title">
<div class="past-head"><div class="grow"><b id="past-title"></b><small id="past-now"></small></div><button type="button" id="past-close" aria-label="Đóng">${icon('close')}</button></div>
<p id="past-note" role="status"></p>
<label id="past-mark" hidden>${icon('wait')}<span class="grow">Chưa bút toán<small>Tính sang kỳ sao kê sau</small></span><input type="checkbox" id="unposted" role="switch"></label>
<div id="owe" hidden>
<label class="owe-line">${icon('owe')}<b class="grow">Đang nợ</b><input type="checkbox" id="owe-on" role="switch"></label>
<div id="owe-more"><label class="owe-line"><span class="grow">Số nợ<small id="owe-part"></small></span><input id="owe-amount" maxlength="20" autocomplete="off" enterkeyhint="done"></label>
<p>Ai nợ<small>Không cần ghi cũng được</small></p><div class="owe-names"><span id="owe-names"></span><input id="owe-other" maxlength="40" autocomplete="off" enterkeyhint="done" placeholder="Tên khác" aria-label="Tên khác"></div>
<button type="button" id="owe-pay">Đã trả</button></div>
<div id="owe-paid"><b></b><small></small><button type="button" id="owe-unpay">Chưa trả, hoàn tác</button></div>
</div>
<ol id="past-steps"></ol>
</div>
<div id="due-sheet" popover role="dialog" aria-labelledby="due-name"></div>
<div id="photo-big" popover role="dialog" aria-label="Ảnh đang ghi, bấm để đóng"><canvas></canvas></div>
<template id="bin"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="lid" d="M4.5 6.5h15M9.5 6.5V4h5v2.5"/><path d="M6.5 9.5 7.4 20h9.2l.9-10.5M10.4 12.5v4.5M13.6 12.5v4.5"/></svg></template>
<button type="button" id="month-fold" hidden>${icon('chart')}<span></span></button>
<nav id="tabs" hidden><a href="#ghi" id="tab-ghi">${icon('add')}Ghi khoản</a><a href="#anh" id="tab-anh">${icon('slip')}Ảnh<i id="slips-count"></i></a><a href="#thang" id="tab-thang">${icon('chart')}Tháng này</a><a href="#cai-dat" id="tab-cai-dat">${icon('gear')}Cài đặt</a></nav>
</body>
</html>
`;

/** Nơi Android gửi ảnh tới khi người dùng bấm Chia sẻ rồi chọn Chi tiêu. sw.js chặn lại ngay trên máy. */
export const SHARE_PATH = '/web/chia-se';

export const MANIFEST = JSON.stringify({
  id: '/web', name: 'Chi tiêu', short_name: 'Chi tiêu', lang: 'vi',
  start_url: '/web#ghi', scope: '/web', display: 'standalone',
  // Lúc bàn phím trượt lên, Android để lộ nền cửa sổ và thanh điều hướng của máy, hai chỗ tô theo hai màu này: phải trùng
  // nền trang. Thanh trạng thái trên cùng vẫn theo THEME, nhờ thẻ meta của trang.
  background_color: PAPER, theme_color: PAPER,
  icons: [192, 512].map((n) => ({
    src: `/web/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable',
  })),
  share_target: {
    action: SHARE_PATH, method: 'POST', enctype: 'multipart/form-data',
    params: { files: [{ name: 'anh', accept: ['image/*'] }] },
  },
  shortcuts: [['Ghi khoản', 'ghi'], ['Ảnh chờ xem', 'anh'], ['Xem tháng này', 'thang']].map(([name, hash]) => ({
    name, url: `/web#${hash}`, icons: [{ src: '/web/icon-192.png', sizes: '192x192' }],
  })),
});

export const STYLE_CSS = `
:root{color-scheme:light dark;--brand:#0b5d63;--brand2:#0f7f7a;--on:#fff;--bg:#eef3f1;--card:#fff;--ink:#132224;--muted:#58676a;--rule:#e3e9e7;--track:#dfe8e5;--pill:#fff;--bad:#b3261e;--owe:#8a2b62;--owe-bg:#f2e0eb;--shade:0 1px 2px rgb(16 40 40/.07),0 2px 8px rgb(16 40 40/.05);--lift:0%}
@media(prefers-color-scheme:dark){:root{--brand:#0b4b50;--brand2:#0d6662;--bg:#0c1314;--card:#172123;--ink:#edf3f2;--muted:#9fb0b1;--rule:#263335;--track:#1b2729;--pill:#34474a;--bad:#ff9d8f;--owe:#f0a3cf;--owe-bg:#3b2534;--shade:none;--lift:45%}}
.food{--c:#c2570c}.eat_out{--c:#c0264e}.transport{--c:#1d63c9}.force{--c:#6b46c1}.other{--c:#52606d}.other_expense{--c:#a8348f}.income{--c:#15803d}.invest{--c:#0b7285}.saving{--c:#a16207}
.hsbc{--c:#db0011}.vpb{--c:#00a651}.spl{--c:#ee4d2d}.zlp{--c:#0068ff}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
html,body{margin:0;min-height:100%}
body{background:var(--bg);color:var(--ink);font:16px/1.45 Roboto,system-ui,sans-serif;padding-bottom:calc(56px + max(45px,var(--tray,0px)) + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent}
#inbox{padding:calc(14px + env(safe-area-inset-top)) 14px 0;--teal:color-mix(in srgb,var(--brand2),#fff var(--lift))}
#inbox>header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 2px 8px}
#inbox h1{flex:none;font-size:20px;line-height:1.2}
#inbox .slips-add{display:flex;align-items:center;gap:6px;flex:none;padding:0 14px 0 10px;background:color-mix(in srgb,var(--brand2) 12%,var(--card));color:var(--teal);box-shadow:none;font-size:14px;font-weight:600}
#inbox>header svg{width:18px;height:18px}
#slips{display:flex;flex:1;gap:9px;overflow-x:auto;padding:4px;scrollbar-width:none}
#slips button{position:relative;flex:none;width:40px;height:50px;min-height:0;padding:3px;border-radius:8px;background:none;box-shadow:none;opacity:.62}
#slips canvas{display:block;width:34px;height:44px;border-radius:5px;box-shadow:0 0 0 1px rgb(16 40 40/.16)}
#slips .on{opacity:1;box-shadow:0 0 0 2.5px var(--brand2)}
#slips .flag::after{content:"";position:absolute;top:-2px;right:-2px;width:11px;height:11px;border-radius:50%;background:#d9640d;box-shadow:0 0 0 2px var(--bg)}
#slip{border-radius:22px;overflow:hidden;background:var(--card);box-shadow:0 2px 6px rgb(16 40 40/.08),0 14px 34px rgb(16 40 40/.12);touch-action:pan-y}
/* Tờ kia lúc đang lật, xem "Lật tờ" trong client.ts. */
#slip.sheet{position:absolute;margin:0;pointer-events:none}
#slips-view{display:flex;flex:none;gap:2px;padding:3px;border-radius:13px;background:var(--track)}
#slips-view button{min-height:38px;padding:0 10px;border-radius:10px;background:none;box-shadow:none;color:var(--muted);font-size:13px;font-weight:600;white-space:nowrap}
#slips-view [aria-pressed=true]{background:var(--pill);color:var(--ink);box-shadow:0 1px 3px rgb(16 40 40/.16)}
#slips-sum{flex:1;min-width:0;overflow:hidden;color:var(--muted);font-size:14px;text-overflow:ellipsis;white-space:nowrap}
#slip-days{padding-bottom:20px}
#slip-days .day{margin:0;padding:0}
.day-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px;margin:10px 2px 6px}
.day:first-child .day-head{margin-top:0}
.day-head h2{margin:0;font-size:17px;line-height:1.25}
.day-head small{display:block;margin:0;color:var(--muted);font-size:14px;font-weight:400}
.day-head button{flex:none;min-height:44px;padding:0 14px;border-radius:22px;background:var(--brand2);color:#fff;font-size:14px;font-weight:600;box-shadow:none}
.day-row{background:var(--card)}
.day-row+.day-row{border-top:1px solid var(--rule)}
.day-head+.day-row{border-radius:16px 16px 0 0}.day-row:last-child{border-radius:0 0 16px 16px}.day-head+.day-row:last-child{border-radius:16px}
.day-row.flag{background:color-mix(in srgb,#d9640d 9%,var(--card))}
.day-row.flag small{color:color-mix(in srgb,#a84700,#fff var(--lift));font-weight:600}
.day-line{display:flex;align-items:center;gap:8px;min-height:72px;padding:6px 8px 6px 12px}
.day-line canvas,.day-blank{flex:none;width:36px;height:47px;border-radius:5px;background:var(--track);box-shadow:0 0 0 1px rgb(16 40 40/.16)}
.day-main{display:flex;align-items:center;gap:11px;flex:1;min-width:0;min-height:56px;padding:0;border-radius:8px;background:none;box-shadow:none;text-align:left;line-height:1.3}
.day-main>span{min-width:0}
.day-main b{display:-webkit-box;overflow:hidden;overflow-wrap:anywhere;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.day-main small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.day-main small{color:var(--muted);font-size:13px}
.day-side{display:flex;flex-direction:column;align-items:flex-end;flex:none;max-width:40%}
.day-side b{font-variant-numeric:tabular-nums}
.day-cat{display:flex;align-items:center;gap:5px;max-width:100%;min-height:34px;padding:0 9px 0 7px;border-radius:17px;background:color-mix(in srgb,var(--c) 11%,var(--card));color:color-mix(in srgb,var(--c),var(--ink) 45%);box-shadow:none;font-size:12.5px;line-height:1.1;text-align:left}
.day-cat svg{flex:none;width:16px;height:16px}
.day-ok{flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;border-radius:50%;background:none;box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--brand2) 45%,var(--card))}
.day-ok::after{content:"";width:8px;height:14px;margin-top:-4px;border:solid var(--teal);border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}
.day-ok:active{background:var(--brand2)}.day-ok:active::after{border-color:#fff}
.day-row.open .day-ok{display:none}
.day-wait{flex:1;color:var(--muted);font-size:15px;animation:wait 1.2s ease-in-out infinite alternate}
.day-cats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:2px 12px 12px}
.day-gone{position:absolute;z-index:1;border-radius:16px;background:var(--card);pointer-events:none}
#slip-days #slip{display:block;border-radius:0;background:none;box-shadow:none;touch-action:auto}
#slip-days #slip-pic{height:150px;max-height:none;padding:0;border-radius:12px;width:calc(100% - 24px);margin:0 12px}
#slip-days #slip-pic canvas{width:100%;height:100%;max-width:none;max-height:none;border-radius:12px;object-fit:cover;box-shadow:none}
#slip-days .slip-body{padding:10px 12px 4px}
#slip-days #slip-act{position:static;margin:0;padding:6px 12px 12px;background:none}
#slip-days #slip-later{display:none}
#slip-days #slip-ok{flex:1}
#slip-pic{display:block;width:100%;height:84px;padding:0;border-radius:0;background:color-mix(in srgb,var(--brand2) 16%,var(--card));box-shadow:none;cursor:zoom-in}
#slip-pic canvas{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 37%}
.slip-body,#slip-fields{display:grid;gap:8px}
.slip-body{padding:10px 14px 12px}
.slip-top{display:flex;align-items:center;gap:10px}
.slip-say{display:flex;align-items:center;gap:10px}
.slip-say:has(#slip-note:empty){display:none}
#slip-note{font-size:15px;color:var(--muted)}
#slip-note.busy{padding:8px 0;animation:wait 1.2s ease-in-out infinite alternate}
#slip-note.warn{min-width:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;padding:4px 10px;border-radius:9px;background:color-mix(in srgb,#d9640d 13%,var(--card));color:color-mix(in srgb,#a84700,#fff var(--lift));font-size:14px;font-weight:600}
#slip-again,#slip-choices button{flex:none;padding:0 14px;background:var(--track);box-shadow:none;font-size:14px;font-weight:600}
#slip-choices{display:flex;gap:8px}#slip-choices:empty{display:none}
#slip-amount,#slip-description{width:100%;padding:0;border:0;border-bottom:2px solid transparent;background:none;outline:0}
#slip-amount:focus,#slip-description:focus{border-color:var(--brand2)}
#slip-amount{flex:1;height:44px;font-size:32px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
#slip-amount.long{font-size:25px}
#slip-description{flex:1;min-width:0;height:36px;border:0;font-size:18px;text-overflow:ellipsis}
/* Vạch dưới chạy hết hàng, dấu × là chấm tròn nhạt nằm thẳng mép phải với ô ngày. Vùng bấm vẫn rộng 44px. */
.slip-desc{display:flex;align-items:center;margin-top:-6px;border-bottom:2px solid transparent;transition:border-color .15s}
.slip-desc:focus-within{border-color:var(--brand2)}
#slip-clear{flex:none;display:grid;place-items:center end;width:44px;height:44px;min-height:0;margin:-4px 0;padding:0;background:none;box-shadow:none;color:var(--muted);filter:none;transition:opacity .15s,scale .15s}
#slip-clear svg{width:22px;height:22px;padding:6px;border-radius:50%;background:var(--track);stroke-width:2.6}
#slip-clear:active svg{background:var(--brand2);color:#fff}
#slip-description:placeholder-shown+#slip-clear{visibility:hidden;opacity:0;scale:.6}
#slip-amount::placeholder,#slip-description::placeholder{color:#d9640d;opacity:1}
#slip-cats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
#slip-cats.few{grid-template-columns:repeat(4,minmax(0,1fr))}
#slip-cats button,.day-cats button{display:flex;align-items:center;gap:7px;min-height:44px;padding:4px 9px;box-shadow:none;background:var(--track);color:var(--muted);font-size:13px;line-height:1.15;text-align:left}
#slip-cats.few button{justify-content:center;padding:2px;font-size:12px;letter-spacing:-.01em;text-align:center}
#slip-cats.few svg{display:none}
#slip-cats .more::after{content:"";flex:none;width:5px;height:5px;margin:-3px 3px 0 -3px;border:solid;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
#slip-cats .cat,.day-cats .cat{background:color-mix(in srgb,var(--c) 10%,var(--card));color:color-mix(in srgb,var(--c),var(--ink) 45%)}
#slip-cats svg,.day-cats svg{width:18px;height:18px}
#slip-cats .cat[aria-pressed=true],.day-cats .cat[aria-pressed=true]{background:var(--c);color:#fff;font-weight:600}
#slip-day{display:flex;align-items:center;gap:9px;flex:none;padding:0 12px;background:var(--bg);box-shadow:none;font-size:15px;font-weight:600;line-height:1.2;text-align:left}
#slip-day small{display:block;color:var(--muted);font-size:12px;font-weight:400}
#slip-day svg{width:19px;height:19px;color:var(--teal)}
#slip-day.guess,#slip-day.guess small,#slip-day.guess svg{color:color-mix(in srgb,#a84700,#fff var(--lift))}
#slip-day.guess{background:color-mix(in srgb,#d9640d 13%,var(--card))}
#slip-sources{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}
#slip-sources button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:0;background:none;box-shadow:none;color:var(--muted);font-size:12px;line-height:1.1;white-space:nowrap}
#slip-sources [aria-pressed=true]{background:var(--track);color:var(--ink);font-weight:600}
#slip-act{position:sticky;bottom:calc(44px + var(--tray,0px) + env(safe-area-inset-bottom));display:flex;align-items:center;gap:8px;margin:0 -14px;padding:10px 14px;background:linear-gradient(transparent,var(--bg) 30%)}
#slip-act button{min-height:50px}
#slip-drop{display:grid;place-items:center;flex:none;width:48px;padding:0;background:none;box-shadow:none;color:var(--muted)}
#slip-later{flex:none;padding:0 16px}
#slip-ok{flex:1;padding:0 10px;border-radius:14px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:var(--on);font-size:17px;font-weight:700;box-shadow:0 4px 14px rgb(11 93 99/.3)}
#slips-none{padding:20vh 16px 0;text-align:center}
#slips-none b{font-size:19px}
#slips-none p{max-width:320px;margin:6px auto 0;color:var(--muted)}
#slips-count{min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:#c2530a;color:#fff;font:700 12px/19px system-ui;text-align:center}
#slips-count:empty{display:none}
main,nav{max-width:520px;margin:0 auto}
#add-mode{position:relative;isolation:isolate;display:flex;gap:2px;margin:calc(8px + env(safe-area-inset-top)) 14px 8px;padding:3px;border-radius:13px;background:var(--track)}
#add-mode button{position:relative;transition:color .2s;flex:1;min-height:34px;padding:0 10px;border-radius:10px;background:none;box-shadow:none;color:var(--muted);font-size:14px;font-weight:600}
/* Chỉ còn Nhắn tin: thanh chọn kiểu rút thành một mép trống, vẫn che tin cuộn lên quá đỉnh màn hình. */
#add.solo #add-mode{height:0;padding:0;margin-bottom:0}
.solo #add-mode button{display:none}
#add-mode [aria-pressed=true]{color:var(--ink)}
#add-mode [aria-pressed=true]::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:var(--pill);box-shadow:0 1px 3px rgb(16 40 40/.16);transform-origin:0 0}
#chat{display:flex;flex-direction:column;gap:8px;margin:0;--teal:color-mix(in srgb,var(--brand2),#fff var(--lift))}
#chat #frequent{margin:0;padding:0}
#talk{display:flex;flex-direction:column;gap:6px;overflow-y:auto;overscroll-behavior:contain;padding:4px 0}
#talk>:first-child{margin-top:auto}
.me,.bot{flex:none;max-width:86%;padding:8px 13px;border-radius:18px;font-size:16px;line-height:1.35;overflow-wrap:anywhere}
.me{align-self:flex-end;margin-top:6px;border-bottom-right-radius:5px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:var(--on)}
.bot{align-self:flex-start;border-bottom-left-radius:5px;background:var(--card);box-shadow:var(--shade)}
.bot p+p{margin-top:6px}
.bot .off{text-decoration:line-through;color:var(--muted)}
#talk .day{flex:none;align-self:center;margin-top:8px;color:var(--muted);font-size:13px;font-weight:600}
#talk-lock{flex:none;align-self:center;margin:8px 0 2px;min-height:40px;border-radius:20px;color:var(--teal);font-size:15px;font-weight:600}
.bot small{display:block;color:var(--muted);font-size:14px}
.bot.wait{color:var(--muted);animation:wait 1.2s ease-in-out infinite alternate}
.bot.bad{background:color-mix(in srgb,#d9640d 11%,var(--card))}
.bot .acts{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 3px}
.bot .acts button{min-height:40px;padding:0 14px;border-radius:20px;background:var(--card);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--brand2) 45%,var(--card));color:var(--teal);font-size:15px;font-weight:600}
#cmds{display:flex;flex:none;gap:6px;overflow-x:auto;margin:0 -14px;padding:2px 14px;scrollbar-width:none}
#cmds button{display:flex;align-items:center;gap:7px;flex:none;min-height:44px;padding:4px 12px 4px 9px;background:color-mix(in srgb,var(--c) 10%,var(--card));color:color-mix(in srgb,var(--c),var(--ink) 45%);box-shadow:none;font-size:14px;line-height:1.15;text-align:left;white-space:nowrap}
#cmds svg{width:19px;height:19px}
#cmds b,#cmds small{display:block}
#cmds small{font-size:12px;opacity:.85}
#cmds [aria-pressed=true]{background:var(--c);color:#fff}
#say-form{display:flex;flex:none;gap:8px;padding-bottom:8px}
#say{flex:1;min-width:0;height:48px;padding:0 16px;resize:none;overflow:hidden;white-space:pre;line-height:48px;font-family:inherit;color:inherit;border:0;border-radius:24px;background:var(--card);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink) 14%,var(--card));outline:0;font-size:17px}
#say:focus{box-shadow:inset 0 0 0 2px var(--teal)}
#say::placeholder{color:var(--muted);opacity:.8}
#say-send{display:grid;place-items:center;flex:none;width:48px;height:48px;padding:0;border-radius:50%;background:linear-gradient(135deg,var(--brand),var(--brand2));color:var(--on)}
h1,h2,p,ul,ol,dl,dd,fieldset,em{margin:0;padding:0;border:0;font-style:normal;list-style:none}
input,button{font:inherit;color:inherit}
svg{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.hero{background:linear-gradient(135deg,var(--brand),var(--brand2));color:var(--on);border-radius:0 0 22px 22px;padding:calc(18px + env(safe-area-inset-top)) 20px 20px}
section:not(.hero),fieldset{padding:0 14px;margin-top:10px}
h2,legend{font-size:14px;font-weight:600;padding:0;margin:0 0 5px 2px}
h2 small{font-weight:400;color:var(--muted);font-size:13px;margin-left:4px}

body:has(>#login:not([hidden])){padding:0}
#login .hero{min-height:100vh;border-radius:0;padding:14vh 28px 0}
#login img{border-radius:18px;box-shadow:0 6px 20px rgb(0 0 0/.25);display:block}
#login h1{font-size:34px;line-height:1.15;margin:18px 0 8px}
#login label{display:block;margin:26px 0 6px;font-size:14px}
.duo{border-radius:22px;padding:11px 14px 12px}
.slip{display:grid;grid-template-columns:13fr 9fr;border-radius:15px;background:var(--card);color:var(--ink);box-shadow:0 4px 14px rgb(4 40 44/.28)}
.cell{position:relative;display:flex;align-items:center;gap:9px;height:50px;padding:0 12px;cursor:text}
.cell+.cell::before{content:"";position:absolute;left:0;top:12px;bottom:12px;width:1px;background:color-mix(in srgb,var(--ink) 14%,transparent)}
.cell::after{content:"";position:absolute;inset:auto 14px 0;height:3px;border-radius:3px 3px 0 0;background:color-mix(in srgb,var(--brand2),#fff var(--lift));transform:scaleX(0);transition:transform .22s}
.cell:focus-within::after{transform:none}
.cell i,.cell svg{flex:none;width:26px;height:26px;padding:5px;border-radius:8px;background:color-mix(in srgb,var(--brand2) 13%,var(--card));color:color-mix(in srgb,var(--brand2),#fff var(--lift))}
.cell i{padding:0;font:700 15px/26px Roboto,system-ui,sans-serif;text-align:center}
.cell .line{color:inherit;height:100%;font-size:18px}
.cell .line::placeholder{color:var(--muted);opacity:.85}
.line{width:100%;background:none;border:0;padding:0;font-size:20px;height:32px;color:var(--on);outline:0}
.line::placeholder{color:var(--on);opacity:.6;font-weight:400}
#amount{font-weight:700}
#code{background:rgb(255 255 255/.15);border-radius:12px;height:54px;padding:0 14px;letter-spacing:.04em}
#code:focus{box-shadow:0 0 0 2px var(--on)}

#description-clear{flex:none;display:grid;place-items:center;width:40px;height:44px;margin:0 -10px 0 -6px;padding:0;background:none;box-shadow:none;color:var(--muted)}
#description-clear svg{width:20px;height:20px;padding:0;background:none;color:inherit}
#description:placeholder-shown+button{display:none}
@keyframes wait{to{opacity:.55}}
#photo-big{padding:0;border:0;border-radius:16px;overflow:hidden;background:none;max-width:none;max-height:none}
#photo-big::backdrop{background:rgb(6 24 26/.7)}
#photo-big canvas{display:block;max-width:calc(100vw - 24px);max-height:calc(100vh - 84px);max-height:calc(100dvh - 84px)}

/* ── Hiện và ẩn ── Phần hiện dần thì chỉ cần nằm trong danh sách này; phần đổi chỗ thì xem "flow" trong client.ts.
   Màn hình đăng nhập và khoá hiện ra tức thì, không để thứ gì phía sau mờ dần. */
:is(#lock,#enrol,#login-code,.error,#slips-none,#slips-view,#slips-sum,#slip-note,#slip-again,#slip-choices,#slip-fields,#past-note,#lock-note,#lock-device,#lock-enrol,#month-fold){transition:opacity .22s ease-out,translate .22s ease-out,background .2s,color .2s}
@starting-style{:is(#lock,#enrol,#login-code,.error,#slips-none,#slips-view,#slips-sum,#slip-note,#slip-again,#slip-choices,#slip-fields,#past-note,#lock-note,#lock-device,#lock-enrol,#month-fold){opacity:0;translate:0 6px}}
.error:empty{display:none}
#toast,#tray,#trash{transition:opacity .2s,translate .2s,background .15s,color .15s,display .2s allow-discrete}
#toast[hidden]{opacity:0;translate:0 -14px}
#tray[hidden],#trash[hidden]{opacity:0;translate:0 12px}
@starting-style{#toast{opacity:0;translate:0 -14px}}
#cal,#past,#due-sheet,#photo-big{transition:opacity .18s,translate .18s,scale .18s,display .18s allow-discrete,overlay .18s allow-discrete}
:is(#cal,#past,#due-sheet,#photo-big):not(:popover-open){opacity:0;translate:0 24px;pointer-events:none}
#photo-big:not(:popover-open){translate:0 0;scale:.94}
:is(#cal,#past,#due-sheet,#photo-big)::backdrop{transition:opacity .18s,display .18s allow-discrete,overlay .18s allow-discrete;opacity:0}
:is(#cal,#past,#due-sheet,#photo-big):popover-open::backdrop{opacity:1}
@starting-style{:is(#cal,#past,#due-sheet,#photo-big):popover-open::backdrop{opacity:0}#photo-big:popover-open{opacity:0;scale:.94}}
body:has(>#login:not([hidden])) :is(#toast,#tray,#trash,#cal,#past,#due-sheet,#photo-big),.pane *,.sheet *{transition:none!important}
.leaving{position:fixed!important;margin:0!important;pointer-events:none;transition:none!important}
#spend .track i{transform-origin:0 0}
button{transition:transform .12s,background-color .2s,color .2s,box-shadow .2s,opacity .2s;min-height:44px;border:0;border-radius:12px;background:var(--card);box-shadow:var(--shade);padding:8px 18px;cursor:pointer}
button:active{transform:scale(.98)}
button:disabled{opacity:.55}
.main{display:block;width:calc(100% - 28px);margin:12px 14px 0;min-height:48px;border-radius:14px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:var(--on);font-weight:700;font-size:17px;box-shadow:0 4px 14px rgb(11 93 99/.3)}
#login .quiet{display:block;width:100%;margin-top:10px;background:none;color:var(--on);box-shadow:none;text-decoration:underline;text-underline-offset:3px}
.away body{visibility:hidden}
#login .main{width:100%;margin:16px 0 0;min-height:52px;background:#fff;color:#0b5d63}
.error{margin-top:14px;font-weight:600}

.quick{display:flex;gap:8px}
#frequent{display:flex;align-items:center;gap:8px}
#frequent-list{position:relative;flex:1;overflow-x:auto;margin:0 0 0 -14px;padding:4px 2px 6px 14px;scrollbar-width:none;touch-action:pan-x pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#frequent-list:empty::before{content:"Chưa có khoản hay dùng";color:var(--muted);font-size:14px;line-height:42px}
#frequent-list .held{opacity:.3;box-shadow:none}
#quick-add{display:grid;place-items:center;flex:none;width:42px;min-height:42px;padding:0;background:none;box-shadow:none;border:1.5px dashed color-mix(in srgb,var(--brand2) 55%,var(--bg));color:color-mix(in srgb,var(--brand2),#fff var(--lift))}
#quick-add svg{width:20px;height:20px}
.ghost{position:fixed;z-index:3;scale:1.05;pointer-events:none;box-shadow:0 0 0 2px var(--brand2),0 8px 20px rgb(10 40 40/.3)!important;transition:scale .15s,transform .15s}
.ghost.hot{scale:.8;transform:translateY(-52px);box-shadow:0 0 0 2px var(--bad),0 8px 20px rgb(10 40 40/.3)!important}
#trash{position:fixed;z-index:2;inset:auto 8px calc(8px + env(safe-area-inset-bottom));max-width:504px;height:88px;margin:0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;border:2px dashed color-mix(in srgb,var(--bad) 50%,var(--card));border-radius:20px;background:color-mix(in srgb,var(--bad) 8%,var(--card));color:var(--bad);font-size:14px;font-weight:600;box-shadow:0 6px 24px rgb(10 40 40/.2);}
#trash svg{width:30px;height:30px;overflow:visible;transition:scale .15s}
#trash .lid{transform-origin:19px 7px;transition:transform .15s}
#trash.hot{border-style:solid;border-color:var(--bad);background:var(--bad);color:var(--card)}
#trash.hot svg{scale:1.2}#trash.hot .lid{transform:rotate(28deg)}
#frequent-list button,.ghost{display:flex;align-items:center;gap:8px;flex:none;min-height:42px;padding:4px 14px 4px 8px;text-align:left;font-size:14px;line-height:1.2}
#frequent-list b,.ghost b{display:block}
#frequent-list small,.ghost small{color:var(--muted);font-size:13px}

.badge{display:grid;place-items:center;width:32px;height:32px;flex:none;border-radius:10px;background:color-mix(in srgb,var(--c) 14%,var(--card));color:color-mix(in srgb,var(--c),#fff var(--lift))}
.badge svg{width:19px;height:19px}
.dot{width:7px;height:7px;flex:none;border-radius:50%;background:var(--c)}
.badge .dot{width:11px;height:11px}

.food,.eat_out{--go:rotate(-14deg) scale(1.15)}.transport{--go:translateX(7px)}.income{--go:translateY(5px)}.invest{--go:translate(4px,-5px)}.force,.saving{--go:translateY(-5px)}.other_expense{--go:rotate(12deg) scale(1.1)}
.pick{position:relative}
.pick input{position:absolute;opacity:0}
.pick span{display:flex;align-items:center;justify-content:center;height:100%;cursor:pointer;text-align:center;line-height:1.15;transition:color .2s,box-shadow .25s,scale .15s}
.tiles .pick:active span{scale:.95}
.tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.tiles span{position:relative;isolation:isolate;overflow:hidden;flex-direction:column;gap:2px;min-height:54px;padding:5px 2px;border-radius:13px;background:var(--card);box-shadow:var(--shade);font-size:13px}
.tiles svg{color:color-mix(in srgb,var(--c),#fff var(--lift));transition:color .2s,background .2s}
.tiles span::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:linear-gradient(140deg,color-mix(in srgb,var(--c),#fff 12%),var(--c));opacity:0;transform:scale(.5);transition:opacity .2s,transform .28s cubic-bezier(.3,1.25,.5,1)}
.tiles input:checked+span::before{opacity:1;transform:none}
.tiles input:checked+span{color:#fff;font-weight:600;box-shadow:0 4px 12px color-mix(in srgb,var(--c) 35%,transparent)}
.tiles input:checked+span svg{color:#fff}
.segment{isolation:isolate;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:3px;border-radius:13px;background:var(--track)}
.five{grid-template-columns:1.05fr .95fr 1.05fr 1.2fr 1.1fr}
.segment span{position:relative;gap:4px;min-height:38px;border-radius:10px;font-size:14px;color:var(--muted)}
.five span{font-size:13px;letter-spacing:-.01em}
.segment input:checked+span{color:var(--ink);font-weight:600}
.segment input:checked+span::before,nav a[aria-current]::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:var(--pill);box-shadow:var(--shade);transform-origin:0 0}
.pick input:focus-visible+span,button:focus-visible,nav a:focus-visible{outline:3px solid var(--brand2);outline-offset:2px}
/* legend chỉ thành phần tử flex khi có float. */
#days{display:flex;align-items:center;gap:12px;margin-top:18px}
#days legend{float:left;margin:0 0 0 2px}
#days .segment{flex:1}
#cal{position:fixed;inset:auto 8px calc(8px + env(safe-area-inset-bottom));width:auto;max-width:420px;margin:0 auto;padding:12px 12px 14px;border:0;border-radius:22px;background:var(--card);color:var(--ink);box-shadow:0 0 0 1px var(--rule),0 12px 40px rgb(6 30 32/.28)}
#cal::backdrop{background:rgb(6 24 26/.35)}
.cal-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.cal-head b{font-size:16px}
.cal-head button{display:grid;place-items:center;width:42px;min-height:42px;padding:0;border-radius:50%;background:none;box-shadow:none;color:color-mix(in srgb,var(--brand2),#fff var(--lift))}
.cal-head svg{width:22px;height:22px}
.cal-week,#cal-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));justify-items:center}
.cal-week{padding-bottom:4px;color:var(--muted);font-size:12px;font-weight:600}
#cal-days button{width:42px;height:42px;min-height:0;padding:0;border-radius:50%;background:none;box-shadow:none;font-size:15px}
#cal-days .later{color:var(--muted)}
#cal-days .out{color:var(--muted);opacity:.5}
#cal-days .today{color:color-mix(in srgb,var(--brand2),#fff var(--lift));font-weight:700;box-shadow:inset 0 0 0 1.5px currentColor}
#cal-days [aria-current]{background:linear-gradient(140deg,var(--brand2),var(--brand));color:var(--on);font-weight:700;opacity:1;box-shadow:0 3px 10px rgb(11 93 99/.35)}
#entries li{padding:0}
#entries li+li{border-top:1px solid var(--rule)}
#entries button{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;padding:6px 0;border-radius:0;background:none;box-shadow:none;text-align:left}
#entries .grow b,#past-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
#entries small,#past small{display:block;color:var(--muted);font-size:13px}
#entries .sum{flex:none;font-weight:600;font-variant-numeric:tabular-nums}
#entries :is(.undone,.removed) .grow b,#entries :is(.undone,.removed) .sum{color:var(--muted);text-decoration:line-through}
#entries-more{width:100%;margin-top:6px;background:var(--track);box-shadow:none;font-size:14px}
#past,#due-sheet{position:fixed;inset:auto 8px calc(8px + env(safe-area-inset-bottom));width:auto;max-width:504px;max-height:78vh;overflow-y:auto;overscroll-behavior:contain;margin:0 auto;padding:14px 16px 16px;border:0;border-radius:22px;background:var(--card);color:var(--ink);box-shadow:0 0 0 1px var(--rule),0 12px 40px rgb(6 30 32/.28)}
#past::backdrop,#due-sheet::backdrop{background:rgb(6 24 26/.35)}
.past-head{display:flex;align-items:center;gap:12px}
#past-title{font-size:17px}
#past-close{display:grid;place-items:center;flex:none;width:44px;padding:0;margin-right:-10px;background:none;box-shadow:none;color:var(--muted)}
/* Màu cam của đoạn từ ngày chốt tới hạn trả: khoản này nằm bên kia ngày chốt. */
.unposted{display:inline-flex;align-items:center;gap:4px;margin-left:7px;padding:1px 8px 1px 5px;border-radius:10px;background:color-mix(in srgb,#d9640d 14%,var(--card));color:color-mix(in srgb,#a34a06,#fff var(--lift));font-size:12px;font-weight:600;line-height:18px;white-space:nowrap;vertical-align:middle}
.unposted svg{width:13px;height:13px;stroke-width:2.2}
#past-mark{display:flex;align-items:center;gap:12px;margin-top:12px;padding:10px 12px;border-radius:14px;background:var(--track);font-weight:600;cursor:pointer;transition:background .2s}
#past-mark small{font-weight:400}
#past-mark svg{flex:none;width:22px;height:22px;color:var(--muted);transition:color .2s}
#past-mark:has(:checked){background:color-mix(in srgb,#d9640d 14%,var(--card))}
#past-mark:has(:checked) svg{color:color-mix(in srgb,#a34a06,#fff var(--lift))}
#past #past-mark :checked{background:#d9640d}
#owe{margin-top:8px;padding:10px 12px;border-radius:14px;background:var(--track);transition:background .2s}
#owe.on{background:var(--owe-bg)}
#owe [hidden]{display:none}
.owe-line{display:flex;align-items:center;gap:12px;cursor:pointer}
.owe-line svg{flex:none;width:22px;height:22px;color:var(--muted);transition:color .2s}
#owe.on svg{color:var(--owe)}
#past #owe-on:checked{background:#a8327a}
#owe-more>*{margin-top:10px}
#owe-amount,#owe-other{min-width:0;height:44px;padding:0 12px;border:0;border-radius:12px;background:var(--card);font-size:16px}
#owe-amount{flex:none;width:136px;text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.owe-names{display:flex;flex-wrap:wrap;gap:8px}
#owe-names{display:contents}
#owe-other{flex:2 1 96px;width:96px}
#owe button{min-height:44px;padding:0 14px;border-radius:12px;background:var(--card);box-shadow:none;color:var(--ink);font-size:15px;font-weight:600}
#owe-names button{flex:1 1 auto;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#owe-names [aria-pressed=true]{color:var(--owe);box-shadow:inset 0 0 0 2px var(--owe)}
#owe #owe-pay{width:100%;background:#8a2b62;color:#fff}
#owe-unpay{width:100%;margin-top:10px}
#owe :disabled{opacity:.55}
#owing{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;margin:8px 0 4px;padding:6px 12px;border-radius:12px;background:var(--owe-bg);box-shadow:none;color:var(--owe);font-size:14px;font-weight:600;text-align:left}
#owing[hidden]{display:none}
#owing svg{flex:none;width:18px;height:18px}
#owing small{flex:none;text-decoration:underline;text-underline-offset:3px}
.unposted.owe{white-space:normal;background:var(--owe-bg);color:var(--owe)}
.unposted.owe.paid{background:var(--track);color:var(--muted)}
#due-sheet .later+small{margin-top:10px}
#due-sheet .later{display:flex;align-items:center;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--rule)}
#due-sheet .later .unposted{margin:0}
#due-sheet .later small{flex:1}
#past-note{margin:8px 0 0;padding:9px 12px;border-radius:12px;background:var(--track);font-size:14px}
#past-note:empty{display:none}
#settings{padding:calc(18px + env(safe-area-inset-top)) 14px 14px}
#settings h1{padding:0 2px 12px;font-size:20px;line-height:1.2}
#due-card{margin-bottom:14px}
#due-card h2{margin:0 0 4px;font-size:16px}
#due:empty{min-height:289px}
#due-set:empty{min-height:239px}
#due-card,#lock-form{padding:16px;border-radius:18px;background:var(--card);box-shadow:var(--shade)}
#lock-note{margin-top:8px;font-size:14px;font-weight:600}
#lock-note:empty{display:none}
.lock-row{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:56px;padding:6px 0;border-bottom:1px solid var(--rule)}
.lock-row small{display:block;color:var(--muted);font-size:13px}
#lock-minutes{flex:none;width:76px;height:44px;border:0;border-radius:12px;background:var(--track);text-align:center;font-size:18px;font-weight:700}
#lock-form input{transition:opacity .2s,background .2s}
#lock-form :disabled{opacity:.45}
#lock-pages{margin:14px 0 0;padding:0;border:0}
#lock-pages legend{padding:0;font-size:14px;font-weight:600;color:var(--muted)}
#lock-pages .lock-row{min-height:48px}
#lock-pages small{display:block;padding:8px 0;color:var(--muted);font-size:13px;border-bottom:1px solid var(--rule)}
:is(#lock-form,#past) [role=switch]{appearance:none;flex:none;position:relative;width:50px;height:30px;margin:0;border-radius:15px;background:color-mix(in srgb,var(--ink) 28%,var(--card));cursor:pointer;transition:background .2s}
:is(#lock-form,#past) [role=switch]::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;transition:translate .2s}
:is(#lock-form,#past) [role=switch]:checked{background:var(--brand2)}
:is(#lock-form,#past) [role=switch]:checked::after{translate:20px}
:is(#lock-form,#past) :is([role=switch],#lock-minutes):focus-visible{outline:3px solid var(--brand2);outline-offset:2px}
#lock-enrol{flex:none;background:var(--track);box-shadow:none;font-size:14px;font-weight:600}
#lock-save{width:100%;margin:14px 0 0}
#past-note.bad{color:var(--bad);font-weight:600}
#past-steps{margin-top:10px}
#past-steps li{position:relative;display:flex;align-items:center;gap:10px;min-height:52px;padding:6px 0 6px 22px;font-size:15px;line-height:1.3}
#past-steps li::before{content:"";position:absolute;left:3px;top:21px;width:9px;height:9px;border-radius:50%;background:color-mix(in srgb,var(--brand2),#fff var(--lift))}
#past-steps li::after{content:"";position:absolute;left:7px;top:34px;bottom:-17px;width:1px;background:var(--rule)}
#past-steps li:last-child::after{display:none}
#past-steps .bad::before{background:var(--bad)}
#past-steps button{flex:none;min-height:44px;padding:0 13px;border-radius:22px;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--brand2) 45%,var(--card));color:color-mix(in srgb,var(--brand2),#fff var(--lift));font-size:14px;font-weight:600}
/* Luôn chừa sẵn chỗ cho thanh khoản chờ một dòng (45px): thanh hiện hay ẩn thì nút Lưu vẫn đứng yên. */
#save{margin-top:24px;transition:bottom .2s;position:sticky;bottom:calc(58px + max(45px,var(--tray,0px)) + env(safe-area-inset-bottom))}

#month h1{font-size:16px;font-weight:500;opacity:.9}
.total{font-size:42px;font-weight:700;line-height:1.15;letter-spacing:-.02em}
/* Vùng bấm 44px nhưng không đẩy dòng chữ cao thêm. */
.eye-line{display:flex;align-items:center}
.eye{display:inline-grid;place-items:center;flex:none;width:44px;height:44px;margin:-12px 0;padding:0;border-radius:22px;background:none;box-shadow:none;color:inherit;vertical-align:middle}
.eye svg{width:20px;height:20px}
.eye .slash{opacity:0}
.eye[aria-pressed=true] .slash{opacity:1}
.card .eye{margin-top:-20px;color:var(--muted)}
#compare{display:inline-block;margin-top:10px;padding:6px 12px;border-radius:10px;background:rgb(255 255 255/.15);font-size:14px}
#compare:empty{display:none}
section.card{margin:12px 14px 0;padding:14px 16px;border-radius:18px;background:var(--card);box-shadow:var(--shade)}
.card h2{font-size:16px;margin:0 0 8px}
.card li,.rows>div{display:flex;align-items:center;gap:12px;padding:8px 0}
.grow{flex:1}
.pair{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex:1}
.pair b{flex:none;white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums}
.track{height:7px;margin-top:5px;border-radius:4px;background:var(--track)}
.track i{display:block;height:100%;min-width:4px;border-radius:4px;background:color-mix(in srgb,var(--brand2),#fff calc(var(--lift)*.7))}
.dues li{padding:0}
#due li+li,#due-set li+li{border-top:1px solid var(--rule)}
#due .note{padding:10px 0 0}
.due-row{display:flex;align-items:center;gap:12px;width:100%;min-height:59px;padding:8px 0;border-radius:0;background:none;box-shadow:none;text-align:left}
.due-row b{font-weight:600}
.due-row .sum{flex:none;font-variant-numeric:tabular-nums}
.due-row small,.dues small,#due-sheet small{display:block;color:var(--muted);font-size:13px}
.dues small.soon{color:var(--bad);font-weight:600}
.turn{flex:none;width:8px;height:8px;margin-right:4px;border:solid var(--muted);border-width:0 2px 2px 0;transform:rotate(-45deg)}
#due-set .turn{margin-top:-4px;transform:rotate(45deg)}
#due-set [aria-expanded=true] .turn{margin-top:4px;transform:rotate(225deg)}
.due-edit{padding-bottom:14px}
.due-edit .lock-row{min-height:52px;border:0}
.due-edit input{flex:none;width:64px;height:44px;border:0;border-radius:12px;background:var(--track);text-align:center;font-size:18px;font-weight:700;outline:0}
.due-edit input:focus{box-shadow:0 0 0 2px var(--brand2)}
.due-edit .segment{margin-top:6px}
.due-edit .segment button{min-height:42px;padding:0 4px;border-radius:10px;background:none;box-shadow:none;color:var(--muted);font-size:14px}
.due-edit .segment [aria-pressed=true]{background:var(--pill);color:var(--ink);font-weight:600;box-shadow:var(--shade)}
.due-say{margin-top:12px;padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--brand2) 10%,var(--card));font-size:14px}
#due-name{font-size:17px}
.period{padding:14px 0 0}
.period+small{margin-top:14px}
.period .track{position:relative;height:8px;margin:8px 0 5px;background:color-mix(in srgb,#d9640d 32%,var(--card))}
.period .track i{border-radius:4px 0 0 4px}
.period .track em{position:absolute;top:-4px;width:4px;height:16px;margin-left:-2px;border-radius:2px;background:var(--ink);box-shadow:0 0 0 2px var(--card)}
.period>:last-child{display:flex;justify-content:space-between}
.due-go{width:100%;margin-top:14px;background:var(--track);box-shadow:none;font-size:14px;font-weight:600}
.foot{display:flex;gap:8px;padding-bottom:20px!important}
.foot button{flex:1}

nav{position:fixed;inset:auto 0 0;display:flex;background:var(--card);box-shadow:0 -1px 0 var(--rule);padding-bottom:env(safe-area-inset-bottom)}
nav a{position:relative;transition:color .2s;flex:1 1 auto;white-space:nowrap;height:36px;margin:4px;border-radius:12px;display:flex;align-items:center;justify-content:center;gap:7px;color:var(--muted);text-decoration:none;font-size:14px}
nav a svg{width:20px;height:20px}
nav a[aria-current]::before{background:color-mix(in srgb,var(--brand2) 12%,var(--card));box-shadow:none}
nav a[aria-current]{color:color-mix(in srgb,var(--brand2),#fff var(--lift));font-weight:600}
#tray{position:fixed;inset:auto 8px calc(52px + env(safe-area-inset-bottom));max-width:504px;margin:0 auto;padding:0 10px;overflow:hidden;border-radius:14px;background:var(--card);box-shadow:0 0 0 1px var(--rule),0 6px 20px rgb(10 40 40/.16);--c:var(--brand2);font-size:14px;line-height:1.2}
#tray.ok{--c:#15803d}#tray.warn{--c:#d9640d}
#tray.warn{background:color-mix(in srgb,var(--c) 7%,var(--card));box-shadow:0 0 0 1px color-mix(in srgb,var(--c) 35%,var(--card)),0 6px 20px rgb(10 40 40/.16)}
#tray .track{margin:0 -10px;border-radius:0;height:3px;background:color-mix(in srgb,var(--c) 18%,var(--card))}
#tray .track i{border-radius:0 3px 3px 0;background:var(--c);transition:width .4s}
/* Mọi dòng cao đúng 42px dù có nút hay không: khoản đổi trạng thái thì thanh không nhích. */
#tray-line,#tray-list li{display:flex;align-items:center;gap:8px;min-height:42px;padding:2px 0}
#tray-list{max-height:35vh;overflow-y:auto}
#tray-list li{border-top:1px solid color-mix(in srgb,var(--ink) 9%,transparent)}
#tray small{color:var(--muted);font-size:13px}
#tray .badge{width:28px;height:28px;border-radius:9px}#tray .badge svg{width:17px;height:17px}
#tray .what{flex:1;overflow-wrap:anywhere}
#tray .what b{font-weight:600;margin-right:6px}
#tray .cut:not(.full){display:flex;align-items:baseline}
#tray .cut:not(.full)>*{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#tray .cut:not(.full)>small{flex:none}
#tray .cut:not(.full)>.why{flex:1 1 0;min-width:40%}
#tray .mark{display:grid;place-items:center;width:20px;height:20px;margin:0 4px;flex:none;border-radius:50%;background:var(--c);color:#fff;font:700 13px/1 system-ui}
#tray.ok .mark::before{content:"✓"}#tray.warn .mark::before{content:"!"}
#tray.busy .mark{background:none;border:2.5px solid color-mix(in srgb,var(--c) 25%,var(--card));border-top-color:var(--c);animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
#tray button{flex:none;min-height:36px;padding:0 11px;border-radius:18px;background:var(--card);color:color-mix(in srgb,var(--brand2),#fff var(--lift));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--brand2) 45%,var(--card));font-weight:600;white-space:nowrap}
#tray .cross{display:grid;place-items:center;width:34px;padding:0;margin-left:-2px;background:none;box-shadow:none;color:var(--muted)}
#tray .cross svg,#tray .binned svg{width:20px;height:20px;overflow:visible}
#tray .lid{transform-origin:19px 7px;transition:transform .15s}
#tray .cross:active{color:var(--bad)}#tray .cross:active .lid{transform:rotate(28deg)}
@media(hover:hover){#tray .cross:hover{color:var(--bad)}#tray .cross:hover .lid{transform:rotate(28deg)}}
#tray .binned{display:grid;place-items:center;width:28px;height:28px;flex:none;color:var(--bad);animation:shake .3s calc(var(--delay) + .4s) both}
#tray .binned .lid{animation:lid .5s var(--delay) both}
#tray .gone b{display:inline-block;color:var(--muted);transform-origin:0 50%;background:linear-gradient(var(--bad),var(--bad)) 0 55%/0 2px no-repeat;animation:strike .35s var(--delay) forwards}
#tray .back{position:relative;overflow:hidden}
#tray .back::after{content:"";position:absolute;inset:auto 0 0;height:3px;background:var(--brand2);transform-origin:0 0;animation:drain 3.5s var(--delay) linear both}
@keyframes lid{0%,60%{transform:rotate(38deg)}to{transform:none}}
@keyframes shake{25%{transform:rotate(-9deg)}60%{transform:rotate(7deg)}to{transform:none}}
@keyframes strike{to{background-size:100% 2px;opacity:.75}}
@keyframes drain{to{transform:scaleX(0)}}
/* Bề rộng cố định, và các dòng dưới chừa đúng chỗ của nút +n: tiền với thùng rác mới thẳng cột. */
#tray .sum{min-width:52px;padding:0 5px}
#tray-list li{padding-right:52px}
#tray .more{display:flex;align-items:center;justify-content:center;gap:5px;width:44px;min-height:28px;padding:0;background:color-mix(in srgb,var(--c) 14%,var(--card));color:color-mix(in srgb,var(--c),var(--ink) 25%);box-shadow:none}
#tray .more::after{content:"";width:6px;height:6px;margin-top:3px;border:solid currentColor;border-width:2px 0 0 2px;transform:rotate(45deg)}
#tray .more.open::after{margin-top:-3px;transform:rotate(225deg)}
@media(prefers-reduced-motion:reduce){button,input,label,:is(#toast,#tray,#trash,#cal,#past,#due-sheet,#photo-big,#lock-form *),:is(#cal,#past,#due-sheet,#photo-big)::backdrop,#month-fold,:is(#login,#inbox,#past,#due-sheet) *,#inbox,#chat,#save,.cell::after,.pick span,.tiles svg,.tiles span::before,nav a{transition:none!important}#tray .mark{animation:none!important}#tray .track i{transition:none}#tray .binned,#tray .binned .lid,#slip-note.busy,.day-wait,.bot.wait{animation:none}}
#toast{position:fixed;z-index:1;left:14px;right:14px;top:calc(12px + env(safe-area-inset-top));max-width:492px;margin:0 auto;padding:14px 16px;border-radius:14px;background:var(--ink);color:var(--bg);box-shadow:0 8px 28px rgb(0 0 0/.28)}
#toast:has(button){display:flex;align-items:center;gap:12px}
#toast button{flex:none;margin-left:auto;min-height:36px;padding:0 14px;background:color-mix(in srgb,var(--bg) 18%,var(--ink));color:inherit;box-shadow:none;font-weight:600}
@media(max-width:380px){#tray .badge{display:none}#tray button{padding:0 9px}.five span{font-size:12px;gap:3px}.dot{width:6px;height:6px}}
@media(max-height:700px){#save{margin-top:24px}.tiles span{flex-direction:row;justify-content:flex-start;text-align:left;gap:6px;min-height:42px;padding:3px 5px 3px 8px}.tiles svg{width:18px;height:18px}}
@media(max-height:700px) and (max-width:899px){:root:not(.tall) #add-mode{margin-top:calc(5px + env(safe-area-inset-top));margin-bottom:5px}:root:not(.tall) #add-mode button{min-height:32px}#groups legend{display:none}.tiles span{min-height:40px}#days{margin-top:10px}#save{margin-top:14px}}
@media(max-height:639px){#days{margin-top:10px}#save{margin-top:14px}}
@media(min-height:780px) and (max-width:899px){
section:not(.hero),fieldset{margin-top:11px}
.tiles span{min-height:66px;gap:4px}
.tiles svg{width:32px;height:32px;padding:6px;border-radius:10px;background:color-mix(in srgb,var(--c) 12%,var(--card))}
.tiles input:checked+span svg{background:rgb(255 255 255/.2)}
.segment span{min-height:42px}
#days{margin-top:18px}
#save{margin-top:22px}
}
/* Điện thoại: tab Ảnh vừa đúng một màn hình, tấm ảnh lấy phần còn lại sau các ô và nút. Ghim bốn cạnh chứ không
   tính bằng dvh: trang đã cài trên máy thật (Android) có 100dvh dài hơn phần nhìn thấy khoảng 56px. */
@media(max-width:899px){
#inbox{transition:bottom .2s}
/* Lúc gõ: --rise là đoạn ô tin nhắn phải nhích lên để đứng trên bàn phím, --pan là đoạn trình duyệt đẩy trang lên;
   client.ts đo. Cả khung chat trượt lên dưới thanh chọn kiểu, đoạn đệm giữ cho tin đầu vẫn cuộn tới được. Đệm phải là một
   phần tử trong khung tin: để ở padding thì khung không co nhỏ hơn đệm được, và đẩy ô tin nhắn ra khỏi màn hình. */
.typing :is(nav,#tray){visibility:hidden}
#add,#talk,:is(html,body):has(#add:not([hidden])){touch-action:pan-y}
#add.chatting{position:fixed;inset:0 0 calc(44px + var(--tray,0px) + env(safe-area-inset-bottom));display:flex;flex-direction:column}
.chatting #add-mode{flex:none;z-index:1;translate:0 var(--pan,0px)}
.chatting #add-mode::after{content:"";position:absolute;z-index:-2;inset:-100vh -14px -8px;background:var(--bg)}
.chatting #add-mode::before{content:"";position:absolute;z-index:-1;inset:0;border-radius:inherit;background:var(--track)}
.chatting #chat{position:relative;top:var(--pan,0px);flex:1;min-height:0;translate:0 calc(-1*var(--rise,0px));transition:translate .285s cubic-bezier(.2,0,0,1) -32ms}
/* Trên là đúng thời gian và nhịp bàn phím Android trượt. Tin báo tới trang trễ chừng hai khung hình, nên bắt đầu từ giữa chừng. */
.chatting #talk{flex:1;min-height:0;margin-top:min(0px,var(--rise,0px))}
.chatting #talk::before{content:"";flex:none;height:calc(max(0px,var(--rise,0px)) + var(--pan,0px))}
#add.sliding{overflow-x:clip}
.solo #add-mode::after{bottom:0}
/* Vuốt sang tab Ảnh: hai trang nằm chồng nhau, chỉ phần bên trong dịch ngang nên khung trang không bị nới. */
#inbox.sliding{overflow-x:hidden;pointer-events:none}
#inbox.sliding>*{transform:translateX(var(--sweep,100vw))}
#add.pane{position:fixed;inset:0;overflow:hidden;pointer-events:none}
#add.pane.chatting{bottom:calc(44px + env(safe-area-inset-bottom))}
#inbox{position:fixed;inset:0 0 calc(44px + var(--tray,0px) + env(safe-area-inset-bottom));display:flex;flex-direction:column;overflow-y:auto}
#inbox>*{flex-shrink:0}
#slip-act{bottom:0}
#slip{flex:1 0 auto;display:flex;flex-direction:column}
#slip-pic{flex:1 1 56px;max-height:calc((min(100vw,520px) - 28px)*var(--tall,2))}
#slip:has(#slip-cats:not(.few)) #slip-pic{flex-basis:0;min-height:0}
#inbox>header:has(#slips-view:not([hidden])) .slips-add{width:44px;padding:0;justify-content:center}
#inbox>header:has(#slips-view:not([hidden])) .slips-add span{display:none}
/* Số tờ đã có ở thanh dưới, nhường chỗ cho nút đổi cách xem. */
#inbox>header:has(#slips-view:not([hidden])) h1{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#inbox:has(.sheet,.day-gone){overflow-x:hidden}
}
@media(max-width:350px){
#slip-amount{font-size:26px}
#slip-amount.long{font-size:21px}
#slip-sources button{font-size:10.5px}
#slip-cats:not(.few) svg{display:none}
#slip-cats:not(.few) button{justify-content:center;text-align:center}
#slip-ok{font-size:15px}
}
/* Bốn mục nằm vừa một hàng trên điện thoại hẹp. */
@media(max-width:430px){nav a{margin:4px 2px;gap:5px;font-size:13px}nav a svg{width:18px;height:18px}}
@media(min-width:560px){nav{border-radius:18px 18px 0 0}#add .hero,#month .hero{margin-top:14px;border-radius:22px}}
@media(hover:hover){#cal button:not([aria-current]):hover{background:color-mix(in srgb,var(--brand2) 12%,var(--card));filter:none}button:not(:disabled):hover,.tiles span:hover{filter:brightness(.96)}}
@media(min-width:900px){
body{padding:0 0 max(45px,var(--tray,0px))}
body:has(>#add:not([hidden])){display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:24px;align-items:start;max-width:1240px;margin:0 auto;padding:24px 24px calc(24px + max(45px,var(--tray,0px)))}
#add,#month{width:100%;max-width:none;margin:0}
#tabs{position:static;order:-1;grid-column:1/-1;width:380px;margin:0 auto;border-radius:16px;box-shadow:var(--shade)}
#tab-thang:not(.alone){display:none}
/* Nút ẩn/hiện nằm cùng hàng với thanh chọn trang, đứng yên một chỗ dù đang ẩn hay hiện. */
#tabs,#month-fold{grid-row:1}
#add,#month{grid-row:2}
#month-fold{grid-column:1/-1;justify-self:end;display:flex;align-items:center;gap:7px;padding:8px 14px;color:color-mix(in srgb,var(--brand2),#fff var(--lift));font-size:14px;font-weight:600}
#month-fold svg{width:20px;height:20px}
body:has(>#month[hidden])>#add{grid-column:1/-1;justify-self:center;max-width:560px}
/* Thanh chờ nằm ở khoảng trống bên phải, không đè lên nút Lưu. */
body:has(>#add:not([hidden])):has(>#month[hidden])>#tray{right:16px;width:min(460px,50vw - 304px)}
body:has(>:is(#inbox,#settings):not([hidden])),body:has(>#add[hidden]):has(>#month:not([hidden])),body:has(>#login:not([hidden])):has(>#tabs:not([hidden])){display:flex;flex-direction:column;padding:24px 24px max(45px,var(--tray,0px))}
#inbox{position:relative;width:100%;max-width:940px;padding:24px 0 0}
#inbox:has(.sheet){overflow-x:clip}
#slip-days{display:grid;grid-template-columns:repeat(auto-fit,minmax(400px,1fr));align-items:start;gap:18px 24px}
#slip-days:has(>:only-child){grid-template-columns:minmax(0,620px)}
.day .day-head{margin-top:0}
#slips-view button{padding:0 16px;font-size:14px}
#settings{width:100%;max-width:560px;padding:24px 0 0}
#add[hidden]~#month{max-width:820px;margin:24px auto 0}
#login{width:100%}
#inbox h1,#settings h1{font-size:28px}
#due-card,#lock-form{padding:22px 24px}
#inbox>header{margin-bottom:6px}
#slip{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr)}
#slip-pic{height:clamp(360px,100vh - 335px,600px);padding:20px}
#slip-pic canvas{width:auto;height:auto;max-width:100%;max-height:100%;margin:auto;border-radius:12px;object-fit:contain;box-shadow:0 8px 24px rgb(16 40 40/.2)}
.slip-body{align-content:center;padding:28px}
.slip-body,#slip-fields{gap:12px}
#slip-sources button,#slip-cats.few button{font-size:13px}
#slip-act{position:static;justify-content:flex-end;margin:0;padding:10px 0;background:none}
#slip-ok{flex:none;padding:0 34px}
#add .hero,#month .hero{margin:0}
#add-mode{margin:0 0 14px}
#add-mode button{min-height:40px}
#add #chat{margin:0}
#talk{height:clamp(180px,100vh - 500px,520px)}
#cmds{flex-wrap:wrap;overflow:visible;margin:0;padding:0}
.duo{padding:20px}
#add section:not(.hero),fieldset{padding:0;margin-top:18px}
#frequent{align-items:flex-start}
#frequent-list{flex-wrap:wrap;overflow:visible;margin:0;padding:0}
#trash{max-width:360px;bottom:16px}
#cal{inset:auto;width:316px;margin:0;border-radius:18px}
#cal::backdrop{background:none}
#past,#due-sheet{inset:0;width:460px;height:fit-content;margin:auto}
#entries{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:28px}
#entries li:nth-child(2){border-top:0}
#entries-more{width:auto}
#cal-days button{width:38px;height:38px}
.tiles span{min-height:64px;font-size:14px}
.segment span{min-height:44px}
.five span{font-size:clamp(12px,1.15vw,14px)}
#tray{margin:0;inset:auto max(24px,calc(50vw - 596px)) 16px auto;width:460px;border-radius:14px;overflow:hidden;box-shadow:0 8px 28px rgb(0 0 0/.25)}
.main{width:100%;margin:20px 0 0}
#days{margin-top:24px}
#save{position:static;margin-top:24px}
#month{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}
#month .hero,.wide{grid-column:1/-1}
section.card{margin:0;padding:18px 20px}
.rows{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.rows .pair{display:block}
.rows .pair b{display:block}
.wide{order:1}
.foot{order:2;grid-column:1/-1;justify-content:flex-end;margin:0!important;padding:0!important}
.foot button{flex:none}
#login{max-width:460px;padding-top:12vh}
#login .hero{min-height:0;border-radius:24px;padding:40px 36px}
}
@media(min-width:900px) and (max-width:1199px){
/* Bên phải không đủ chỗ: thanh chờ ở giữa, cuối trang đã chừa chỗ cho nó. */
body:has(>#add:not([hidden])):has(>#month[hidden])>#tray{inset:auto 0 16px;width:460px;margin:0 auto}
}
@media(min-width:900px) and (max-width:1149px){#month{display:block}section.card,.foot{margin-top:16px!important}}
`;
