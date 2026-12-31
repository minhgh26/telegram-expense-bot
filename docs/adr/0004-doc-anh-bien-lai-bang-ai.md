# Đọc ảnh biên lai bằng AI của Cloudflare, ảnh chỉ giữ tới khi xác nhận

Biên lai có tên, số tài khoản của người dùng và của người khác. Để điền sẵn các ô từ ảnh, ảnh phải rời máy
tới Worker, D1 rồi Workers AI, những nơi bot vốn đã dùng. Không thêm bên thứ ba nào.

Bản đầu (26/12/2026) không lưu ảnh: đọc xong là điền vào ô nhập tay. Từ 27/12/2026 người dùng muốn trong ngày chỉ gửi
ảnh, tối hoặc hôm sau mới xem lại. Muốn xem lại thì phải còn ảnh để đối chiếu, nên ảnh được lưu tạm.

## Các quyết định

- **Ảnh đi qua service worker, không đi thẳng lên máy chủ.** Android gửi ảnh chia sẻ bằng một yêu cầu POST.
  Service worker chặn yêu cầu đó ngay trên máy, giữ ảnh trong bộ nhớ tối đa một phút rồi đưa cho trang. Nhờ vậy
  phiên hết hạn thì đăng nhập xong vẫn còn ảnh, và ảnh không nằm trong Cache hay ổ đĩa.
- **Khung trang giữ sẵn trên máy (30/12/2026).** Vừa chia sẻ ảnh thì trang mở từ bản giữ sẵn, không chờ mạng, nên ảnh lên
  đường sớm hơn. Cache của service worker chỉ có ba file tĩnh ai cũng tải được (khung, mã, kiểu chữ), không có ảnh hay
  số liệu. Mở trang bình thường thì khung vẫn lấy từ mạng. Đổi lại, lần chia sẻ đầu tiên sau khi deploy còn chạy bản
  trang trước đó, nên máy chủ phải nhận được yêu cầu của bản liền trước.
- **Trang vẽ lại ảnh trước khi gửi:** cạnh dài tối đa 1600px, mất luôn vị trí chụp và thông tin máy trong file.
- **Ảnh nằm trong D1, bảng `web_slip`, tới khi xác nhận hoặc xoá**, lâu nhất 30 ngày; quá hạn thì chỉ mất ảnh, các ô
  đã đọc còn nguyên. Không dùng R2 để khỏi thêm một nơi giữ dữ liệu và một quyền mới. Chỉ phiên đã đăng nhập của đúng
  tài khoản đó xem được ảnh, và phản hồi không được lưu vào cache. Không ghi log ảnh hay câu trả lời của AI.
- **Chưa xác nhận thì chưa có gì trong Excel.** Mã của tờ cũng là mã của khoản, nên bấm hai lần hay bấm trên hai máy vẫn
  chỉ ra một khoản.
- **Đọc ảnh sau khi đã nhận**, để người dùng quay lại app ngân hàng ngay. Lượt đọc bị cắt hay lỗi thì cron đọc lại, tối
  đa ba lần; hết lượt trong ngày thì chờ sang ngày mới (7 giờ sáng giờ Việt Nam).
- **AI luôn chọn sẵn một nhóm.** Mô tả từng ghi rồi (không phân biệt dấu) thì lấy nhóm hay dùng nhất của nó trong sổ; người dùng
  từng đổi nhóm của mô tả đó thì chỉ tính từ lần đổi gần nhất, nên sửa một lần là đủ. Đọc bản chép của Excel, không đọc
  nhật ký ghi, vì nhật ký không biết khoản đã đổi nhóm, hoàn tác hay sửa tay; chưa từng thì theo AI, nhưng
  AI tự nhận là phải đoán thì lấy Linh tinh: người dùng thà sửa một nhóm trống nghĩa còn hơn soát một nhóm đoán sai. AI được xem
  kèm tối đa 50 mô tả đã ghi (không có số tiền) làm mẫu.
- **Tờ nghi trùng thì nhắc, không chặn.** Nghi trùng là cùng số tiền và cùng ngày với một khoản trong sổ hay đang chờ
  vào Excel; không đòi giống mô tả vì khoản gõ tay thường viết khác nội dung chuyển khoản. Không dùng AI. Lệch một ngày
  chỉ tính khi giống mô tả hoặc ngày của tờ là ngày đoán. "Xác nhận nhiều tờ" bỏ qua các tờ này. Trang Tháng này đang
  khoá thì lời nhắc không nêu nội dung khoản kia, không so mô tả, và lời nhắc đang hiện cũng bị rút gọn ngay lúc khoá.
- **AI chỉ điền, không ghi.** Máy chủ kiểm lại từng ô AI trả về. Chữ trong ảnh có lừa được AI thì cũng chỉ
  ra một ô điền sai để người dùng thấy trước khi xác nhận.
- **Hai AI, cùng của Cloudflare.** Gemma được hỏi trước. Sau 6 giây chưa trả lời, hoặc lỗi, thì hỏi thêm Mistral
  Small và lấy câu trả lời dùng được đến trước. Lần thử đầu trên điện thoại thật, yêu cầu mất 32 giây rồi báo lỗi,
  khớp với việc Gemma không trả lời ảnh trong 30 giây; chưa rõ vì sao. Cả hai hỏng thì trang nêu lý do ngắn của
  từng AI (quá giờ, mã lỗi, sai dạng) để lần sau tìm nguyên nhân mà không cần log.
- **Tối đa 40 ảnh một ngày** cho mọi tài khoản, để không bao giờ dùng hết phần miễn phí. Gói Paid tính tiền
  khi vượt phần đó.
- CSP cho phép đúng một policy Trusted Types tên `sw`, vì trình duyệt đòi có nó mới cho đăng ký service worker.

## Rủi ro còn lại

- Ai vào được tài khoản Cloudflare, hoặc chiếm được một phiên đang đăng nhập, xem được các ảnh đang chờ, gồm tên và số
  tài khoản. Xác nhận đều tay thì số ảnh đó ít.
- D1 có bản khôi phục theo thời điểm (Time Travel, 7 ngày ở gói miễn phí, 30 ngày ở gói trả tiền), nên ảnh đã xoá vẫn
  khôi phục được trong chừng đó ngày bởi chủ tài khoản Cloudflare.
- Ai cầm được máy đang mở tab Ảnh mà không mở được trang Tháng này vẫn có thể đổi số tiền, ngày của một tờ để dò xem
  trong sổ có khoản nào như vậy không, nhưng không thấy nội dung.
- AI đọc sai mà người dùng xác nhận không nhìn kỹ thì khoản sai vào file.
- Trang lạ có thể đẩy một ảnh vào trang của người dùng (giống như bấm Chia sẻ). Hậu quả: thừa
  một tờ chờ và tốn một lượt đọc, không có khoản nào được ghi.
