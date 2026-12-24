'use strict';
/* Kiểm thử assets/cloud-db.js: dựng lại khối window.DB từ kết quả các hàm dg_tai_* (dữ liệu giả lập), thử lại, lệch số dòng.
   Dùng: node modules/de_xuat_gia/tests/test_clouddb.js */
const assert = require('assert');
const { tai, phien } = require('../assets/cloud-db.js');
const { makeDB, makeDoiThu, fullDB } = require('./fixture_db.js');
const { mayChu } = require('./mau_supabase.js');
const loi = (m, status) => Object.assign(new Error(m), status ? { status } : {});
const may = (o, sua) => { const m = mayChu({ db: fullDB(makeDB()), doithu: fullDB(makeDoiThu()) }, o); let n = 0; const C = { goi: [], rpc: async (t, ts) => { C.goi.push(t); const r = m.rpc(t, ts); return sua ? sua(t, r, ++n, C) : r; }, loadAnalysis: async () => m.phanTich() }; return C; };
// Giá trị thật của một dòng (bỏ qua thứ tự từ điển)
const dongCua = (db, i) => {
  const C = db.cols, D = db.dicts, o = {};
  for (const k of ['name', 'y', 'tot', 'mat', 'lab', 'p26', 'cp', 'spec', 'dup']) o[k] = C[k][i];
  for (const k of ['u', 'cu', 'g', 'gn', 'st', 'ol', 'warn', 'c', 'f']) o[k] = C[k] && D[k] && C[k][i] >= 0 ? D[k][C[k][i]] : null;
  o.p = C.p[i] >= 0 ? db.projects[C.p[i]] : null;
  return o;
};
(async () => {
  let n = 0; const dat = t => { n++; console.log('  ✓ ' + t); };
  const goc = fullDB(makeDB()), gocDT = fullDB(makeDoiThu());
  const tien = [], kq = await tai(may(), 'db', (a, b) => tien.push([a, b]));
  assert.strictEqual(kq.count, goc.count);
  for (let i = 0; i < goc.count; i++) assert.deepStrictEqual(dongCua(kq, i), { ...dongCua(goc, i), gn: dongCua(goc, i).gn, cu: dongCua(goc, i).cu });
  for (const [k, c] of Object.entries(kq.cols)) assert.strictEqual(c.length, goc.count, 'cột ' + k);
  assert.deepStrictEqual(tien[tien.length - 1], [goc.count, goc.count]);
  assert.strictEqual(kq.filePaths[0], 'thu muc/file1.xlsx');
  dat(`khối db: ${kq.count} dòng qua nhiều lô khớp từng dòng với dữ liệu gốc, đúng thứ tự`);

  const dt = await tai(may(), 'doithu');
  for (let i = 0; i < gocDT.count; i++) { const a = dongCua(dt, i), b = dongCua(gocDT, i); for (const k of ['name', 'p26', 'tot', 'g', 'gn', 'u', 'p']) assert.deepStrictEqual(a[k], b[k]); assert.strictEqual(a.cp, b.tot); }
  assert(!dt.dicts.ng && !dt.cols.st && !dt.dicts.st);
  dat('khối doithu: khớp từng dòng; không tạo cột nguồn / trạng thái mà bảng đối thủ không có');

  // Một mã dự án có hai địa điểm: lấy địa điểm nhiều dòng nhất, ô trống được bù
  const haiNoi = await tai(may({}, (t, r) => t === 'dg_tai_meta' ? { ...r, du_an: r.du_an.map((x, i) => i === 1 ? [x[0], r.du_an[0][1], 'khác', x[3], 'Tỉnh ít dòng', 'Tỉnh ít dòng', x[6]] : x) } : r), 'db');
  const dau = goc.projects[0];
  assert.strictEqual(haiNoi.projects.length, goc.projects.length - 1);
  assert.deepStrictEqual(haiNoi.projects[0].slice(0, 5), dau.slice(0, 5));
  dat('mã dự án nhiều địa điểm: một mục, lấy địa điểm nhiều dòng nhất');

  let c = may({}, (t, r, k) => { if (k === 3) throw loi('Failed to fetch'); if (k === 4) throw loi('canceling statement due to statement timeout', 500); return r; });
  assert.strictEqual((await tai(c, 'db')).count, goc.count);
  dat('rớt mạng / quá hạn một lần: tự thử lại');
  c = may({}, () => { throw loi('JWT expired', 401); });
  await assert.rejects(tai(c, 'db'), /JWT expired/); assert.strictEqual(c.goi.length, 1);
  dat('lỗi quyền 4xx: dừng ngay, không thử lại');

  let lan = 0;
  c = may({}, (t, r) => t === 'dg_tai_meta' && ++lan === 1 ? { ...r, dong: r.dong + 5 } : r);
  assert.strictEqual((await tai(c, 'db')).count, goc.count); assert.strictEqual(lan, 2);
  await assert.rejects(tai(may({}, (t, r) => t === 'dg_tai_meta' ? { ...r, dong: r.dong + 5 } : r), 'db'), /đang được cập nhật/);
  dat('số dòng tải về lệch với máy chủ: tải lại một lần, vẫn lệch thì báo lỗi chứ không mở dữ liệu thiếu');

  await assert.rejects(tai(may({}, (t, r) => t === 'dg_tai_meta' ? { ...r, dong: 0 } : r), 'db'), e => e.code === 'THIEU_KHOI');
  await assert.rejects(tai(may(), 'ctg'), e => e.code === 'THIEU_KHOI');
  await assert.rejects(tai(may(), 'analysis'), e => e.code === 'THIEU_KHOI');
  assert.deepStrictEqual(await tai(may({ phanTich: { a: 1, b: [2] } }), 'analysis'), { a: 1, b: [2] });
  dat('khối trống / không có: báo THIEU_KHOI; khối phân tích ghép theo khóa');
  assert(/chưa hoàn tất/.test((await tai(may({ dongBo: { trang_thai: 'dang_chay' } }), 'db')).built));
  assert(!/chưa hoàn tất/.test((await tai(may({ dongBo: { trang_thai: 'xong' } }), 'db')).built));
  dat('lần đồng bộ gần nhất dở dang: ghi chú ngay ở ngày dữ liệu');

  // ---- Bản nén dựng sẵn ----
  const m = mayChu({ db: fullDB(makeDB()), doithu: fullDB(makeDoiThu()) }, { phanTich: { a: 1 } });
  const C = () => { const g = []; return { g, rpc: async (t, ts) => { g.push(t); if (C.khiGoi) C.khiGoi(t); return m.rpc(t, ts); }, loadAnalysis: async () => { g.push('phan_tich'); return m.phanTich(); },
    docTep: async t => { g.push('doc ' + t); return m.kho.get(t) || null; }, ghiTep: async (t, b) => { if (C.hong) throw loi('HTTP 500', 500); m.kho.set(t, b); }, lietKe: async muc => [...m.kho.keys()].map(t => t.slice(muc.length + 1)), xoaTep: async ds => ds.forEach(t => m.kho.delete(t)) }; };
  const mo = async kinds => { const c = C(), p = phien(c), kq = {}; for (const k of kinds) kq[k] = await p.lay(k); await p.daCat; return { kq, bangDoc: c.g.filter(t => /dong|nhom|meta|phan_tich/.test(t)).length }; };
  const TAT = ['db', 'doithu', 'analysis'], ten = () => [...m.kho.keys()].sort();
  const l1 = await mo(TAT);
  assert(l1.bangDoc > 3); assert.deepStrictEqual(ten(), ['v1/analysis.1-moi.json.gz', 'v1/db.1-moi.json.gz', 'v1/doithu.1-moi.json.gz']);
  const l2 = await mo(TAT);
  assert.strictEqual(l2.bangDoc, 0); assert.deepStrictEqual(l2.kq, l1.kq);
  dat('mở lần đầu cất bản nén; lần sau không đọc bảng nào, nội dung giống hệt');
  m.so = 2; m.bang.db.rows[0].ten_cong_viec = 'TÊN MỚI';
  const l3 = await mo(['db']);
  assert.strictEqual(JSON.parse(l3.kq.db).cols.name[0], 'TÊN MỚI'); assert(ten().includes('v1/db.2-moi.json.gz') && !ten().includes('v1/db.1-moi.json.gz'));
  dat('dữ liệu đổi: đọc lại từ bảng, thay bản nén cũ');
  m.so = 3; C.khiGoi = t => { if (t === 'dg_tai_dong') m.so = 4; };
  await mo(['db']); C.khiGoi = null;
  assert(!ten().some(t => /db\.[34]/.test(t)));
  dat('dữ liệu đổi giữa lúc đang đọc: không cất bản nén');
  m.dongBo = { trang_thai: 'dang_chay' }; assert((await mo(['db'])).bangDoc > 0); assert(!ten().some(t => /dang_chay/.test(t)));
  m.dongBo = { trang_thai: 'xong' }; await mo(['db']); assert(ten().includes('v1/db.4-xong.json.gz'));
  dat('máy admin đang đẩy dữ liệu: không đọc / không cất bản nén; đẩy xong thì cất');
  m.kho.set('v1/db.4-xong.json.gz', new Blob(['hỏng'])); C.hong = true; const canh = console.warn; console.warn = () => {};
  assert.strictEqual(JSON.parse((await mo(['db'])).kq.db).count, goc.count); console.warn = canh; C.hong = false;
  dat('bản nén hỏng / kho tệp lỗi: tự đọc từ bảng, app vẫn mở được');
  console.log(`Đạt ${n} nhóm.`);
})().catch(e => { console.error(e); process.exit(1); });
