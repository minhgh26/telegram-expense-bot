# Đọc ảnh biên lai bằng AI của Cloudflare, ảnh không được lưu ở đâu

Biên lai có tên, số tài khoản của người dùng và của người khác. Để điền sẵn các ô từ ảnh, ảnh phải rời máy
đúng một lần: từ trang tới Worker, rồi tới Workers AI, nơi bot vốn đã dùng. Không thêm bên thứ ba nào.

## Các quyết định

- **Ảnh đi qua service worker, không đi thẳng lên máy chủ.** Android gửi ảnh chia sẻ bằng một yêu cầu POST.
  Service worker chặn yêu cầu đó ngay trên máy, giữ ảnh trong bộ nhớ tối đa một phút rồi đưa cho trang. Nhờ vậy
  phiên hết hạn thì đăng nhập xong vẫn còn ảnh, và ảnh không nằm trong Cache hay ổ đĩa.
- **Trang vẽ lại ảnh trước khi gửi:** cạnh dài tối đa 1600px, mất luôn vị trí chụp và thông tin máy trong file.
- **Không lưu, không ghi log** ảnh và câu trả lời của AI. D1 chỉ đếm số ảnh trong ngày.
- **AI luôn chọn sẵn một nhóm.** Mô tả từng ghi rồi thì lấy nhóm hay dùng nhất của nó; chưa từng thì AI đoán,
  kèm tối đa 50 mô tả đã ghi (không có số tiền) làm mẫu.
- **AI chỉ điền, không ghi.** Máy chủ kiểm lại từng ô AI trả về. Chữ trong ảnh có lừa được AI thì cũng chỉ
  ra một ô điền sai để người dùng thấy trước khi bấm Lưu.
- **Hai AI, cùng của Cloudflare.** Gemma được hỏi trước. Sau 6 giây chưa trả lời, hoặc lỗi, thì hỏi thêm Mistral
  Small và lấy câu trả lời dùng được đến trước. Lần thử đầu trên điện thoại thật, yêu cầu mất 32 giây rồi báo lỗi,
  khớp với việc Gemma không trả lời ảnh trong 30 giây; chưa rõ vì sao. Cả hai hỏng thì trang nêu lý do ngắn của
  từng AI (quá giờ, mã lỗi, sai dạng) để lần sau tìm nguyên nhân mà không cần log.
- **Tối đa 40 ảnh một ngày** cho mọi tài khoản, để không bao giờ dùng hết phần miễn phí. Gói Paid tính tiền
  khi vượt phần đó.
- CSP cho phép đúng một policy Trusted Types tên `sw`, vì trình duyệt đòi có nó mới cho đăng ký service worker.

## Rủi ro còn lại

- AI đọc sai mà người dùng không xem lại thì khoản sai vào file.
- Trang lạ có thể đẩy một ảnh vào trang của người dùng (giống như bấm Chia sẻ). Hậu quả: các ô bị điền sẵn và
  tốn một lượt đọc, không có khoản nào được ghi.
