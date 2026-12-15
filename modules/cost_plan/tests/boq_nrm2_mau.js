'use strict';
/* BOQ MẪU dạng NRM2 (dữ liệu giả lập, không phải dữ liệu thật) dùng chung cho test_nrm1.js, test_sql.js và e2e_cp.js.
   Mỗi dòng hạng mục ghi kèm element NRM1 mong đợi (cột "kỳ vọng", không có trong file BOQ xuất ra).
   Sheet "BOQ": A nhà chính / B hạ tầng / C nhà bảo vệ; bên trong là mục NRM2 có mã ở cột STT ("11 | IN-SITU CONCRETE WORKS") và
   tiêu đề vị trí (Móng, Cột, Sàn, Mái…); chi phí chung, thuế VAT.
   Sheet "MEP": có cột "NRM2" ghi mã từng dòng. Sheet "Tong hop": bảng tổng hợp (không được cộng trùng). */
const H = (code, desc) => ({ head: true, code, desc });
const I = (code, desc, unit, qty, rate, nrm1) => ({ code, desc, unit, qty, rate, nrm1 });

const BOQ = [
  H('A', 'NHÀ VĂN PHÒNG CHÍNH'),
  H('01', 'PRELIMINARIES'),
  I('1.1', 'Huy động, giải thể máy móc thiết bị', 'TG', 1, 350000000, '9.2'),
  I('1.2', 'Văn phòng cho chủ đầu tư và tư vấn giám sát', 'TG', 1, 120000000, '9.1'),
  H('05', 'EXCAVATING AND FILLING'),
  I('5.1', 'Đào đất hố móng bằng máy', 'm3', 1200, 55000, '1.1'),
  I('5.2', 'Đắp cát hoàn trả hố móng', 'm3', 400, 180000, '1.1'),
  H('07', 'PILING'),
  I('7.1', 'Cọc khoan nhồi D800, bê tông B30', 'md', 1800, 3200000, '1.1'),
  H('11', 'IN-SITU CONCRETE WORKS'),
  H('', 'Móng, đài cọc, giằng móng'),
  I('11.1', 'Bê tông lót M100 đá 4x6', 'm3', 60, 1250000, '1.1'),
  I('11.2', 'Bê tông B30 đá 1x2', 'm3', 850, 1850000, '1.1'),
  I('11.3', 'Cốt thép D>18', 'tấn', 95, 21000000, '1.1'),
  H('', 'Cột, vách tầng 1 - mái'),
  I('11.4', 'Bê tông B30 đá 1x2', 'm3', 420, 1900000, '2.1'),
  I('11.5', 'Ván khuôn', 'm2', 3100, 210000, '2.1'),
  H('', 'Sàn các tầng'),
  I('11.6', 'Bê tông dầm sàn B30', 'm3', 1300, 1880000, '2.2'),
  I('11.7', 'Cốt thép D<=10', 'tấn', 120, 20500000, '2.2'),
  H('', 'Mái'),
  I('11.8', 'Bê tông sàn mái B30', 'm3', 180, 1900000, '2.3'),
  I('11.9', 'Bê tông cầu thang bộ', 'm3', 45, 1950000, '2.4'),
  H('14', 'MASONRY'),
  I('14.1', 'Xây tường bao ngoài nhà gạch không nung dày 200', 'm2', 2600, 420000, '2.5'),
  I('14.2', 'Xây tường ngăn trong nhà dày 100', 'm2', 3400, 300000, '2.7'),
  H('19', 'WATERPROOFING'),
  I('19.1', 'Chống thấm sàn mái màng khò nóng', 'm2', 1500, 260000, '2.3'),
  I('19.2', 'Chống thấm sàn vệ sinh', 'm2', 600, 180000, '3.2'),
  H('23', 'WINDOWS, SCREENS AND LIGHTS'),
  I('23.1', 'Vách kính mặt dựng unitized', 'm2', 2200, 3800000, '2.5'),
  I('23.2', 'Cửa sổ nhôm hệ kính hộp', 'm2', 450, 2600000, '2.6'),
  H('24', 'DOORS, SHUTTERS AND HATCHES'),
  I('24.1', 'Cửa đi gỗ phòng làm việc', 'bộ', 120, 6500000, '2.8'),
  I('24.2', 'Cửa cuốn khu bốc hàng', 'm2', 80, 1800000, '2.6'),
  H('B', 'HẠ TẦNG KỸ THUẬT'),
  H('35', 'SITE WORKS'),
  I('35.1', 'Đường bê tông nội bộ dày 250', 'm2', 3000, 650000, '8.2'),
  H('34', 'DRAINAGE BELOW GROUND'),
  I('34.1', 'Hố ga thoát nước mưa 1x1m', 'cái', 24, 9000000, '8.6'),
  H('36', 'FENCING'),
  I('36.1', 'Hàng rào thép hộp sơn tĩnh điện', 'md', 420, 1800000, '8.4'),
  H('37', 'SOFT LANDSCAPING'),
  I('37.1', 'Trồng cỏ lá gừng', 'm2', 1500, 90000, '8.3'),
  H('C', 'NHÀ BẢO VỆ'),
  I('', 'Bê tông móng', 'm3', 12, 1900000, '8.8'),
  I('', 'Xây tường', 'm2', 80, 350000, '8.8'),
  I('', 'Chi phí chung 3%', '%', 3, 52000000, '9.2'),
  I('', 'Thuế VAT 10%', '%', 10, 1500000000, null),
];
// Sheet "Hoan thien": tiêu đề mục NRM2 KHÔNG có mã ở cột STT ("WORK SECTION 28: …"), tiêu đề vị trí lồng bên trong
const HT = [
  H('', 'WORK SECTION 28: FLOOR, WALL, CEILING AND ROOF FINISHINGS'),
  H('', 'Tầng 1 - tầng 5'),
  I('1', 'Trát tường trong nhà dày 15mm', 'm2', 9000, 110000, '3.1'),
  I('2', 'Lát gạch granite 600x600 nền hành lang', 'm2', 5200, 450000, '3.2'),
  I('3', 'Ốp đá granite mặt tiền', 'm2', 900, 1400000, '2.5'),
  I('4', 'Lát đá bậc cầu thang', 'm2', 300, 1300000, '2.4'),
  H('', 'WORK SECTION 29: DECORATION'),
  I('5', 'Sơn tường trong nhà 1 lót 2 phủ', 'm2', 9000, 65000, '3.1'),
  I('6', 'Sơn trần', 'm2', 2000, 60000, '3.3'),
  H('', 'WORK SECTION 30: SUSPENDED CEILINGS'),
  I('7', 'Trần thạch cao khung chìm', 'm2', 6000, 270000, '3.3'),
];
// Sheet MEP: cột NRM2 có mã từng dòng
const MEP = [
  ['STT', 'NRM2', 'Mô tả', 'Đơn vị', 'Khối lượng', 'Đơn giá', 'Thành tiền'],
  [null, null, 'HỆ THỐNG CẤP NƯỚC', null, null, null, null],
  [1, '38', 'Ống PPR PN20 D25', 'm', 1200, 85000, null, '5.4'],
  [2, '38', 'Van cổng D50', 'cái', 40, 1200000, null, '5.4'],
  [3, '38', 'Máy bơm cấp nước sinh hoạt', 'bộ', 2, 85000000, null, '5.4'],
  [null, null, 'HỆ THỐNG ĐIỀU HÒA', null, null, null, null],
  [4, '38', 'Dàn nóng VRV 20HP', 'bộ', 6, 420000000, null, '5.6'],
  [5, '38', 'Ống gió tôn mạ kẽm', 'm2', 2000, 450000, null, '5.7'],
  [null, null, 'HỆ THỐNG ĐIỆN', null, null, null, null],
  [6, '39', 'Đèn LED panel 600x600', 'bộ', 900, 950000, null, '5.8'],
  [7, '39', 'Cáp điện CXV 4x95', 'm', 800, 1100000, null, '5.8'],
  [8, '39', 'Camera IP', 'bộ', 60, 4500000, null, '5.12'],
  [9, '38', 'Đầu phun sprinkler', 'cái', 1400, 350000, null, '5.11'],
  [10, '40', 'Thang máy tải khách 1000kg 12 điểm dừng', 'bộ', 3, 1350000000, null, '5.10'],
  [11, '41', 'Đục tường, chèn lỗ xuyên sàn cho ống', 'trọn gói', 1, 180000000, null, '5.14'],
];
const TONG_HOP = [
  ['STT', 'Hạng mục', 'Đơn vị', 'Khối lượng', 'Thành tiền'],
  [1, 'Phần xây dựng', 'HM', 1, 60000000000],
  [2, 'Phần MEP', 'HM', 1, 12000000000],
];

// -> { sheets: [{ name, rows (lưới ô ghi ra file), expect: [element NRM1 của từng dòng hạng mục theo thứ tự] }] }
function boqMau() {
  const hdr = ['STT', 'Mô tả công việc', 'Đơn vị', 'Khối lượng', 'Đơn giá', 'Thành tiền'];
  const bang = (list, title) => {
    const rows = [[title], [], hdr], expect = [];
    for (const x of list) {
      if (x.head) { rows.push([x.code || null, x.desc, null, null, null, null]); continue; }
      rows.push([x.code || null, x.desc, x.unit, x.qty, x.rate, Math.round(x.qty * x.rate)]);
      expect.push(x.nrm1);
    }
    return { rows, expect };
  };
  const boq = bang(BOQ, 'BẢNG KHỐI LƯỢNG DỰ THẦU - DỰ ÁN MẪU (GIẢ LẬP)'), ht = bang(HT, 'HOÀN THIỆN');
  const mep = MEP.map(r => r.slice(0, 7)), mepExp = [];
  MEP.forEach((r, i) => { if (i && r[3]) { mep[i][6] = Math.round(r[4] * r[5]); mepExp.push(r[7]); } });
  return { sheets: [{ name: 'BOQ', ...boq }, { name: 'Hoan thien', ...ht }, { name: 'MEP', rows: mep, expect: mepExp }, { name: 'Tong hop', rows: TONG_HOP, expect: [] }] };
}
module.exports = { boqMau };
