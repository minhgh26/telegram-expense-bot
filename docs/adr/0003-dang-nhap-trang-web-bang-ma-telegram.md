# Đăng nhập trang web bằng mã dùng một lần gửi qua Telegram

Trang web đưa số liệu chi tiêu ra internet, nên khoá cửa quan trọng hơn mọi tính năng. Bot đã có sẵn
một danh sách **tài khoản được phép** và một kênh chỉ tài khoản đó đọc được, nên trang dùng lại kênh
này: gõ `/web`, bot gửi **mã đăng nhập** vào chat riêng, mã đổi lấy một **phiên**.

## Vì sao không chọn cách khác

- **Mật khẩu:** phải tự đặt, có thể bị đoán, dùng lại, hoặc lộ ở nơi khác.
- **Link bấm là vào ngay:** Telegram trên Android mở link trong trình duyệt riêng của nó, nên phiên nằm
  ở đó chứ không ở ứng dụng cài từ Chrome. Mã thì dán vào đâu cũng được. Link vẫn điền sẵn mã, nhưng mã
  nằm sau dấu `#` (trình duyệt không gửi phần này lên máy chủ) và phải bấm nút mới dùng mã.
- **Telegram Mini App:** chỉ chạy trong Telegram, không cài được lên màn hình chính.

## Các lớp khoá

- Mã 60 bit, sống 5 phút, đọc và xoá trong một câu lệnh. Cookie 256 bit, `__Host-`, `HttpOnly`, `Secure`,
  `SameSite=Strict`. D1 chỉ giữ SHA-256 của cả hai.
- Không gửi được tin báo đăng nhập qua Telegram thì không mở phiên.
- D1 giữ loại máy, trình duyệt và thành phố ở lần dùng gần nhất của mỗi phiên cho `/web ls`, không giữ địa
  chỉ mạng. Thông tin này chỉ để người dùng nhận ra máy lạ, không dùng để cho vào hay chặn.
- Mỗi yêu cầu đều kiểm lại tài khoản còn trong `ALLOWED_CHAT_ID`. Lệnh ghi phải đúng `Origin`: worker
  khác cùng tên miền `*.workers.dev` của tài khoản vẫn bị chặn.
- CSP chỉ cho chạy script của chính trang; chữ từ Excel luôn hiện dạng chữ, không bao giờ là HTML.
- Trang không lưu số liệu trên máy, chỉ nhớ dấu có/không cho các lựa chọn ẩn cột tháng này, ẩn số đã chi và ẩn phần tiền vào và để dành. Service worker chỉ chuyển ảnh được chia sẻ vào trang và giữ sẵn khung trang (ba file tĩnh), không lưu ảnh hay số liệu (ADR-0004).

## Rủi ro còn lại

- Ai chiếm được tài khoản Telegram, hoặc `ALLOWED_CHAT_ID` / `TELEGRAM_BOT_TOKEN` trên Cloudflare, thì
  vào được trang. Telegram nên bật xác minh hai bước.
  `/reauth` còn in refresh token OneDrive vào chat riêng: ai đọc được tin đó lúc token còn sống thì vào
  được cả OneDrive, không chỉ trang web. Lệnh này vì thế bị từ chối trong nhóm.
- Ai cầm điện thoại đang mở khoá thì mở được app trong thời hạn của phiên. Từ 28/12/2026 có khoá vân tay, xem ADR-0007.
- Mã độc hoặc tiện ích trình duyệt trên máy đã đăng nhập đọc được những gì trang hiện ra.
- Người lạ gửi thật nhiều yêu cầu có thể làm hết hạn mức miễn phí của Cloudflare trong ngày. Lúc đó bot
  và trang ngừng chạy, nhưng số liệu không lộ. Rủi ro này đã có từ trước khi có trang.
