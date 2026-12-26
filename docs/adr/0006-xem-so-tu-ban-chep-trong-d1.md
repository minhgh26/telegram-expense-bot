# Xem số từ bản chép trong D1, Excel vẫn là sổ chính

Các lệnh xem và trang web phải chờ OneDrive đọc từng sheet, `/nam` đọc tới 12 sheet. Vì vậy bot giữ một
**bản chép** của các sheet tháng trong D1 và đọc từ đó. Excel vẫn là sổ chính: người dùng sửa tay được, và
lệch nhau thì bản chép sửa theo Excel. Có bản chép rồi thì so được với Excel để báo chỗ **sửa tay**.

## Ba bảng

- `sheet_copy`: nguyên bản từng sheet. Các lệnh xem chạy đúng phép tính cũ trên nó, nên số ra như đọc từ Excel.
- `expense`: từng dòng của sổ kèm mã `entry_id`. Khoản bot ghi dùng cùng mã với nhật ký thao tác; dòng gõ tay
  được cấp mã `x-…`. Bảng này để so và để tra theo khoản.
- `book_state`: dấu nội dung (`cTag`) của file mỗi năm ở lần hỏi gần nhất.

Không tính lại các tổng từ `expense`: tổng trong file là công thức của người dùng.

## Theo kịp Excel

- Bot đổi Excel xong thì đổi bản chép ngay, khi còn giữ khoá Excel (`recordChange`). Code mới có đổi Excel
  mà quên bước này thì bot sẽ báo nhầm là sửa tay.
- Mỗi phút, nếu không có khoản nào chờ ghi, bot hỏi `cTag` (một lệnh gọi nhẹ). Dấu đổi thì đọc lại mỗi lượt
  hai sheet, tháng này và tháng trước đi đầu.
- OneDrive có lúc trả bản cũ, nên một chỗ khác chỉ được tin khi hai lần đọc cách nhau 90 giây đều thấy y như
  vậy và bot không ghi gì vào sheet đó trong 5 phút.
- Quá 15 phút không đối chiếu được thì đọc thẳng Excel như trước, lỗi thì báo lỗi. Không đưa số cũ ra như số mới.

## Hệ quả

- Chỗ sửa tay hiện trong các lệnh xem sau khoảng 3 phút, trước đây là ngay.
- Tin báo sửa tay gộp theo khoản, gửi khi file yên 10 phút, chậm nhất một giờ. Sửa rồi trả lại như cũ thì không báo.
- Dòng dời sang sheet tháng khác được báo là một dòng mất và một dòng thêm.
- Khi sửa, xoá hay lấy lại một khoản, bot chỉ nhận một dòng là của khoản đó nếu bảng có nhiều dòng như vậy hơn số khoản khác giống hệt trong bản chép. Sửa hai ô một lúc thì lần so chỉ thấy mất một dòng, thêm một dòng; trang web không cho lấy lại khoản như vậy để tránh ghi trùng.
- Ô số tiền là công thức mà kết quả đổi thì cũng bị báo là sửa tay.
- `/saoluu`, lượt ghi và các nút sửa vẫn đọc thẳng Excel.
