import { CLIENT_JS } from './client';
import { HTML, SHARE_PATH, STYLE_CSS } from './page';

/** Mã ngắn đổi theo nội dung (cyrb53). Chỉ để phân biệt các bản của trang, không dùng cho bảo mật. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const VERSION = fingerprint(HTML + STYLE_CSS + CLIENT_JS);
const APP = `/web/app.js?v=${VERSION}`;
const STYLE = `/web/style.css?v=${VERSION}`;

/** Khung trang trỏ tới đúng bản mã và kiểu chữ đi cùng nó, nên bản giữ trên máy không bao giờ bị trộn với bản mới. */
export const SHELL_HTML = HTML.replace('/web/app.js', APP).replace('/web/style.css', STYLE);

/**
 * Service worker, hai việc: nhận ảnh Android chia sẻ tới rồi đưa cho trang, và giữ sẵn khung trang trên máy để
 * lúc đó trang mở ngay, không chờ mạng. Ảnh chỉ nằm trong bộ nhớ, tối đa một phút. Cache chỉ có ba file tĩnh ai
 * cũng tải được; /web/api luôn đi thẳng ra mạng. Mở trang bình thường thì khung vẫn lấy từ mạng, nên luôn là bản mới.
 */
export const SW_JS = String.raw`'use strict';
const SHELL = 'khung-${VERSION}';
let images = [];
let done = () => {};
addEventListener('install', (e) => {
  skipWaiting();
  // Tải hỏng thì bản sw.js trước chạy tiếp, lần mở sau thử lại.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/web', '${APP}', '${STYLE}'])));
});
addEventListener('activate', (e) => e.waitUntil((async () => {
  // Chừa lại bản liền trước: có thể một trang vừa mở từ bản đó còn đang tải nốt.
  const old = (await caches.keys()).filter((k) => k.startsWith('khung-') && k !== SHELL);
  await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
  await clients.claim();
})()));
addEventListener('fetch', (e) => {
  const { method, mode, url } = e.request;
  const { origin, pathname } = new URL(url);
  if (origin !== location.origin) return;
  if (method === 'GET') {
    const shared = pathname === '/web' && mode === 'navigate' && images.length;
    if (shared) e.respondWith(caches.match('/web', { cacheName: SHELL }).then((r) => r || fetch(e.request)));
    else if (pathname === '/web/app.js' || pathname === '/web/style.css') e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
    return;
  }
  if (method !== 'POST' || pathname !== '${SHARE_PATH}') return;
  e.respondWith((async () => {
    const files = await e.request.formData().then((form) => form.getAll('anh'), () => []);
    images = files.filter((f) => f instanceof File);
    return Response.redirect('/web' + (images.length ? '#chia-se' : '#anh-loi'), 303);
  })());
  // Giữ cho trình duyệt không tắt mã này trước khi trang kịp hỏi lấy ảnh.
  e.waitUntil(new Promise((resolve) => { done = resolve; setTimeout(resolve, 60000); }).then(() => { images = []; }));
});
addEventListener('message', (e) => {
  if (e.data !== 'lay-anh' || !images.length) return;
  e.source.postMessage({ images });
  done();
});
`;
