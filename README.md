# Bot Telegram ghi chi tiêu vào Excel

Ghi một khoản chi tiêu vào đúng bảng trong `Theo dõi chi tiêu.xlsx` trên OneDrive
bằng một tin nhắn Telegram, kèm xác nhận có số liệu tổng trong dưới một giây.

```
/food ăn trưa 40k
```
```
✅ ăn trưa · 40.000đ · 08/08 → Ăn uống sinh hoạt

Ăn uống sinh hoạt (T8)      215.000đ
Hôm nay                      40.000đ
Tổng chi T8                2.415.000đ
```

**Đang chạy tại:** `https://telegram-expense-bot.minhgh.workers.dev`

---

## Cách dùng

```
/<lệnh>  [ngày]  <mô tả>  <số tiền>
```

Vị trí của ngày và mô tả linh hoạt — bot quét token, không đọc theo vị trí cứng.

### 9 lệnh ghi

| Lệnh | Nhóm | Lệnh | Nhóm |
|---|---|---|---|
| `/food` | Ăn uống sinh hoạt | `/other_expense` | Chi tiêu khác |
| `/eat_out` | Ăn ngoài | `/income` | Thu nhập |
| `/transport` | Phương tiện di chuyển | `/invest` | Đầu tư |
| `/force` | Chi tiêu bắt buộc | `/saving` | Tiết kiệm |
| `/other` | Linh tinh | | |

### Lệnh khác

`/undo` hoàn tác khoản gần nhất · `/today` chi tiêu hôm nay · `/thang` xem một tháng
· `/han` số chưa trả của thẻ và ví · `/nam` tổng kết năm
· `/web` trang web · `/saoluu` sao lưu và tìm dòng nghi trùng · `/reauth` cấp quyền lại OneDrive · `/help`

### Nút dưới tin ✅

Ghi xong, bot dọn bảng rồi hiện ba nút dưới tin xác nhận (chậm hơn tin một hai giây). Nút dùng
được cho cả khoản cũ, không chỉ khoản gần nhất.

| Nút | Việc |
|---|---|
| ↩️ Hoàn tác | xoá dòng khỏi Excel, tin ✅ đổi thành "Đã hoàn tác" |
| 🏷 Đổi nhóm | chọn nhóm mới, dòng chuyển sang bảng của nhóm đó, giữ ngày và số tiền |
| ✏️ Sửa tiền | nhắn số mới, ví dụ `45k`, không cần lệnh |

Sửa xong thì tin ✅ cập nhật luôn cả ba dòng tổng. Khoản trả bằng thẻ hoặc ví trả sau chỉ đổi
được giữa các nhóm chi. Bot tìm dòng theo nội dung: dòng vừa bị sửa tay trong Excel thì chờ
khoảng 5 phút cho bot nhận ra; trước đó bot báo không thấy và không đụng gì. Tin ✅ gửi trước khi có tính năng này không có nút.

### Xem và so sánh tháng

| Gõ | Bot trả lời |
|---|---|
| `/thang` | tháng này, so với tháng trước |
| `/thang 11` | tháng 11 gần nhất, so với tháng 10 |
| `/thang 12/2026` | tháng 12 của file 2026 |
| `/thang 11 8` | tháng 11, so với tháng 8 |

Mỗi câu trả lời có: tổng từng nhóm, tổng chi, thu nhập, tổng theo từng thẻ/ví trả sau (còn lại
là **Trả ngay**), và phần chênh lệch so với tháng kia.

Có tháng này trong phép so thì **cả hai tháng chỉ tính đến hết ngày hôm nay** (ngày 24 thì so
1–24 với 1–24). Khoản thiếu ngày không tính vào phép so này, bot ghi rõ số tiền bị bỏ ra.
Tháng 1 so với tháng 12 ở file năm trước; năm đó không có file thì bot nói rõ là chưa so được.

### Nhắc trả thẻ và ví

| Gõ | Bot làm gì |
|---|---|
| `/han spl 24 10` | SPayLater chốt sao kê ngày 24, hạn trả ngày 10 |
| `/han hsbc 7 55 ngày` | HSBC chốt ngày 7, miễn lãi tối đa 55 ngày: hạn trả là 25 ngày sau ngày chốt |
| `/han hsbc nợ 300000` | lấy số này (app ngân hàng báo) làm số đang nợ hôm nay, từ giờ cộng tiếp khoản mới |
| `/han hsbc tat` | thôi nhắc thẻ HSBC |
| `/han` | số chưa trả và hạn tới của mọi nguồn đã đặt |

Trên trang web: đặt ngày sao kê và hạn trả (45 ngày, 55 ngày hoặc ngày cố định) ở **Cài đặt**; chạm vào một thẻ hay ví ở
**Tháng này** (đang hiện toàn bộ số chưa trả) để xem kỳ đã chốt và kỳ đang chạy. Dùng chung lịch với `/han`.

Khoản vừa ghi bằng thẻ hay ví coi như đã bút toán. Chạm vào khoản ở danh sách khoản đã ghi rồi bật **Chưa bút toán** thì
khoản đó có chữ **chưa bút toán** và tính sang kỳ sao kê sau, tổng chưa trả không đổi.

### Khoản người khác đang nợ

Chạm vào một khoản chi ở danh sách khoản đã ghi rồi bật **Đang nợ**. Mặc định nợ cả khoản; muốn thì ghi tên và số nợ
riêng. Đầu danh sách có tổng đang nợ, chạm vào để chỉ xem các khoản đó. Bấm **Đã trả** thì khoản chi giữ nguyên, Thu nhập
thêm một dòng như `tiền hoàn Hà: lẩu sinh nhật`. Bấm nhầm thì hoàn tác được, ở trang hoặc bằng nút ↩️ trong Telegram.

Đặt nhiều nguồn trong một tin: mỗi dòng một nguồn. Tin nhắc gửi về tài khoản đã đặt.

- **Cuối tháng:** 9 giờ sáng mỗi ngày từ 28 tới hết tháng (tháng 2 từ 3 ngày trước ngày cuối), một tin gộp số chưa trả của từng nguồn và tổng, tính đến
  hết hôm trước, kể cả phần chưa chốt sao kê. Bấm **Đã trả hết** thì bot thôi nhắc;
  khoản tiêu sau đó dồn sang tháng sau.
- **Trước hạn:** kỳ đã chốt mà chưa bấm Đã trả thì bot nhắc mỗi sáng, từ 3 ngày trước hạn
  tới ngày hạn. Ngày nào còn tin gộp cuối tháng kịp trước hạn thì bot để tin đó nhắc.

Dùng `/han <nguồn> nợ <số>` khi số chưa trả lệch với ngân hàng, hoặc khi chỉ trả phần đã chốt. Số
này được tính vào kỳ sao kê chứa hôm nay; mọi kỳ trước coi như đã trả. Excel không đổi.

Nguồn mới đặt được coi như đã trả hết đến cuối tháng trước. Khoản ghi bù cho ngày đã bấm Đã trả sẽ
không được tính vào số chưa trả. Số tiền cộng từ các khoản mang nhãn của nguồn đó (khoản tiêu đúng
ngày chốt thuộc kỳ vừa chốt), không gồm phí, lãi hay khoản chưa ghi, nên cần đối chiếu với app. Ngày
29–31 ở tháng ngắn hơn được hiểu là ngày cuối tháng.

### Biểu đồ

| Gõ | Bot gửi ảnh |
|---|---|
| `/bieudo` | tháng này, mỗi nhóm chi một thanh |
| `/bieudo 11` · `/bieudo 12/2026` | một tháng khác |
| `/bieudo nam` | năm nay, mỗi tháng một cột |
| `/bieudo 2026` | một năm khác |

Tháng chưa hết được vẽ cột nhạt trong biểu đồ năm. Ảnh vẽ ngay trong Worker (`src/chart/`),
số liệu không gửi cho dịch vụ vẽ ảnh nào; chỉ Telegram nhận ảnh. Nét chữ là Inter (SIL OFL 1.1),
nhúng sẵn bằng `scripts/build-font.py`.

### Tổng kết năm

`/nam` tổng kết năm nay, `/nam 2026` xem năm cũ. Bot trả lời: tổng chi, thu nhập, tổng từng nhóm và

- **Tháng chi nhiều nhất.** Tháng này được tính cả khi chưa hết, bot ghi rõ là chưa hết tháng.
- **Nhóm tăng mạnh nhất:** nhóm có mức chi trung bình mỗi tháng tăng nhiều tiền nhất từ nửa đầu
  sang nửa sau của các tháng đã trọn. Số tháng lẻ thì bỏ tháng giữa: 1–11 là T7–T11 so với T1–T5.
- **5 khoản lớn nhất.** Các khoản trùng cả mô tả lẫn số tiền gộp thành một dòng, ví dụ `(12 lần)`.

Không đọc được tháng nào thì bot nói rõ các tổng chưa gồm tháng đó.

### Trang web

Gõ `/web`, bot gửi mã đăng nhập và nút mở trang `https://<địa chỉ worker>/web`. Trên Android: mở
bằng **Chrome**, đăng nhập, rồi menu ⋮ > **Thêm vào màn hình chính**. Bấm giữ biểu tượng để vào thẳng
"Ghi khoản" hoặc "Xem tháng này".

- **Ghi khoản:** gõ như trong Telegram, ví dụ `/eat_out cà phê 45k hsbc hqua`, trang trả lời ngay
  dưới tin. Bấm nút nhóm để khỏi gõ lệnh; bấm khoản hay ghi thì tin được viết sẵn vào ô, sửa rồi gửi. Ở đây chỉ ghi khoản, các
  lệnh như `/thang`, `/undo` vẫn gõ trong Telegram. Vuốt ngang là sang tab Ảnh.
  Các tin đã ghi được khoản vẫn còn khi mở lại, trên mọi thiết bị; kéo lên để xem tin cũ hơn. Khoản sửa hay hoàn tác ở đâu thì câu
  trả lời dưới tin cũng đổi theo. Nếu bạn bỏ khoá riêng trang Ghi khoản thì tin cũ vẫn cần mở khoá mới hiện.
  Hàng khoản hay ghi: ấn giữ rồi kéo để đổi vị trí, kéo xuống thùng rác ở cuối màn hình để xoá nút (khoản đã ghi vẫn còn).
  Muốn thêm nút thì gõ khoản đó vào ô tin nhắn rồi bấm **+** ở cuối hàng, tối đa 12 nút tự thêm. Mọi thiết bị thấy cùng một
  hàng. Mất mạng thì trang giữ khoản và tự gửi khi có mạng, miễn là chưa đóng trang. Mỗi khoản ghi từ trang vẫn có tin ✅
  trong Telegram, hoàn tác bằng nút dưới tin đó.
  Kiểu nhập **Chọn từng ô** đang ẩn; muốn có lại thì đổi `PICK_FIELDS` trong `src/web/page.ts` thành `true` rồi deploy.
- **Ảnh:** tab riêng cho ảnh chuyển khoản. Trong ngày chỉ cần bấm **Chia sẻ** ở biên lai của app ngân hàng (hoặc ảnh
  chụp màn hình) rồi chọn **Chi tiêu**; gửi được nhiều ảnh một lúc. Mỗi ảnh thành một **tờ** nằm chờ, chưa vào Excel và
  chưa tính vào tháng. Khi rảnh thì mở tab Ảnh xem từng tờ: AI đã điền số tiền, ngày, nguồn trả, nhóm (theo thói quen
  của bạn nếu từng ghi mô tả đó), còn mô tả là nguyên văn nội dung chuyển khoản. Không rõ tiền
  dùng vào việc gì thì nhóm là Linh tinh. Bạn đổi nhóm một lần (ở tờ, dưới tin ✅, trên trang hay trong Excel) thì lần sau
  mô tả đó theo nhóm mới. Tờ cùng ngày, cùng số tiền với khoản đã ghi thì có dòng cam "Giống khoản đã ghi"; vẫn ghi
  được nếu đúng là hai khoản khác nhau. Số tiền, mô tả hay ngày AI không chắc thì ô đó màu cam. Dòng nhóm có ba nhóm
  bạn hay ghi nhất trong 90 ngày, nút cuối mở đủ chín nhóm.
  Sửa ô nào thì bấm vào ô đó (dấu × ở cuối ô Mô tả xoá hết chữ), rồi **Đúng, ghi vào sổ**. Vuốt ngang để xem tờ kế hay tờ trước, tới cuối thì quay về đầu.
  Nút **Theo ngày** ở trên cùng gom các tờ theo ngày chi, có tổng tiền từng ngày: bấm dấu tích để xác nhận một tờ,
  **Xác nhận N tờ** để xác nhận các tờ đã đủ thông tin của ngày đó, bấm vào dòng để xem ảnh và sửa. Máy nhớ kiểu xem
  đã chọn. Ghi hay xoá nhầm có 5 giây để hoàn tác. Trên máy tính thì dán hoặc kéo ảnh vào trang. AI đọc tối đa 40 ảnh một ngày, ảnh thừa được đọc
  tiếp sau 7 giờ sáng hôm sau; tối đa 100 tờ chờ cùng lúc. Nút Chia sẻ chỉ có trên Android, sau khi thêm trang vào màn
  hình chính bằng Chrome; đã thêm trước 26/12/2026 thì xoá biểu tượng rồi thêm lại.
- **Khoản đã ghi:** ở phần Tháng này. Chạm vào một khoản để xem nó đã sửa gì, lúc nào, rồi về lại một bản trước, hoặc
  lấy lại khoản đã hoàn tác hay đã xoá. Chỗ bạn sửa tay trong Excel hiện sau vài phút. Chỉ có khoản ghi từ 26/12/2026.
- **Tháng này:** tổng chi, so cùng kỳ tháng trước, chi theo nhóm, số chưa trả và hạn của thẻ, ví. Trên máy tính phần
  này nằm cạnh ô ghi; nút ở góc phải trên ẩn hoặc hiện nó, máy đó nhớ lựa chọn cho lần sau.
  Con mắt cạnh "Đã chi" và con mắt cạnh "Tiền vào và để dành" ẩn hoặc hiện riêng từng phần, máy cũng nhớ. Các số khác vẫn hiện.
  Ẩn thì bấm là xong; hiện lại phải quét vân tay, kể cả khi đã tắt khoá trang. Vào lại bằng mã `/web` cũng hiện lại số.

- **Khoá vân tay:** mở trang phải quét vân tay, rời trang 5 phút thì quét lại. Đăng nhập bằng mã xong, trang mời cài vân
  tay cho máy đó. Tab **Cài đặt** để tắt, bật hoặc đặt số phút (0 đến 1440); `0` là rời màn hình thì
  khoá ngay. Cài đặt áp dụng cho mọi máy; tắt hoặc nới dài phải quét vân tay. Trang mở mà không ai chạm 5 phút cũng khoá.
  Trong tab đó cũng chọn được trang nào cần vân tay: Ghi khoản, Ảnh, Tháng này; mặc định cả ba. Trang đã bỏ khoá thì ai
  cầm máy cũng xem và sửa được. Bỏ khoá phải quét vân tay, và Cài đặt luôn khoá.
  Vân tay không nhận thì bấm **Dùng mã từ Telegram**. Đang khoá vẫn chia sẻ ảnh biên lai vào hàng chờ được, không phải quét.
  Nên bật khoá riêng của Telegram, vì ai mở được Telegram trên máy bạn thì lấy được mã.

**Bảo mật.** Không có mật khẩu: chỉ tài khoản Telegram được phép mới lấy được mã, mã dùng một lần và
hết hạn sau 5 phút. Mỗi lần có thiết bị đăng nhập, bot nhắn kèm nút đăng xuất tất cả; `/web thoat all` cũng
làm việc đó và gỡ mọi vân tay đã cài. `/web ls` liệt kê thiết bị đang đăng nhập kèm vị trí ở lần dùng gần nhất (đoán theo mạng, có thể
lệch thành phố). Phiên hết sau 7 ngày không dùng, lâu nhất 30 ngày. Trang không lưu số liệu trên máy.
Ảnh biên lai được gửi tới AI của Cloudflare để đọc và nằm trong D1 tới khi bạn xác nhận hoặc xoá tờ đó, lâu nhất 30 ngày. Lý do và các rủi ro còn lại:
[ADR-0003](docs/adr/0003-dang-nhap-trang-web-bang-ma-telegram.md), [ADR-0004](docs/adr/0004-doc-anh-bien-lai-bang-ai.md), [ADR-0007](docs/adr/0007-khoa-trang-web-bang-van-tay.md).

### Sao lưu và dòng nghi trùng

8 giờ sáng thứ Hai, bot chép file Excel vào thư mục `Sao lưu` cạnh file gốc
(`Theo dõi chi tiêu 2026 - 2026-12-28.xlsx`) rồi báo các dòng nghi trùng của tháng trước và
tháng này. Trong tháng 1, bot sao lưu cả file năm cũ. `/saoluu` làm việc đó ngay.

**Nghi trùng** = cùng ngày, cùng số tiền, cùng mô tả (không phân biệt hoa thường, dấu, thẻ/ví).
Hai dòng cùng ngày, cùng số tiền nhưng khác mô tả thì bot hỏi AI của Cloudflare xem có phải cùng
một khoản không. Mỗi lần hỏi tốn dưới 100 trong 10.000 neuron miễn phí mỗi ngày; hết lượt hoặc AI
lỗi thì bot bỏ bước này và nói rõ trong tin, sao lưu vẫn chạy.
Bot chỉ báo, **không tự xoá dòng nào**. Tin thứ Hai chỉ liệt kê nhóm mới so với bản sao lưu
trước; `/saoluu` liệt kê tất cả. Bản sao lưu không bao giờ bị ghi đè hay xoá.

Sao lưu lỗi thì bot thử lại mỗi 5 phút đến 8:55, vẫn lỗi mới nhắn. Khôi phục: mở bản sao lưu
trên OneDrive, chép các dòng cần lấy lại vào file gốc. Đừng xoá file gốc rồi đổi tên bản sao
lưu: bot tìm file theo id, không theo tên.

### Số tiền

| Gõ | Thành |
|---|---|
| `40k` `40K` `40n` | 40.000 |
| `1tr` `1m` | 1.000.000 |
| `1tr5` `1.5tr` | 1.500.000 |
| `543363.97` `543.363,97` | 543.364 (phần lẻ làm tròn về đồng) |
| `40.000` `40000` | 40.000 |
| `40` (số trần ≤ 999) | 40.000 — nhân 1000 |
| `3000` (số trần 1000–9999) | **bot hỏi lại bằng nút** |
| `40000` (số trần ≥ 10000) | 40.000 — giữ nguyên |

Vùng 1000–9999 thật sự mơ hồ (`3000` có thể là gửi xe 3.000đ hoặc 3 triệu) nên bot
đưa hai nút để bạn chọn. **Không bấm gì thì không ghi gì.**

### Ngày

Bỏ trống = hôm nay · `hqua` · `hkia` · `5/8` (ngày/tháng) · `8/8/2026`

Không gõ năm thì là năm nay, trừ khi ngày đó còn hơn nửa năm nữa mới tới: gõ `31/12` vào đầu
tháng 1/2027 là 31/12/2026.

### Mã viết tắt

Đọc trực tiếp từ sheet `Note` (cột E = mã, cột F = tên đầy đủ). Thêm mã mới bằng cách
gõ thêm một dòng trong Excel — **không cần sửa code, không cần deploy lại**.

### Nguồn trả sau

Thêm một token vào tin nhắn, ở bất kỳ vị trí nào:

```
/food ăn trưa 40k vpb
```

| Token | Nguồn | Emoji |
|---|---|---|
| `hsbc` | Thẻ HSBC | 💳 |
| `vpb` | Thẻ VPBank | 🟢 |
| `spl` | SPayLater | 🛍️ |
| `zlp` | Ví trả sau ZaloPay | 🔵 |

Nguồn chỉ là **nhãn** cho biết khoản được trả bằng gì: nó không đổi khoản nằm ở tháng
nào. Mọi khoản — tiền mặt hay trả sau — nằm ở sheet của **tháng tiêu** (tháng của ngày
trong khoản), kể cả khoản quẹt cuối tháng 12. Dòng Excel mang tiền tố `[hsbc]` /
`[vpb]` / `[spl]` / `[zlp]` trong ô mô tả; không tiền tố nghĩa là tiền rời tài khoản
ngay. Tin xác nhận ghi nguồn bằng `emoji nhãn`, ví dụ `💳 Thẻ HSBC`.

Hệ quả: cuối kì ở sheet `Tóm tắt` là thu − tiêu luỹ kế theo tháng tiêu, **không phải số dư
ngân hàng**. Và **không ghi khoản trả nợ thẻ / trả sao kê**: món tiêu đã được ghi lúc quẹt,
ghi thêm lúc trả là tính hai lần. Lý do: [ADR-0002](docs/adr/0002-khoan-nam-o-thang-tieu-khong-phai-thang-tra.md).

`cc` (token cũ của thẻ HSBC) không còn là token: gõ `/food ăn trưa 40k cc` thì bot ghi
mô tả "ăn trưa cc" như một khoản tiền mặt, không cảnh báo.

Các token chỉ dùng cho 6 nhóm chi tiêu. Với `/income`, `/invest`, `/saving` thì bot từ chối.

Chỉ nhận đúng bốn chữ `hsbc` / `vpb` / `spl` / `zlp`, **không nhận `thẻ`, `ví`, `td`** — vì
`/other nạp thẻ 100k` là câu hoàn toàn bình thường để ghi nạp thẻ điện thoại.

Ngược lại, bốn chữ đó **luôn** bị bóc khỏi mô tả và hiểu là nguồn: `/force ăn tối hsbc 500k`
sẽ ghi thành `[hsbc] ăn tối` như một khoản quẹt thẻ. Muốn nhắc tên ngân hàng trong mô tả
thì gõ đầy đủ (`VPBank`) hoặc viết khác đi. Mã viết tắt tên `HSBC` hay `VPB` trong sheet
`Note` cũng sẽ không bao giờ được bung.

---

## Cách hoạt động

```
📱 Telegram  ──webhook──▶  ⚡ Cloudflare Worker  ──Graph API──▶  📊 Excel trên OneDrive
                                    │
                                    └──▶  🗄️ Cloudflare D1
                                          refresh token · con trỏ undo
                                          hàng đợi ghi · nhật ký thao tác
                                          bản chép của Excel, cho các lệnh xem
```

Không có bộ phận nào chạy trên máy cá nhân. Excel được ghi bởi chính engine của
Microsoft nên `SUBTOTAL` và sheet `Tóm tắt` tự tính lại — bot không đụng vào công thức.

Bảng đích suy ra trực tiếp: `/food` + ngày trong tháng 8 → bảng `food_8`.

**Bảng tự dọn.** Sau khi trả lời xác nhận, bot dọn bảng vừa nhận khoản: các khoản xếp theo
ngày tăng dần (cùng ngày giữ thứ tự ghi), dòng thiếu ngày nằm dưới, và đáy bảng luôn có
ít nhất một dòng trống để gõ tay. Bot chỉ thêm dòng trống, **không bao giờ xoá dòng nào**
khi dọn — dòng trống thừa thì bạn tự xoá tay. Chỉ bảng vừa ghi được dọn — bảng khác tự được dọn ở lần ghi
kế tiếp vào nó. Dọn lỗi thì bot gửi một tin `⚠️` riêng; khoản vẫn đã nằm trong file và không
bị ghi lại. `/undo` tìm khoản theo nội dung nên vẫn xoá đúng khoản dù nó đã đổi chỗ.

**Lưu trước, ghi Excel sau.** Bot lưu khoản vào D1 rồi trả lời ngay `📝 Đã lưu`, sau đó mới chuyển
sang Excel; xong thì chính tin đó đổi thành `✅` kèm tổng. Khoản chưa vào Excel vẫn được tính trong các
lệnh xem và vẫn hoàn tác, sửa được. Mọi thao tác ghi nằm trong bảng `entry_event`. Xem `docs/adr/0005`.

**Xem số từ D1, không chờ OneDrive.** Bot giữ một bản chép của các sheet tháng trong D1; `/today`, `/thang`,
`/nam`, `/han`, `/bieudo` và trang web đọc từ đó. Khoản bot ghi thì thấy ngay. Chỗ bạn sửa tay trong Excel thì
thấy sau khoảng 3 phút, và bot gửi một tin kê dòng nào thêm, sửa, mất sau khi file yên 10 phút. Xem `docs/adr/0006`.

**Chuyển một khoản sang Excel:** đọc tổng, thêm dòng, vá định dạng ô ngày, trong một phiên Excel chung.
Bước vá định dạng là cần thiết — `rows/add` không kế thừa định dạng cột Ngày, không vá
thì ô hiện số serial thô `46242`. Xem `docs/SPIKE-RESULT.md`. Dọn bảng tốn thêm tối thiểu
hai lệnh (sắp + đọc), chạy sau tin xác nhận.

---

## Vận hành

### Việc bảo trì duy nhất

**Refresh token chết thì cấp lại ngay trong chat.** Bot báo `🔑 Hết quyền OneDrive`
thì gửi `/reauth`, bấm link, đăng nhập — bot tự lấy quyền về qua redirect, không cần gửi
lại `/reauth`. Khoản gõ trong lúc mất quyền được giữ lại và tự ghi trong khoảng 5 phút sau khi
cấp quyền xong. Không cần mở laptop. Chi tiết ở `docs/SETUP.md` mục 5.

Bot in ra refresh token mới — **chép vào `.dev.vars`**, vì D1 và `.dev.vars` dùng chung
một chuỗi token nên chạy `scripts/*.mjs` là làm token phía bot chết, và ngược lại.

App là public client thật (không có client secret nào trên Azure để mà hết hạn) — xem
`docs/SETUP.md` mục 1.

### Đừng mở file gốc bằng Excel desktop khi đang dùng bot

Excel desktop khoá file khi mở, Graph sẽ ghi thất bại. Khoản chi **không bị mất** —
bot đưa vào hàng đợi và cron thử lại mỗi 5 phút — nhưng tin `📝` đổi thành `⏳ OneDrive đang lỗi`
thay vì `✅`. Sau 20 lần thử (gần 2 giờ) bot báo `❌` kèm đúng khoản chưa ghi được rồi
thôi thử. `/undo` lúc khoản còn chờ thì bỏ khoản đó khỏi hàng đợi. Xem file thì dùng Excel Online hoặc app điện thoại.

### Mỗi năm một file

Mỗi năm là một file Excel riêng, cùng bố cục. Bot chọn file theo **năm của khoản**: ngày
1/1/2027 gõ `/food hqua ăn trưa 40k` thì khoản vào file 2026, bảng `food_12`.

| Secret | File |
|---|---|
| `DRIVE_ITEM_ID` | năm 2026 (`WORKBOOK_YEAR` trong `src/config.ts`) |
| `DRIVE_ITEM_ID_2027` | năm 2027 |
| `DRIVE_ITEM_ID_<năm>` | các năm sau, thêm secret là đủ, không cần sửa code |

Năm chưa có secret thì bot **từ chối** và nói rõ thiếu file năm nào. `/today` và mã
viết tắt đọc file của năm hiện tại; `/thang` đọc file của năm chứa tháng được xem. Khoản thuộc năm khác năm hiện tại thì tin ✅ hiện cả năm.

### Lệnh hay dùng

| Lệnh | Việc |
|---|---|
| `npm test` | Chạy test đơn vị (parser, tính tổng, định dạng) |
| `npm run typecheck` | |
| `npm run deploy` | |
| `npm run tail` | xem log Worker thời gian thực |
| `node scripts/audit-real.mjs` | quét file gốc tìm dòng rác, kiểm công thức tổng hợp |
| `node scripts/where.mjs` | vị trí và link của file gốc / bản TEST |
| `node scripts/set-webhook.mjs` | xem trạng thái webhook |
| `node scripts/push-secrets.mjs --target=test\|real` | đổi file đích |

### Kiểm thử trên bản sao

Trước khi thay đổi gì đáng kể, nên trỏ bot vào bản sao thay vì file thật:

```bash
npm run spike:prepare                          # tạo bản sao TEST trên OneDrive
node scripts/push-secrets.mjs --target=test
npm run deploy
node scripts/smoke.mjs <url-worker>            # 15 phép kiểm end-to-end
```

Xong thì `node scripts/push-secrets.mjs --target=real && npm run deploy`, và
`npm run spike:cleanup` để xoá bản sao.

---

## Tài liệu

| File | Nội dung |
|---|---|
| `docs/superpowers/specs/2026-08-08-telegram-expense-bot-design.md` | Thiết kế: khảo sát file, ràng buộc, quyết định và lý do |
| `docs/superpowers/plans/2026-08-08-telegram-expense-bot.md` | Kế hoạch triển khai 14 task |
| `docs/SPIKE-RESULT.md` | Biên bản kiểm chứng `rows/add` không phá công thức |
| `docs/SETUP.md` | Các bước thiết lập thủ công (Azure, BotFather, webhook) |

### Ràng buộc quan trọng nhất của file Excel

Sheet `Tóm tắt` tổng hợp cả năm bằng **địa chỉ ô cố định** (`='Tháng 8'!N2`), không
phải bằng tên bảng. Mọi lần ghi đều chèn dòng, làm dịch chuyển hàng — nên trước khi
viết dòng code nào, `docs/SPIKE-RESULT.md` đã kiểm chứng rằng Excel tự điều chỉnh
tham chiếu và `Tóm tắt` vẫn đúng. Nếu sửa cách ghi, **chạy lại phép kiểm đó**.
