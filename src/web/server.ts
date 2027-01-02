import type { Env } from '../env';
import { AuthExpiredError } from '../graph/auth';
import { revertEntry, whyNotRestore } from '../handlers/edit';
import { drainQueue, SOON, WHILE_CONNECTED } from '../handlers/outbox';
import { acceptEntry } from '../handlers/write';
import { type EntryHistory, entryHistory, listHistory, listSaid, versionAt } from '../history';
import { loadNote, noteAtHand } from '../note';
import { listOwing, owesOf, payOwe, saveOwe, unpayOwe } from '../owe';
import { countQueued } from '../queue';
import { sendMessage } from '../telegram/api';
import { canMark, setUnposted, unpostedIds } from '../unposted';
import { deviceOf, keyAlert, loginAlert, logoutAllButton } from '../telegram/web';
import { CLIENT_JS } from './client';
import { addQuick, cleanText, frequentEntries, hideQuick, readEntry, saveOrder, topCategories } from './entry';
import { ICON_192, ICON_512 } from './icons';
import { addKey, checkKey, dropKey, keepOpen, lockState, openWith, saveRule, startKey, type Page } from './lock';
import { MAX_PHOTO_BODY } from './photo';
import { NoWorkbookError, dueOverview, monthOverview, saveDue } from './overview';
import { MANIFEST, SHARE_PATH, STYLE_CSS } from './page';
import {
  EXPIRED_COOKIE, type Session, closeSession, openSession, findSession, redeemCode,
} from './session';
import { SHELL_HTML, SW_JS } from './shell';
import {
  type SlipFailure, addSlip, confirmSlip, dropSlip, editSlip, listSlips, readSlip, retrySlip, slipImage,
} from './slips';

const MAX_BODY = 4096;

/**
 * Gắn vào MỌI câu trả lời của trang. Trang chỉ chạy script và kiểu chữ của chính nó, không nhúng
 * được vào trang khác, không gửi được dữ liệu đi nơi khác, không lưu lại trong bộ nhớ đệm.
 */
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
    "connect-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'",
    "frame-ancestors 'none'", "require-trusted-types-for 'script'",
    // Trình duyệt đòi một policy để đăng ký sw.js. Chỉ app.js tạo được, một lần, và chỉ ra đúng đường dẫn đó.
    'trusted-types sw',
  ].join('; '),
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store',
};

const reply = (
  body: BodyInit | null, type: string, status = 200, extra: Record<string, string> = {},
): Response => new Response(body, {
  status, headers: { ...SECURITY_HEADERS, 'content-type': type, ...extra },
});
const json = (body: unknown, status = 200, extra?: Record<string, string>): Response =>
  reply(JSON.stringify(body), 'application/json; charset=utf-8', status, extra);
const fail = (error: string, status: number): Response => json({ error }, status);

const png = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Phần tĩnh: ai cũng tải được, nên không bao giờ chứa số liệu. */
const STATIC: Record<string, () => Response> = {
  '/web': () => reply(SHELL_HTML, 'text/html; charset=utf-8'),
  '/web/app.js': () => reply(CLIENT_JS, 'text/javascript; charset=utf-8'),
  '/web/sw.js': () => reply(SW_JS, 'text/javascript; charset=utf-8', 200, { 'service-worker-allowed': '/web' }),
  '/web/style.css': () => reply(STYLE_CSS, 'text/css; charset=utf-8'),
  '/web/manifest.webmanifest': () => reply(MANIFEST, 'application/manifest+json; charset=utf-8'),
  '/web/icon-192.png': () => reply(png(ICON_192), 'image/png'),
  '/web/icon-512.png': () => reply(png(ICON_512), 'image/png'),
};

export const isWebPath = (path: string): boolean => path === '/web' || path.startsWith('/web/');

/** Chặn trang khác mượn cookie: lớp thứ hai sau SameSite=Strict. */
function sameOrigin(req: Request, url: URL): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  return req.method === 'GET' || req.headers.get('origin') === url.origin;
}

async function readBody(req: Request, max = MAX_BODY): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return null;
  if (Number(req.headers.get('content-length') ?? 0) > max) return null;
  try {
    const text = await req.text();
    if (text.length > max) return null;
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function login(env: Env, req: Request): Promise<Response> {
  const body = await readBody(req);
  const chatId = body && typeof body.code === 'string' ? await redeemCode(env, body.code) : null;
  if (chatId === null) return fail('Mã sai hoặc đã hết hạn. Gửi /web cho bot để lấy mã mới.', 401);
  // Lưu phiên TRƯỚC khi báo, để nút "đăng xuất tất cả" dưới tin báo luôn xoá được chính phiên này.
  // Không báo được thì huỷ phiên: không có lần đăng nhập nào âm thầm.
  const session = await openSession(env.DB, chatId, req);
  const told = await sendMessage(env, chatId, loginAlert(req), logoutAllButton()).catch(() => null);
  if (told === null) {
    await session.cancel();
    return fail('Chưa báo được qua Telegram nên chưa cho đăng nhập. Thử lại với mã mới.', 503);
  }
  // Máy đang khoá mà mở bằng mã: phiên cũ của chính máy này không còn ai dùng.
  await closeSession(env.DB, req);
  // Có mã nghĩa là đang cầm tài khoản Telegram, nên vào thẳng, chưa hỏi vân tay.
  await keepOpen(env.DB, { hash: session.hash }, null);
  return json({ ok: true }, 200, { 'set-cookie': session.cookie });
}

const NO_FINGER = 'Chưa nhận ra vân tay này. Bạn quét lại, hoặc dùng mã /web.';

/** Không báo được qua Telegram thì không lưu: không có vân tay nào được cài âm thầm. */
async function saveKey(env: Env, req: Request, url: URL, s: Session): Promise<Response> {
  const id = await addKey(env, s, url, await readBody(req), deviceOf(req));
  if (id === null) return fail('Chưa cài được vân tay. Bạn thử lại giúp.', 400);
  const told = await sendMessage(env, s.chatId, keyAlert(req), logoutAllButton()).catch(() => null);
  if (told !== null) return json({ ok: true });
  await dropKey(env.DB, id);
  return fail('Chưa báo được qua Telegram nên chưa cài vân tay. Bạn thử lại sau.', 503);
}

/**
 * Việc duy nhất làm được khi trang đang khoá, ngoài mở khoá: gửi ảnh vào hàng chờ. Chỉ gửi vào, không xem được gì
 * và chưa ghi vào sổ, nên chia sẻ ảnh từ app ngân hàng không phải quét vân tay và không mất ảnh.
 */
const WHILE_LOCKED = new Set(['GET lock', 'POST key-start', 'POST unlock', 'POST slip']);

/** Việc mỗi trang cần. Người dùng bỏ khoá trang nào thì đang khoá vẫn làm được việc của trang đó, và chỉ trang đó. */
const PAGE_ROUTES: Record<Page, ReadonlySet<string>> = {
  ghi: new Set(['GET frequent', 'GET top-categories', 'POST order', 'POST quick', 'POST quick-hide', 'POST entry', 'POST flush']),
  anh: new Set(['GET slips', 'GET slip-image', 'GET top-categories', 'POST slip-read', 'POST slip-edit', 'POST slip-drop',
    'POST slip-save', 'POST flush']),
  // Tin cũ ở ô chat là danh sách khoản đã ghi, nên theo khoá của trang này chứ không theo trang Ghi khoản.
  thang: new Set(['GET month', 'GET said', 'GET history', 'GET due', 'POST history-back', 'POST unposted', 'POST owe', 'POST owe-paid',
    'POST finger', 'POST logout']),
};
const mayDo = (free: string[], route: string) =>
  WHILE_LOCKED.has(route) || free.some((page) => Object.hasOwn(PAGE_ROUTES, page) && PAGE_ROUTES[page as Page].has(route));

/** Báo tin rồi chuyển khoản vào Excel, sau khi đã trả lời trình duyệt. */
async function moveSoon(env: Env, ctx: ExecutionContext | undefined, tell: () => Promise<void>): Promise<void> {
  const rest = tell().then(() => drainQueue(env, SOON)).catch((err) => console.error('drainQueue', err));
  if (ctx) ctx.waitUntil(rest); else await rest;
}

/** Đọc ảnh sau khi đã trả lời, để người dùng quay lại app ngân hàng ngay. Bị cắt thì cron đọc nốt. */
async function readSoon(env: Env, ctx: ExecutionContext | undefined, id: string): Promise<void> {
  const rest = readSlip(env, id).catch((err) => console.error('readSlip', err));
  if (ctx) ctx.waitUntil(rest); else await rest;
}
const slipFail = (r: SlipFailure): Response => ('error' in r
  ? json({ error: r.error, ...(r.twin ? { twin: r.twin } : {}) }, r.status) : json({ choices: r.choices }, r.status));

async function saveEntry(
  env: Env, req: Request, chatId: number, ctx: ExecutionContext | undefined,
): Promise<Response> {
  const body = await readBody(req);
  if (!body) return fail('Yêu cầu không hợp lệ.', 400);
  const input = readEntry(env, body, noteAtHand());
  if (!input.ok) return json('choices' in input ? { choices: input.choices } : { error: input.error }, 422);

  const chat = typeof body.text === 'string';
  const r = await acceptEntry(env, chatId, input.entry, input.id, undefined, chat ? { said: cleanText(body.text) } : undefined);
  if (r.status === 'lost') return fail('Chưa lưu được khoản này. Bạn thử lại giúp.', 503);
  // Ô chat không biết máy chủ đọc tin thành khoản nào, nên trả khoản đó về để hiện ra.
  const read = chat ? { entry: input.entry } : {};
  if (r.status === 'duplicate') return json({ status: 'duplicate', ...read });
  // Đã nằm trong D1 nên trả lời luôn. Đóng trang ngay thì phần dưới vẫn chạy, không kịp thì cron ghi.
  await moveSoon(env, ctx, r.tell);
  return json({ status: 'saved', ...read });
}

async function saveQuick(env: Env, req: Request, chatId: number): Promise<Response> {
  const body = await readBody(req);
  if (!body) return fail('Yêu cầu không hợp lệ.', 400);
  // Cùng luật với một khoản thật: nút thêm được thì lúc Lưu cũng ghi được.
  const input = readEntry(env, body, await loadNote(env));
  if (!input.ok) return json('choices' in input ? { choices: input.choices } : { error: input.error }, 422);
  const r = await addQuick(env.DB, chatId, input.entry);
  return r === 'full' ? fail('Hàng này đầy rồi. Ấn giữ một khoản rồi kéo vào thùng rác để bớt đi.', 422) : json(r);
}

const HISTORY_ID = /^w-[0-9a-f]{8}$/;
async function publicHistory(env: Env, entries: EntryHistory[]) {
  const [marks, owes] = await Promise.all([unpostedIds(env.DB), owesOf(env.DB, entries)]);
  return entries.map(({ chatId: _chat, ...shown }, i) => ({
    ...shown, canMark: canMark(entries[i]!), unposted: marks.has(shown.id), ...owes.get(shown.id)!,
  }));
}

const CURSOR = /^\d{1,15}$/;
/** D1 nhận tối đa 100 tham số một câu lệnh. */
const MAX_OWING = 90;
/** `?id=` một khoản; `?before=` trang cũ hơn; `?owe=1` các khoản đang nợ; không có gì thì các khoản mới nhất. */
async function history(env: Env, query: URLSearchParams): Promise<Response> {
  const id = query.get('id');
  const before = query.get('before');
  if ((id !== null && !HISTORY_ID.test(id)) || (before !== null && !CURSOR.test(before))) {
    return fail('Yêu cầu không hợp lệ.', 400);
  }
  if (id !== null) {
    const e = await entryHistory(env.DB, id);
    return e ? json((await publicHistory(env, [e]))[0]) : fail('Không có khoản này.', 404);
  }
  // Các khoản đang nợ nằm rải ở nhiều trang, nên trang đầu kèm luôn tổng của chúng.
  const owing = before === null ? await listOwing(env.DB) : null;
  const sum = owing && { owing: { count: owing.entries.length, total: owing.total, names: owing.names } };
  if (owing && query.get('owe') === '1') {
    return json({ entries: await publicHistory(env, owing.entries.slice(0, MAX_OWING)), next: null, ...sum });
  }
  const { entries, next } = await listHistory(env.DB, before === null ? null : Number(before));
  return json({ entries: await publicHistory(env, entries), next, ...sum });
}

/** Đánh dấu một khoản là chưa bút toán, hoặc bỏ dấu. Chỉ đổi kỳ sao kê mà khoản được tính vào. */
async function markUnposted(env: Env, req: Request): Promise<Response> {
  const { id, unposted } = await readBody(req) ?? {};
  if (typeof id !== 'string' || !HISTORY_ID.test(id) || typeof unposted !== 'boolean') {
    return fail('Yêu cầu không hợp lệ.', 400);
  }
  const e = await entryHistory(env.DB, id);
  if (!e) return fail('Không có khoản này.', 404);
  if (!canMark(e)) return fail('Khoản này không tính vào thẻ hay ví nào.', 409);
  await setUnposted(env.DB, id, unposted);
  return json({ ok: true });
}

/** Dấu nợ của một khoản chi. Trả về khoản sau khi đổi. */
async function changeOwe(
  env: Env, req: Request, chatId: number, ctx: ExecutionContext | undefined, route: 'owe' | 'owe-paid',
): Promise<Response> {
  const body = await readBody(req) ?? {};
  const { id, paid } = body;
  if (typeof id !== 'string' || !HISTORY_ID.test(id)) return fail('Yêu cầu không hợp lệ.', 400);
  let r: { error: string; status: number } | { tell: (() => Promise<void>) | null } | null;
  if (route === 'owe') r = await saveOwe(env.DB, id, body);
  else if (paid === true) r = await payOwe(env, chatId, id);
  else if (paid === false) {
    const undo = unpayOwe(env, id);
    // Đóng trang giữa chừng thì việc sửa Excel vẫn chạy nốt.
    ctx?.waitUntil(undo.catch(() => {}));
    r = await undo;
  } else return fail('Yêu cầu không hợp lệ.', 400);
  if (r && 'error' in r) return fail(r.error, r.status);
  if (r?.tell) await moveSoon(env, ctx, r.tell);
  return json((await publicHistory(env, [(await entryHistory(env.DB, id))!]))[0]);
}

/**
 * Quay lại một bản trước, hoặc lấy lại khoản không còn trong Excel. Trình duyệt chỉ nói khoản nào và bước nào; số tiền,
 * nhóm và chat nhận tin đều lấy từ nhật ký.
 */
async function goBack(env: Env, req: Request, ctx: ExecutionContext | undefined): Promise<Response> {
  const { id, step } = await readBody(req) ?? {};
  if (typeof id !== 'string' || !HISTORY_ID.test(id) || !Number.isSafeInteger(step)) {
    return fail('Yêu cầu không hợp lệ.', 400);
  }
  const target = await versionAt(env.DB, id, step as number);
  if (!target) return fail('Khoản này vừa đổi. Bạn xem lại lịch sử rồi chọn lại giúp.', 409);
  if (!target.gone) {
    const change = revertEntry(env, target.chatId, id, target.to);
    // Đóng trang giữa chừng thì việc sửa Excel vẫn chạy nốt.
    ctx?.waitUntil(change.catch(() => {}));
    const r = await change;
    return r.ok ? json({ text: r.text }) : fail(r.text, 409);
  }
  const blocked = await whyNotRestore(env, target.chatId, id, target.gone);
  if (blocked) return fail(blocked, 409);
  // Mã theo bước đã bỏ khoản: bấm hai lần, hay bấm trên hai máy, vẫn chỉ ra một dòng.
  const r = await acceptEntry(env, target.chatId, target.gone.entry, `lay-lai:${target.gone.step}`, id);
  if (r.status === 'lost') return fail('Chưa lấy lại được khoản này. Bạn thử lại giúp.', 503);
  if (r.status === 'saved') await moveSoon(env, ctx, r.tell);
  return json({ text: 'Đã lấy lại, đang chuyển vào Excel.' });
}

/** Cổng duy nhất của `/web`. Mọi đường dẫn có số liệu đều nằm sau `findSession` và khoá vân tay. */
export async function handleWeb(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    return req.method === 'GET'
      ? reply(null, 'text/plain', 308, { location: `https://${url.host}/web` })
      : fail('Chỉ nhận HTTPS.', 400);
  }

  if (req.method === 'GET' && Object.hasOwn(STATIC, path)) return STATIC[path]!();
  // Bình thường sw.js giữ ảnh lại ngay trên máy. Tới được đây là sw.js chưa chạy: bỏ ảnh, không đọc.
  if (req.method === 'POST' && path === SHARE_PATH) {
    return reply(null, 'text/plain', 303, { location: '/web#anh-loi' });
  }
  if (!path.startsWith('/web/api/')) return reply('Không có trang này.', 'text/plain; charset=utf-8', 404);
  if (!sameOrigin(req, url)) return fail('Yêu cầu bị chặn.', 403);

  try {
    const route = `${req.method} ${path.slice('/web/api/'.length)}`;
    if (route === 'POST login') return await login(env, req);

    const session = await findSession(env, req, ctx);
    if (session === null) return fail('Chưa đăng nhập.', 401);
    if (!session.open && !mayDo(session.free, route)) return fail('Trang đang khoá.', 423);
    const { chatId } = session;
    // Tờ biên lai nghi trùng khoản đã ghi: nội dung khoản đó chỉ hiện khi xem được trang Tháng này.
    const seesBook = session.open || mayDo(session.free, 'GET history');
    switch (route) {
      case 'GET lock': return json(await lockState(env.DB, session));
      case 'POST key-start': return json(await startKey(env.DB, session));
      case 'POST unlock': {
        const id = await checkKey(env.DB, session, url, await readBody(req));
        if (id === null) return fail(NO_FINGER, 403);
        await openWith(env.DB, session, id);
        return json({ ok: true });
      }
      // Chỉ kiểm vân tay, không mở khoá các trang khác: con mắt hiện số ở trang Tháng này cần việc này.
      case 'POST finger':
        return await checkKey(env.DB, session, url, await readBody(req)) === null ? fail(NO_FINGER, 403) : json({ ok: true });
      case 'POST key-add': return await saveKey(env, req, url, session);
      case 'POST stay':
        await keepOpen(env.DB, session, session.minutes, (await readBody(req))?.left === true);
        return json({ minutes: session.minutes });
      case 'POST lock-now':
        await keepOpen(env.DB, session, 0, true);
        return json({ ok: true });
      case 'POST lock-set': {
        const r = await saveRule(env.DB, session, url, await readBody(req));
        if (r === 'finger') return fail(NO_FINGER, 403);
        return r === 'ok' ? json({ ok: true }) : fail('Cài đặt không hợp lệ. Số phút từ 0 đến 1440.', 422);
      }
      case 'POST logout':
        await closeSession(env.DB, req);
        return json({ ok: true }, 200, { 'set-cookie': EXPIRED_COOKIE });
      case 'GET frequent': return json(await frequentEntries(env.DB, chatId));
      case 'POST order':
        return await saveOrder(env.DB, chatId, (await readBody(req))?.ids)
          ? json({ ok: true }) : fail('Yêu cầu không hợp lệ.', 400);
      case 'POST quick': return await saveQuick(env, req, chatId);
      case 'POST quick-hide': {
        const body = await readBody(req);
        return await hideQuick(env.DB, chatId, body?.id, body?.undo === true)
          ? json({ ok: true }) : fail('Yêu cầu không hợp lệ.', 400);
      }
      case 'GET month': return json(await monthOverview(env));
      case 'GET history': return await history(env, url.searchParams);
      case 'GET said': {
        const before = url.searchParams.get('before');
        if (before !== null && !CURSOR.test(before)) return fail('Yêu cầu không hợp lệ.', 400);
        return json(await listSaid(env.DB, chatId, before === null ? null : Number(before)));
      }
      case 'POST history-back': return await goBack(env, req, ctx);
      case 'POST unposted': return await markUnposted(env, req);
      case 'POST owe': return await changeOwe(env, req, chatId, ctx, 'owe');
      case 'POST owe-paid': return await changeOwe(env, req, chatId, ctx, 'owe-paid');
      case 'GET due': return json(await dueOverview(env));
      case 'POST due-set': {
        const r = await saveDue(env, chatId, await readBody(req));
        return r ? json(r) : fail('Ngày sao kê và ngày đến hạn từ 1 đến 31.', 422);
      }
      case 'POST entry': return await saveEntry(env, req, chatId, ctx);
      // Trang còn mở thì giữ kết nối này để ghi nốt các khoản đang chờ, khỏi đợi cron.
      case 'POST flush':
        await drainQueue(env, WHILE_CONNECTED);
        return json({ left: await countQueued(env.DB, true) });
      case 'GET top-categories': return json(await topCategories(env.DB));
      case 'GET slips': return json(await listSlips(env.DB, chatId, url.searchParams.has('brief'), seesBook));
      case 'GET slip-image': {
        const image = await slipImage(env.DB, chatId, url.searchParams.get('id'));
        return image ? json({ image }) : fail('Không còn ảnh này.', 404);
      }
      case 'POST slip': {
        const r = await addSlip(env.DB, chatId, await readBody(req, MAX_PHOTO_BODY));
        if (!('id' in r)) return slipFail(r);
        await readSoon(env, ctx, r.id);
        return json({ status: 'saved' });
      }
      case 'POST slip-read': {
        const id = (await readBody(req))?.id;
        if (await retrySlip(env, chatId, id)) await readSoon(env, ctx, id as string);
        return json({ ok: true });
      }
      case 'POST slip-edit': {
        const r = await editSlip(env, chatId, await readBody(req), seesBook);
        return 'entry' in r ? json({ ...r.entry, twin: r.twin }) : slipFail(r);
      }
      case 'POST slip-drop':
        return await dropSlip(env.DB, chatId, (await readBody(req))?.id) ? json({ ok: true }) : fail('Yêu cầu không hợp lệ.', 400);
      case 'POST slip-save': {
        const r = await confirmSlip(env, chatId, await readBody(req), seesBook);
        if (!('tell' in r)) return slipFail(r);
        if (r.tell) await moveSoon(env, ctx, r.tell);
        return json({ status: r.tell ? 'saved' : 'duplicate' });
      }
      default: return fail('Không có chức năng này.', 404);
    }
  } catch (err) {
    // Chi tiết lỗi chỉ vào log: có thể chứa đường dẫn hay id của file.
    console.error('trang web:', err);
    if (err instanceof NoWorkbookError) return fail(err.message, 503);
    return fail(
      err instanceof AuthExpiredError
        ? 'Hết quyền OneDrive. Gửi /reauth cho bot để cấp quyền lại.'
        : 'OneDrive đang lỗi. Bạn thử lại sau ít phút.', 503,
    );
  }
}
