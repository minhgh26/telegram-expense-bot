import { CATEGORIES, DEFERRED_SOURCES } from '../config';
import { DEFERRED_ALLOWED } from '../parse/message';

const THEME = '#0b5d63';

const radios = (name: string, items: [value: string, label: string, attrs?: string][]) =>
  items.map(([value, label, attrs = ''], i) =>
    `<label class="pick"><input type="radio" name="${name}" id="${name}-${value || 'none'}" value="${value}"${i ? '' : ' checked'}${attrs}><span>${label}</span></label>`,
  ).join('');

/** "Thẻ HSBC" → "HSBC", "Ví trả sau ZaloPay" → "ZaloPay": năm nút nằm vừa một hàng. */
const shortSource = (label: string) => label.replace(/^(Thẻ|Ví trả sau) /, '');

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
    <h1>Chi tiêu</h1>
    <p>Gửi <b>/web</b> cho bot trên Telegram, chép mã rồi dán vào đây.</p>
    <label for="code">Mã đăng nhập</label>
    <input id="code" class="line" maxlength="20" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" placeholder="XXXX-XXXX-XXXX" required>
    <button class="main">Đăng nhập</button>
    <p id="login-error" class="error" role="alert"></p>
  </form>
</main>

<main id="add" hidden>
  <form id="entry-form" autocomplete="off">
    <section class="hero duo">
      <div><label for="amount">Số tiền (40 = 40k)</label>
      <input id="amount" class="line" maxlength="20" autocapitalize="off" spellcheck="false" placeholder="vd. 40k" required></div>
      <div><label for="description">Mô tả</label>
      <input id="description" class="line" maxlength="120" placeholder="vd. ăn trưa" required></div>
    </section>
    <section id="frequent" hidden>
      <h2>Hay ghi, bấm là lưu luôn</h2>
      <div id="frequent-list" class="quick"></div>
    </section>
    <fieldset><legend>Nhóm</legend><div class="picks">${
  radios('category', Object.entries(CATEGORIES).map(([k, c]) =>
    [k, c.label, DEFERRED_ALLOWED.has(k as never) ? ' data-deferred' : '']))
}</div></fieldset>
    <fieldset id="sources"><legend>Trả bằng</legend><div class="picks five">${
  radios('source', [['', 'Trả ngay'], ...Object.entries(DEFERRED_SOURCES)
    .map(([k, s]): [string, string] => [k, shortSource(s.label)])])
}</div></fieldset>
    <fieldset><legend>Ngày</legend><div class="picks">${
  radios('day', [['0', 'Hôm nay'], ['1', 'Hôm qua'], ['other', 'Ngày khác']])
}</div><input type="date" id="date" aria-label="Chọn ngày" hidden></fieldset>
    <div id="choices" hidden><p>Bạn muốn ghi bao nhiêu?</p><div id="choice-list" class="quick"></div></div>
    <button class="main" id="save">Lưu</button>
  </form>
</main>

<main id="month" hidden>
  <section class="hero">
    <h1 id="month-title">Tháng này</h1>
    <p id="total" class="total">…</p>
    <p id="compare"></p>
  </section>
  <section><h2>Theo nhóm</h2><ul id="spend" class="bars"></ul><dl id="others" class="rows"></dl></section>
  <section><h2>Thẻ và ví chưa trả</h2><ul id="due" class="dues"></ul></section>
  <section class="foot"><button id="reload" type="button">Tải lại</button><button id="logout" type="button">Đăng xuất</button></section>
</main>

<p id="toast" role="status" hidden></p>
<nav id="tabs" hidden><a href="#ghi" id="tab-ghi">Ghi khoản</a><a href="#thang" id="tab-thang">Tháng này</a></nav>
</body>
</html>
`;

export const MANIFEST = JSON.stringify({
  id: '/web', name: 'Chi tiêu', short_name: 'Chi tiêu', lang: 'vi',
  start_url: '/web#ghi', scope: '/web', display: 'standalone',
  background_color: THEME, theme_color: THEME,
  icons: [192, 512].map((n) => ({
    src: `/web/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable',
  })),
  shortcuts: [['Ghi khoản', 'ghi'], ['Xem tháng này', 'thang']].map(([name, hash]) => ({
    name, url: `/web#${hash}`, icons: [{ src: '/web/icon-192.png', sizes: '192x192' }],
  })),
});

export const STYLE_CSS = `
:root{color-scheme:light dark;--field:#0b5d63;--on:#fff;--soft:#cfe5e6;--bg:#fff;--ink:#14161a;--muted:#565d66;--rule:#d9dcdf;--bar:#0b5d63;--fill:#eef2f2;--bad:#a3271b}
@media(prefers-color-scheme:dark){:root{--field:#0a474c;--soft:#b9d6d8;--bg:#0d1416;--ink:#eef1f1;--muted:#a3adaf;--rule:#2b3538;--bar:#4aa7ae;--fill:#1a2427;--bad:#ff9d8f}}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
html,body{margin:0;min-height:100%}
body{background:var(--bg);color:var(--ink);font:16px/1.5 Roboto,system-ui,sans-serif;padding-bottom:calc(60px + env(safe-area-inset-bottom))}
main,nav{max-width:560px;margin:0 auto}
section,fieldset,#choices{padding:20px 16px 0;margin:0;border:0}
.hero{background:var(--field);color:var(--on);padding:calc(20px + env(safe-area-inset-top)) 20px 24px;display:block}
#login .hero{min-height:100vh;padding-top:18vh}
h1{font-size:22px;line-height:1.2;margin:0 0 8px;font-weight:600}
#login h1{font-size:40px}
h2,legend{font-size:15px;font-weight:600;margin:0 0 10px;padding:0}
p{margin:0}
.hero label{display:block;font-size:14px;color:var(--soft);margin-top:14px}
.duo{display:grid;grid-template-columns:2fr 3fr;gap:16px;padding:calc(10px + env(safe-area-inset-top)) 16px 14px}
.duo label{margin:0;font-size:13px;white-space:nowrap}
#amount{font-weight:600}
input,button{font:inherit;color:inherit}
.line{width:100%;background:none;border:0;border-bottom:2px solid var(--soft);border-radius:0;padding:6px 0;font-size:20px;color:var(--on);outline:0}
.line:focus{border-color:var(--on);box-shadow:0 1px 0 var(--on)}
.line::placeholder{color:var(--soft);opacity:.65}
button{min-height:44px;border:0;border-radius:10px;background:var(--fill);padding:8px 16px;cursor:pointer}
button:disabled{opacity:.5}
.main{display:block;width:calc(100% - 32px);margin:24px 16px 0;min-height:52px;background:var(--field);color:var(--on);font-weight:600;font-size:17px}
.hero .main{width:100%;margin:24px 0 0;background:var(--on);color:#0b5d63}
.error{margin-top:14px;font-weight:600}
.quick{display:flex;gap:8px}
#frequent-list{overflow-x:auto;margin:0 -16px;padding:0 16px 2px;scrollbar-width:none}
#frequent-list button{flex:none}
.picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.five{grid-template-columns:repeat(5,minmax(0,1fr))}
.pick{position:relative}
.pick input{position:absolute;opacity:0}
.pick span{display:flex;align-items:center;justify-content:center;text-align:center;height:100%;min-height:42px;padding:3px 6px;border-radius:10px;background:var(--fill);cursor:pointer;font-size:14px;line-height:1.2}
.five span{padding:3px 1px;font-size:13px}
.pick input:checked+span{background:var(--field);color:var(--on);font-weight:600}
.pick input:focus-visible+span,button:focus-visible,nav a:focus-visible{outline:3px solid var(--bar);outline-offset:2px}
.quick button{text-align:left;line-height:1.3}
.quick b{display:block}
.quick small{font-size:13px;color:var(--muted)}
#frequent{padding-top:10px}
#add h2,legend{font-size:14px;margin-bottom:5px}
#frequent-list button{min-height:42px;padding:4px 12px;font-size:14px}
#add fieldset{padding-top:0;margin-top:10px}
#choices{padding-top:10px}
#save{position:sticky;bottom:calc(58px + env(safe-area-inset-bottom));margin-top:12px;min-height:46px}
#choices:not([hidden])+#save{position:static}
@media(max-width:380px){.five span{font-size:12px}}
#date{margin-top:10px;min-height:44px;width:100%;padding:6px 12px;border:1px solid var(--rule);border-radius:10px;background:var(--bg)}
.total{font-size:44px;font-weight:600;line-height:1.1;letter-spacing:-.01em}
#compare{color:var(--soft);margin-top:8px}
ul,dl{list-style:none;margin:0;padding:0}
.bars li{margin-bottom:14px}
.pair{display:flex;justify-content:space-between;gap:12px}
.pair b{white-space:nowrap;font-weight:600}
.track{height:12px;margin-top:4px}
.track i{display:block;height:100%;min-width:3px;border-radius:0 4px 4px 0;background:var(--bar)}
.rows .pair,.dues li{padding:10px 0;border-top:1px solid var(--rule)}
.rows dd{margin:0}
.dues small{display:block;color:var(--muted);font-size:14px}
.dues .soon{color:var(--bad);font-weight:600}
.foot{display:flex;gap:8px;padding-bottom:24px}
nav{position:fixed;inset:auto 0 0;display:flex;background:var(--bg);border-top:1px solid var(--rule);padding-bottom:env(safe-area-inset-bottom)}
nav a{flex:1;min-height:50px;display:grid;place-items:center;color:var(--muted);text-decoration:none}
nav a[aria-current]{color:var(--bar);font-weight:600;box-shadow:inset 0 3px 0 var(--bar)}
#toast{position:fixed;z-index:1;left:16px;right:16px;top:calc(12px + env(safe-area-inset-top));max-width:528px;margin:0 auto;padding:14px 16px;border-radius:10px;background:var(--ink);color:var(--bg)}
`;
