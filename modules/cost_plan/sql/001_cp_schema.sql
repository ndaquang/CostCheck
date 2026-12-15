-- ============================================================================================================
-- CSDL COST PLAN NRM1 (mục "Cost Plan NRM1" của bản admin)
-- Chạy một lần trên Supabase (SQL Editor) SAU các migration của modules/de_xuat_gia/sql (cần hàm is_admin()).
-- Chạy lại được: mọi lệnh đều "if not exists" / "or replace"; dữ liệu danh mục được ghi đè theo mã.
--
-- Mô hình (chi tiết: modules/cost_plan/README.md, mục 2):
--   cp_nrm1_group, cp_nrm1_element, cp_nrm2_section   danh mục chuẩn RICS (chỉ đọc)
--   cp_project            1 dự án (mã duy nhất, loại hình, loại công việc, tỉnh/vùng)
--   cp_estimate           1 PHIÊN BẢN cost plan của dự án: giai đoạn, loại dữ liệu (QT/HD/BG/DT/DTh…), ngày cơ sở giá,
--                         diện tích (GFA, hầm, mặt dựng…), phạm vi giá (đã gồm prelims / OH&P / VAT chưa). Không ghi đè:
--                         mỗi lần lưu là một phiên bản mới (version tăng dần).
--   cp_boq_line           từng dòng BOQ (dạng NRM2) đã phân loại sang element NRM1, kèm cách phân loại và độ tin cậy
--   cp_item               dòng elemental nhập trực tiếp (cost plan lập bằng skill cost-plan-nrm1, khoản G9–14, allowance)
--   cp_package, cp_source, cp_source_noibo   gói thầu, sổ nguồn [Sxx] (tên NTP thật chỉ ở bảng _noibo)
--   cp_class_learn        phân loại QS đã xác nhận (mô tả → NRM2/NRM1), dùng lại cho BOQ sau
--   cp_price_index        chỉ số giá theo năm để quy đổi thời điểm khi so sánh
--   cp_v_element          tổng theo estimate × element (gộp cp_boq_line + cp_item) — SỬA PHÂN LOẠI DÒNG LÀ COST PLAN ĐỔI THEO
--   cp_v_estimate         estimate + dự án + tổng theo nhóm G0–G14, xếp hạng bản tốt nhất của mỗi dự án
--   cp_v_benchmark        suất /m² GFA theo loại hình × element (bản tốt nhất mỗi dự án, chưa quy đổi thời điểm)
--   cp_save_estimate()    lưu nguyên khối 1 phiên bản (dự án + estimate + dòng + item + gói + nguồn + học) trong 1 giao dịch
-- Quyền: chỉ admin (RLS is_admin()), như dxg_projects / dxg_price_lookup.
-- ============================================================================================================

-- ---------- 1. Danh mục ----------
create table if not exists public.cp_nrm1_group (
  group_no   int primary key check (group_no between 0 and 14),
  name_en    text not null,
  name_vi    text not null,
  summary    text not null            -- ký hiệu dòng tổng hợp NRM1: A (G0), B (G1–8), C (G9), E (G10), G (G11), H (G12), J (G13), L (G14)
);
create table if not exists public.cp_nrm1_element (
  code       text primary key check (code ~ '^\d{1,2}\.\d{1,2}$'),
  group_no   int not null references public.cp_nrm1_group(group_no),
  name_en    text not null,
  name_vi    text not null,
  category   text not null,           -- facilitating / structure / facade / internal_partitions / finishes / ffe / mep / prefab / existing / external / oncost / risk / inflation
  area_scope text not null default 'whole',  -- mẫu số mặc định của suất riêng: whole / basement / roof / facade / external
  sort       int not null
);
create table if not exists public.cp_nrm2_section (
  code          text primary key check (code ~ '^\d{2}$'),
  name_en       text not null,
  name_vi       text not null,
  default_nrm1  text references public.cp_nrm1_element(code)   -- element NRM1 mặc định khi mô tả/tiêu đề không nói vị trí
);

insert into public.cp_nrm1_group (group_no, name_en, name_vi, summary) values
 (0, 'Facilitating works', 'Công tác chuẩn bị đặc biệt', 'A'),
 (1, 'Substructure', 'Phần ngầm', 'B'),
 (2, 'Superstructure', 'Phần thân', 'B'),
 (3, 'Internal finishes', 'Hoàn thiện trong', 'B'),
 (4, 'Fittings, furnishings and equipment', 'Nội thất, thiết bị cố định (FF&E)', 'B'),
 (5, 'Services', 'Hệ thống kỹ thuật (MEP)', 'B'),
 (6, 'Prefabricated buildings and building units', 'Công trình / khối tiền chế', 'B'),
 (7, 'Work to existing buildings', 'Cải tạo công trình hiện hữu', 'B'),
 (8, 'External works', 'Hạ tầng, ngoại thất', 'B'),
 (9, 'Main contractor''s preliminaries', 'Chi phí chung nhà thầu chính (Prelims)', 'C'),
 (10, 'Main contractor''s overheads and profit', 'Quản lý phí & lợi nhuận nhà thầu', 'E'),
 (11, 'Project/design team fees', 'Chi phí tư vấn, thiết kế', 'G'),
 (12, 'Other development/project costs', 'Chi phí khác của dự án', 'H'),
 (13, 'Risks', 'Dự phòng rủi ro', 'J'),
 (14, 'Inflation', 'Dự phòng trượt giá', 'L')
on conflict (group_no) do update set name_en = excluded.name_en, name_vi = excluded.name_vi, summary = excluded.summary;

insert into public.cp_nrm1_element (code, group_no, name_en, name_vi, category, area_scope, sort) values
 ('0.1', 0, 'Toxic/hazardous/contaminated material treatment', 'Xử lý vật liệu độc hại / đất ô nhiễm', 'facilitating', 'whole', 1),
 ('0.2', 0, 'Major demolition works', 'Phá dỡ quy mô lớn', 'facilitating', 'whole', 2),
 ('0.3', 0, 'Temporary support to adjacent structures', 'Chống đỡ công trình lân cận', 'facilitating', 'whole', 3),
 ('0.4', 0, 'Specialist groundworks', 'Gia cố nền đặc biệt', 'facilitating', 'whole', 4),
 ('0.5', 0, 'Temporary diversion works', 'Di dời, nắn tạm tuyến kỹ thuật', 'facilitating', 'whole', 5),
 ('0.6', 0, 'Extraordinary site investigation works', 'Khảo sát đặc biệt, rà phá bom mìn', 'facilitating', 'whole', 6),
 ('1.1', 1, 'Substructure', 'Phần ngầm (móng, cọc, hầm, sàn tầng thấp nhất)', 'structure', 'basement', 10),
 ('2.1', 2, 'Frame', 'Khung (cột, dầm, vách, lõi)', 'structure', 'whole', 20),
 ('2.2', 2, 'Upper floors', 'Sàn các tầng', 'structure', 'whole', 21),
 ('2.3', 2, 'Roof', 'Mái', 'structure', 'roof', 22),
 ('2.4', 2, 'Stairs and ramps', 'Cầu thang, ram dốc', 'structure', 'whole', 23),
 ('2.5', 2, 'External walls', 'Tường ngoài, mặt dựng', 'facade', 'facade', 24),
 ('2.6', 2, 'Windows and external doors', 'Cửa sổ, cửa đi ngoài', 'facade', 'facade', 25),
 ('2.7', 2, 'Internal walls and partitions', 'Tường trong, vách ngăn', 'internal_partitions', 'whole', 26),
 ('2.8', 2, 'Internal doors', 'Cửa trong', 'internal_partitions', 'whole', 27),
 ('3.1', 3, 'Wall finishes', 'Hoàn thiện tường', 'finishes', 'whole', 30),
 ('3.2', 3, 'Floor finishes', 'Hoàn thiện sàn', 'finishes', 'whole', 31),
 ('3.3', 3, 'Ceiling finishes', 'Hoàn thiện trần', 'finishes', 'whole', 32),
 ('4.1', 4, 'Fittings, furnishings and equipment', 'Nội thất, thiết bị cố định', 'ffe', 'whole', 40),
 ('5.1', 5, 'Sanitary installations', 'Thiết bị vệ sinh', 'mep', 'whole', 50),
 ('5.2', 5, 'Services equipment', 'Thiết bị phục vụ (bếp, giặt…)', 'mep', 'whole', 51),
 ('5.3', 5, 'Disposal installations', 'Thoát nước trong nhà', 'mep', 'whole', 52),
 ('5.4', 5, 'Water installations', 'Cấp nước', 'mep', 'whole', 53),
 ('5.5', 5, 'Heat source', 'Nguồn nhiệt', 'mep', 'whole', 54),
 ('5.6', 5, 'Space heating and air conditioning', 'Điều hòa không khí', 'mep', 'whole', 55),
 ('5.7', 5, 'Ventilation', 'Thông gió, hút khói', 'mep', 'whole', 56),
 ('5.8', 5, 'Electrical installations', 'Điện', 'mep', 'whole', 57),
 ('5.9', 5, 'Fuel installations', 'Cấp nhiên liệu (gas, dầu)', 'mep', 'whole', 58),
 ('5.10', 5, 'Lift and conveyor installations', 'Thang máy, thang cuốn', 'mep', 'whole', 59),
 ('5.11', 5, 'Fire and lightning protection', 'Chữa cháy, chống sét', 'mep', 'whole', 60),
 ('5.12', 5, 'Communication, security and control systems', 'Điện nhẹ, báo cháy, an ninh, BMS', 'mep', 'whole', 61),
 ('5.13', 5, 'Specialist installations', 'Hệ thống chuyên dụng', 'mep', 'whole', 62),
 ('5.14', 5, 'Builder''s work in connection with services', 'Công tác xây dựng phục vụ MEP (BWIC)', 'mep', 'whole', 63),
 ('6.1', 6, 'Prefabricated buildings and building units', 'Khối / công trình tiền chế', 'prefab', 'whole', 70),
 ('7.1', 7, 'Minor demolition and alteration works', 'Phá dỡ nhỏ, sửa đổi', 'existing', 'whole', 80),
 ('7.2', 7, 'Repairs to existing services', 'Sửa chữa hệ thống hiện hữu', 'existing', 'whole', 81),
 ('7.3', 7, 'Damp-proof courses/fungus and beetle eradication', 'Chống ẩm, chống nấm mốc, côn trùng', 'existing', 'whole', 82),
 ('7.4', 7, 'Facade retention', 'Giữ lại mặt đứng', 'existing', 'whole', 83),
 ('7.5', 7, 'Cleaning existing surfaces', 'Làm sạch bề mặt hiện hữu', 'existing', 'whole', 84),
 ('7.6', 7, 'Renovation works', 'Cải tạo, nâng cấp', 'existing', 'whole', 85),
 ('8.1', 8, 'Site preparation works', 'Chuẩn bị mặt bằng, san nền', 'external', 'external', 90),
 ('8.2', 8, 'Roads, paths, pavings and surfacings', 'Đường, sân, bãi, vỉa hè', 'external', 'external', 91),
 ('8.3', 8, 'Soft landscaping, planting and irrigation systems', 'Cây xanh, cảnh quan, tưới', 'external', 'external', 92),
 ('8.4', 8, 'Fencing, railings and walls', 'Hàng rào, cổng, tường rào', 'external', 'external', 93),
 ('8.5', 8, 'External fixtures', 'Tiện ích ngoài nhà', 'external', 'external', 94),
 ('8.6', 8, 'External drainage', 'Thoát nước ngoài nhà', 'external', 'external', 95),
 ('8.7', 8, 'External services', 'Cấp điện, nước, thông tin ngoài nhà', 'external', 'external', 96),
 ('8.8', 8, 'Minor building works and ancillary buildings', 'Công trình phụ (nhà bảo vệ, nhà xe…)', 'external', 'external', 97),
 ('9.1', 9, 'Employer''s requirements', 'Yêu cầu của CĐT tại công trường', 'oncost', 'whole', 100),
 ('9.2', 9, 'Main contractor''s cost items', 'Chi phí chung nhà thầu', 'oncost', 'whole', 101),
 ('10.1', 10, 'Main contractor''s overheads', 'Quản lý phí nhà thầu', 'oncost', 'whole', 110),
 ('10.2', 10, 'Main contractor''s profit', 'Lợi nhuận nhà thầu', 'oncost', 'whole', 111),
 ('11.1', 11, 'Consultants'' fees', 'Chi phí tư vấn', 'oncost', 'whole', 120),
 ('11.2', 11, 'Main contractor''s pre-construction fees', 'Phí tiền thi công của nhà thầu', 'oncost', 'whole', 121),
 ('11.3', 11, 'Main contractor''s design fees', 'Phí thiết kế của nhà thầu (D&B)', 'oncost', 'whole', 122),
 ('12.1', 12, 'Other development/project costs', 'Chi phí khác của dự án', 'oncost', 'whole', 130),
 ('13.1', 13, 'Design development risks', 'Rủi ro phát triển thiết kế', 'risk', 'whole', 140),
 ('13.2', 13, 'Construction risks', 'Rủi ro thi công', 'risk', 'whole', 141),
 ('13.3', 13, 'Employer change risks', 'Rủi ro thay đổi của CĐT', 'risk', 'whole', 142),
 ('13.4', 13, 'Employer other risks', 'Rủi ro khác của CĐT', 'risk', 'whole', 143),
 ('14.1', 14, 'Tender inflation', 'Trượt giá đến thời điểm thầu', 'inflation', 'whole', 150),
 ('14.2', 14, 'Construction inflation', 'Trượt giá trong thi công', 'inflation', 'whole', 151)
on conflict (code) do update set group_no = excluded.group_no, name_en = excluded.name_en, name_vi = excluded.name_vi,
  category = excluded.category, area_scope = excluded.area_scope, sort = excluded.sort;

insert into public.cp_nrm2_section (code, name_en, name_vi, default_nrm1) values
 ('01', 'Preliminaries (main contract)', 'Chi phí chung, biện pháp', '9.2'),
 ('02', 'Off-site manufactured materials, components and buildings', 'Cấu kiện / công trình chế tạo sẵn', '6.1'),
 ('03', 'Demolitions', 'Phá dỡ', '0.2'),
 ('04', 'Alterations, repairs and conservation', 'Sửa đổi, sửa chữa, bảo tồn', '7.6'),
 ('05', 'Excavating and filling', 'Đào đắp đất', '1.1'),
 ('06', 'Ground remediation and soil stabilisation', 'Xử lý, gia cố nền', '0.4'),
 ('07', 'Piling', 'Cọc', '1.1'),
 ('08', 'Underpinning', 'Gia cố móng hiện hữu', '0.3'),
 ('09', 'Diaphragm walls and embedded retaining walls', 'Tường vây, tường chắn', '1.1'),
 ('10', 'Crib walls, gabions and reinforced earth', 'Tường rọ đá, đất có cốt', '8.4'),
 ('11', 'In-situ concrete works', 'Bê tông đổ tại chỗ (BT, cốt thép, ván khuôn)', '2.1'),
 ('12', 'Precast/composite concrete', 'Bê tông đúc sẵn / liên hợp', '2.2'),
 ('13', 'Precast concrete', 'Bê tông đúc sẵn', '2.2'),
 ('14', 'Masonry', 'Khối xây', '2.7'),
 ('15', 'Structural metalwork', 'Kết cấu thép', '2.1'),
 ('16', 'Carpentry', 'Mộc kết cấu', '4.1'),
 ('17', 'Sheet roof coverings', 'Lợp mái tấm (tôn, panel)', '2.3'),
 ('18', 'Tile and slate roof and wall coverings', 'Lợp ngói', '2.3'),
 ('19', 'Waterproofing', 'Chống thấm', '2.3'),
 ('20', 'Proprietary linings and partitions', 'Vách ngăn, tấm ốp lắp ghép', '2.7'),
 ('21', 'Cladding and covering', 'Ốp mặt ngoài, bao che', '2.5'),
 ('22', 'General joinery', 'Đồ gỗ, mộc hoàn thiện', '4.1'),
 ('23', 'Windows, screens and lights', 'Cửa sổ, vách kính, lấy sáng', '2.6'),
 ('24', 'Doors, shutters and hatches', 'Cửa đi, cửa cuốn, cửa thăm', '2.8'),
 ('25', 'Stairs, walkways and balustrades', 'Cầu thang, lối đi, lan can', '2.4'),
 ('26', 'Metalwork', 'Gia công kim loại', '4.1'),
 ('27', 'Glazing', 'Kính', '2.6'),
 ('28', 'Floor, wall, ceiling and roof finishings', 'Hoàn thiện sàn, tường, trần, mái', '3.1'),
 ('29', 'Decoration', 'Sơn, bả, trang trí', '3.1'),
 ('30', 'Suspended ceilings', 'Trần treo', '3.3'),
 ('31', 'Insulation, fire stopping and fire protection', 'Cách nhiệt, chèn và bảo vệ chống cháy', '2.3'),
 ('32', 'Furniture, fittings and equipment', 'Nội thất, thiết bị', '4.1'),
 ('33', 'Drainage above ground', 'Thoát nước trên mặt đất (trong nhà)', '5.3'),
 ('34', 'Drainage below ground', 'Thoát nước ngầm, ngoài nhà', '8.6'),
 ('35', 'Site works', 'Sân đường, san nền', '8.2'),
 ('36', 'Fencing', 'Hàng rào', '8.4'),
 ('37', 'Soft landscaping', 'Cây xanh, cảnh quan', '8.3'),
 ('38', 'Mechanical services', 'Hệ thống cơ (cấp thoát nước, điều hòa, thông gió, PCCC)', '5.4'),
 ('39', 'Electrical services', 'Hệ thống điện, điện nhẹ', '5.8'),
 ('40', 'Transportation', 'Thang máy, thang cuốn', '5.10'),
 ('41', 'Builder''s work in connection with mechanical, electrical and transportation installations', 'Công tác xây dựng phục vụ MEP', '5.14')
on conflict (code) do update set name_en = excluded.name_en, name_vi = excluded.name_vi, default_nrm1 = excluded.default_nrm1;

-- ---------- 2. Dự án và phiên bản cost plan ----------
create table if not exists public.cp_project (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique check (char_length(code) between 1 and 60),
  name               text not null check (char_length(name) between 1 and 200),
  building_type_code text not null check (building_type_code in ('RES-HR','RES-LR','OFF','HOT','RET','MIX','EDU','HEA','PUB','IND-FAC','IND-WH','IND-DC','INF','OTH')),
  work_type          text not null default 'new' check (work_type in ('new','renovation','extension','fitout')),
  province           text check (province is null or char_length(province) <= 100),
  region             text check (region is null or char_length(region) <= 100),
  location           text check (location is null or char_length(location) <= 200),
  dxg_project_id     uuid references public.dxg_projects(id),   -- cùng dự án trong Kho giá (nếu có)
  note               text,
  archived           boolean not null default false,
  created_by         uuid default auth.uid() references auth.users(id),
  created_at         timestamptz not null default now()
);

create table if not exists public.cp_estimate (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references public.cp_project(id) on delete cascade,
  version             int not null,
  label               text check (label is null or char_length(label) <= 200),
  stage               text not null default 'Tender' check (stage in ('Feasibility','Concept','Schematic','Detailed','Pre-tender','Tender','Contract','Final account')),
  data_class          text not null default 'DT' check (data_class in ('QT','HD','BG','DT','DTh','CB','TTr','QS')),
  perspective         text not null default 'contractor_db' check (perspective in ('employer','contractor_db')),
  aace_class          int check (aace_class between 1 and 5),
  cost_base_date      date not null,                       -- thời điểm giá (ngày 1 của tháng cơ sở)
  base_year           int generated always as (extract(year from cost_base_date)::int) stored,
  currency            text not null default 'VND',
  fx_rate             numeric check (fx_rate is null or fx_rate > 0),   -- quy về VND nếu currency khác
  rates_include       text[] not null default '{}',        -- đơn giá BOQ đã gồm: prelims / ohp / vat
  nrm1_edition        text not null default 'RICS NRM1 3rd edition (10/2021)',
  gfa                 numeric check (gfa is null or gfa > 0),
  cfa                 numeric, nfa numeric, site_area numeric, basement_area numeric, above_ground_gfa numeric,
  facade_area         numeric, roof_area numeric, external_works_area numeric,
  units               numeric, unit_name text,
  basement_floors     numeric, above_ground_floors numeric, building_height_m numeric,
  source_kind         text not null default 'boq_nrm2' check (source_kind in ('boq_nrm2','skill_json','manual')),
  source_file         text,
  note                text,
  created_by          uuid default auth.uid() references auth.users(id),
  created_at          timestamptz not null default now(),
  unique (project_id, version)
);
create index if not exists cp_estimate_project_idx on public.cp_estimate (project_id, created_at desc);

-- ---------- 3. Dòng BOQ đã phân loại và dòng elemental ----------
create table if not exists public.cp_boq_line (
  id           bigint generated always as identity primary key,
  estimate_id  uuid not null references public.cp_estimate(id) on delete cascade,
  line_no      int not null,
  sheet        text, row_no int, boq_code text,
  description  text not null check (char_length(description) between 1 and 2000),
  unit         text, qty numeric, rate numeric, amount numeric,
  heading      text,                                  -- tiêu đề nhóm chứa dòng (ngữ cảnh khi phân loại)
  nrm2_code    text references public.cp_nrm2_section(code),
  nrm2_how     text,                                  -- cot / ma / tieu_de / sheet / file / hoc / tu_khoa / mep / tieu_de_tu_khoa / chi_phi / qs
  nrm1_code    text references public.cp_nrm1_element(code),   -- null = chưa phân loại
  nrm1_how     text,                                  -- mot_dich / mo_ta / tieu_de / vung / mac_dinh / hoc / chi_phi / qs
  confidence   text check (confidence in ('cao','tb','thap')),
  package_code text,
  excluded     boolean not null default false,        -- dòng thuế VAT…: giữ để đối chiếu, không cộng vào cost plan
  unique (estimate_id, line_no)
);
create index if not exists cp_boq_line_elem_idx on public.cp_boq_line (estimate_id, nrm1_code);

create table if not exists public.cp_item (
  id               bigint generated always as identity primary key,
  estimate_id      uuid not null references public.cp_estimate(id) on delete cascade,
  record_id        text,
  element_code     text not null references public.cp_nrm1_element(code),
  sub_element_code text,
  description      text,
  package_code     text,
  resource         text not null default 'Total' check (resource in ('Total','Material','Labour','Equipment')),
  qty numeric, unit text, rate numeric,
  amount           numeric not null,
  line_count       int not null default 1,
  data_type        text check (data_type in ('Actual','Benchmark','Assumption','Allowance')),
  confidence       text check (confidence in ('High','Medium','Low')),
  data_class       text,
  source_ref       text,
  area_scope       text,
  vn_class         text
);
create index if not exists cp_item_elem_idx on public.cp_item (estimate_id, element_code) where resource = 'Total';

create table if not exists public.cp_package (
  estimate_id      uuid not null references public.cp_estimate(id) on delete cascade,
  package_code     text not null,
  package_name     text, scope text, elements text[], status text,
  oncosts_in_rates text[] not null default '{}',
  budget numeric, contract_value numeric,
  primary key (estimate_id, package_code)
);
-- Sổ nguồn dùng chung (đã ẩn tên NTP/NCC: chỉ tiêu đề, loại dữ liệu, url công khai)
create table if not exists public.cp_source (
  estimate_id     uuid not null references public.cp_estimate(id) on delete cascade,
  source_id       text not null,
  data_class      text, title text, date text, url text,
  confidentiality text, used_by text,
  primary key (estimate_id, source_id)
);
-- Sổ nguồn NỘI BỘ: tên NTP/NCC thật, đường dẫn file. Bảng riêng để sau này mở cp_source cho vai trò khác mà không lộ bảng này.
create table if not exists public.cp_source_noibo (
  estimate_id     uuid not null references public.cp_estimate(id) on delete cascade,
  source_id       text not null,
  vendor_internal text, document text, locator text, note text,
  primary key (estimate_id, source_id)
);

-- ---------- 4. Học phân loại và chỉ số giá ----------
create table if not exists public.cp_class_learn (
  desc_key    text primary key check (char_length(desc_key) between 1 and 300),   -- mô tả chuẩn hóa (không dấu, chữ thường)
  description text,
  unit        text,
  nrm2_code   text references public.cp_nrm2_section(code),
  nrm1_code   text not null references public.cp_nrm1_element(code),
  hits        int not null default 1,
  updated_by  uuid default auth.uid() references auth.users(id),
  updated_at  timestamptz not null default now()
);
create table if not exists public.cp_price_index (
  region     text not null default 'VN',
  year       int not null check (year between 1990 and 2100),
  value      numeric not null check (value > 0),          -- chỉ số giá xây dựng (năm gốc tùy chọn, chỉ dùng tỷ số giữa các năm)
  source     text,
  primary key (region, year)
);

-- ---------- 5. Phân quyền: chỉ admin ----------
do $$
declare t text;
begin
  foreach t in array array['cp_nrm1_group','cp_nrm1_element','cp_nrm2_section','cp_project','cp_estimate','cp_boq_line','cp_item',
                           'cp_package','cp_source','cp_source_noibo','cp_class_learn','cp_price_index'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select is_admin()))', t || '_select', t);
    if t not in ('cp_nrm1_group','cp_nrm1_element','cp_nrm2_section') then   -- danh mục chỉ sửa bằng migration
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('drop policy if exists %I on public.%I', t || '_insert', t);
      execute format('create policy %I on public.%I for insert to authenticated with check ((select is_admin()))', t || '_insert', t);
      execute format('drop policy if exists %I on public.%I', t || '_update', t);
      execute format('create policy %I on public.%I for update to authenticated using ((select is_admin())) with check ((select is_admin()))', t || '_update', t);
      execute format('drop policy if exists %I on public.%I', t || '_delete', t);
      execute format('create policy %I on public.%I for delete to authenticated using ((select is_admin()))', t || '_delete', t);
    else
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

-- ---------- 6. View tra cứu ----------
-- Tổng theo estimate × element: dòng BOQ (trừ dòng loại trừ; thành tiền trống thì KL × đơn giá) + dòng elemental nhập trực tiếp.
-- element_code null = dòng BOQ chưa phân loại.
create or replace view public.cp_v_element with (security_invoker = true) as
select x.estimate_id, x.element_code, e.group_no, sum(x.amount) as amount, sum(x.n)::int as line_count,
       bool_or(x.from_boq) as from_boq,
       sum(x.amount) filter (where x.conf = 'thap') as amount_low_conf
from (
  select l.estimate_id, l.nrm1_code as element_code, coalesce(l.amount, l.qty * l.rate) as amount, 1 as n, true as from_boq, l.confidence as conf
  from public.cp_boq_line l where not l.excluded and coalesce(l.amount, l.qty * l.rate) is not null
  union all
  select i.estimate_id, i.element_code, i.amount, i.line_count, false, null
  from public.cp_item i where i.resource = 'Total'
) x
left join public.cp_nrm1_element e on e.code = x.element_code
group by x.estimate_id, x.element_code, e.group_no;

-- Estimate + dự án + tổng theo nhóm. rank_in_project = 1: bản "tốt nhất" của dự án để benchmark
-- (ưu tiên loại dữ liệu QT > HD > BG > DT > DTh > CB > TTr > QS, rồi thời điểm giá mới nhất, rồi bản lưu sau cùng).
create or replace view public.cp_v_estimate with (security_invoker = true) as
with g as (
  select estimate_id,
    coalesce(sum(amount) filter (where group_no = 0), 0)  as g0,
    coalesce(sum(amount) filter (where group_no between 1 and 8), 0) as g1_8,
    coalesce(sum(amount) filter (where group_no = 9), 0)  as g9,
    coalesce(sum(amount) filter (where group_no = 10), 0) as g10,
    coalesce(sum(amount) filter (where group_no = 11), 0) as g11,
    coalesce(sum(amount) filter (where group_no = 12), 0) as g12,
    coalesce(sum(amount) filter (where group_no = 13), 0) as g13,
    coalesce(sum(amount) filter (where group_no = 14), 0) as g14,
    coalesce(sum(amount) filter (where element_code is null), 0) as unclassified,
    coalesce(sum(amount_low_conf), 0) as low_conf,
    sum(line_count) filter (where from_boq) as boq_lines
  from public.cp_v_element group by estimate_id
)
select e.*, p.code as project_code, p.name as project_name, p.building_type_code, p.work_type, p.province, p.region, p.location,
       coalesce(g.g0, 0) as g0, coalesce(g.g1_8, 0) as g1_8, coalesce(g.g9, 0) as g9, coalesce(g.g10, 0) as g10,
       coalesce(g.g11, 0) as g11, coalesce(g.g12, 0) as g12, coalesce(g.g13, 0) as g13, coalesce(g.g14, 0) as g14,
       coalesce(g.unclassified, 0) as unclassified, coalesce(g.low_conf, 0) as low_conf, coalesce(g.boq_lines, 0) as boq_lines,
       coalesce(g.g0, 0) + coalesce(g.g1_8, 0) as building_works,                                                     -- A + B
       coalesce(g.g0, 0) + coalesce(g.g1_8, 0) + coalesce(g.g9, 0) + coalesce(g.g10, 0) as works_cost,               -- F
       coalesce(g.g0, 0) + coalesce(g.g1_8, 0) + coalesce(g.g9, 0) + coalesce(g.g10, 0) + coalesce(g.g11, 0)
         + coalesce(g.g12, 0) + coalesce(g.g13, 0) + coalesce(g.g14, 0) as total_forecast,                           -- M
       row_number() over (partition by e.project_id order by
         array_position(array['QT','HD','BG','DT','DTh','CB','TTr','QS'], e.data_class), e.cost_base_date desc, e.created_at desc) as rank_in_project
from public.cp_estimate e
join public.cp_project p on p.id = e.project_id
left join g on g.estimate_id = e.id
where not p.archived;

-- Suất /m² GFA theo loại hình × loại công việc × element, trên bản tốt nhất của mỗi dự án. CHƯA quy đổi thời điểm:
-- app tra cứu quy đổi theo cp_price_index (hoặc hệ số năm của CSDL đơn giá) trước khi so.
create or replace view public.cp_v_benchmark with (security_invoker = true) as
select v.building_type_code, v.work_type, el.element_code, count(*) as n_projects,
       min(el.amount / v.gfa) as min_per_m2,
       percentile_cont(0.25) within group (order by el.amount / v.gfa) as p25_per_m2,
       percentile_cont(0.5)  within group (order by el.amount / v.gfa) as median_per_m2,
       percentile_cont(0.75) within group (order by el.amount / v.gfa) as p75_per_m2,
       max(el.amount / v.gfa) as max_per_m2,
       min(v.base_year) as year_from, max(v.base_year) as year_to
from public.cp_v_estimate v
join public.cp_v_element el on el.estimate_id = v.id and el.element_code is not null
where v.rank_in_project = 1 and v.gfa > 0 and v.currency = 'VND'
group by v.building_type_code, v.work_type, el.element_code;

grant select on public.cp_v_element, public.cp_v_estimate, public.cp_v_benchmark to authenticated;
revoke all on public.cp_v_element, public.cp_v_estimate, public.cp_v_benchmark from anon;

-- ---------- 7. Lưu nguyên khối một phiên bản ----------
-- p = { project: {code, name, building_type_code, work_type, province, region, location},
--       estimate: {label, stage, data_class, perspective, aace_class, cost_base_date, currency, fx_rate, rates_include[], gfa, …, source_kind, source_file, note},
--       lines: [{line_no, sheet, row_no, boq_code, description, unit, qty, rate, amount, heading, nrm2_code, nrm2_how, nrm1_code, nrm1_how, confidence, package_code, excluded}],
--       items: [{record_id, element_code, sub_element_code, description, package_code, resource, qty, unit, rate, amount, line_count, data_type, confidence, data_class, source_ref, area_scope, vn_class}],
--       packages: [...], sources: [...], sources_noibo: [...], learn: [{desc_key, description, unit, nrm2_code, nrm1_code}] }
-- Chạy với quyền người gọi (RLS áp dụng). Lỗi ở bất kỳ bước nào thì không lưu gì.
create or replace function public.cp_save_estimate(p jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  pj jsonb := p -> 'project';
  es jsonb := p -> 'estimate';
  v_project uuid; v_est uuid; v_ver int;
begin
  if not (select is_admin()) then raise exception 'Chỉ tài khoản admin được lưu Cost Plan'; end if;
  if coalesce(trim(pj ->> 'code'), '') = '' or coalesce(trim(pj ->> 'name'), '') = '' then raise exception 'Thiếu mã hoặc tên dự án'; end if;

  insert into cp_project (code, name, building_type_code, work_type, province, region, location)
  values (trim(pj ->> 'code'), trim(pj ->> 'name'), pj ->> 'building_type_code', coalesce(pj ->> 'work_type', 'new'),
          nullif(trim(pj ->> 'province'), ''), nullif(trim(pj ->> 'region'), ''), nullif(trim(pj ->> 'location'), ''))
  on conflict (code) do update set name = excluded.name, building_type_code = excluded.building_type_code, work_type = excluded.work_type,
    province = coalesce(excluded.province, cp_project.province), region = coalesce(excluded.region, cp_project.region),
    location = coalesce(excluded.location, cp_project.location), archived = false
  returning id into v_project;

  perform 1 from cp_project where id = v_project for update;   -- khóa dự án: hai lần lưu đồng thời không trùng số phiên bản
  select coalesce(max(version), 0) + 1 into v_ver from cp_estimate where project_id = v_project;

  insert into cp_estimate (project_id, version, label, stage, data_class, perspective, aace_class, cost_base_date, currency, fx_rate,
    rates_include, gfa, cfa, nfa, site_area, basement_area, above_ground_gfa, facade_area, roof_area, external_works_area,
    units, unit_name, basement_floors, above_ground_floors, building_height_m, source_kind, source_file, note)
  select v_project, v_ver, r.label, coalesce(r.stage, 'Tender'), coalesce(r.data_class, 'DT'), coalesce(r.perspective, 'contractor_db'), r.aace_class,
    r.cost_base_date, coalesce(r.currency, 'VND'), r.fx_rate, coalesce(r.rates_include, '{}'), r.gfa, r.cfa, r.nfa, r.site_area,
    r.basement_area, r.above_ground_gfa, r.facade_area, r.roof_area, r.external_works_area, r.units, r.unit_name,
    r.basement_floors, r.above_ground_floors, r.building_height_m, coalesce(r.source_kind, 'boq_nrm2'), r.source_file, r.note
  from jsonb_populate_record(null::cp_estimate, es) r
  returning id into v_est;

  insert into cp_boq_line (estimate_id, line_no, sheet, row_no, boq_code, description, unit, qty, rate, amount, heading,
    nrm2_code, nrm2_how, nrm1_code, nrm1_how, confidence, package_code, excluded)
  select v_est, r.line_no, r.sheet, r.row_no, r.boq_code, r.description, r.unit, r.qty, r.rate, r.amount, r.heading,
    nullif(r.nrm2_code, ''), r.nrm2_how, nullif(r.nrm1_code, ''), r.nrm1_how, r.confidence, r.package_code, coalesce(r.excluded, false)
  from jsonb_populate_recordset(null::cp_boq_line, coalesce(p -> 'lines', '[]'::jsonb)) r;

  insert into cp_item (estimate_id, record_id, element_code, sub_element_code, description, package_code, resource, qty, unit, rate,
    amount, line_count, data_type, confidence, data_class, source_ref, area_scope, vn_class)
  select v_est, r.record_id, r.element_code, r.sub_element_code, r.description, r.package_code, coalesce(r.resource, 'Total'), r.qty, r.unit,
    r.rate, r.amount, coalesce(r.line_count, 1), r.data_type, r.confidence, r.data_class, r.source_ref, r.area_scope, r.vn_class
  from jsonb_populate_recordset(null::cp_item, coalesce(p -> 'items', '[]'::jsonb)) r;

  insert into cp_package (estimate_id, package_code, package_name, scope, elements, status, oncosts_in_rates, budget, contract_value)
  select v_est, r.package_code, r.package_name, r.scope, r.elements, r.status, coalesce(r.oncosts_in_rates, '{}'), r.budget, r.contract_value
  from jsonb_populate_recordset(null::cp_package, coalesce(p -> 'packages', '[]'::jsonb)) r;

  insert into cp_source (estimate_id, source_id, data_class, title, date, url, confidentiality, used_by)
  select v_est, r.source_id, r.data_class, r.title, r.date, r.url, r.confidentiality, r.used_by
  from jsonb_populate_recordset(null::cp_source, coalesce(p -> 'sources', '[]'::jsonb)) r;

  insert into cp_source_noibo (estimate_id, source_id, vendor_internal, document, locator, note)
  select v_est, r.source_id, r.vendor_internal, r.document, r.locator, r.note
  from jsonb_populate_recordset(null::cp_source_noibo, coalesce(p -> 'sources_noibo', '[]'::jsonb)) r;

  insert into cp_class_learn (desc_key, description, unit, nrm2_code, nrm1_code)
  select distinct on (r.desc_key) r.desc_key, r.description, r.unit, nullif(r.nrm2_code, ''), r.nrm1_code
  from jsonb_populate_recordset(null::cp_class_learn, coalesce(p -> 'learn', '[]'::jsonb)) r
  where coalesce(r.desc_key, '') <> '' and r.nrm1_code is not null
  on conflict (desc_key) do update set description = excluded.description, unit = excluded.unit, nrm2_code = excluded.nrm2_code,
    nrm1_code = excluded.nrm1_code, hits = cp_class_learn.hits + 1, updated_by = auth.uid(), updated_at = now();

  return v_est;
end $$;
revoke all on function public.cp_save_estimate(jsonb) from public, anon;
grant execute on function public.cp_save_estimate(jsonb) to authenticated;
