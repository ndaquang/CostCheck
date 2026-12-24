# Đơn giá BOQ — Bản web

Hai bản chạy trên trình duyệt, dùng chung giao diện tra cứu của `../3_WEB_OFFLINE/`:

- **Bản admin** (`docs/`): đưa lên GitHub, bật GitHub Pages. Có thêm mục **Điền giá BOQ** (`modules/de_xuat_gia/`).
- **Bản nhân viên** (zip `dist/DonGiaBOQ_web_nhanvien.zip`): phát hành offline, không đưa lên GitHub.

**Lấy dữ liệu ở đâu:**

- **Bản admin đọc thẳng từ Supabase, không cần gói dữ liệu.** Mở trang, nhập email + mật khẩu Supabase là dùng được trên máy bất kỳ. Gói `.dgbw` chỉ còn là phương án dự phòng khi không có mạng (liên kết *Mở bằng gói .dgbw* dưới nút Đăng nhập).
- **Bản nhân viên** vẫn chạy offline với gói mã hóa `.dgbw`, để ở `../6_GOI_DU_LIEU_WEBAPP/`. CSDL trên Supabase chỉ mở cho tài khoản admin.

## 1. Nguyên tắc bảo mật

- **GitHub chỉ chứa mã.** Không có dữ liệu, không có khóa, không có mật khẩu.
- **Dữ liệu nằm ở hai nơi:** CSDL Supabase (các bảng `dg_*`, chỉ tài khoản admin đọc được) và gói `.dgbw` mã hóa do admin tạo trên máy mình, chuyển cho nhân viên qua USB hoặc ổ nội bộ.
- **Dữ liệu trên Supabase được bảo vệ bằng đăng nhập + phân quyền từng dòng** (RLS `is_admin()`: `app_metadata.role = 'admin'`), không mã hóa đầu cuối như gói `.dgbw`. Ai có mật khẩu tài khoản admin là đọc được toàn bộ từ bất cứ đâu: dùng mật khẩu dài, riêng, không chia sẻ tài khoản.
- **Khóa không nằm trong mã nguồn.** Khóa của gói dữ liệu được bọc bằng mật khẩu của từng người: PBKDF2-SHA256 600.000 vòng, sau đó AES-256-GCM.
- **Tại sao không đặt khóa lên GitHub:** ai đọc được repo, hoặc mở được trang trên trình duyệt, đều lấy được khóa, nên dữ liệu coi như công khai. Git cũng giữ lịch sử vĩnh viễn, kể cả khi đã xóa.
- **Bản nhân viên không gọi mạng được.** Có CSP `connect-src 'none'`, nên dữ liệu đã giải mã trong trang không gửi ra ngoài được ngay cả khi có mã độc chèn vào.
- **Bản admin chỉ gọi đúng một domain Supabase** (`connect-src` ghi rõ domain trong `build.py`), để đăng nhập, tải CSDL đơn giá, lưu phiên Điền giá BOQ và nguồn **Kho giá**. Mật khẩu và token chỉ nằm trong bộ nhớ trang, trình duyệt chỉ nhớ email. Tải lại trang là đăng xuất.
- **Mật khẩu Supabase từng được "Liên kết" từ gói admin** (mục Điền giá BOQ) thì đã đổi thành khóa dẫn xuất từ mật khẩu gói (PBKDF2). Cổng đăng nhập tự thử cả hai dạng, nên nhập mật khẩu gói admin là vào được, với điều kiện tên đăng nhập gói là email, phần trước @ của email, hoặc `admin`. Không vào được thì đặt lại mật khẩu trong Supabase → Authentication → Users.
- **Nhân viên không nhận dữ liệu admin.** Gói nhân viên không chứa khối admin và không chứa khóa admin. Dòng CTG bị lọc bỏ; tên dự án, nhà thầu, file nguồn đã được ẩn trước khi mã hóa.
- **Gói admin gồm 3 khối, cùng khóa admin:** `db` (Nội bộ + CTG, cột *Nguồn dữ liệu*), `analysis`, `doithu` (đơn giá đối thủ). Gói nhân viên chỉ có `db` Nội bộ đã ẩn nguồn.

## 2. Ba nguồn dữ liệu: Nội bộ, CTG, Đối thủ

| Nguồn | Khối dữ liệu | Tạo bởi |
|---|---|---|
| Nội bộ | khối `db` | `2_XU_LY\CAP_NHAT_DU_LIEU.bat` (làm sạch, phân tích, dựng `3_WEB_OFFLINE/data/db.js`) |
| CTG (chiết tính giá) | khối `db`, cùng các dòng Nội bộ, phân biệt bằng cột **Nguồn dữ liệu** | như trên: CTG đi chung quy trình làm sạch với Nội bộ |
| Đối thủ | khối `doithu` | `build_data.py --nguon doithu` (`3_WEB_OFFLINE/data/doithu.js`) |

Khối dữ liệu đến từ Supabase hoặc từ gói, cùng một định dạng nên các mục của app chạy như nhau:

| Khối | Trên Supabase | Hàm tải (`modules/de_xuat_gia/sql/004_dg_tai_du_lieu.sql`) |
|---|---|---|
| `db` | `dg_don_gia`, `dg_nhom_dai_dien`, `dg_nrm2`, `dg_du_an_vi_tri`, `dg_dm_du_an`, `dg_tep_nguon` | `dg_tai_meta`, `dg_tai_nhom`, `dg_tai_dong` (10.000 dòng mỗi lô) |
| `doithu` | `dg_goc_doi_thu` + `dg_doi_thu_nhom` (chỉ dòng đã có nhóm) | `dg_tai_meta`, `dg_tai_dong` |
| `analysis` | `dg_phan_tich` | đọc bảng |

- `modules/de_xuat_gia/assets/cloud-db.js` tải các lô, tự thử lại khi rớt mạng, đối chiếu tổng số dòng với máy chủ rồi dựng lại khối. Thiếu dòng thì báo lỗi chứ không mở dữ liệu thiếu.
- Mã dự án có nhiều địa điểm trong CSDL: app lấy địa điểm có nhiều dòng nhất.
- **Bản nén dựng sẵn** (`sql/005_dg_ban_nen.sql`): đọc 180.000 dòng từ các bảng mất gần một phút trên máy chủ gói nhỏ, nên lần mở đầu tiên sau khi dữ liệu đổi sẽ cất kết quả vào kho tệp riêng tư `dg-ban-nen` của Supabase (chỉ admin đọc được). Các lần mở sau, trên mọi máy, chỉ tải tệp nén đó.
  - Bảng `dg_phien_ban` giữ số phiên bản, do trigger tự tăng mỗi khi các bảng nguồn thay đổi. Số đổi thì app bỏ bản nén cũ và dựng lại, nên không bao giờ hiện dữ liệu cũ.
  - Sau khi đẩy dữ liệu mới, nên tự mở app một lần và chờ khoảng một phút để bản nén được cất. Không cần cất bằng tay.
  - Sửa cách dựng khối trong `cloud-db.js` thì tăng `THU_MUC` (`v1` → `v2`).

Với gói: `tools/quan_tri_web.py phat-hanh` gói ba nguồn vào `DonGiaBOQ_admin.dgbw`. Cả hai cách đều không cần bước nào khác: **app tự gộp đối thủ vào dữ liệu nội bộ khi nạp** (chỉ tài khoản admin), dùng hàm `mergeDB` của `modules/de_xuat_gia/assets/pricing.js`:

- Nhóm đại diện của đối thủ **trùng tên + đơn vị** với nhóm nội bộ thì vào chung nhóm đó; nhóm chỉ đối thủ có thì thành nhóm mới.
- Giá chưa quy về năm gốc thì được quy đổi theo hệ số năm học từ chính dữ liệu nội bộ.
- Nguồn đã có trong khối `db` thì không gộp lần nữa. Ví dụ, gói cũ có khối `ctg` của `modules/ctg/dong_goi.js` mà khối `db` chưa có CTG: khối `ctg` được gộp như đối thủ.

### Bước phân loại cho dữ liệu gộp thêm (Kho giá, Đối thủ, CTG)

Dữ liệu Nội bộ được phân loại khi làm sạch ở `2_XU_LY`. Dòng gộp thêm lúc nạp — nhất là **Kho giá**, chỉ lưu mô tả, đơn vị, đơn giá — **luôn** đi qua một bước phân loại ngay trong `mergeDB` (`classifyNRM2` của `pricing.js`), học từ chính các dòng đã phân loại của dữ liệu đang mở:

| Thuộc tính | Cách xếp, theo thứ tự |
|---|---|
| **Nhóm công việc NRM2** | 1. *Khớp tên đã phân loại*: cùng nhóm đại diện hoặc trùng tên với dòng đã phân loại → 2. *Tự động kNN*: tên gần giống các mẫu đã phân loại (7 mẫu gần nhất bỏ phiếu) → 3. *Theo từ khóa*: quy tắc `NRM2_TU_KHOA` (dùng chung với CTG), ưu tiên công việc nêu đầu mô tả |
| **Loại công việc**, **Cấu kiện** | bước 1 và 2 như trên; không đủ chắc thì để trống |

- Cách xếp nhóm NRM2 ghi vào bộ lọc **Nguồn phân loại NRM2** (*Khớp tên đã phân loại / Tự động kNN / Theo từ khóa*) để rà soát. Dòng không xếp được vào mục *Chưa phân loại*.
- Nguồn có danh mục NRM2 riêng (CTG đóng gói riêng) được ánh xạ **theo mã**, không theo thứ tự trong danh mục.
- Lưu / xóa giá dự án trong Kho giá: phân loại lại ngay, khung lưu báo số dòng theo từng cách; bộ lọc đang chọn được giữ nguyên.
- **Loại hình dự án, Tỉnh/TP** là thuộc tính của dự án, không suy ra được từ mô tả công việc: nhập ở khung lưu giá (hai ô cạnh tên dự án, có gợi ý theo các giá trị đang dùng trong dữ liệu), lưu vào `dxg_projects.loai_hinh`, `tinh` (`modules/de_xuat_gia/sql/003_dxg_projects_loai_hinh_tinh.sql`). Dự án đã lưu sửa được bằng nút **Cập nhật loại hình / tỉnh**, không cần nạp lại file.

Ba nguồn được dùng ở:

| Chức năng | Cách dùng ba nguồn |
|---|---|
| **Tra cứu** | Bộ lọc *Nguồn dữ liệu*. Mặc định chọn sẵn Nội bộ + CTG, như trước. Bỏ chip lọc là hiện cả đối thủ. Dòng CTG / đối thủ có nhãn nguồn. Mở nhóm thấy trung vị từng nguồn. Xuất Excel có cột *Nguồn dữ liệu*. |
| **Điểm rơi giá** | Một nhóm: hộp P10–P90 của từng nguồn, hệ số *CTG / Nội bộ* và *Đối thủ / Nội bộ* theo trung vị, biểu đồ thời gian tô màu theo nguồn, nút xem riêng từng nguồn. Danh sách nhóm ghi "có CTG, Đối thủ" / "chỉ Đối thủ". Có ô lọc *Chỉ nhóm có giá từ 2 nguồn trở lên*. |
| **Phân tích** | Thẻ **So sánh nguồn** tính ngay trên dữ liệu đang mở, không cần chạy lại `analysis.py`: hệ số từng nguồn so với Nội bộ theo nhóm, theo NRM2, phân bố hệ số, nhóm lệch nhiều nhất (bấm sang Điểm rơi giá). Các thẻ còn lại lấy từ khối `analysis` như cũ. |
| **Điền giá BOQ** | Giá đề xuất lấy từ cả ba nguồn. Tùy chọn *Nguồn giá* bỏ được từng nguồn. |
| **Làm sạch / Học / Chạy file** (`modules/de_xuat_gia/hoc/`, `demo/chay_file.js`) | Thêm `--du-lieu ../3_WEB_OFFLINE/data` (đọc `db.js` + `doithu.js`) hoặc `--goi <gói admin .dgbw> --user <admin>` (đọc thẳng gói, hỏi mật khẩu). Báo cáo làm sạch có cột *Nguồn* từng dòng lỗi, sheet Tóm tắt đếm theo nguồn. |

Ví dụ:

```bash
cd 5_WEBAPP
node modules/de_xuat_gia/hoc/lam_sach.js --du-lieu ../3_WEB_OFFLINE/data --out ket_qua_lam_sach
node modules/de_xuat_gia/hoc/hoc.js --goi ../6_GOI_DU_LIEU_WEBAPP/DonGiaBOQ_admin.dgbw --user ndaquang --cap CapKhop.xlsx --out ket_qua_hoc
node modules/de_xuat_gia/demo/chay_file.js --boq BOQ.xlsx --du-lieu ../3_WEB_OFFLINE/data
```

`lam_sach.js --sua` chỉ sửa khối `db` (Nội bộ + CTG), không trộn đối thủ vào bản sửa.

## 3. Cấu trúc thư mục

| Thư mục / tệp | Nội dung | Đưa lên GitHub? |
|---|---|---|
| `docs/` | Bản admin (sinh bởi `build.py`) | **Có** |
| `shared/` | Lớp mật mã, cổng đăng nhập, bảo vệ giao diện | **Có** |
| `modules/de_xuat_gia/` | Mục Điền giá BOQ, công cụ làm sạch / học / chạy file (Node) | **Có** |
| `modules/ctg/` | Đóng gói `DATABASE_CTG.xlsx` thành khối `ctg` (cách cũ, khi CTG chưa đi qua `2_XU_LY`) | **Có** |
| `build.py`, `README.md`, `.gitignore` | Dựng bản, hướng dẫn, quy tắc loại trừ | **Có** |
| `tools/` | Công cụ quản trị và kiểm tra an toàn | Không (đã loại trong `.gitignore`) |
| `../6_GOI_DU_LIEU_WEBAPP/` | Gói `.dgbw` đã mã hóa (thư mục riêng, ngoài `5_WEBAPP`) | **Không bao giờ** |
| `dist/` | Zip bản nhân viên | Không |

`build.py` lấy giao diện từ `../3_WEB_OFFLINE/`; `tools/quan_tri_web.py` đọc dữ liệu ở `../3_WEB_OFFLINE/data/` và ghi gói vào `../6_GOI_DU_LIEU_WEBAPP/`.

## 4. Quy trình

### Admin mở app (không cần gói)

Mở trang GitHub Pages, nhập email + mật khẩu Supabase. Tài khoản phải có `app_metadata.role = 'admin'`.

### Lần đầu: tạo gói cho nhân viên (máy admin)

```bash
cd 5_WEBAPP
python tools/quan_tri_web.py khoi-tao --ten admin --ho-ten "Tên admin"
python tools/quan_tri_web.py them --ten nv01 --ho-ten "Nguyễn Văn A"
python build.py
```

Mật khẩu tối thiểu 12 ký tự. Gói nhân viên bị thử mật khẩu ngoại tuyến được, nên mật khẩu càng dài và ngẫu nhiên càng tốt.

Gửi cho nhân viên: `6_GOI_DU_LIEU_WEBAPP/DonGiaBOQ_nhanvien.dgbw` và `dist/DonGiaBOQ_web_nhanvien.zip`. Mật khẩu gửi riêng.

### Sau khi kéo bản mới từ GitHub

`build.py` dựng `docs/` từ `../3_WEB_OFFLINE/assets`. Mã giao diện mới nhất nằm ở `docs/assets/`. Vì vậy, trước lần `python build.py` đầu tiên, **chép các tệp đã đổi ở `docs/assets/` (`app.js`, `app.css`, `dash.js`…) sang `3_WEB_OFFLINE/assets/`**. Nếu chưa chép, `build.py` dừng lại và kể tên tệp: tệp ở `docs/assets` khác và mới hơn tệp cùng tên ở `3_WEB_OFFLINE/assets` thì dựng lại sẽ ghi đè bản mới bằng bản cũ. Khi bản ở `3_WEB_OFFLINE` mới là bản cần dựng, chạy `python build.py --giu-web`.

Không cần sửa `3_WEB_OFFLINE/index.html`. App tự đổi chữ và tự thêm thẻ So sánh nguồn.

Bản offline `3_WEB_OFFLINE` (mở trực tiếp, không qua `build.py`) chỉ gộp đối thủ khi trang nạp `pricing.js` trước `app.js`:

1. Chép `modules/de_xuat_gia/assets/pricing.js` thành `3_WEB_OFFLINE/assets/dxg/pricing.js`.
2. Thêm `<script src="assets/dxg/pricing.js"></script>` ngay trước dòng nạp `assets/app.js`.

Không làm hai bước này thì bản offline vẫn chạy với Nội bộ + CTG như cũ.

### Đưa bản admin lên GitHub

```bash
cd 5_WEBAPP
python tools/kiem_tra_truoc_khi_day.py
```

Nếu kiểm tra báo "An toàn" thì mới đưa lên. Repo lấy `5_WEBAPP/` làm gốc, rồi bật **Settings → Pages → Deploy from a branch → `/docs`**.

### Cập nhật dữ liệu hằng ngày

1. Chạy `2_XU_LY\CAP_NHAT_DU_LIEU.bat` (làm sạch Nội bộ + CTG, phân tích, dựng `3_WEB_OFFLINE/data/*.js`).
2. Đẩy dữ liệu mới lên các bảng `dg_*` của Supabase (công cụ đẩy nằm ở máy admin, không có trong repo này). Bản admin dùng dữ liệu mới ở lần mở trang tiếp theo. Bảng `dg_dong_bo` ghi lần đẩy gần nhất chưa xong hoặc bị lỗi thì app ghi chú cạnh ngày dữ liệu.
3. Chỉ khi cần cập nhật cho nhân viên: bấm đúp `PHAT_HANH_GOI_DU_LIEU.bat` (hoặc `python tools/quan_tri_web.py phat-hanh`), nhập tài khoản ADMIN.

Sau đó gửi lại gói `DonGiaBOQ_nhanvien.dgbw` cho nhân viên. Mã giao diện không đổi thì không cần gửi lại zip. Sửa giao diện (`3_WEB_OFFLINE/assets`) thì chạy lại `python build.py`. Sửa module Điền giá BOQ hoặc lớp `shared/` thì chạy `python build.py --module`.

Mọi tệp `assets/` và `shared/` trong `index.html` mang `?v=<mã băm nội dung>` do `build.py` gắn: sửa tệp nào thì trình duyệt tải lại đúng tệp đó, không cần tăng số phiên bản bằng tay.

### Vận hành tài khoản

| Việc | Lệnh |
|---|---|
| Xem danh sách | `python tools/quan_tri_web.py danh-sach` |
| Thêm người | `python tools/quan_tri_web.py them --ten ... --ho-ten "..."` |
| Đặt lại mật khẩu | `python tools/quan_tri_web.py doi-mat-khau --ten ...` (gửi lại gói cho người đó) |
| Khóa / mở khóa | `python tools/quan_tri_web.py khoa --ten ...` hoặc `mo-khoa` |
| Nhân viên nghỉ việc | `xoa --ten ...`, sau đó `doi-khoa` |
| Đổi khóa dữ liệu | `python tools/quan_tri_web.py doi-khoa` (nhập mật khẩu mới cho mọi người) |

Tham số `--thu-muc` và `--nguon` có giá trị mặc định, thường không cần truyền.

## 5. Giới hạn cần biết

- **Bản web không chặn được công cụ nhà phát triển (F12) và không chặn chụp màn hình.** Người có mật khẩu hợp lệ đọc được dữ liệu trong quyền của họ. Nếu cần chống trích xuất mạnh hơn, dùng **bản Windows** (`../4_PHAN_MEM_WINDOWS/`, Electron): bản đó khóa DevTools và chặn chụp màn hình với nhân viên.
- **Gói dữ liệu nằm trên máy nhân viên**, nên ai có gói có thể thử mật khẩu ngoại tuyến. Biện pháp: mật khẩu ≥ 12 ký tự và PBKDF2 600.000 vòng.
- **Chặn đăng nhập sai chỉ là rào cản phía trình duyệt**, có thể vượt qua. Độ an toàn thật nằm ở độ mạnh của mật khẩu.
- **Thu hồi không hoàn toàn.** Khóa hoặc xóa chỉ chặn các gói phát hành sau. Bản đã phát ra không thu hồi được. `doi-khoa` buộc mọi người nhận gói mới và mật khẩu mới.
- **Chuyển giữa Dữ liệu nội bộ và Đối thủ diễn ra ngay trong trang**, không phải đăng nhập lại. Tải lại trang (F5) vẫn là đăng xuất: tải lại là xóa sạch dữ liệu khỏi bộ nhớ.
- **So sánh nguồn chỉ so trong cùng nhóm đại diện.** Đối thủ ghi tên nhóm khác Nội bộ thì không ghép được nhóm và không vào hệ số. Mỗi bên cần ít nhất 3 báo giá trong nhóm.
- **Repo public:** mã nguồn công khai, không có bí mật nên không sao. **Repo private:** GitHub Pages cần gói trả phí.
- **Chưa kiểm thử** việc mở `index.html` trực tiếp từ đĩa (`file://`) trên máy nhân viên. Đã kiểm thử đầy đủ qua `http://localhost` với CSP nghiêm ngặt. Cần thử trên máy nhân viên trước khi triển khai.

## 6. Kiểm tra nhanh

- `python -m py_compile tools/quan_tri_web.py build.py`
- `python tools/kiem_tra_truoc_khi_day.py`: quét đúng những tệp sẽ lên GitHub.
- `build.py` tự chạy kiểm tra đầu ra. Nếu bản dựng chứa khối dữ liệu hoặc tệp `.dgbw`, quá trình dừng lại.
- Kiểm thử bằng dữ liệu giả lập (cần Node, Python + openpyxl, Chromium của Playwright):
  - `node modules/de_xuat_gia/tests/test_pricing.js`
  - `node modules/de_xuat_gia/tests/test_pricelib.js`
  - `node modules/de_xuat_gia/tests/test_hoc.js <thư mục tạm>`
  - `node modules/ctg/tests/test_ctg.js <thư mục tạm>`
  - `node modules/ctg/tests/e2e_ctg.js <thư mục tạm>`: ba nguồn trên bản `docs/`.
  - `node modules/de_xuat_gia/tests/e2e_gate.js <thư mục tạm>`
  - `node modules/de_xuat_gia/tests/test_clouddb.js`: dựng khối dữ liệu từ các hàm `dg_tai_*`.
  - `node modules/de_xuat_gia/tests/e2e_supabase.js <thư mục tạm>`: admin đăng nhập bằng Supabase (giả lập), không có gói.
  - `node modules/de_xuat_gia/tests/e2e_kho.js <thư mục tạm>`: nguồn Kho giá (Supabase giả lập) và bước phân loại NRM2 / loại công việc.
  - `node modules/de_xuat_gia/tests/e2e.js <thư mục tạm>`
