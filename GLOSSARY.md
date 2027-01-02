# Bot ghi chi tiêu

Một bot Telegram ghi khoản chi vào workbook Excel trên OneDrive. Một người dùng,
một file mỗi năm. Người dùng có thể nhắn từ nhiều **tài khoản được phép** — các tài khoản
Telegram của chính người đó, do người đó tự liệt kê lúc cài; mọi tài khoản khác bị
bỏ qua im lặng. Tài liệu này là **từ điển thuật ngữ** — không phải spec, không
chứa chi tiết cài đặt.

## Xác thực OneDrive

**Chuỗi refresh token**:
Dãy token nối tiếp sinh ra từ một lần cấp quyền của Microsoft. Đổi một token lấy
access token sẽ vô hiệu nó và sinh ra token kế tiếp trong chuỗi.
_Tránh_: "refresh token" nói trống không khi đang bàn về nhiều bản sao.

**Người giữ chuỗi**:
Một nơi lưu giữ token hiện hành của chuỗi. Dự án này cố tình chấp nhận **hai**
người giữ trên cùng một chuỗi — D1 của Worker và `.dev.vars` của máy cá nhân —
nên mỗi bên dùng token là bên kia chết.

**Hết hiệu lực xác thực**:
Trạng thái quan sát được: bot không đổi được access token nữa. Có năm nguyên nhân
khác nhau cần năm cách sửa khác nhau — người dùng thu hồi quyền, token đã bị dùng
mất, client secret hết hạn (chỉ còn liên quan nếu app quay lại làm confidential client;
app hiện tại không có secret nào để hết hạn), kho token trống, hoặc chuỗi chưa từng đổi
được lần nào dù cấp ra hợp lệ — xem mục "Nguyên nhân thứ năm" bên dưới.
_Tránh_: "mất quyền ghi" khi dùng như một **chẩn đoán** — nó chỉ đúng cho một
trong năm nguyên nhân.

**code_verifier / code_challenge (PKCE)**:
Cặp giá trị Worker sinh ra thay cho client secret khi đổi authorization code lấy token
(RFC 7636). `code_verifier` là bí mật Worker giữ (cất tạm trong `pending_auth`, không bao
giờ hiện cho người dùng); `code_challenge` là băm SHA-256 của nó, gửi công khai lúc
`/authorize`. Microsoft đối chiếu hai giá trị này ở bước đổi code thay vì đòi client secret
— đây là cách một public client (không giữ được bí mật lâu dài) vẫn chứng minh được chính
mình là bên đã khởi tạo request.
_Tránh_: gọi `code_verifier` là "mã" trống không — dễ lẫn với authorization code do Microsoft
cấp qua redirect.

**Nguyên nhân thứ năm của "hết hiệu lực xác thực"**:
Chuỗi refresh token cấp ra bình thường, không ai thu hồi, kho token không trống, không có
client secret nào hết hạn (app là public client thật) — nhưng CHÍNH chuỗi đó chưa bao giờ
đổi được (`invalid_grant` mỗi lần gọi `exchangeRefreshToken`, dù access token cùng lô vẫn gọi
Graph 200 bình thường trong một giờ). Đo được với chuỗi do device code sinh ra cho tài khoản
Microsoft cá nhân này (issue #11) — không đổi lại được bất kể
Worker/vị trí, tốc độ lan truyền cấu hình Azure, hay độ trễ giữa lúc cấp và lúc đổi thử.
_Dấu vân tay_: access token gọi Graph vẫn 200 trong khi refresh token cùng grant đó trả
`invalid_grant` — khác bốn nguyên nhân kia (thu hồi quyền, token đã dùng mất, secret hết hạn,
kho trống) đều có dấu hiệu khác đi kèm. `/reauth` giờ dùng authorization_code + PKCE — luồng
đã biết chạy được cho tài khoản này — để tránh lặp lại nguyên nhân này.

**Thua cuộc đua**:
Tình huống một lượt chạy Worker đổi token xong thì phát hiện chuỗi đã tiến lên
bởi một lượt chạy khác. Không phải lỗi: lượt thua vứt token của mình đi và đi tiếp.

## Ghi khoản

**Khoản**:
Một dòng chi tiêu hoặc thu nhập người dùng gửi trong một tin nhắn.
_Tránh_: giao dịch, bản ghi.

**Tháng của khoản**:
Tháng của ngày tiêu. Khoản luôn nằm ở sheet của tháng này, bất kể trả bằng nguồn nào —
mỗi sheet tháng là "đã tiêu bao nhiêu trong tháng", không phải "tiền đã rời tài khoản
bao nhiêu". Vì vậy cuối kì ở sheet `Tóm tắt` không phải số dư ngân hàng thật.
_Tránh_: "tháng đích", "tháng trả" — từ thời khoản trả sau được dời sang tháng tiền rời
tài khoản; khái niệm đó đã bỏ.

**Khoản lệch tháng**:
Dòng có ngày thuộc tháng khác với sheet đang chứa nó. Bot không còn tạo ra loại này; nó
là di sản của thời dời khoản trả sau theo kỳ sao kê.

**Nguồn trả sau**:
Thứ người dùng trả bằng mà tiền chưa rời tài khoản ngay: thẻ HSBC (`hsbc`), thẻ VPBank
(`vpb`), SPayLater (`spl`), ví trả sau ZaloPay (`zlp`). Nguồn chỉ là **nhãn** cho biết
khoản được trả bằng gì — nó không ảnh hưởng khoản nằm ở tháng nào. Không có nguồn nghĩa
là tiền rời tài khoản ngay.
_Tránh_: "thẻ tín dụng" trống không — có hai thẻ, phải nói rõ thẻ nào. `cc` là token đã
nghỉ hưu của thẻ HSBC; mọi tiền tố `[cc]` trong file được đổi thành `[hsbc]`.

**Kỳ sao kê**:
Khoảng ngày từ sau ngày chốt trước đến hết ngày chốt này của một nguồn trả sau. Khoản tiêu đúng
ngày chốt thuộc kỳ đó. Kỳ chỉ dùng để tính phần đến hạn của **số chưa trả**, không đổi tháng của khoản.
Kỳ **đã chốt** thì số tiền không đổi nữa và phải trả trước hạn; kỳ **đang chạy** thì còn tăng.

**Chưa bút toán**:
Khoản của một nguồn trả sau mà ngân hàng chưa ghi vào sao kê khi chốt, nên thuộc kỳ ngay sau kỳ chứa ngày tiêu.
Mặc định khoản nào cũng **đã bút toán**; người dùng đổi trên trang web. Không đổi số chưa trả hay sổ Excel. Ngân
hàng ghi khoản đó rồi thì vẫn để nguyên dấu, vì nó nằm ở sao kê sau.

**Đang nợ**:
Dấu trên một khoản chi: người khác còn nợ người dùng tiền của khoản đó. Mặc định nợ cả khoản; tên người nợ và số nợ
riêng là tuỳ chọn. Không đổi khoản chi trong Excel.
_Tránh_: dùng cho tiền nợ thẻ hay ví — đó là **số chưa trả**.

**Tiền hoàn**:
Khoản thu nhập bot thêm khi người dùng bấm "Đã trả" ở một khoản **đang nợ**, ghi ngày bấm. Hoàn tác tiền hoàn thì
khoản chi trở lại đang nợ.

**Số chưa trả**:
Tổng các khoản mang nhãn một nguồn có ngày sau **mốc đã trả**, kể cả phần chưa chốt sao kê. Cộng
từ khoản đã ghi nên có thể lệch số thật (phí, lãi, khoản quên ghi). Đặt lại theo số ngân hàng báo thì
gồm **nợ cũ** đến ngày đặt, cộng khoản ghi từ đó.
_Tránh_: "dư nợ".

**Mốc đã trả**:
Ngày mà mọi khoản của một nguồn đến hết ngày đó coi như đã trả. Chỉ đổi khi người dùng bấm nút hoặc đặt lại số đang nợ;
bot không thấy được tiền rời tài khoản.

**Trả ngay**:
Phần tổng chi không thuộc nguồn trả sau nào: tổng chi trừ tổng của bốn nguồn.
_Tránh_: "tiền mặt" — nó gồm cả chuyển khoản và thẻ ghi nợ.

**So cùng kỳ**:
Phép so hai tháng khi một trong hai là tháng này: cả hai vế chỉ tính các khoản có ngày đến hết
ngày hôm nay của tháng. Hai tháng đã qua thì so trọn tháng.

**Hàng đợi ghi**:
Nơi giữ mọi khoản đã nhận mà chưa vào Excel. Mọi khoản đều đi qua đây: bot báo "Đã lưu" khi khoản
vào hàng đợi, rồi chuyển sang Excel sau. Lỗi phía Graph hay lúc hết hiệu lực xác thực thì khoản nằm lại đây.
_Tránh_: outbox, queue; "hàng đợi ghi lại" — tên từ thời chỉ khoản hỏng mới vào hàng đợi.

**Nhật ký thao tác**:
Danh sách chỉ thêm, ghi lại từng việc bot làm với một khoản: nhận, bắt đầu ghi, đã vào Excel, lỗi,
sửa tiền, đổi nhóm, hoàn tác, quay lại bản trước, lấy lại, và các chỗ **sửa tay** bot nhận ra. Để tra cứu, không dùng để dựng lại sổ.

**Bản** (của khoản):
Nội dung của khoản (số tiền, nhóm, mô tả, ngày, nguồn) sau một lần ghi hay sửa, kể cả sửa tay. Trang web cho **quay lại** một bản trước, và **lấy lại** khoản đã
hoàn tác hay đã xoá tay. Quay lại cũng là một thao tác mới trong nhật ký, không xoá bước nào.

**Bản chép**:
Bản sao trong D1 của các sheet tháng, để các lệnh xem và trang web khỏi chờ OneDrive. Excel vẫn là sổ chính;
lệch nhau thì bản chép sửa theo Excel. Bản chép không đối chiếu được với file quá 15 phút thì bot đọc thẳng Excel.
_Tránh_: "sao lưu" — sao lưu là chép nguyên file thành file mới trên OneDrive.

**Sửa tay**:
Dòng trong Excel được thêm, sửa hay xoá mà không qua bot. Bot nhận ra khi so Excel với bản chép, ghi vào nhật ký
thao tác và báo một tin sau khi file yên 10 phút. Đổi thứ tự dòng không phải sửa tay.

**Dọn bảng**:
Việc bot làm trên bảng vừa nhận khoản, sau khi đã gửi tin xác nhận: sắp các khoản theo
ngày tăng dần (cùng ngày giữ thứ tự ghi, dòng thiếu ngày nằm dưới) rồi bảo đảm đáy bảng
có ít nhất một **dòng trống**. Dọn bảng chỉ thêm, không bao giờ xoá dòng nào. Lỗi khi dọn
chỉ gửi một tin cảnh báo, không làm khoản bị ghi lại. `/undo` không dọn.
_Tránh_: "sắp xếp" trống không — dọn gồm cả việc thêm dòng trống.

**Sao lưu**:
Chép nguyên file Excel thành một file mới trong thư mục `Sao lưu` cạnh file gốc. Chạy 8 giờ
sáng thứ Hai và khi người dùng gửi `/saoluu`. Bot không ghi đè và không xoá bản sao lưu nào.

**Dòng nghi trùng**:
Có hai loại. Nghi trùng y hệt: các dòng cùng ngày, cùng số tiền, cùng mô tả (không phân biệt hoa thường, dấu, nguồn trả sau),
kể cả khi nằm ở hai nhóm khác nhau. AI đoán trùng: hai dòng cùng ngày, cùng số tiền, mô tả khác
chữ nhưng AI cho là cùng một khoản ("cà phê", "cafe sữa"). Chỉ là nghi ngờ: gửi xe hai lần một ngày cũng trông y hệt,
nên bot chỉ báo, không bao giờ tự xoá.
_Tránh_: "dòng trùng" trống không — chỉ người dùng mới biết có trùng thật hay không.

**Mã đăng nhập**:
Mã 12 ký tự bot gửi khi người dùng gõ `/web`, đổi được đúng một **phiên** trên trang web. Dùng một
lần, hết hạn sau 5 phút; lấy mã mới thì mã cũ mất hiệu lực.
_Tránh_: "mật khẩu" — không có mật khẩu nào cả.

**Phiên**:
Một thiết bị đang đăng nhập trang web. Hết khi người dùng đăng xuất, sau 7 ngày không dùng, hoặc
sau 30 ngày. `/web thoat all` kết thúc mọi phiên của mọi tài khoản được phép.

**Khoá trang**:
Trạng thái của một **phiên** còn đăng nhập nhưng phải quét vân tay (hoặc nhập **mã đăng nhập**) mới xem và ghi được. Khoá
sau khi rời trang đủ số phút đã đặt. Người dùng bỏ khoá được từng trang (Ghi khoản, Ảnh, Tháng này). Khác với đăng xuất: phiên vẫn còn.
_Tránh_: "hết phiên", "đăng xuất".

**Khoản hay ghi**:
Khoản có cùng nhóm, mô tả, số tiền và nguồn đã ghi từ 2 lần trong 90 ngày; trang web hiện thành nút
bấm để điền sẵn vào ô nhập, chưa ghi. Người dùng tự thêm được khoản chưa
từng ghi, và xoá được khoản bot rút ra; xoá nút không đụng tới khoản trong Excel. Ấn giữ để đổi vị trí; chưa đổi thì "ăn trưa" đứng đầu, còn lại theo số lần.

**Ảnh biên lai**:
Ảnh chuyển khoản, hoá đơn hay đơn hàng người dùng đưa vào trang web để AI điền sẵn các ô. Mỗi ảnh thành một tờ chờ
xác nhận.

**Tờ chờ xác nhận**:
Một ảnh biên lai cùng các ô AI đã điền, nằm ở tab Ảnh. Chưa phải là khoản: chưa có trong Excel, chưa tính vào tháng.
Người dùng xác nhận thì tờ thành khoản, còn tờ và ảnh bị xoá.
_Tránh_: khoản đang chờ (đó là khoản đã ghi nhưng chưa vào Excel)

**Tờ nghi trùng**:
Tờ biên lai cùng số tiền, cùng ngày với một khoản đã ghi, nên có thể là chính khoản đó đã gõ tay hay chia sẻ lần trước.
Chỉ là lời nhắc: người dùng vẫn ghi được.

**Dòng trống**:
Dòng của bảng chi tiêu có cả ba ô (mô tả, ngày, số tiền) rỗng. Dòng thiếu một phần — ví dụ
có mô tả mà chưa có số tiền — không phải dòng trống và không bao giờ bị xoá.
_Tránh_: "dòng thừa".

**Số tiền mơ hồ**:
Số tiền trong khoảng 1000–9999, không đoán được người dùng ghi nghìn hay đồng.
Bot hỏi lại thay vì đoán.
