# Thiết lập thủ công

Các bước dưới đây **không tự động hoá được** — phải làm trên trình duyệt / trong app Telegram.
Ghi lại ngày làm để sau còn biết lúc nào cần gia hạn.

---

## 1. Đăng ký app trên Azure

Ngày làm: `<điền>`

Tại https://portal.azure.com → **App registrations** → **New registration**:

| Trường | Giá trị |
|---|---|
| Name | `telegram-expense-bot` |
| Supported account types | **Personal Microsoft accounts only** |
| Redirect URI | *Mobile and desktop applications* → `https://<URL_WORKER>/oauth/callback` |

`<URL_WORKER>` chỉ biết được sau khi `npm run deploy` lần đầu (mục 4) — đăng ký app trước để
lấy `MS_CLIENT_ID`, deploy xong quay lại **Authentication** thêm redirect URI này cũng được.

App là **public client thật** — không tạo client secret, không có gì để hết hạn. Redirect URI
phải đăng ký đúng nền tảng **"Mobile and desktop applications"**, KHÔNG phải "Web": nền tảng
quyết định loại client, không phải công tắc "Allow public client flows" (xem `GLOSSARY.md`).

Sau khi tạo:

1. Chép **Application (client) ID** → `MS_CLIENT_ID`
2. **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions** → thêm:
   - `Files.ReadWrite`
   - `offline_access`
3. **Authentication** → **Allow public client flows** = **Yes**

---

## 2. Tạo bot Telegram

Ngày làm: `<điền>`

1. Nhắn [@BotFather](https://t.me/BotFather) → `/newbot` → đặt tên và username
2. Chép token → `TELEGRAM_BOT_TOKEN`
3. Tự sinh một chuỗi ngẫu nhiên ≥32 ký tự → `TELEGRAM_SECRET`
   ```bash
   node -e "console.log(crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,''))"
   ```
4. Lấy Telegram user id của bạn → `ALLOWED_CHAT_ID`:
   - Nhắn một tin bất kỳ cho bot vừa tạo
   - Mở `https://api.telegram.org/bot<TOKEN>/getUpdates`
   - Đọc `message.from.id` của mục thuộc tài khoản bạn: `result` liệt kê mọi người đã nhắn bot,
     nên chọn đúng mục (đối chiếu `from.first_name` / `from.username`), đừng mặc định lấy `result[0]`.
   - Có nhiều tài khoản Telegram (máy khác, số khác)? Mỗi tài khoản nhắn bot một tin, rồi đọc
     `from.id` của từng mục trong `getUpdates` như trên. Điền tất cả vào `ALLOWED_CHAT_ID`, cách
     nhau bằng dấu phẩy: `111111,222222` (khoảng trắng quanh dấu phẩy cũng được). Mọi tài khoản
     trong danh sách ghi vào cùng một workbook; tài khoản ngoài danh sách bị bỏ qua im lặng.
   - Thêm tài khoản **sau khi đã đăng ký webhook** (mục 4): `getUpdates` bị Telegram từ chối
     (lỗi 409) khi webhook đang bật. Phải gỡ webhook **trước** khi tài khoản mới nhắn: nếu nhắn
     lúc webhook còn bật, Worker nhận tin, trả 200 rồi bỏ qua (tài khoản chưa có trong danh sách),
     Telegram coi như đã giao và xoá, `getUpdates` sẽ không còn mục nào của tài khoản đó. Làm
     lần lượt:
     1. Gỡ webhook tạm: `curl "https://api.telegram.org/bot<TOKEN>/deleteWebhook"`
        (không thêm `drop_pending_updates`, để không mất tin đang chờ).
     2. Tài khoản mới nhắn bot một tin bất kỳ (bot im lặng, không trả lời — đúng, vì webhook đang
        tắt; Telegram giữ tin trong hàng chờ của `getUpdates`).
     3. Mở `https://api.telegram.org/bot<TOKEN>/getUpdates`, tìm mục của tài khoản mới, đọc
        `message.from.id`.
     4. Chạy lại lệnh `setWebhook` ở mục 4 ngay sau đó. Trong lúc gỡ webhook bot không xử lý
        tin nào; Telegram giữ các tin đó và gửi lại khi webhook bật lại. Tin thử của tài khoản
        mới sẽ bị bỏ qua hẳn nếu bước 5 chưa xong, nên **đừng dùng một khoản chi thật làm tin thử**
        (sẽ không có dòng nào được ghi).
     5. Đặt lại secret (bên dưới) với danh sách mới.
   - Thêm hoặc bớt tài khoản sau này: đặt lại secret với danh sách mới, không cần deploy lại:
     ```bash
     npx wrangler secret put ALLOWED_CHAT_ID
     ```
     Chưa đặt `ALLOWED_CHAT_ID` thì không tài khoản nào được dùng bot.
   - **Lần đầu chuyển từ một id sang danh sách**: phải `npm run deploy` bản code có hỗ trợ danh
     sách **trước** khi đặt secret là danh sách. Bản cũ so nguyên chuỗi `ALLOWED_CHAT_ID` với id
     người gửi, nên `111111,222222` không khớp ai: mọi tài khoản, kể cả tài khoản gốc, bị bỏ qua
     im lặng. Từ lần sau chỉ cần đặt lại secret.

---

## 3. Đăng ký danh sách lệnh với BotFather

Nhắn `/setcommands` → chọn bot → dán:

```
food - Ăn uống sinh hoạt
eat_out - Ăn ngoài
transport - Phương tiện di chuyển
force - Chi tiêu bắt buộc
other - Linh tinh
other_expense - Chi tiêu khác
income - Thu nhập
invest - Đầu tư
saving - Tiết kiệm
undo - Hoàn tác khoản vừa ghi
today - Xem chi tiêu hôm nay
thang - Xem một tháng, so với tháng trước (vd. /thang 11)
saoluu - Sao lưu file Excel và tìm dòng nghi trùng
help - Hướng dẫn cú pháp
```

---

## 4. Đăng ký webhook

Làm **sau khi** đã `npm run deploy` lần đầu và có URL Worker:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"<URL_WORKER>","secret_token":"<TELEGRAM_SECRET>","allowed_updates":["message","callback_query"]}'
```

Kỳ vọng: `{"ok":true,"result":true,...}`

---

## 5. Cấp quyền — lần đầu dựng kho token, và mỗi lần bot mất quyền ghi

Cùng một lệnh cho cả hai việc: dựng kho token lúc mới deploy (kho trống) và cấp lại khi bot
báo `🔑 Hết hiệu lực xác thực` (refresh token đã chết). Không cần mở laptop, làm thẳng trong chat:

1. Gửi `/reauth` → bot trả một link đăng nhập Microsoft
2. Bấm link, đăng nhập, bấm đồng ý
3. Microsoft tự redirect trình duyệt về Worker (`/oauth/callback`) — bot tự đổi lấy quyền,
   **không cần gửi lại `/reauth`**

Link sống 15 phút. Quá hạn thì gửi `/reauth` lấy link khác.

**Chép refresh token bot in ra vào `.dev.vars`.** D1 của Worker và `.dev.vars` là hai
người giữ trên **cùng một chuỗi token** (xem `GLOSSARY.md`) — bên nào đem token đi đổi
trước thì bên kia chết ngay.

| Việc vừa làm              | Hậu quả                                       |
| ------------------------- | --------------------------------------------- |
| Chạy bất kỳ `scripts/*.mjs` | Token phía bot chết → phải `/reauth`         |
| Bot ghi một khoản          | Token trong `.dev.vars` chết → `invalid_grant` |

Nghĩa là mỗi lần `/reauth` mua được **đúng một** lượt chạy script. Cách thoát hẳn là
đăng ký một app Azure riêng cho `scripts/` — đã cân nhắc, tạm chưa làm.

Khoản chi gõ vào đúng lúc mất quyền thì vào hàng đợi ghi lại. `/reauth` xong, cron tự ghi
trong khoảng 5 phút, không phải nhập lại. Thời gian mất quyền không tính vào 20 lần thử.

`/reauth` nằm trong danh sách lệnh ở mục 3, nên nó hiện trong menu của Telegram.

---

## Bí mật cần nạp cho Worker

```bash
npx wrangler secret put MS_CLIENT_ID
npx wrangler secret put DRIVE_ITEM_ID
npx wrangler secret put DRIVE_ITEM_ID_2027   # file của năm 2027; mỗi năm sau thêm một secret
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_SECRET
npx wrangler secret put ALLOWED_CHAT_ID
```

Hoặc nạp cả loạt từ `.dev.vars`: `node scripts/push-secrets.mjs --target=real`

`MS_CLIENT_SECRET` và `MS_REFRESH_TOKEN` **không còn là secret của Worker**. Nếu đã
từng nạp thì gỡ đi cho sạch:

```bash
npx wrangler secret delete MS_CLIENT_SECRET
npx wrangler secret delete MS_REFRESH_TOKEN
```

`.dev.vars` chỉ dùng cho chạy local và cho `scripts/spike.mjs`. File này **nằm trong `.gitignore`**, không bao giờ commit.


---

## Migration D1

```bash
npx wrangler d1 migrations apply expense-bot --remote
```

`0003_pending_auth.sql` giữ `code_verifier` + `state` (PKCE) giữa lúc gửi `/reauth` và lúc
Microsoft redirect về `/oauth/callback` — thay cho `0002_pending_device_code.sql` (device code,
đã bỏ, xem issue #11).

`0004_pending_auth_chat_id.sql` thêm cột `chat_id` (nullable) để `/reauth` nhớ tài khoản đã gõ và
OAuth callback báo kết quả về đúng tài khoản đó. **Chạy lệnh trên trước khi deploy** bản này.