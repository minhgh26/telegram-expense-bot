# Nợ chỉ là dấu trên khoản chi, tiền trả lại vào Thu nhập

Khi người khác nợ tiền của một khoản chi, sổ Excel vẫn ghi đủ số đã chi, và lúc họ trả thì thêm
một khoản tiền hoàn vào Thu nhập, ngày nhận tiền. Dấu nợ (có nợ không, tên, số nợ) chỉ nằm ở D1.
Người dùng chọn cách này: "tháng này tôi chi bao nhiêu" phải khớp số tiền thật đã rời tay, cùng
tinh thần với ADR 0002. Cách bị bỏ là trừ phần nợ khỏi khoản chi: khoản sẽ đổi số sau khi đã
đối chiếu, và trả khác tháng thì sửa vào sổ của tháng đã qua.

## Consequences

- Thu nhập gồm cả tiền hoàn, nên không còn là "tiền làm ra". Tiền hoàn có mô tả bắt đầu bằng `tiền hoàn`.
- "Đã trả" không lưu thành một ô riêng, mà suy từ khoản tiền hoàn còn trong sổ hay không. Hoàn tác khoản
  đó ở đâu thì nợ cũng tự mở lại; hai chỗ không lệch nhau được.
- Chỉ đánh dấu được khoản bot ghi, vì dấu gắn với mã khoản; dòng gõ tay trong Excel thì không.
