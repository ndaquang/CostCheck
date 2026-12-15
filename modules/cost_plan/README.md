# Module Cost Plan NRM1

Mục **"Cost Plan NRM1"** trên thanh điều hướng của bản admin, cạnh Điền giá BOQ. Mục này có hai thẻ:

- **Tra cứu Cost Plan**: so sánh suất chi phí **/m² GFA theo element NRM1** giữa các cost plan đã lưu.
- **Phân loại BOQ (NRM2 → NRM1)**: nạp BOQ dạng NRM2, xếp từng dòng vào element NRM1, rồi lưu thành một phiên bản cost plan trong CSDL.

Chỉ tài khoản admin thấy mục này. Dữ liệu nằm trên Supabase (RLS `is_admin()`) và dùng chung đăng nhập với Kho giá. Chưa liên kết Supabase thì phần phân loại và xuất Excel / JSON vẫn chạy, chỉ không lưu và không đọc được CSDL.

Quy tắc theo skill **cost-plan-nrm1**: cấu trúc NRM1 nhóm 0–14 và dòng tổng hợp A → M, bảng đổi NRM2 → NRM1 theo vị trí, loại hình công trình, loại dữ liệu nguồn. Cost plan lập bằng skill (file `project.json` trong thư mục `CSDL/`) nhập thẳng được vào CSDL này.

## 1. Cài đặt

1. Mở **SQL Editor** của Supabase và chạy `sql/001_cp_schema.sql`. File này cần chạy sau các migration của `modules/de_xuat_gia/sql/` vì nó dùng hàm `is_admin()` và bảng `dxg_projects`. Chạy lại nhiều lần vẫn an toàn.
2. Không bắt buộc: nhập chỉ số giá xây dựng theo năm vào `cp_price_index` để quy đổi thời điểm khi so sánh. Chỉ dùng tỷ số giữa các năm, nên chọn năm gốc nào cũng được.
   ```sql
   insert into cp_price_index (region, year, value, source) values ('VN', 2024, 100, 'Chỉ số giá XD …'), ('VN', 2025, 103.2, '…'), ('VN', 2026, 106.5, '…');
   ```
   Bảng này trống thì app dùng **hệ số năm học từ CSDL đơn giá** (`DXG.yearFactors`) và ghi rõ nguồn quy đổi trên màn hình.
3. Chạy `python build.py --module` để ghép module vào `docs/`. Mã được chép vào `docs/assets/cp/`, CSS giới hạn trong `#sec-cp`.

## 2. Phương án database

```
cp_nrm1_group (0–14) ─┐            cp_nrm2_section (01–41) ── default_nrm1 ──┐
                      └─ cp_nrm1_element (62 element: 0.1 … 14.2) ◄──────────┘
                                   ▲             ▲
cp_project 1 ── n cp_estimate 1 ── n cp_boq_line (nrm2_code, nrm1_code, cách xếp, độ tin cậy)
  (mã, loại hình,   (phiên bản: giai đoạn,  └─ n cp_item      (elemental nhập trực tiếp: skill, G9–14)
   loại công việc,   loại dữ liệu, ngày cơ   ├─ n cp_package   (gói thầu, element thuộc gói, oncosts_in_rates)
   tỉnh / vùng)      sở giá, GFA, hầm, mặt   ├─ n cp_source    (sổ nguồn [Sxx] dùng chung, đã ẩn tên NTP)
                     dựng, mái, phạm vi giá) └─ n cp_source_noibo (tên NTP thật, đường dẫn file — bảng riêng)
cp_class_learn  (mô tả chuẩn hóa → NRM2 / NRM1: lựa chọn của QS, dùng lại cho BOQ sau)
cp_price_index  (vùng × năm → chỉ số giá)
```

| Bảng / view | Nội dung | Ghi chú |
|---|---|---|
| `cp_nrm1_group`, `cp_nrm1_element` | Danh mục NRM1: nhóm 0–14 kèm ký hiệu dòng tổng hợp (A, B, C, E, G, H, J, L); element kèm category và `area_scope` (mẫu số của suất riêng) | Chỉ đọc. Trùng từng dòng với `assets/nrm1.js`, có test đối chiếu |
| `cp_nrm2_section` | 41 work section NRM2, mỗi section có element NRM1 mặc định | Chỉ đọc |
| `cp_project` | Dự án. Mã duy nhất, loại hình (`RES-HR`, `OFF`, `IND-FAC`…), loại công việc, tỉnh, vùng | `dxg_project_id` để nối với dự án Kho giá (không bắt buộc) |
| `cp_estimate` | **Một phiên bản cost plan**: giai đoạn, loại dữ liệu (QT, HD, BG, DT, DTh, CB, TTr, QS), góc nhìn, AACE class, ngày cơ sở giá (`base_year` tự sinh), tiền tệ / tỷ giá, `rates_include` (đơn giá đã gồm prelims / OH&P / VAT chưa), các diện tích (GFA, CFA, NFA, hầm, sàn nổi, mặt dựng, mái, ngoài nhà, khu đất), số đơn vị | Lưu không ghi đè: mỗi lần lưu là một phiên bản mới (`version` tăng dần) |
| `cp_boq_line` | Từng dòng BOQ: sheet, dòng Excel, mã, mô tả, ĐV, KL, đơn giá, thành tiền, tiêu đề nhóm; `nrm2_code` + `nrm2_how`, `nrm1_code` + `nrm1_how`, `confidence` (cao / tb / thap), `excluded` (dòng thuế) | `nrm1_code` trống nghĩa là chưa phân loại. Truy được về đúng ô trong file gốc |
| `cp_item` | Dòng elemental nhập trực tiếp (từ skill, hoặc khoản G9–14) | Chỉ cộng các dòng `resource = 'Total'`; dòng M / L / E là phần tách của dòng Total |
| `cp_package`, `cp_source`, `cp_source_noibo` | Gói thầu (kèm danh sách element, `oncosts_in_rates`), sổ nguồn [Sxx] | Tên NTP / NCC thật chỉ nằm ở `cp_source_noibo` |
| `cp_class_learn` | Mô tả đã chuẩn hóa → NRM2 / NRM1 do QS xác nhận, kèm số lần dùng | Ghi khi lưu phiên bản có dòng QS chọn, hoặc khi sửa dòng trong ngăn chi tiết |
| `cp_price_index` | Chỉ số giá theo vùng × năm | Quy đổi thời điểm |
| `cp_v_element` (view) | Tổng theo estimate × element, gộp `cp_boq_line` và `cp_item` | Tính trực tiếp từ dòng: **sửa phân loại một dòng là cost plan đổi theo**, không phải tính lại |
| `cp_v_estimate` (view) | Estimate + dự án + tổng G0…G14, A+B, works cost (F), tổng dự báo (M), phần chưa phân loại, `rank_in_project` | `rank_in_project = 1` là bản tốt nhất của dự án: QT > HD > BG > DT > DTh > CB > TTr > QS, rồi ngày giá mới nhất, rồi bản lưu sau |
| `cp_v_benchmark` (view) | Theo loại hình × loại công việc × element: số dự án, min / P25 / trung vị / P75 / max đ/m² GFA, năm từ–đến | Lấy bản tốt nhất mỗi dự án; chưa quy đổi thời điểm (app tự quy đổi) |
| `cp_save_estimate(p jsonb)` (hàm) | Lưu một phiên bản trong **một giao dịch**: dự án (upsert theo mã), estimate, dòng, item, gói, nguồn, học | Lỗi ở bất kỳ bước nào thì không lưu gì. Chạy với quyền người gọi (RLS áp dụng) |

Quyền: mọi bảng bật RLS và chỉ admin đọc / ghi. Danh mục chỉ đọc, chỉ sửa được bằng migration. `anon` không có quyền gì.

Ví dụ truy vấn trực tiếp (SQL Editor, BI):

```sql
-- Suất phần ngầm 1.1 của văn phòng xây mới, bản tốt nhất mỗi dự án
select * from cp_v_benchmark where building_type_code = 'OFF' and work_type = 'new' and element_code = '1.1';
-- Dòng BOQ chưa phân loại / độ tin cậy thấp của một phiên bản
select sheet, row_no, description, amount, nrm2_code, nrm1_code from cp_boq_line
where estimate_id = '…' and not excluded and (nrm1_code is null or confidence = 'thap') order by line_no;
```

## 3. Phân loại BOQ dạng NRM2 → element NRM1

BOQ được đọc bằng đúng bộ nhận diện bảng của Điền giá BOQ (`detectColumns`, `extractLines`): cột Mô tả, ĐV, KL, Đơn giá, Thành tiền, tiêu đề nhóm, dòng tổng, dòng ghi chú. Sheet có tên kiểu tổng hợp (Tổng hợp, Summary, Bìa…) mặc định không dùng để tránh cộng trùng. QS bật / tắt được từng sheet.

**Bước 1 — Mã NRM2 của dòng**, xét theo thứ tự:

| Thứ tự | Lấy từ | Ví dụ |
|---|---|---|
| 1 | Cột **NRM2** trong bảng (tiêu đề "NRM2", "Mã NRM", "Work section") | `11`, `11.2.3`, `WS 38` |
| 2 | **Mã hạng mục**, khi bật tùy chọn "Mã hạng mục bắt đầu bằng mã NRM2" | `23.1.1` → 23 |
| 3 | **Dữ liệu học**: mô tả đã được QS xác nhận | |
| 4 | **Tiêu đề mục** gần nhất | `WORK SECTION 05: …`, `11 IN-SITU CONCRETE WORKS`, `NRM2-23 Nhôm kính`, `CÔNG TÁC CHỐNG THẤM` |
| 5 | **Tên sheet**, rồi **tên file** theo quy ước `2026_MãDA_NRM2-xx_…` | |
| 6 | **Từ khóa mô tả**: dùng chung quy tắc `NRM2_TU_KHOA` của CSDL đơn giá; từ khóa hệ MEP chắc chắn được ưu tiên | "Ống PPR D25" là cấp nước, không phải cốt thép D25; "Cửa gió" là thông gió |
| 7 | Từ khóa của tiêu đề nhóm | |

Tiêu đề mục NRM2 luôn được coi là ngang cấp nhau, kể cả khi lúc có mã lúc không. Tiêu đề vị trí ngay sau một mục là tiêu đề con của mục đó.

**Bước 2 — Element NRM1 theo vị trí**, dựa trên bảng đổi NRM2 → NRM1 của skill:

- Mục chỉ ứng với một element thì xếp thẳng: 07 Cọc → 1.1, 30 Trần treo → 3.3, 40 → 5.10…
- Mục ứng với nhiều element (05, 11, 14, 19, 23, 24, 28, 29, 31, 38, 39…) thì tìm cụm vị trí trong **mô tả** trước. Ví dụ: móng, cọc, tường vây, sàn đáy hầm → 1.1; cột, dầm, vách → 2.1; sàn → 2.2; mái, sê nô → 2.3; cầu thang → 2.4; tường ngoài, mặt dựng → 2.5; cửa sổ, cửa cuốn → 2.6; trần → 3.3; sân, đường, hố ga, hàng rào → nhóm 8. Không có thì tìm trong **tiêu đề nhóm** (cụm nêu đầu tiên thắng: "Cột, vách tầng 1 – mái" là cột). Vẫn không có thì dùng **element mặc định** của mục và đánh dấu cần QS xác nhận.
- Hoàn thiện mặt ngoài, cầu thang và mái được đưa về đúng element NRM1 (2.5, 2.4, 2.3), không đưa vào nhóm 3.
- **Khu vực** lấy từ tiêu đề: "HẠ TẦNG", "NGOÀI NHÀ", "CẢNH QUAN"… → nhóm 8 (8.1–8.7). "NHÀ BẢO VỆ", "NHÀ XE", "TRẠM BƠM"… → 8.8. Tiêu đề nói về công trình chính (nhà xưởng, tòa, khối…) không bị coi là hạ tầng.
- MEP xếp theo hệ: thiết bị vệ sinh 5.1, thoát nước 5.3, cấp nước 5.4, điều hòa 5.6, thông gió / hút khói 5.7, điện 5.8, thang máy 5.10, chữa cháy / chống sét 5.11, báo cháy / camera / mạng 5.12, BWIC 5.14, điện nước ngoài nhà 8.7.
- **Khoản chi phí**, nhận theo đầu mô tả: chi phí chung → 9.2 (CĐT / TVGS → 9.1); quản lý phí → 10.1; lợi nhuận → 10.2; tư vấn → 11.1; phí thiết kế → 11.3 (nhà thầu) hoặc 11.1 (CĐT); dự phòng → 13.2; dự phòng trượt giá → 14.2. **Thuế VAT** được giữ lại để đối chiếu nhưng loại khỏi cost plan.

**Độ tin cậy** lấy mức thấp hơn của hai bước:

| Mức | Khi nào |
|---|---|
| Cao | Mã NRM2 từ cột / mã / tiêu đề có số / dữ liệu học, và element theo mô tả hoặc mục chỉ ứng 1 element, hoặc QS chọn |
| Trung bình | Một trong hai bước dựa vào từ khóa mô tả, tên mục không số, tiêu đề nhóm, khu vực; hoặc element mặc định của mục thường chỉ có một element chính (vd 24 cửa → 2.8, 17 lợp mái → 2.3) |
| Thấp | Element mặc định của mục mà vị trí quyết định element (vd 11 bê tông, 14 khối xây, 28 hoàn thiện, 38 hệ cơ), hoặc mã NRM2 suy từ từ khóa tiêu đề nhóm |

Màn hình kết quả có các KPI: % thành tiền theo từng mức tin cậy, số dòng thấp, số dòng chưa phân loại, dòng QS đã chọn. Bộ lọc **"Cần xem"** gom dòng thấp và dòng chưa phân loại. QS sửa từng dòng (gõ hoặc chọn mã element) hoặc chọn nhiều dòng rồi **Gán cho dòng đã chọn**. Bảng tổng hợp A → M, suất /m² và tỷ trọng % G0–8 cập nhật ngay. Khi lưu, mọi dòng QS đã chọn được ghi vào `cp_class_learn`, nên lần sau mô tả đó được xếp đúng ngay với độ tin cậy cao.

## 4. Tra cứu Cost Plan

- **Nguồn**: mọi phiên bản trong CSDL (`cp_v_estimate`, `cp_v_element`), cộng các file `.json` mở thêm (bản xuất từ mục này, hoặc `project.json` của skill). File mở thêm chỉ dùng trong phiên, không lưu vào CSDL.
- **Bộ lọc**: loại hình, loại công việc, loại dữ liệu, giai đoạn, tỉnh / TP (có đếm số bản), năm giá, khoảng GFA, tìm theo mã / tên. Mặc định **mỗi dự án lấy một bản tốt nhất**, theo cùng quy tắc với `rank_in_project`.
- **Quy đổi thời điểm**: chọn "Quy về năm" (mặc định năm hiện tại). Hệ số = chỉ số năm đích / chỉ số năm giá của cost plan, lấy từ `cp_price_index`, hoặc từ hệ số năm của CSDL đơn giá. Năm không có chỉ số thì dùng năm gần nhất và ghi chú. Cost plan tiền ngoại tệ cần có tỷ giá, nếu không thì không vào bảng so sánh.
- **Suất chi phí theo NRM1**: dòng tổng hợp (A+B, C, F, M), nhóm G0–G14 (bấm để mở element) với n, min, P25, trung vị, P75, max đ/m² GFA và trung vị % G0–8. Đánh dấu ☑ tối đa 8 dự án để thêm cột so sánh. Từ 4 dự án trở lên, giá trị nằm ngoài P25–P75 được tô đỏ.
- **Ngăn chi tiết** (bấm vào một cost plan): thông tin, tổng hợp A → M, theo element, chỉ số đúng mẫu số (phần ngầm / m² sàn hầm, mặt dựng / m² mặt dựng, mái / m² mái, hạ tầng / m² ngoài nhà, tổng / đơn vị). Xem và sửa phân loại dòng BOQ ngay trên CSDL: lưu bằng PATCH `cp_boq_line` và ghi vào dữ liệu học. Các nút khác: xuất Excel / JSON, **phân loại lại / lưu phiên bản mới**, xóa phiên bản.
- **Xuất Excel**: sheet `BENCHMARK_NRM1` (thống kê và cột so sánh) và `DANH_SACH` (từng cost plan, suất đã quy đổi, hệ số). Excel của một cost plan gồm `TONG_HOP_NRM1`, `ELEMENT_NRM1`, `CHI_TIET_PHAN_LOAI` (truy về sheet và dòng Excel gốc, cách xếp, độ tin cậy), và `ELEMENTAL_NHAP` nếu có.

## 5. Cấu trúc thư mục

| Tệp | Nội dung |
|---|---|
| `sql/001_cp_schema.sql` | Bảng, danh mục, RLS, view, hàm lưu |
| `assets/nrm1.js` | Lõi: danh mục, nhận NRM2, quy tắc NRM1, tổng hợp A → M, benchmark, quy đổi năm, nhập skill, payload. Chạy được trên trình duyệt và Node |
| `assets/cp-app.js`, `assets/cp.css`, `index.html` | Giao diện. `build.py` lấy phần `main.cp-wrap` và `aside#cp-drawer` của `index.html` làm template |
| `tests/` | Kiểm thử, dữ liệu giả lập (xem dưới) |

Thêm vào `modules/de_xuat_gia/assets/cloud.js`: hai hàm `DXGCloud.api(path, opt)` và `DXGCloud.rpc(name, args)`, dùng chung phiên đăng nhập.

## 6. Kiểm thử (dữ liệu giả lập)

- `node modules/cost_plan/tests/test_nrm1.js`: danh mục JS khớp SQL; BOQ mẫu dạng NRM2 (`tests/boq_nrm2_mau.js`: mục có mã / không mã, cột NRM2, hạ tầng, nhà bảo vệ, chi phí chung, VAT, sheet tổng hợp) đi qua `detectColumns` / `extractLines` → 48/48 dòng đúng element. Ngoài ra kiểm tra A → M, chỉ số, benchmark, quy đổi năm, nhập `project.json` của skill, payload lưu.
- `CP_PG="-h <host> -p <cổng> -U <user>" node modules/cost_plan/tests/test_sql.js`: chạy migration (hai lần) trên một PostgreSQL thường, có giả lập Supabase (`tests/supabase_stub.sql`). Lưu BOQ mẫu bằng `cp_save_estimate`, so view với `nrm1.summarize`, rồi kiểm tra sửa phân loại sau khi lưu, bản tốt nhất, benchmark, học, RLS, lưu nguyên khối, xóa phiên bản. Không đặt `CP_PG` thì test này bỏ qua.
- `node modules/cost_plan/tests/e2e_cp.js <thư mục tạm>`: chạy trên bản `docs/` (Chromium, CSP và cổng đăng nhập thật, Supabase giả lập). Nạp BOQ Excel, sửa và gán hàng loạt, lưu, tra cứu có quy đổi năm, so sánh, ngăn chi tiết sửa dòng, xuất Excel / JSON, mở lại JSON. Đặt `CP_SHOT=<thư mục>` để chụp màn hình các bước.

## 7. Giới hạn cần biết

- Phân loại dựa trên quy tắc từ khóa và vị trí, không phải mô hình AI, nên không thay được QS. Dòng "Thấp" và "Chưa phân loại" cần rà trước khi dùng số liệu để benchmark. Dữ liệu học giúp các BOQ sau ít phải sửa hơn.
- NRM1 dùng cho công trình nhà. Với hạ tầng thuần (loại hình `INF`), element nhóm 8 chỉ là quy ước tạm; nên so theo hạng mục dự toán.
- Suất /m² chỉ so được khi cùng phạm vi. Ô **"Đơn giá BOQ đã gồm"** (prelims / OH&P / VAT) được lưu theo từng phiên bản: BOQ đã gồm OH&P trong đơn giá thì nhóm 10 bằng 0, nhưng suất G0–8 cao hơn BOQ chưa gồm. Khi so sánh, xem cột này trong ngăn chi tiết.
- Báo cháy được xếp vào 5.12, theo bảng NRM1 của skill. Đơn vị nào gộp báo cháy vào PCCC (5.11) thì sửa bằng tay; dữ liệu học sẽ ghi nhớ lựa chọn đó.
