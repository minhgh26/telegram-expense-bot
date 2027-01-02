# Khoá trang web bằng vân tay, máy chủ giữ khoá

Phiên đăng nhập sống tới 30 ngày, nên ai cầm điện thoại đang mở khoá đều xem và ghi được sổ (rủi ro nêu ở ADR-0003).
Từ 28/12/2026, mở trang phải quét vân tay, và quét lại sau khi rời trang 5 phút. Người dùng tắt được hoặc tự đặt số phút.

## Các quyết định

- **Máy chủ giữ khoá, không chỉ che giao diện.** Phiên đang khoá thì mọi yêu cầu trả 423, trừ mở khoá và gửi ảnh.
  Giao diện che ngay khi người dùng quay lại, rồi mới hỏi máy chủ.
- **Passkey (WebAuthn), không thư viện.** Vân tay không rời máy; D1 chỉ giữ khoá công khai của từng máy. Máy chủ kiểm
  tên miền, đề bài dùng một lần gắn với phiên, dấu "máy đã kiểm người dùng", chữ ký và số đếm.
- **Vân tay mở khoá, không đăng nhập.** Vẫn cần phiên lấy bằng mã `/web`. Mã này cũng là đường dự phòng khi vân tay
  không nhận, và là đường duy nhất trên máy không có đầu đọc.
- **Rời trang là lúc trang bị ẩn** (đổi ứng dụng, đổi thẻ, tắt màn hình). Trang mở mà không ai chạm trong 5 phút, hoặc
  lâu hơn nếu đã đặt lâu hơn, cũng khoá: máy tính bỏ đó không được mở mãi.
- **0 phút = rời màn hình là khoá ngay.** Tải lại trang cũng phải quét, để không phụ thuộc lời báo "đã rời trang" có
  tới được máy chủ hay không.
- **Tắt khoá hay nới dài phải quét vân tay ngay lúc đó**, nếu đã có máy cài vân tay. Rút ngắn thì không.
- **Đã có máy cài vân tay thì máy khác chỉ cài được trong 10 phút sau khi nhập mã `/web`.** Nếu không, người ngồi vào một
  trang đang mở cài được vân tay của họ rồi dùng nó để tắt khoá.
- **Khoá theo từng trang, mặc định khoá hết.** Mỗi trang có danh sách việc của nó ở máy chủ; phiên đang khoá chỉ làm được
  việc của trang đã bỏ khoá. Việc mới mà quên ghi vào danh sách thì tự nhiên bị khoá. Bỏ khoá một trang phải quét vân
  tay như khi tắt khoá. Cài đặt không bỏ khoá được, vì đó là nơi tắt khoá.
- **Đang khoá vẫn gửi được ảnh biên lai.** Chỉ gửi vào, không xem được gì, và chưa ghi vào sổ. Nhờ vậy chia sẻ ảnh từ app
  ngân hàng không phải quét và không mất ảnh.
- **Mở trang chỉ hỏi máy chủ hai lượt.** Câu trả lời "đang khoá" kèm luôn đề bài để máy quét ngay. Mỗi lượt gộp các câu
  lệnh D1 lại, kể cả tạo bảng, vì mỗi lượt đi về D1 cộng thẳng vào lúc chờ.
- **Quét một lần là dùng được mọi tab.** Trang chờ lời báo "đã rời trang" tới nơi rồi mới hỏi vân tay, để lời báo đó không
  khoá lại phiên vừa mở. Vào mà không phải quét thì trang báo ngay là đang dùng, để giờ khoá không hết giữa chừng.
- **Con mắt ở trang Tháng này: hiện số phải quét, ẩn thì không.** Máy chủ kiểm vân tay nhưng không mở khoá trang nào. Đây là
  lớp che trên màn hình, không phải khoá: số vẫn nằm trong trang đã tải. Cần kín hẳn thì khoá cả trang Tháng này. Máy không
  quét được thì vào lại bằng mã `/web`, vào bằng mã là hai con mắt hiện số lại.
- **Cài vân tay thì bot nhắn vào Telegram.** Không nhắn được thì không lưu. `/web thoat all` gỡ mọi vân tay.

## Rủi ro còn lại

- Con mắt đang ẩn số đã chi thì phần Theo nhóm vẫn cộng ra được. Ai mở công cụ lập trình của trình duyệt cũng đọc được số đang ẩn.
- Điện thoại cho dùng mã PIN hay hình vẽ của máy thay vân tay, và trang không phân biệt được. Ai biết mã đó thì vào được.
- Mã dự phòng nằm trong Telegram. Ai cầm điện thoại đang mở khoá mà Telegram không có mã khoá riêng thì tự gõ `/web` lấy mã
  rồi vào được. Nên bật khoá riêng của Telegram.
- Rớt mạng đúng lúc rời trang rồi app bị tắt hẳn: máy chủ vẫn cho vào tới khi hết khoảng 6 phút từ lần chạm cuối, hoặc
  số phút đã đặt cộng 1 nếu đặt lâu hơn. Đặt 0 thì không bị.
- Trang đã bỏ khoá thì ai cầm máy cũng xem, ghi và sửa được ở trang đó. Trang Ghi khoản hiện các khoản hay ghi kèm số
  tiền, còn các tin nhắn cũ thì theo khoá của trang Tháng này vì đó là danh sách khoản đã ghi; trang Ảnh hiện ảnh biên lai đang chờ.
- Ai cầm máy trước khi hết số phút đã đặt thì vẫn vào được. Đặt 0 để bỏ khoảng này.
- Ai cầm phiên đang khoá có thể gửi ảnh rác vào hàng chờ, tốn lượt đọc trong ngày. Không ghi được khoản nào.
- Mã độc chạy trên máy lúc trang đang mở thì vẫn đọc được những gì trang hiện ra.
- Passkey gắn với tên miền. Đổi địa chỉ worker thì mọi máy phải cài lại, vào bằng mã `/web`.
