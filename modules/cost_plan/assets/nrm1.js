'use strict';
/* Lõi Cost Plan NRM1 — không phụ thuộc giao diện, chạy được trong trình duyệt (window.NRM1) và Node (require).
   • Danh mục RICS: group element / element NRM1 (0–14), work section NRM2 (01–41), loại hình, loại dữ liệu, giai đoạn.
   • Phân loại BOQ dạng NRM2 → element NRM1: nhận mã NRM2 của từng dòng (cột NRM2 → mã hạng mục → tiêu đề mục → tên sheet
     → tên file → từ khóa mô tả), rồi xếp sang element NRM1 theo VỊ TRÍ (mô tả, rồi tiêu đề nhóm: móng, cột, sàn, mái, tường
     ngoài, trần, hạ tầng…), kèm cách xếp và độ tin cậy để QS rà soát. Quy tắc theo bảng đổi NRM2 → NRM1 của skill
     cost-plan-nrm1 (references/loai-hinh-va-du-lieu.md, mục 4).
   • Tổng hợp elemental: nhóm G0–G14, dòng tổng hợp A → M của NRM1, suất /m² GFA, tỷ trọng % G0–8, chỉ số theo mẫu số đúng phạm vi.
   • Benchmark nhiều cost plan: min / P25 / trung vị / P75 / max suất /m² GFA sau quy đổi thời điểm.
   • Nhập CSDL do skill cost-plan-nrm1 xuất (CSDL/<loại hình>/<dự án>/project.json) và dựng payload lưu Supabase (cp_save_estimate). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.NRM1 = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  /* ---------- Danh mục ---------- */
  // [nhóm, tên EN, tên VI, ký hiệu dòng tổng hợp]
  const GROUPS = [
    [0, 'Facilitating works', 'Công tác chuẩn bị đặc biệt', 'A'], [1, 'Substructure', 'Phần ngầm', 'B'],
    [2, 'Superstructure', 'Phần thân', 'B'], [3, 'Internal finishes', 'Hoàn thiện trong', 'B'],
    [4, 'Fittings, furnishings and equipment', 'Nội thất, thiết bị cố định (FF&E)', 'B'], [5, 'Services', 'Hệ thống kỹ thuật (MEP)', 'B'],
    [6, 'Prefabricated buildings and building units', 'Công trình / khối tiền chế', 'B'], [7, 'Work to existing buildings', 'Cải tạo công trình hiện hữu', 'B'],
    [8, 'External works', 'Hạ tầng, ngoại thất', 'B'], [9, "Main contractor's preliminaries", 'Chi phí chung nhà thầu chính (Prelims)', 'C'],
    [10, "Main contractor's overheads and profit", 'Quản lý phí & lợi nhuận nhà thầu', 'E'], [11, 'Project/design team fees', 'Chi phí tư vấn, thiết kế', 'G'],
    [12, 'Other development/project costs', 'Chi phí khác của dự án', 'H'], [13, 'Risks', 'Dự phòng rủi ro', 'J'], [14, 'Inflation', 'Dự phòng trượt giá', 'L'],
  ].map(([no, en, vi, sum]) => ({ no, en, vi, sum }));
  // [mã, tên EN, tên VI, category, area_scope] — cùng bảng cp_nrm1_element (sql/001_cp_schema.sql)
  const ELEMENTS = [
    ['0.1', 'Toxic/hazardous/contaminated material treatment', 'Xử lý vật liệu độc hại / đất ô nhiễm', 'facilitating', 'whole'],
    ['0.2', 'Major demolition works', 'Phá dỡ quy mô lớn', 'facilitating', 'whole'],
    ['0.3', 'Temporary support to adjacent structures', 'Chống đỡ công trình lân cận', 'facilitating', 'whole'],
    ['0.4', 'Specialist groundworks', 'Gia cố nền đặc biệt', 'facilitating', 'whole'],
    ['0.5', 'Temporary diversion works', 'Di dời, nắn tạm tuyến kỹ thuật', 'facilitating', 'whole'],
    ['0.6', 'Extraordinary site investigation works', 'Khảo sát đặc biệt, rà phá bom mìn', 'facilitating', 'whole'],
    ['1.1', 'Substructure', 'Phần ngầm (móng, cọc, hầm, sàn tầng thấp nhất)', 'structure', 'basement'],
    ['2.1', 'Frame', 'Khung (cột, dầm, vách, lõi)', 'structure', 'whole'],
    ['2.2', 'Upper floors', 'Sàn các tầng', 'structure', 'whole'],
    ['2.3', 'Roof', 'Mái', 'structure', 'roof'],
    ['2.4', 'Stairs and ramps', 'Cầu thang, ram dốc', 'structure', 'whole'],
    ['2.5', 'External walls', 'Tường ngoài, mặt dựng', 'facade', 'facade'],
    ['2.6', 'Windows and external doors', 'Cửa sổ, cửa đi ngoài', 'facade', 'facade'],
    ['2.7', 'Internal walls and partitions', 'Tường trong, vách ngăn', 'internal_partitions', 'whole'],
    ['2.8', 'Internal doors', 'Cửa trong', 'internal_partitions', 'whole'],
    ['3.1', 'Wall finishes', 'Hoàn thiện tường', 'finishes', 'whole'],
    ['3.2', 'Floor finishes', 'Hoàn thiện sàn', 'finishes', 'whole'],
    ['3.3', 'Ceiling finishes', 'Hoàn thiện trần', 'finishes', 'whole'],
    ['4.1', 'Fittings, furnishings and equipment', 'Nội thất, thiết bị cố định', 'ffe', 'whole'],
    ['5.1', 'Sanitary installations', 'Thiết bị vệ sinh', 'mep', 'whole'],
    ['5.2', 'Services equipment', 'Thiết bị phục vụ (bếp, giặt…)', 'mep', 'whole'],
    ['5.3', 'Disposal installations', 'Thoát nước trong nhà', 'mep', 'whole'],
    ['5.4', 'Water installations', 'Cấp nước', 'mep', 'whole'],
    ['5.5', 'Heat source', 'Nguồn nhiệt', 'mep', 'whole'],
    ['5.6', 'Space heating and air conditioning', 'Điều hòa không khí', 'mep', 'whole'],
    ['5.7', 'Ventilation', 'Thông gió, hút khói', 'mep', 'whole'],
    ['5.8', 'Electrical installations', 'Điện', 'mep', 'whole'],
    ['5.9', 'Fuel installations', 'Cấp nhiên liệu (gas, dầu)', 'mep', 'whole'],
    ['5.10', 'Lift and conveyor installations', 'Thang máy, thang cuốn', 'mep', 'whole'],
    ['5.11', 'Fire and lightning protection', 'Chữa cháy, chống sét', 'mep', 'whole'],
    ['5.12', 'Communication, security and control systems', 'Điện nhẹ, báo cháy, an ninh, BMS', 'mep', 'whole'],
    ['5.13', 'Specialist installations', 'Hệ thống chuyên dụng', 'mep', 'whole'],
    ['5.14', "Builder's work in connection with services", 'Công tác xây dựng phục vụ MEP (BWIC)', 'mep', 'whole'],
    ['6.1', 'Prefabricated buildings and building units', 'Khối / công trình tiền chế', 'prefab', 'whole'],
    ['7.1', 'Minor demolition and alteration works', 'Phá dỡ nhỏ, sửa đổi', 'existing', 'whole'],
    ['7.2', 'Repairs to existing services', 'Sửa chữa hệ thống hiện hữu', 'existing', 'whole'],
    ['7.3', 'Damp-proof courses/fungus and beetle eradication', 'Chống ẩm, chống nấm mốc, côn trùng', 'existing', 'whole'],
    ['7.4', 'Facade retention', 'Giữ lại mặt đứng', 'existing', 'whole'],
    ['7.5', 'Cleaning existing surfaces', 'Làm sạch bề mặt hiện hữu', 'existing', 'whole'],
    ['7.6', 'Renovation works', 'Cải tạo, nâng cấp', 'existing', 'whole'],
    ['8.1', 'Site preparation works', 'Chuẩn bị mặt bằng, san nền', 'external', 'external'],
    ['8.2', 'Roads, paths, pavings and surfacings', 'Đường, sân, bãi, vỉa hè', 'external', 'external'],
    ['8.3', 'Soft landscaping, planting and irrigation systems', 'Cây xanh, cảnh quan, tưới', 'external', 'external'],
    ['8.4', 'Fencing, railings and walls', 'Hàng rào, cổng, tường rào', 'external', 'external'],
    ['8.5', 'External fixtures', 'Tiện ích ngoài nhà', 'external', 'external'],
    ['8.6', 'External drainage', 'Thoát nước ngoài nhà', 'external', 'external'],
    ['8.7', 'External services', 'Cấp điện, nước, thông tin ngoài nhà', 'external', 'external'],
    ['8.8', 'Minor building works and ancillary buildings', 'Công trình phụ (nhà bảo vệ, nhà xe…)', 'external', 'external'],
    ['9.1', "Employer's requirements", 'Yêu cầu của CĐT tại công trường', 'oncost', 'whole'],
    ['9.2', "Main contractor's cost items", 'Chi phí chung nhà thầu', 'oncost', 'whole'],
    ['10.1', "Main contractor's overheads", 'Quản lý phí nhà thầu', 'oncost', 'whole'],
    ['10.2', "Main contractor's profit", 'Lợi nhuận nhà thầu', 'oncost', 'whole'],
    ['11.1', "Consultants' fees", 'Chi phí tư vấn', 'oncost', 'whole'],
    ['11.2', "Main contractor's pre-construction fees", 'Phí tiền thi công của nhà thầu', 'oncost', 'whole'],
    ['11.3', "Main contractor's design fees", 'Phí thiết kế của nhà thầu (D&B)', 'oncost', 'whole'],
    ['12.1', 'Other development/project costs', 'Chi phí khác của dự án', 'oncost', 'whole'],
    ['13.1', 'Design development risks', 'Rủi ro phát triển thiết kế', 'risk', 'whole'],
    ['13.2', 'Construction risks', 'Rủi ro thi công', 'risk', 'whole'],
    ['13.3', 'Employer change risks', 'Rủi ro thay đổi của CĐT', 'risk', 'whole'],
    ['13.4', 'Employer other risks', 'Rủi ro khác của CĐT', 'risk', 'whole'],
    ['14.1', 'Tender inflation', 'Trượt giá đến thời điểm thầu', 'inflation', 'whole'],
    ['14.2', 'Construction inflation', 'Trượt giá trong thi công', 'inflation', 'whole'],
  ].map(([code, en, vi, category, scope], sort) => ({ code, group: +code.split('.')[0], en, vi, category, scope, sort }));
  const EL = new Map(ELEMENTS.map(e => [e.code, e]));
  // [mã, tên EN, tên VI, element NRM1 mặc định, bí danh tiêu đề (chuẩn hóa không dấu)] — cùng bảng cp_nrm2_section
  const NRM2 = [
    ['01', 'Preliminaries (main contract)', 'Chi phí chung, biện pháp', '9.2', ['preliminaries', 'general requirements', 'chi phi chung', 'bien phap thi cong', 'hang muc chung']],
    ['02', 'Off-site manufactured materials, components and buildings', 'Cấu kiện / công trình chế tạo sẵn', '6.1', ['off site manufactured', 'prefabricated buildings', 'cau kien che tao san', 'nha lap ghep']],
    ['03', 'Demolitions', 'Phá dỡ', '0.2', ['demolitions', 'demolition', 'pha do', 'cong tac pha do']],
    ['04', 'Alterations, repairs and conservation', 'Sửa đổi, sửa chữa, bảo tồn', '7.6', ['alterations repairs', 'alterations', 'repairs and conservation', 'sua chua cai tao']],
    ['05', 'Excavating and filling', 'Đào đắp đất', '1.1', ['excavating and filling', 'excavation', 'earthworks', 'earthwork', 'dao dap', 'cong tac dat', 'dao dat', 'dap dat']],
    ['06', 'Ground remediation and soil stabilisation', 'Xử lý, gia cố nền', '0.4', ['ground remediation', 'soil stabilisation', 'xu ly nen', 'gia co nen']],
    ['07', 'Piling', 'Cọc', '1.1', ['piling', 'cong tac coc', 'thi cong coc', 'coc khoan nhoi', 'coc ep', 'ep coc', 'coc be tong ly tam']],
    ['08', 'Underpinning', 'Gia cố móng hiện hữu', '0.3', ['underpinning', 'gia co mong']],
    ['09', 'Diaphragm walls and embedded retaining walls', 'Tường vây, tường chắn', '1.1', ['diaphragm walls', 'diaphragm wall', 'embedded retaining', 'tuong vay', 'tuong barrette']],
    ['10', 'Crib walls, gabions and reinforced earth', 'Tường rọ đá, đất có cốt', '8.4', ['crib walls', 'gabions', 'reinforced earth', 'ro da', 'dat co cot']],
    ['11', 'In-situ concrete works', 'Bê tông đổ tại chỗ (BT, cốt thép, ván khuôn)', '2.1', ['in situ concrete', 'insitu concrete', 'cast in place concrete', 'be tong tai cho', 'be tong do tai cho', 'be tong cot thep', 'cong tac be tong', 'ket cau be tong', 'be tong']],
    ['12', 'Precast/composite concrete', 'Bê tông đúc sẵn / liên hợp', '2.2', ['precast composite', 'composite concrete', 'be tong lien hop', 'san lien hop']],
    ['13', 'Precast concrete', 'Bê tông đúc sẵn', '2.2', ['precast concrete', 'be tong duc san', 'cau kien duc san']],
    ['14', 'Masonry', 'Khối xây', '2.7', ['masonry', 'brickwork', 'blockwork', 'cong tac xay', 'khoi xay', 'xay tuong', 'tuong xay', 'xay to']],
    ['15', 'Structural metalwork', 'Kết cấu thép', '2.1', ['structural metalwork', 'structural steelwork', 'structural steel', 'ket cau thep', 'khung thep', 'nha thep tien che', 'peb']],
    ['16', 'Carpentry', 'Mộc kết cấu', '4.1', ['carpentry', 'cong tac moc', 'ket cau go']],
    ['17', 'Sheet roof coverings', 'Lợp mái tấm (tôn, panel)', '2.3', ['sheet roof coverings', 'sheet roof', 'roof coverings', 'roof covering', 'roofing', 'lop mai', 'mai ton', 'ton lop mai']],
    ['18', 'Tile and slate roof and wall coverings', 'Lợp ngói', '2.3', ['tile and slate', 'lop ngoi', 'mai ngoi']],
    ['19', 'Waterproofing', 'Chống thấm', '2.3', ['waterproofing', 'chong tham', 'cong tac chong tham']],
    ['20', 'Proprietary linings and partitions', 'Vách ngăn, tấm ốp lắp ghép', '2.7', ['proprietary linings', 'partitions', 'vach ngan', 'vach thach cao', 'tuong thach cao', 'drywall']],
    ['21', 'Cladding and covering', 'Ốp mặt ngoài, bao che', '2.5', ['cladding and covering', 'cladding', 'op mat ngoai', 'op alu', 'bao che']],
    ['22', 'General joinery', 'Đồ gỗ, mộc hoàn thiện', '4.1', ['general joinery', 'joinery', 'do go', 'moc hoan thien']],
    ['23', 'Windows, screens and lights', 'Cửa sổ, vách kính, lấy sáng', '2.6', ['windows screens and lights', 'windows screens', 'windows', 'cua so', 'vach kinh', 'nhom kinh', 'cua nhom kinh']],
    ['24', 'Doors, shutters and hatches', 'Cửa đi, cửa cuốn, cửa thăm', '2.8', ['doors shutters and hatches', 'doors shutters', 'doors', 'cua di', 'cua cuon', 'cong tac cua', 'cua go', 'cua thep']],
    ['25', 'Stairs, walkways and balustrades', 'Cầu thang, lối đi, lan can', '2.4', ['stairs walkways', 'balustrades', 'lan can', 'cau thang thep', 'tay vin']],
    ['26', 'Metalwork', 'Gia công kim loại', '4.1', ['metalwork', 'gia cong kim loai', 'cong tac kim loai']],
    ['27', 'Glazing', 'Kính', '2.6', ['glazing', 'cong tac kinh', 'lap kinh']],
    ['28', 'Floor, wall, ceiling and roof finishings', 'Hoàn thiện sàn, tường, trần, mái', '3.1', ['floor wall ceiling and roof finishings', 'floor wall ceiling', 'finishings', 'op lat', 'cong tac op lat', 'cong tac trat', 'trat op lat', 'lat nen', 'op tuong']],
    ['29', 'Decoration', 'Sơn, bả, trang trí', '3.1', ['decoration', 'painting', 'son ba', 'cong tac son', 'son nuoc']],
    ['30', 'Suspended ceilings', 'Trần treo', '3.3', ['suspended ceilings', 'suspended ceiling', 'ceilings', 'tran treo', 'tran thach cao', 'cong tac tran']],
    ['31', 'Insulation, fire stopping and fire protection', 'Cách nhiệt, chèn và bảo vệ chống cháy', '2.3', ['insulation', 'fire stopping', 'fire protection', 'cach nhiet', 'cach am', 'son chong chay', 'boc chong chay']],
    ['32', 'Furniture, fittings and equipment', 'Nội thất, thiết bị', '4.1', ['furniture fittings and equipment', 'furniture fittings', 'furniture', 'ffe', 'noi that', 'trang thiet bi']],
    ['33', 'Drainage above ground', 'Thoát nước trên mặt đất (trong nhà)', '5.3', ['drainage above ground', 'above ground drainage', 'thoat nuoc trong nha', 'thoat nuoc mai']],
    ['34', 'Drainage below ground', 'Thoát nước ngầm, ngoài nhà', '8.6', ['drainage below ground', 'below ground drainage', 'thoat nuoc ngoai nha', 'cong thoat nuoc', 'ho ga']],
    ['35', 'Site works', 'Sân đường, san nền', '8.2', ['site works', 'roads and paving', 'san duong', 'duong noi bo', 'giao thong noi bo', 'be tong nhua', 'san nen']],
    ['36', 'Fencing', 'Hàng rào', '8.4', ['fencing', 'hang rao', 'tuong rao', 'cong tuong rao']],
    ['37', 'Soft landscaping', 'Cây xanh, cảnh quan', '8.3', ['soft landscaping', 'landscaping', 'canh quan', 'cay xanh']],
    ['38', 'Mechanical services', 'Hệ thống cơ (cấp thoát nước, điều hòa, thông gió, PCCC)', '5.4', ['mechanical services', 'mechanical', 'he thong co', 'cap thoat nuoc', 'cap nuoc', 'dieu hoa', 'thong gio', 'hvac', 'pccc', 'phong chay chua chay', 'chua chay', 'plumbing']],
    ['39', 'Electrical services', 'Hệ thống điện, điện nhẹ', '5.8', ['electrical services', 'electrical', 'he thong dien', 'dien nhe', 'dien chieu sang', 'dien', 'chong set', 'elv']],
    ['40', 'Transportation', 'Thang máy, thang cuốn', '5.10', ['transportation', 'lifts', 'thang may', 'thang cuon', 'elevators', 'elevator']],
    ['41', "Builder's work in connection with mechanical, electrical and transportation installations", 'Công tác xây dựng phục vụ MEP', '5.14', ['builders work', 'builder s work', 'bwic', 'phuc vu mep', 'cong tac xay dung phuc vu']],
  ].map(([code, en, vi, def, alias]) => ({ code, en, vi, def, alias }));
  const N2 = new Map(NRM2.map(s => [s.code, s]));
  const BUILDING_TYPES = [
    ['RES-HR', 'Chung cư / nhà ở cao tầng'], ['RES-LR', 'Nhà ở thấp tầng (liền kề, biệt thự, shophouse)'], ['OFF', 'Văn phòng / trụ sở'],
    ['HOT', 'Khách sạn / resort / căn hộ dịch vụ'], ['RET', 'Thương mại / TTTM'], ['MIX', 'Hỗn hợp'], ['EDU', 'Giáo dục'], ['HEA', 'Y tế'],
    ['PUB', 'Công cộng / văn hóa / thể thao'], ['IND-FAC', 'Nhà xưởng sản xuất'], ['IND-WH', 'Kho / logistics'], ['IND-DC', 'Trung tâm dữ liệu'],
    ['INF', 'Hạ tầng kỹ thuật / giao thông'], ['OTH', 'Khác'],
  ];
  const WORK_TYPES = [['new', 'Xây mới'], ['renovation', 'Cải tạo / nâng cấp'], ['extension', 'Mở rộng'], ['fitout', 'Hoàn thiện nội thất (fit-out)']];
  // Thứ tự = ưu tiên khi chọn bản "tốt nhất" của một dự án (như view cp_v_estimate)
  const DATA_CLASSES = [['QT', 'Quyết toán'], ['HD', 'Hợp đồng / giá trúng thầu'], ['BG', 'Báo giá NTP/NCC'], ['DT', 'Dự toán / giá chào nội bộ'],
    ['DTh', 'Giá chào đối thủ'], ['CB', 'Công bố nhà nước'], ['TTr', 'Báo cáo thị trường'], ['QS', 'Phán đoán QS']];
  const STAGES = [['Feasibility', 'Chủ trương / khả thi'], ['Concept', 'Ý tưởng'], ['Schematic', 'Thiết kế cơ sở'], ['Detailed', 'Thiết kế kỹ thuật'],
    ['Pre-tender', 'Trước mời thầu'], ['Tender', 'Đấu thầu / chào giá'], ['Contract', 'Hợp đồng'], ['Final account', 'Quyết toán']];
  const NRM2_HOW = { cot: 'Cột NRM2 trong BOQ', ma: 'Mã hạng mục', tieu_de: 'Tiêu đề mục NRM2', sheet: 'Tên sheet', file: 'Tên file',
    hoc: 'QS đã xác nhận (học)', tu_khoa: 'Từ khóa mô tả', mep: 'Từ khóa hệ MEP', tieu_de_tu_khoa: 'Từ khóa tiêu đề', chi_phi: 'Khoản chi phí', qs: 'QS chọn' };
  const NRM1_HOW = { mot_dich: 'Mục NRM2 chỉ ứng 1 element', mo_ta: 'Vị trí trong mô tả', tieu_de: 'Vị trí theo tiêu đề nhóm', vung: 'Khu vực (hạ tầng / công trình phụ)',
    mac_dinh: 'Mặc định của mục NRM2 — cần QS xác nhận', hoc: 'QS đã xác nhận (học)', chi_phi: 'Khoản chi phí (prelims / OH&P / dự phòng)', qs: 'QS chọn', thue: 'Thuế — ngoài NRM1, không cộng' };
  const CONF = { cao: 'Cao', tb: 'Trung bình', thap: 'Thấp' };
  const CONF_OF = ['', 'thap', 'tb', 'cao'];

  /* ---------- Chuẩn hóa chữ ---------- */
  function norm(s) {
    if (s === null || s === undefined) return '';
    return String(s).toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/²/g, '2').replace(/³/g, '3').replace(/[^a-z0-9]+/g, ' ')
      .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').trim();
  }
  const descKey = s => norm(s).slice(0, 300);
  const low = s => String(s === null || s === undefined ? '' : s).toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
  const VIET = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/;
  const strip = s => s.replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Mẫu từ khóa viết có dấu (kèm từ tiếng Anh). Chữ có dấu thì so mẫu có dấu ("dầm" ≠ "đầm"); chữ không dấu thì so mẫu đã bỏ dấu.
  function rx(pattern, anchored) {
    const mk = p => new RegExp((anchored ? '^' : '(?:^|[^\\p{L}\\p{N}])') + '(?:' + p + ')(?![\\p{L}\\p{N}])', 'u');
    const a = mk(pattern), u = mk(strip(pattern));
    const pick = s => (VIET.test(s) ? a : u);
    // idx: vị trí khớp đầu tiên (-1 nếu không khớp)
    return { test: s => pick(s).test(s), idx: s => { const m = pick(s).exec(s); return m ? m.index + (m[0].length && /[^\p{L}\p{N}]/u.test(m[0][0]) && !anchored ? 1 : 0) : -1; } };
  }
  const isNum = v => typeof v === 'number' && isFinite(v);

  /* ---------- Nhận mã NRM2 từ chữ (tiêu đề, tên sheet, tên file, ô cột NRM2) ---------- */
  const pad = n => (n >= 1 && n <= 41 ? String(n).padStart(2, '0') : null);
  const ALIAS = [];   // [bí danh, mã] dài trước
  for (const s of NRM2) for (const a of s.alias) ALIAS.push([a, s.code]);
  ALIAS.sort((x, y) => y[0].length - x[0].length);
  const hasWords = (n, a) => (' ' + n + ' ').includes(' ' + a + ' ');
  // -> { code, strength: 3 (mã rõ: "NRM2-11", "WS 11", "11 In-situ concrete…") | 2 (chỉ theo tên mục) } hoặc null
  function nrm2FromText(text, onlyTag) {
    const n = norm(text);
    if (!n) return null;
    let m = /(?:^| )nrm 2 (\d{1,2})(?= |$)/.exec(n) || /(?:^| )(?:ws|work section|section)(?: no)? (\d{1,2})(?= |$)/.exec(n);
    if (m && pad(+m[1])) return { code: pad(+m[1]), strength: 3 };
    if (onlyTag) return null;
    const alias = () => { for (const [a, c] of ALIAS) if (hasWords(n, a)) return c; return null; };
    m = /^(\d{1,2}) (.+)$/.exec(n);
    if (m && pad(+m[1])) {
      const c = pad(+m[1]);
      if (N2.get(c).alias.some(a => hasWords(m[2], a)) || norm(N2.get(c).en) === m[2]) return { code: c, strength: 3 };
    }
    const c = alias();
    return c ? { code: c, strength: 2 } : null;
  }
  // Giá trị ô cột NRM2: "11", "11.2", "NRM2-11", "WS 11", "11 In-situ concrete"
  function nrm2FromCell(v) {
    if (isNum(v)) return pad(Math.floor(v));
    const s = String(v === null || v === undefined ? '' : v).trim();
    if (!s) return null;
    const m = /^(\d{1,2})(?:[.\s,\-:]|$)/.exec(s);
    if (m) return pad(+m[1]);
    const r = nrm2FromText(s);
    return r ? r.code : null;
  }
  // Cột NRM2 trong bảng BOQ (tiêu đề "NRM2", "Mã NRM", "Work section"…) -> chỉ số cột hoặc -1
  function findNrm2Col(grid, det) {
    if (!det) return -1;
    // dòng tiêu đề, và dòng kế nếu tiêu đề 2 dòng (dòng dữ liệu đầu tiên có thể là "WORK SECTION 28…": không phải tiêu đề cột)
    for (const r of det.dataStart > det.headerRow + 1 ? [det.headerRow, det.headerRow + 1] : [det.headerRow]) {
      const row = grid[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (c === det.cols.desc) continue;
        const t = norm(row[c]);
        if (t && /(^| )(nrm 2|nrm|work section|ws)( |$)/.test(t) && !/nrm 1/.test(t)) return c;
      }
    }
    return -1;
  }

  /* ---------- Quy tắc vị trí → element NRM1 ---------- */
  const P = {
    drain: 'hố ga|hố thu|hố van|mương|rãnh|cống|giếng thăm|bể tự hoại|bể tách mỡ|bể phốt|manhole|culvert',
    fence: 'hàng rào|tường rào|cổng|barrier|barie|rào chắn|fence|fencing|gate',
    land: 'cây xanh|trồng cây|cây|thảm cỏ|trồng cỏ|cỏ|đất (?:màu|trồng)|tưới|tiểu cảnh|cảnh quan|bồn hoa|landscap\\w*|planting|turf',
    fix: 'biển (?:hiệu|tên|báo)|ghế (?:đá|ngoài)|thùng rác|cột cờ|trò chơi|sân chơi|bench|signage|flagpole',
    prep: 'san (?:nền|lấp|ủi)|tôn nền|bóc (?:lớp|đất|hữu cơ)|phát quang|dọn (?:dẹp )?mặt bằng|vét bùn|site clearance|site preparation',
    svc: 'trạm biến áp|tba|đường dây|cáp ngầm|chiếu sáng (?:ngoài nhà|đường|sân|cảnh quan)|đèn (?:đường|sân vườn|cột|chiếu sáng ngoài)|cấp (?:điện|nước) ngoài nhà|đấu nối|trụ cứu hỏa|trụ nước chữa cháy|external services',
    road: 'đường (?:nội bộ|giao thông|bê tông|vào|dạo|nhựa)|nền đường|mặt đường|lòng đường|sân(?! thượng)|bãi (?:xe|đỗ|đậu)|vỉa hè|bó vỉa|bê tông nhựa|cấp phối|đá dăm|roads?|paving|car ?park|hardstanding',
    sub: 'móng|cọc|đài(?: cọc| móng)?|giằng móng|dầm móng|đà kiềng|tường vây|tường (?:tầng )?hầm|vách (?:tầng )?hầm|bể (?:ngầm|nước ngầm)|hố (?:pít|pit|thang)|đáy hầm|sàn đáy|bản đáy|bê tông lót|lót móng|nền|sàn (?:tầng 1|trệt|tầng trệt|nền)|foundations?|piles?|footings?|raft|ground (?:slab|beam)|basement wall|blinding|substructure',
    roof: 'mái|sê ?nô|seno|sân thượng|parapet|tường chắn mái|roof\\w*|gutter',
    stair: 'cầu thang|thang bộ|bản thang|dầm thang|bậc thang|bậc cấp|chiếu nghỉ|ram dốc|đường dốc|ramps?|stairs?|staircase',
    frame: 'cột(?! thép)|dầm|vách|lõi|khung|columns?|beams?|core|shear wall|frame',
    floor: 'sàn|bản sàn|slabs?|upper floors?',
    wallExt: 'tường (?:ngoài|bao|biên|bao che)|mặt (?:ngoài|dựng|tiền|đứng)|ngoài nhà|facade|façade|external walls?|curtain wall\\w*|ô văng|lam (?:chắn nắng|nhôm|trang trí)',
    ceil: 'trần|ceilings?|đáy (?:sàn|dầm|bản|cầu thang)|soffits?',
    floorFin: 'nền|sàn|lát|cán|láng|len|chân tường|ngạch|epoxy|hardener|tăng cứng|tự san phẳng|vinyl|thảm|floors?|flooring|skirtings?|screed',
    wallFin: 'tường|vách|cột|dầm|ốp|trát|walls?|columns?|plaster\\w*',
    sanit: 'thiết bị vệ sinh|lavabo|chậu rửa|bồn cầu|bàn cầu|xí bệt|xí xổm|bồn tiểu|tiểu nam|âu tiểu|vòi (?:rửa|sen|xịt|lavabo)|sen tắm|bồn tắm|phụ kiện vệ sinh|gương|giá treo khăn|hộp giấy|sanitary\\w*|wc pan|urinals?',
    anc: 'nhà (?:bảo vệ|xe|để xe|rác|bơm|máy phát|trạm)|trạm bơm|guard ?house|gatehouse|ancillary buildings?|bin store',
  };
  P.ext = [P.svc, P.drain, P.fence, P.land, P.fix, P.prep, P.road].join('|');
  const ZONE_EXT = rx('hạ tầng|ngoài nhà|ngoại thất|external works|site works|sân đường|sân vườn|cảnh quan|tổng mặt bằng|san nền|giao thông nội bộ|hàng rào|cổng tường rào|tường rào');
  const ZONE_ANC = rx(P.anc);
  // Tiêu đề nói về công trình chính ("HẠ TẦNG VÀ NHÀ XƯỞNG", "NHÀ VĂN PHÒNG") không phải khu vực hạ tầng
  const ZONE_BLD = rx('nhà (?:xưởng|kho|văn phòng|chính|ở|điều hành|ăn|làm việc)|tòa|khối (?:nhà|đế|tháp)|công trình chính|tháp|buildings?|tower|block|podium');
  // Các element của nhóm 8 khi dòng nằm trong khu vực hạ tầng / ngoài nhà (thử theo thứ tự trên mô tả)
  const EXT_RULES = [['8.7', P.svc], ['8.6', P.drain + '|thoát nước|ống thoát'], ['8.4', P.fence + '|lan can|tường chắn'], ['8.3', P.land], ['8.5', P.fix],
    ['8.1', P.prep + '|đào|đắp|lấp'], ['8.7', 'điện|cáp|đèn|chiếu sáng|cấp nước|bơm|pccc|chữa cháy|thông tin|viễn thông|camera'], ['8.2', P.road + '|lát|bê tông']];
  const EXT_DEF = { '05': '8.1', '35': '8.2', '36': '8.4', '37': '8.3', '34': '8.6', '33': '8.6', '38': '8.7', '39': '8.7', '40': '8.7', '32': '8.5', '26': '8.4', '25': '8.4', '24': '8.4', '23': '8.8', '27': '8.8' };
  // Hệ MEP: [element, mẫu] theo thứ tự (dùng cho mục 38–41 và dòng từ khóa MEP)
  const MEP_RULES = [
    ['8.7', P.svc + '|ngoài nhà'],
    ['5.14', 'đục|khoan lỗ|lỗ mở|bệ máy|builder.?s work|bwic|chèn lỗ|sleeves?|ống lồng'],
    ['5.10', 'thang máy|thang cuốn|băng chuyền|thang tải|lifts?|elevators?|escalators?'],
    ['5.12', 'báo cháy|đầu báo|tủ báo cháy|camera|cctv|kiểm soát ra vào|access control|mạng (?:lan|máy tính|internet)|cáp lan|ổ cắm (?:mạng|lan|data)|internet|wifi|điện thoại|âm thanh|loa|truyền hình|bms|điện nhẹ|intercom|chuông|báo động|fire alarm|data|telephone|security'],
    ['5.11', 'chữa cháy|pccc|sprinklers?|đầu phun|vòi phun|họng nước|hydrant|bình (?:chữa cháy|co2|bột)|fm ?200|chống sét|kim thu sét|foam|fire fighting|lightning'],
    ['5.6', 'điều hòa|chiller|vrv|vrf|fcu|ahu|tháp giải nhiệt|cooling tower|ống đồng|môi chất|dàn (?:nóng|lạnh)|cassette|hvac|air ?con\\w*|làm mát'],
    ['5.7', 'thông gió|quạt (?:hút|cấp|thông gió|tăng áp)|hút (?:khói|mùi|khí)|tăng áp|ống gió|cửa gió|miệng gió|cửa thu gió|grilles?|diffusers?|ventilation|exhaust'],
    ['5.5', 'heat pump|bơm nhiệt|lò hơi|nồi hơi|boiler|nước nóng năng lượng mặt trời'],
    ['5.1', P.sanit],
    ['5.13', 'hồ bơi|bể bơi|kho lạnh|khí y tế|oxy|phòng sạch|đỗ xe tự động|gondola|swimming pool|cold room'],
    ['5.2', 'bếp (?:công nghiệp|thương mại)|thiết bị bếp|giặt là|giặt sấy|laundry|kitchen equipment'],
    ['5.9', 'gas|lpg|khí đốt|dầu (?:diesel|do)|bồn dầu|cấp dầu|fuel'],
    ['5.3', 'thoát nước|ống thoát|nước thải|nước mưa|phễu thu|xử lý nước thải|stp|thông hơi|drainage|sewage|waste'],
    ['5.4', 'cấp nước|nước (?:lạnh|nóng|sạch|cấp)|bơm nước|máy bơm|bể nước|bồn nước|téc nước|đồng hồ nước|bình nóng lạnh|water supply|cold water|hot water|plumbing'],
    ['5.8', 'điện|đèn|chiếu sáng|cáp|dây dẫn|ổ cắm|công tắc|tủ điện|máy phát|ups|máng cáp|thang cáp|busway|aptomat|mcb|mccb|acb|tiếp địa|electrical|lighting|cables?|sockets?|switchboard|generator'],
  ].map(([c, p]) => [c, rx(p)]);
  // Từ khóa MEP chắc chắn: thắng cả mục NRM2 suy từ từ khóa chung ("Thiết bị PCCC" không phải nội thất, "Cửa gió" không phải cửa đi)
  const MEP_STRONG = rx('pccc|chữa cháy|sprinklers?|báo cháy|đầu báo|thang máy|thang cuốn|camera|cctv|điều hòa|chiller|vrv|vrf|fcu|ahu|quạt (?:hút|cấp|thông gió|tăng áp)|thông gió|máy bơm|bơm (?:nước|chữa cháy)|máy phát điện|tủ điện|đèn|ổ cắm|công tắc|cáp điện|dây điện|chống sét|chiếu sáng|cửa gió|miệng gió|cửa thu gió|thiết bị vệ sinh|lavabo|bồn cầu|xí bệt|bồn tiểu|vòi sen|sen tắm|cấp nước|ống (?:ppr|hdpe|u?pvc|gang|thép tráng kẽm|mạ kẽm|đồng)');
  // Phụ kiện đường ống chung: chắc chắn là MEP, hệ nào thì theo tiêu đề nhóm
  const MEP_GENERIC = rx('ống|van|côn|măng sông|cút|kẹp ống|giá đỡ ống|bảo ôn|tê|co (?:\\d+|ren|hàn)|pipes?|valves?|fittings');
  const mepNrm2 = (nrm1, s) => nrm1 === '5.8' || nrm1 === '5.12' ? '39' : nrm1 === '5.10' ? '40' : nrm1 === '5.14' ? '41' : nrm1 === '5.3' ? '33'
    : (nrm1 === '5.11' || nrm1 === '8.7') && rx('chống sét|tiếp địa|điện|cáp|đèn|chiếu sáng|trạm|lightning').test(s) ? '39' : '38';

  const CONC = [['8.6', P.drain], ['8.4', P.fence], ['8.2', P.road], ['2.3', P.roof], ['2.4', P.stair], ['1.1', P.sub],
    ['2.2', 'dầm,? sàn|sàn,? dầm'], ['2.1', P.frame], ['2.2', P.floor], ['2.5', P.wallExt], ['2.7', 'lanh tô|giằng tường|bổ trụ|tường|walls?']];
  // Mỗi mục NRM2: { def: element mặc định, dc: độ tin cậy của mặc định (1 thấp, 2 TB, 3 cao = mục chỉ ứng 1 element), r: [[element, mẫu]…] }
  const SEC = {
    '01': { def: '9.2', dc: 2, r: [['9.1', 'chủ đầu tư|cđt|tư vấn giám sát|tvgs|ban qlda|employer']] },
    '02': { def: '6.1', dc: 2, r: [] },
    '03': { def: '0.2', dc: 1, r: [['7.1', 'cải tạo|sửa chữa|đục|cục bộ|minor|tháo dỡ (?:cửa|thiết bị|trần|vách|gạch)']] },
    '04': { def: '7.6', dc: 2, r: [['7.2', 'điện|nước|thiết bị|services'], ['7.1', 'phá|đục|tháo|cắt'], ['7.5', 'vệ sinh bề mặt|làm sạch|cleaning'], ['7.3', 'chống ẩm|chống mối|damp'], ['7.4', 'giữ (?:lại )?mặt (?:đứng|tiền)|facade retention']] },
    '05': { def: '1.1', dc: 2, r: [['8.6', P.drain], ['8.1', P.prep + '|ngoài nhà|hạ tầng|' + P.road], ['1.1', P.sub + '|hố đào|tầng hầm|hầm']] },
    '06': { def: '0.4', dc: 2, r: [['0.1', 'ô nhiễm|độc hại|amiăng|asbestos|contaminat\\w*'], ['1.1', 'mối|termite']] },
    '07': { def: '1.1', dc: 3, r: [] }, '08': { def: '0.3', dc: 2, r: [] }, '09': { def: '1.1', dc: 3, r: [] },
    '10': { def: '8.4', dc: 2, r: [['1.1', 'hầm|móng|basement']] },
    '11': { def: '2.1', dc: 1, r: CONC }, '12': { def: '2.2', dc: 1, r: CONC }, '13': { def: '2.2', dc: 1, r: CONC },
    '14': { def: '2.7', dc: 1, r: [['8.6', P.drain], ['8.4', P.fence], ['1.1', 'móng|tường (?:tầng )?hầm|đà kiềng|dưới cos|bể ngầm|foundations?'], ['2.3', P.roof + '|tum'],
      ['2.4', 'bậc|cầu thang|stairs?'], ['2.5', P.wallExt], ['2.7', 'tường|vách|walls?|partitions?']] },
    '15': { def: '2.1', dc: 2, r: [['8.4', P.fence], ['8.8', 'nhà (?:xe|bảo vệ)|mái che (?:xe|cổng|lối đi)'], ['2.5', 'xà gồ (?:vách|tường)|khung (?:vách|bao che)|sườn tường|wall girts?'],
      ['2.3', 'mái|kèo|xà gồ|giằng mái|roof\\w*|purlins?|truss\\w*|canopy'], ['2.4', 'cầu thang|thang|stairs?'], ['2.2', 'sàn|deck|mezzanine|sàn thao tác']] },
    '16': { def: '4.1', dc: 1, r: [['2.3', 'mái|kèo|xà gồ|roof\\w*'], ['2.7', 'vách|tường'], ['3.2', 'sàn|nền'], ['3.3', 'trần']] },
    '17': { def: '2.3', dc: 2, r: [['2.5', 'vách|tường|bao che vách|wall cladding|tôn (?:vách|tường)|ốp vách']] },
    '18': { def: '2.3', dc: 2, r: [['2.5', 'vách|tường|ốp tường']] },
    '19': { def: '2.3', dc: 1, r: [['1.1', 'móng|hầm|tường vây|đáy|bể ngầm|basement|đài|sàn tầng 1|nền'], ['2.3', P.roof + '|máng'],
      ['3.2', 'vệ sinh|wc|toilet|ban công|lô ?gia|logia|sàn|bếp|ướt|wet'], ['2.5', P.wallExt]] },
    '20': { def: '2.7', dc: 2, r: [['3.3', P.ceil], ['3.1', 'ốp (?:tường|cột)|linings?'], ['2.5', 'tường (?:ngoài|bao)|facade']] },
    '21': { def: '2.5', dc: 2, r: [['2.3', 'mái|roof\\w*'], ['3.3', P.ceil], ['3.1', 'trong nhà|nội thất|cột trong|vách trong|internal']] },
    '22': { def: '4.1', dc: 2, r: [['2.7', 'vách|tường|partitions?'], ['3.3', 'trần'], ['3.1', 'ốp (?:gỗ )?tường'], ['2.4', 'tay vịn|cầu thang']] },
    '23': { def: '2.6', dc: 2, r: [['2.5', 'mặt dựng|vách kính mặt|curtain wall\\w*|facade|façade|spider|vách kính ngoài'],
      ['2.7', 'vách kính (?:trong|ngăn|văn phòng|vệ sinh|phòng)|vách ngăn|trong nhà|internal|nội thất'], ['2.6', 'cửa sổ|windows?|louvers?|lam gió|lá sách|ô thoáng|vách kính|cửa']] },
    '24': { def: '2.8', dc: 2, r: [['8.4', 'cổng|gates?'], ['2.6', 'ngoài|cửa (?:chính|cuốn|kéo|xếp|sau|kho|xưởng|trượt|bốc hàng|sổ)|dock|mặt (?:tiền|ngoài)|external|entrance|loading|roller shutter'],
      ['2.8', 'trong|phòng|vệ sinh|wc|nội bộ|internal|cửa thăm|cửa kỹ thuật|chống cháy|hatch\\w*']] },
    '25': { def: '2.4', dc: 3, r: [['8.4', P.fence + '|ngoài nhà|sân|cảnh quan'], ['2.3', 'mái|sân thượng|roof\\w*|thang (?:leo mái|lên mái)']] },
    '26': { def: '4.1', dc: 1, r: [['8.4', P.fence], ['2.4', 'lan can|tay vịn|cầu thang|balustrades?|handrails?'], ['2.3', 'mái|sê ?nô|máng'], ['2.1', 'bản mã|chi tiết liên kết|bu ?lông neo|bulong neo|anchor\\w*']] },
    '27': { def: '2.6', dc: 1, r: [['2.5', 'mặt dựng|facade|façade|ngoài|vách kính mặt|curtain'], ['4.1', 'gương|mirrors?'], ['2.7', 'vách kính|trong|internal'], ['2.6', 'cửa|windows?']] },
    '28': { def: '3.1', dc: 1, r: [['2.3', P.roof], ['2.5', P.wallExt], ['2.4', P.stair], ['8.2', P.road], ['3.3', P.ceil], ['3.2', P.floorFin], ['3.1', P.wallFin]] },
    '29': { def: '3.1', dc: 2, r: [['2.3', P.roof], ['2.5', P.wallExt], ['2.4', P.stair], ['8.2', 'vạch|kẻ (?:vạch|đường)|' + P.road], ['3.3', P.ceil],
      ['3.2', 'sàn|nền|epoxy|floors?'], ['2.1', 'kết cấu thép|thép hình|cột thép|dầm thép|kèo|steel ?work|structural steel'], ['3.1', P.wallFin]] },
    '30': { def: '3.3', dc: 3, r: [] },
    '31': { def: '2.3', dc: 1, r: [['2.1', '(?:sơn|bọc|phun) chống cháy|chống cháy (?:kết cấu|cột|dầm|thép)|intumescent'], ['5.14', 'chèn|lỗ (?:mở|xuyên)|xuyên (?:sàn|tường)|sleeves?|fire stop\\w*'],
      ['2.3', 'mái|roof\\w*'], ['2.5', 'tường ngoài|vách ngoài|facade'], ['2.7', 'tường|vách|walls?|partitions?'], ['3.3', P.ceil], ['3.2', 'sàn|nền|floors?']] },
    '32': { def: '4.1', dc: 2, r: [['5.1', P.sanit], ['5.2', 'bếp (?:công nghiệp|thương mại)|thiết bị bếp|giặt|laundry|kitchen equipment'],
      ['8.5', 'ngoài nhà|sân chơi|trò chơi|ghế đá|cột cờ|biển (?:hiệu|tên công trình)|bench\\w*']] },
    '33': { def: '5.3', dc: 3, r: [['8.6', 'ngoài nhà|external']] },
    '34': { def: '8.6', dc: 2, r: [['5.3', 'phễu thu|thoát sàn|trong nhà|ống đứng|thông hơi|internal'], ['1.1', 'dưới (?:sàn|nền|móng|nhà)|under ?slab']] },
    '35': { def: '8.2', dc: 2, r: [['8.1', P.prep + '|đào|đắp'], ['8.6', P.drain], ['8.4', P.fence]] },
    '36': { def: '8.4', dc: 3, r: [] }, '37': { def: '8.3', dc: 3, r: [] },
    '38': { def: '5.4', dc: 1, mep: true }, '39': { def: '5.8', dc: 2, mep: true }, '40': { def: '5.10', dc: 3, mep: true }, '41': { def: '5.14', dc: 3, mep: true },
  };
  for (const k of Object.keys(SEC)) if (SEC[k].r) SEC[k].r = SEC[k].r.map(([c, p]) => [c, typeof p === 'string' ? rx(p) : p]);
  const EXT_R = EXT_RULES.map(([c, p]) => [c, rx(p)]);

  // Khoản chi phí ngoài công tác (so đầu mô tả, sau số thứ tự): [element hoặc null = thuế, mẫu]
  const ONCOST = [
    [null, 'thuế|vat(?! tư)|gtgt|value added tax'],
    ['14.2', '(?:chi phí )?dự phòng (?:phí )?(?:cho (?:yếu tố )?)?trượt giá|trượt giá|escalation|inflation'],
    ['13.2', '(?:chi phí )?dự phòng|contingenc\\w*'],
    ['10.2', 'lợi nhuận|thu nhập chịu thuế tính trước|profit'],
    ['10.1', 'chi phí quản lý (?:doanh nghiệp|chung)|quản lý phí|overheads?'],
    ['9.2', 'chi phí chung|chi phí gián tiếp|chi phí (?:xây dựng )?nhà tạm|chi phí một số (?:công tác|công việc) không xác định|preliminar\\w*|general requirements?'],
    ['11.1', 'chi phí tư vấn|chi phí giám sát|tư vấn|consultan\\w*'],
    ['11.x', 'chi phí thiết kế|phí thiết kế|design fees?'],
  ].map(([c, p]) => [c, rx(p, true)]);
  const VAT_ANY = rx('thuế (?:giá trị gia tăng|vat|gtgt)|vat \\d+ ?%');
  const lead = s => s.replace(/^(?:[\s\-–—•*+.:]|\(?[a-z0-9]{1,3}[.)]\s)+/i, '');

  // Mô tả: quy tắc đầu tiên khớp theo thứ tự ưu tiên ("Bê tông dầm sàn mái" là mái). Tiêu đề nhóm (theoViTri): cụm vị trí
  // nêu SỚM NHẤT trong tiêu đề ("Cột, vách tầng 1 - mái" là cột), xét tiêu đề trong cùng trước.
  function firstRule(rules, texts, theoViTri) {
    for (const t of texts) {
      if (!t) continue;
      let best = null, pos = Infinity;
      for (const [c, re] of rules) {
        if (!theoViTri) { if (re.test(t)) return c; continue; }
        const k = re.idx(t);
        if (k >= 0 && k < pos) { pos = k; best = c; }
      }
      if (best) return best;
    }
    return null;
  }
  // -> { code, how, s (độ tin cậy 1–3) }
  function toNrm1(nrm2, d, ctx, zone, opts) {
    if (!nrm2 || !SEC[nrm2]) return { code: null, how: null, s: 0 };
    const sec = SEC[nrm2];
    if (nrm2 !== '01') {
      if (ZONE_ANC.test(d)) return { code: '8.8', how: 'mo_ta', s: 3 };
      if (zone === 'anc') return { code: '8.8', how: 'vung', s: 2 };
      if (zone === 'ext') {
        const c = firstRule(EXT_R, [d]);
        return { code: c || EXT_DEF[nrm2] || '8.2', how: 'vung', s: c ? 2 : 1 };
      }
    }
    const rules = sec.mep ? MEP_RULES : sec.r;
    let c = firstRule(rules, [d]);
    if (c) return { code: c, how: 'mo_ta', s: 3 };
    c = firstRule(rules, ctx, true);
    if (c) return { code: c, how: 'tieu_de', s: 2 };
    let def = sec.def;
    if (nrm2 === '03' && opts.workType === 'renovation') def = '7.1';
    return { code: def, how: sec.dc === 3 ? 'mot_dich' : 'mac_dinh', s: sec.dc };
  }

  /* ---------- Phân loại một dòng ---------- */
  // L: { desc, unit, qty, rate, amount, code, nrm2Cell }, ctx: { heads: [{ text, nrm2: {code,strength}|null, zone }] (trong cùng trước),
  //   sheetNrm2, fileNrm2 }, opts: { learn: Map(desc_key → {nrm2_code, nrm1_code}), kw: nrm2ByKeyword, codeIsNrm2, workType, perspective }
  function classifyLine(L, ctx, opts = {}) {
    const d = low(L.desc), heads = ctx.heads || [], htexts = heads.map(h => low(h.text));
    const rec = { nrm2_code: null, nrm2_how: null, nrm1_code: null, nrm1_how: null, confidence: null, excluded: false };
    const done = (n2, h2, s2, n1, h1, s1) => {
      Object.assign(rec, { nrm2_code: n2, nrm2_how: h2, nrm1_code: n1, nrm1_how: h1 });
      rec.confidence = n1 ? CONF_OF[Math.max(1, Math.min(s2 || 3, s1 || 3))] : null;
      return rec;
    };
    // 1. Thuế, khoản chi phí (prelims, OH&P, dự phòng, tư vấn)
    const head = lead(d);
    if (VAT_ANY.test(d)) { rec.excluded = true; rec.nrm1_how = 'thue'; return rec; }
    for (const [c, re] of ONCOST) {
      if (!re.test(head)) continue;
      if (c === null) { rec.excluded = true; rec.nrm1_how = 'thue'; return rec; }
      const code = c === '11.x' ? (opts.perspective === 'employer' ? '11.1' : '11.3') : c;
      return done(code.startsWith('9.') ? '01' : null, 'chi_phi', 3, code, 'chi_phi', 3);
    }
    // 2. Mã NRM2
    let n2 = null, h2 = null, s2 = 0;
    const cell = L.nrm2Cell !== undefined && L.nrm2Cell !== null && L.nrm2Cell !== '' ? nrm2FromCell(L.nrm2Cell) : null;
    if (cell) { n2 = cell; h2 = 'cot'; s2 = 3; }
    if (!n2 && opts.codeIsNrm2 && L.code) { const m = /^(\d{1,2})(?:[.\-/]|$)/.exec(String(L.code).trim()); if (m && pad(+m[1])) { n2 = pad(+m[1]); h2 = 'ma'; s2 = 3; } }
    const learned = opts.learn && opts.learn.get(descKey(L.desc));
    if (learned && learned.nrm1_code && (!n2 || !learned.nrm2_code || learned.nrm2_code === n2)) {
      return done(n2 || learned.nrm2_code || null, n2 ? h2 : 'hoc', 3, learned.nrm1_code, 'hoc', 3);
    }
    if (!n2) for (const h of heads) if (h.nrm2) { n2 = h.nrm2.code; h2 = 'tieu_de'; s2 = h.nrm2.strength; break; }
    if (!n2 && ctx.sheetNrm2) { n2 = ctx.sheetNrm2.code; h2 = 'sheet'; s2 = ctx.sheetNrm2.strength; }
    if (!n2 && ctx.fileNrm2) { n2 = ctx.fileNrm2.code; h2 = 'file'; s2 = 3; }
    const kw = opts.kw || (root && root.DXG && root.DXG.nrm2ByKeyword) || null;
    if (!n2 && kw) { const c = kw(L.desc, true); if (c && N2.has(c)) { n2 = c; h2 = 'tu_khoa'; s2 = 2; } }
    // Dòng MEP: từ khóa MEP chắc chắn thắng mục suy từ từ khóa chung; mục 38 / chưa có mục thì xếp theo hệ
    const keyword = !n2 || h2 === 'tu_khoa';
    if (keyword && (!n2 || n2 === '38' || MEP_STRONG.test(d))) {
      const c = firstRule(MEP_RULES, [d]);
      if (c && (c !== '5.8' || !n2 || n2 === '38' || MEP_STRONG.test(d))) { n2 = mepNrm2(c, d); h2 = 'mep'; s2 = 2; }
      else if (!n2 && MEP_GENERIC.test(d)) { const cc = firstRule(MEP_RULES, htexts, true); n2 = cc ? mepNrm2(cc, htexts.join(' ')) : '38'; h2 = 'mep'; s2 = cc ? 2 : 1; }
    }
    if (!n2 && kw) for (const t of heads) { const c = kw(t.text, true); if (c && N2.has(c)) { n2 = c; h2 = 'tieu_de_tu_khoa'; s2 = 1; break; } }
    if (!n2) for (const t of htexts) { const c = firstRule(MEP_RULES, [t], true); if (c) { n2 = mepNrm2(c, t); h2 = 'tieu_de_tu_khoa'; s2 = 1; break; } }
    if (!n2) return rec;
    // 3. Element NRM1 theo vị trí
    let zone = null;
    for (const h of heads) if (h.zone) { zone = h.zone; break; }
    const r1 = toNrm1(n2, d, htexts, zone, opts);
    return done(n2, h2, s2, r1.code, r1.how, r1.s);
  }

  /* ---------- Phân loại cả BOQ ---------- */
  // sheets: [{ name, grid, det, lines (DXG.extractLines), include }] ; opts: { fileName, codeIsNrm2, learn, kw, workType, perspective }
  // -> [{ line_no, sheet, row_no, boq_code, description, unit, qty, rate, amount, heading, nrm2_code, nrm2_how, nrm1_code, nrm1_how, confidence, excluded }]
  function classifyBoq(sheets, opts = {}) {
    const out = [], fileNrm2 = opts.fileName ? nrm2FromText(opts.fileName.replace(/\.[a-z]+$/i, ''), true) : null;
    for (const sh of sheets) {
      if (sh.include === false) continue;
      const col = findNrm2Col(sh.grid || [], sh.det), sheetNrm2 = nrm2FromText(sh.name);
      const stack = [];   // [{ lvl, text, nrm2, zone }]
      for (const l of sh.lines || []) {
        if (l.kind === 'head') {
          const t = (l.code ? l.code + ' ' : '') + l.desc, lt = low(l.desc);
          const cellH = col >= 0 ? nrm2FromCell(((sh.grid || [])[l.r] || [])[col]) : null;
          const h = { lvl: l.lvl, text: l.desc, nrm2: cellH ? { code: cellH, strength: 3 } : nrm2FromText(t),
            zone: ZONE_ANC.test(lt) ? 'anc' : ZONE_BLD.test(lt) ? 'bld' : ZONE_EXT.test(lt) ? 'ext' : null };
          h.sec = !!(h.nrm2 && h.nrm2.strength === 3);
          // Cấp tiêu đề của extractLines theo mã (A, 1, 1.1…) không đáng tin khi tiêu đề mục NRM2 lúc có mã lúc không:
          // • tiêu đề mục NRM2 luôn ngang cấp nhau: mục mới thay mục cũ (cùng các tiêu đề con của mục cũ);
          // • tiêu đề thường (không phải mục, không phải khu vực) ngay sau một mục cùng cấp là tiêu đề con của mục đó.
          const k = h.sec ? stack.findIndex(x => x.sec) : -1;
          if (k >= 0) { h.lvl = Math.min(h.lvl, stack[k].lvl); stack.length = k; }
          const top = stack[stack.length - 1];
          if (!h.sec && !h.zone && top && top.sec && top.lvl >= h.lvl) h.lvl = top.lvl + 1;
          while (stack.length && stack[stack.length - 1].lvl >= h.lvl) stack.pop();
          stack.push(h);
          continue;
        }
        if (l.kind !== 'item') continue;
        const heads = stack.slice().reverse();
        const L = { desc: l.desc, unit: l.unit, qty: l.qty, rate: l.rate, amount: l.amount, code: l.code, nrm2Cell: col >= 0 ? ((sh.grid || [])[l.r] || [])[col] : null };
        const r = classifyLine(L, { heads, sheetNrm2, fileNrm2 }, opts);
        out.push({
          line_no: out.length + 1, sheet: sh.name, row_no: l.r + 1, boq_code: l.code || null, description: String(l.desc).slice(0, 2000),
          unit: l.unit || null, qty: isNum(l.qty) ? l.qty : null, rate: isNum(l.rate) ? l.rate : null, amount: isNum(l.amount) ? l.amount : null,
          heading: heads.slice(0, 2).reverse().map(h => h.text).join(' › ').slice(0, 500) || null, ...r,
        });
      }
    }
    return out;
  }
  // QS chọn element (và mục NRM2 nếu đổi): ghi cách xếp "qs", độ tin cậy cao
  function setNrm1(rec, code, nrm2) {
    rec.nrm1_code = code || null; rec.nrm1_how = code ? 'qs' : null; rec.confidence = code ? 'cao' : null;
    if (nrm2 !== undefined) { rec.nrm2_code = nrm2 || null; rec.nrm2_how = nrm2 ? 'qs' : null; }
    if (code) rec.excluded = false;
    return rec;
  }
  const amountOf = r => isNum(r.amount) ? r.amount : isNum(r.qty) && isNum(r.rate) ? r.qty * r.rate : null;

  /* ---------- Tổng hợp elemental ---------- */
  // est: { estimate: { gfa, basement_area, facade_area, roof_area, external_works_area, site_area, units, rates_include }, lines, items }
  function summarize(est) {
    const e = est.estimate || {}, gfa = e.gfa > 0 ? e.gfa : null;
    const by = new Map(), conf = { cao: 0, tb: 0, thap: 0 };
    let unclassified = 0, nUnc = 0, excluded = 0, noPrice = 0, nLines = 0;
    const add = (code, amt, n) => { const x = by.get(code) || { amount: 0, n: 0 }; x.amount += amt; x.n += n; by.set(code, x); };
    for (const l of est.lines || []) {
      nLines++;
      const a = amountOf(l);
      if (l.excluded) { if (a !== null) excluded += a; continue; }
      if (a === null) { noPrice++; continue; }
      if (!l.nrm1_code || !EL.has(l.nrm1_code)) { unclassified += a; nUnc++; continue; }
      add(l.nrm1_code, a, 1);
      if (conf[l.confidence] !== undefined) conf[l.confidence] += a;
    }
    for (const it of est.items || []) if ((it.resource || 'Total') === 'Total' && isNum(it.amount) && EL.has(it.element_code)) add(it.element_code, it.amount, it.line_count || 1);
    const g = new Array(15).fill(0);
    for (const [c, x] of by) g[EL.get(c).group] += x.amount;
    const A = g[0], B = g.slice(1, 9).reduce((s, v) => s + v, 0), C = g[9], D = A + B + C, E = g[10], F = D + E, G = g[11], H = g[12];
    const I = F + G + H, J = g[13], K = I + J, L = g[14], M = K + L, AB = A + B;
    const elements = ELEMENTS.filter(x => by.has(x.code)).map(x => {
      const v = by.get(x.code);
      return { code: x.code, group: x.group, name: x.vi, en: x.en, category: x.category, amount: v.amount, n: v.n,
        perM2: gfa ? v.amount / gfa : null, shareAB: x.group <= 8 && AB ? v.amount / AB : null, shareM: M ? v.amount / M : null };
    });
    const cat = {}, scope = {};
    for (const x of elements) { cat[x.category] = (cat[x.category] || 0) + x.amount; const sc = EL.get(x.code).scope; scope[sc] = (scope[sc] || 0) + x.amount; }
    const ratio = (n, dn) => (dn > 0 ? n / dn : null);
    const metrics = [
      ['total_per_gfa', 'Tổng dự báo (M) / m² GFA', M, 'gfa', e.gfa], ['works_per_gfa', 'Works cost (F) / m² GFA', F, 'gfa', e.gfa],
      ['building_works_per_gfa', 'G0–8 / m² GFA', AB, 'gfa', e.gfa], ['structure_per_gfa', 'Kết cấu (1.1, 2.1–2.4) / m² GFA', cat.structure || 0, 'gfa', e.gfa],
      ['facade_per_gfa', 'Mặt dựng (2.5–2.6) / m² GFA', cat.facade || 0, 'gfa', e.gfa], ['finishes_per_gfa', 'Hoàn thiện (G3) / m² GFA', cat.finishes || 0, 'gfa', e.gfa],
      ['mep_per_gfa', 'MEP (G5) / m² GFA', cat.mep || 0, 'gfa', e.gfa], ['external_per_gfa', 'Hạ tầng (G8) / m² GFA', cat.external || 0, 'gfa', e.gfa],
      ['basement_per_basement_area', 'Phần ngầm (1.1) / m² sàn hầm', scope.basement || 0, 'basement_area', e.basement_area],
      ['facade_per_facade_area', 'Mặt dựng (2.5–2.6) / m² mặt dựng', cat.facade || 0, 'facade_area', e.facade_area],
      ['roof_per_roof_area', 'Mái (2.3) / m² mái', scope.roof || 0, 'roof_area', e.roof_area],
      ['external_per_external_area', 'Hạ tầng (G8) / m² diện tích ngoài nhà', cat.external || 0, 'external_works_area', e.external_works_area || e.site_area],
      ['total_per_unit', 'Tổng dự báo (M) / ' + (e.unit_name || 'đơn vị'), M, 'units', e.units],
    ].map(([key, label, num, dk, dv]) => ({ key, label, numerator: num, denominator_key: dk, denominator: isNum(dv) ? dv : null, value: num ? ratio(num, dv) : null }));
    const classified = conf.cao + conf.tb + conf.thap;
    return { gfa, groups: g, A, B, C, D, E, F, G, H, I, J, K, L, M, AB, elements, byCode: by, unclassified, nUnc, excluded, noPrice, nLines, conf,
      // tỷ lệ thành tiền đã phân loại với độ tin cậy Cao / TB trên tổng thành tiền có giá (chưa tính dòng loại trừ)
      classifiedShare: classified + unclassified ? (conf.cao + conf.tb) / (classified + unclassified) : null, metrics,
      ratesInclude: e.rates_include || [] };
  }

  /* ---------- Quy đổi thời điểm và benchmark ---------- */
  // Chỉ số năm từ hệ số năm của CSDL đơn giá (DXG.yearFactors: giá năm y × f[y] = giá năm gốc) -> Map năm → chỉ số (năm gốc = 1)
  function indexFromYearFactors(fac, baseYear) {
    const out = new Map();
    for (const [y, f] of fac || []) if (f > 0) out.set(+y, 1 / f);
    if (baseYear && !out.has(baseYear)) out.set(baseYear, 1);
    return out;
  }
  // -> { f, ok: true (đủ chỉ số) | 'gan' (dùng năm gần nhất có chỉ số) | false (không có chỉ số: giữ nguyên) }
  function timeFactor(year, target, index) {
    if (!year || !target || year === target) return { f: 1, ok: true };
    if (!index || !index.size) return { f: 1, ok: false };
    const ys = [...index.keys()].sort((a, b) => a - b);
    const near = y => (index.has(y) ? [index.get(y), true] : [index.get(y < ys[0] ? ys[0] : y > ys[ys.length - 1] ? ys[ys.length - 1] : ys.reduce((b, x) => (Math.abs(x - y) < Math.abs(b - y) ? x : b), ys[0])), false]);
    const [a, ea] = near(year), [b, eb] = near(target);
    return { f: b / a, ok: ea && eb ? true : 'gan' };
  }
  function qtile(v, p) {   // v đã sắp tăng dần; nội suy tuyến tính như percentile_cont
    if (!v.length) return null;
    const k = (v.length - 1) * p, i = Math.floor(k);
    return i + 1 < v.length ? v[i] + (v[i + 1] - v[i]) * (k - i) : v[i];
  }
  function stats(vals) {
    const v = vals.filter(isNum).sort((a, b) => a - b);
    return { n: v.length, min: v.length ? v[0] : null, p25: qtile(v, 0.25), med: qtile(v, 0.5), p75: qtile(v, 0.75), max: v.length ? v[v.length - 1] : null };
  }
  // entries: [{ key, gfa, f (hệ số quy đổi), sum (kết quả summarize) }] -> dòng benchmark /m² GFA: tổng hợp, nhóm, element
  function benchmark(entries) {
    const rows = [], per = (e, amt) => (e.gfa > 0 && isNum(amt) ? amt * (e.f || 1) / e.gfa : null);
    const push = (kind, code, label, get, group) => {
      const values = entries.map(e => { const a = get(e.sum); return a ? per(e, a) : null; });
      if (!values.some(v => v !== null)) return;
      const share = entries.map(e => { const a = get(e.sum); return a && e.sum.AB && (kind !== 'sum' || code === 'AB') ? a / e.sum.AB : null; });
      rows.push({ kind, code, label, group, values, stats: stats(values), shareMed: kind === 'group' && group <= 8 || kind === 'el' && group <= 8 ? stats(share).med : null });
    };
    push('sum', 'AB', 'A+B · Công trình (G0–8)', s => s.AB);
    push('sum', 'C', 'C · Prelims (G9)', s => s.C);
    push('sum', 'F', 'F · Works cost (G0–10)', s => s.F);
    push('sum', 'M', 'M · Tổng dự báo (G0–14)', s => s.M);
    for (const g of GROUPS) {
      push('group', 'G' + g.no, `G${g.no} · ${g.vi}`, s => s.groups[g.no], g.no);
      for (const el of ELEMENTS.filter(x => x.group === g.no)) push('el', el.code, `${el.code} · ${el.vi}`, s => (s.byCode.get(el.code) || {}).amount, g.no);
    }
    return rows;
  }

  /* ---------- Ngày cơ sở giá, nhập CSDL skill, payload lưu ---------- */
  // "Q4/2026", "10/2026", "2026-10", "2026", "15/10/2026" -> "2026-10-01" (ngày 1 của tháng cơ sở) hoặc null
  function parseBaseDate(s) {
    const t = String(s === null || s === undefined ? '' : s).trim();
    let m;
    if ((m = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(t))) return `${m[1]}-${m[2].padStart(2, '0')}-01`;
    if ((m = /^q([1-4])\s*[/\-.\s]\s*(\d{4})$/i.exec(t))) return `${m[2]}-${String(3 * m[1] - 2).padStart(2, '0')}-01`;
    if ((m = /^(?:\d{1,2}[/.\-])?(\d{1,2})[/.\-](\d{4})$/.exec(t)) && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${m[1].padStart(2, '0')}-01`;
    if ((m = /^(\d{4})$/.exec(t))) return `${m[1]}-01-01`;
    return null;
  }
  function stageOf(s) {
    const n = norm(s);
    if (!n) return 'Concept';
    if (STAGES.some(([k]) => norm(k) === n)) return STAGES.find(([k]) => norm(k) === n)[0];
    return /feas|chu truong|kha thi|bao cao nghien cuu/.test(n) ? 'Feasibility' : /concept|y tuong|so bo/.test(n) ? 'Concept'
      : /schem|co so/.test(n) ? 'Schematic' : /pre ?tender|moi thau/.test(n) ? 'Pre-tender' : /detail|ky thuat|chi tiet/.test(n) ? 'Detailed'
      : /tender|du thau|dau thau|chao gia/.test(n) ? 'Tender' : /contract|hop dong/.test(n) ? 'Contract' : /final|quyet toan/.test(n) ? 'Final account' : 'Concept';
  }
  const numOr = v => (isNum(v) ? v : isNum(+v) && v !== '' && v !== null && v !== undefined ? +v : null);
  // CSDL do skill cost-plan-nrm1 xuất (project.json, schema_version 1.x) -> estimate của module
  function fromSkill(j) {
    const p = j && j.project;
    if (!p || !p.project_code || !Array.isArray(j.items)) throw new Error('Không phải file project.json của skill cost-plan-nrm1 (thiếu project / items).');
    const bt = BUILDING_TYPES.some(([k]) => k === p.building_type_code) ? p.building_type_code : 'OTH';
    const items = j.items.filter(it => (it.resource || 'Total') === 'Total' && EL.has(String(it.element_code)) && isNum(numOr(it.amount))).map(it => ({
      record_id: it.record_id || null, element_code: String(it.element_code), sub_element_code: it.sub_element_code || null, description: it.description || null,
      package_code: it.package_code || null, resource: 'Total', qty: numOr(it.qty), unit: it.unit || null, rate: numOr(it.rate), amount: numOr(it.amount), line_count: 1,
      data_type: ['Actual', 'Benchmark', 'Assumption', 'Allowance'].includes(it.data_type) ? it.data_type : null,
      confidence: ['High', 'Medium', 'Low'].includes(it.confidence) ? it.confidence : null, data_class: it.data_class || null,
      source_ref: it.source_ref || null, area_scope: it.area_scope || null, vn_class: it.vn_class || null,
    }));
    return {
      project: { code: String(p.project_code), name: p.project_name || String(p.project_code), building_type_code: bt, work_type: p.work_type || 'new',
        province: p.location || null, region: p.region || null, location: p.location || null },
      estimate: { label: 'Cost plan (skill cost-plan-nrm1)', stage: stageOf(p.design_stage), data_class: 'DT',
        perspective: p.perspective === 'employer' ? 'employer' : 'contractor_db', aace_class: numOr(p.aace_class),
        cost_base_date: parseBaseDate(p.cost_base_date) || parseBaseDate(p.prepared_date) || null, currency: p.currency || 'VND', rates_include: [],
        gfa: numOr(p.gfa), cfa: numOr(p.cfa), site_area: numOr(p.site_area), basement_area: numOr(p.basement_area),
        basement_floors: numOr(p.basement_floors), above_ground_floors: numOr(p.above_ground_floors), source_kind: 'skill_json', source_file: 'project.json',
        nrm1_edition: p.nrm1_edition || undefined },
      lines: [], items,
      packages: (j.packages || []).map(k => ({ package_code: k.package_code, package_name: k.package_name || null, scope: k.scope || null,
        elements: Array.isArray(k.elements) ? k.elements.map(String) : null, status: k.status || null, oncosts_in_rates: Array.isArray(k.oncosts_in_rates) ? k.oncosts_in_rates : [],
        budget: numOr(k.budget), contract_value: numOr(k.contract_value) })).filter(k => k.package_code),
      sources: (j.sources || []).map(s => ({ source_id: s.source_id, data_class: s.data_class || null, title: s.title || null, date: s.date || null,
        url: s.url || null, confidentiality: s.confidentiality || null, used_by: s.used_by || null })).filter(s => s.source_id),
    };
  }
  const EST_KEYS = ['label', 'stage', 'data_class', 'perspective', 'aace_class', 'cost_base_date', 'currency', 'fx_rate', 'rates_include', 'gfa', 'cfa', 'nfa',
    'site_area', 'basement_area', 'above_ground_gfa', 'facade_area', 'roof_area', 'external_works_area', 'units', 'unit_name', 'basement_floors',
    'above_ground_floors', 'building_height_m', 'source_kind', 'source_file', 'note'];
  const LINE_KEYS = ['line_no', 'sheet', 'row_no', 'boq_code', 'description', 'unit', 'qty', 'rate', 'amount', 'heading', 'nrm2_code', 'nrm2_how',
    'nrm1_code', 'nrm1_how', 'confidence', 'package_code', 'excluded'];
  // Kiểm tra trước khi lưu -> danh sách lỗi (rỗng = lưu được)
  function validate(est) {
    const err = [], p = est.project || {}, e = est.estimate || {};
    if (!String(p.code || '').trim()) err.push('Thiếu mã dự án.');
    if (!String(p.name || '').trim()) err.push('Thiếu tên dự án.');
    if (!BUILDING_TYPES.some(([k]) => k === p.building_type_code)) err.push('Chưa chọn loại hình công trình.');
    if (!parseBaseDate(e.cost_base_date)) err.push('Thiếu thời điểm cơ sở giá (tháng/năm).');
    if (!(e.gfa > 0)) err.push('Thiếu GFA (m²): không tính được suất /m² để tra cứu, so sánh.');
    if (!(est.lines || []).length && !(est.items || []).length) err.push('Chưa có dòng chi phí nào.');
    return err;
  }
  // -> payload của hàm cp_save_estimate (sql/001_cp_schema.sql); dòng QS đã chọn element được gửi kèm để học
  function toPayload(est) {
    const e = est.estimate || {}, estimate = {};
    for (const k of EST_KEYS) if (e[k] !== undefined && e[k] !== '') estimate[k] = e[k];
    estimate.cost_base_date = parseBaseDate(e.cost_base_date);
    const lines = (est.lines || []).map((l, i) => { const o = {}; for (const k of LINE_KEYS) o[k] = l[k] === undefined ? null : l[k]; o.line_no = i + 1; o.excluded = !!l.excluded; return o; });
    const learn = new Map();
    for (const l of est.lines || []) if (l.nrm1_how === 'qs' && l.nrm1_code) learn.set(descKey(l.description), { desc_key: descKey(l.description), description: l.description, unit: l.unit || null, nrm2_code: l.nrm2_code || null, nrm1_code: l.nrm1_code });
    const p = est.project || {};
    return { project: { code: String(p.code || '').trim(), name: String(p.name || '').trim(), building_type_code: p.building_type_code, work_type: p.work_type || 'new',
      province: p.province || null, region: p.region || null, location: p.location || null },
      estimate, lines, items: est.items || [], packages: est.packages || [], sources: est.sources || [], sources_noibo: est.sources_noibo || [], learn: [...learn.values()] };
  }

  return { GROUPS, ELEMENTS, EL, NRM2, N2, SEC, BUILDING_TYPES, WORK_TYPES, DATA_CLASSES, STAGES, NRM2_HOW, NRM1_HOW, CONF,
    norm, descKey, nrm2FromText, nrm2FromCell, findNrm2Col, classifyLine, classifyBoq, setNrm1, amountOf, summarize,
    indexFromYearFactors, timeFactor, stats, qtile, benchmark, parseBaseDate, stageOf, fromSkill, validate, toPayload };
});
