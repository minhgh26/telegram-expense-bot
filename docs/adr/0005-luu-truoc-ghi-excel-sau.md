# Lưu khoản vào D1 rồi báo ngay, chuyển sang Excel sau

Ghi một khoản vào Excel mất 14–24 giây (đo 20–26/12/2026), gần hết là chờ OneDrive. Người dùng không
cần chờ việc đó. Vì vậy bot lưu khoản vào **hàng đợi ghi** (bảng `outbox` trong D1), trả lời ngay, rồi
mới chuyển sang Excel ở nền. Excel vẫn là nơi giữ sổ chính; D1 chỉ giữ khoản tới khi nó vào Excel.

## Hai bảng, không phải event store đầy đủ

- `outbox` giữ trạng thái hiện tại của khoản chưa xong. Xong thì xoá.
- `entry_event` là **nhật ký thao tác**, chỉ thêm: nhận, bắt đầu ghi, đã vào Excel, lỗi, bỏ hẳn, sửa tiền,
  đổi nhóm, hoàn tác. Mỗi khoản có một mã (`entry_id`) đi suốt các dòng này.

Khi khoản còn trong hàng đợi, trạng thái và dòng nhật ký đổi trong cùng một batch. Khi khoản đã ở trong Excel thì
không có batch chung được với OneDrive: dòng nhật ký ghi ngay sau khi Excel đổi xong.

Không dựng lại trạng thái từ nhật ký. Người dùng còn sửa tay trong Excel, nên nhật ký không bao giờ là
toàn bộ sự thật; nó để tra xem bot đã làm gì.

Trang web đọc nhật ký để hiện lịch sử từng khoản và các **bản** của nó. Khi quay lại một bản, số tiền và nhóm cũ lấy
từ nhật ký, nhưng dòng cần sửa vẫn phải khớp trong Excel. Khoản đã sửa tay thì tìm theo bản chép (ADR-0006); vẫn không khớp thì bot không đụng vào file.
Khoản đã hoàn tác thì vào lại hàng đợi với đúng mã cũ. Mã chống trùng gắn với bước hoàn tác, nên bấm hai lần vẫn một dòng.

## Không trùng, không mất

Lượt chạy nền có thể bị Cloudflare cắt bất kỳ lúc nào (30 giây sau khi trả lời), và OneDrive có thể báo
lỗi dù dòng đã được thêm. Trước khi thêm dòng, bot đếm và lưu số dòng giống hệt khoản này. Lần thử sau
đếm lại: nhiều hơn thì dòng đã vào rồi, bot chỉ làm nốt phần báo tin và dọn bảng.

Mỗi lúc chỉ một lượt được sửa Excel (`excel_lock`): sắp bảng làm mọi chỉ số dòng đổi chỗ. Hoàn tác, Sửa
tiền, Đổi nhóm cũng phải giữ khoá, nên khoản không thể vào Excel giữa lúc đang được sửa.

## Hệ quả

- "Đã lưu" nghĩa là đã nằm trong D1. Tin 📝 trong Telegram đổi thành ✅ khi khoản vào Excel.
- `/today`, `/thang`, `/nam`, `/han`, `/bieudo` và trang web cộng thêm khoản đang chờ. File Excel mở tay thì chưa thấy.
- Các lệnh trong một lượt ghi dùng chung một phiên Excel của Graph. Không mở được phiên thì chạy như cũ.

## Rủi ro còn lại

- Dòng bị sửa hoặc xoá tay đúng lúc một khoản giống hệt đang được thử lại thì phép đếm có thể sai: khoản
  bị ghi trùng hoặc bị coi là đã ghi.
- Khoản gõ dồn dập trên Telegram có thể phải đợi cron mỗi phút. Mỗi lượt cron ghi tối đa 4 khoản vì gói miễn
  phí chỉ cho 50 lệnh gọi ra ngoài mỗi lượt; lượt sau ghi tiếp ngay. Khoản đã hỏng thì cron 5 phút thử lại.
