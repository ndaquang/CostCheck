'use strict';
/* Kiểm thử migration sql/001_cp_schema.sql trên một PostgreSQL thường (KHÔNG phải Supabase thật), dữ liệu giả lập:
   tạo CSDL tạm → giả lập Supabase (tests/supabase_stub.sql) → migration của Điền giá BOQ + Cost Plan (chạy 2 lần: chạy lại được)
   → lưu BOQ mẫu đã phân loại bằng cp_save_estimate với quyền admin → so cp_v_estimate / cp_v_element với nrm1.summarize,
   bản tốt nhất của dự án, cp_v_benchmark, học phân loại, RLS (không phải admin: không đọc, không lưu được), xóa phiên bản.
   Dùng: CP_PG="-h <host|thư mục socket> -p <cổng> -U <user>" node modules/cost_plan/tests/test_sql.js
   (cần psql; user có quyền CREATE DATABASE). Không có CP_PG thì bỏ qua. */
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const N = require('../assets/nrm1.js');
const X = require('../../de_xuat_gia/assets/pricing.js');
const { boqMau } = require('./boq_nrm2_mau.js');

if (!process.env.CP_PG) { console.log('Bỏ qua: chưa đặt CP_PG (tham số kết nối psql).'); process.exit(0); }
const ARGS = process.env.CP_PG.trim().split(/\s+/);
const DB = 'cp_test_' + process.pid;
const ROOT = path.resolve(__dirname, '../..');
const psql = (sql, db = DB) => {
  const f = path.join(os.tmpdir(), `cp_${process.pid}.sql`);
  fs.writeFileSync(f, sql);
  try { return execFileSync('psql', [...ARGS, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', '-A', '-t', '-f', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  finally { fs.unlinkSync(f); }
};
const ADMIN = `set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000aa","app_metadata":{"role":"admin"}}';\n`;
const USER = `set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000bb","app_metadata":{"role":"user"}}';\n`;
const save = p => psql(ADMIN + `select cp_save_estimate($cp$${JSON.stringify(p)}$cp$::jsonb);`);
const json = sql => JSON.parse(psql(ADMIN + `select coalesce(json_agg(t), '[]') from (${sql}) t;`));
let fails = 0;
const check = (ok, text) => { console.log(`  ${ok ? '✓' : '✗'} ${text}`); if (!ok) fails++; };
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

try {
  psql(`create database ${DB};`, 'postgres');
  console.log('Migration');
  const files = ['modules/cost_plan/tests/supabase_stub.sql', 'modules/de_xuat_gia/sql/001_dxg_price_lookup.sql', 'modules/de_xuat_gia/sql/002_dxg_price_lookup_delete.sql',
    'modules/de_xuat_gia/sql/003_dxg_projects_loai_hinh_tinh.sql', 'modules/cost_plan/sql/001_cp_schema.sql', 'modules/cost_plan/sql/001_cp_schema.sql'];
  for (const f of files) psql('set client_min_messages = warning;\n' + fs.readFileSync(path.join(ROOT, '..', f), 'utf8'));
  psql(`insert into auth.users values ('00000000-0000-0000-0000-0000000000aa'), ('00000000-0000-0000-0000-0000000000bb');`);
  check(+psql('select count(*) from cp_nrm1_element') === N.ELEMENTS.length && +psql('select count(*) from cp_nrm2_section') === 41, 'chạy 2 lần không lỗi; danh mục 62 element, 41 mục NRM2');

  console.log('Lưu BOQ mẫu đã phân loại (cp_save_estimate)');
  const b = boqMau();
  const sheets = b.sheets.map(s => { const det = X.detectColumns(s.rows); return { name: s.name, grid: s.rows, det, lines: X.extractLines(s.rows, det, s.name), include: s.name !== 'Tong hop' }; });
  const lines = N.classifyBoq(sheets, { kw: X.nrm2ByKeyword });
  N.setNrm1(lines[1], '9.1');   // QS xác nhận một dòng → gửi kèm để học
  const est = { project: { code: 'MAU-01', name: 'Dự án mẫu', building_type_code: 'OFF', province: 'Hà Nội' },
    estimate: { stage: 'Tender', data_class: 'BG', cost_base_date: '11/2026', gfa: 20000, basement_area: 2500, rates_include: ['ohp'], source_file: 'BOQ_mau.xlsx' }, lines };
  const id1 = save(N.toPayload(est));
  const S = N.summarize(est);
  const v = json(`select * from cp_v_estimate where id = '${id1}'`)[0];
  check(!!v && v.version === 1 && v.base_year === 2026 && v.boq_lines === lines.filter(l => !l.excluded).length && JSON.stringify(v.rates_include) === '["ohp"]',
    `phiên bản 1, năm giá 2026, ${v && v.boq_lines} dòng có giá (trừ dòng thuế), phạm vi giá đã gồm OH&P`);
  check(near(+v.building_works, S.AB) && near(+v.g9, S.C) && near(+v.total_forecast, S.M) && +v.unclassified === 0,
    `view = nrm1.summarize: A+B ${(+v.building_works).toLocaleString('vi-VN')}, C ${(+v.g9).toLocaleString('vi-VN')}, M ${(+v.total_forecast).toLocaleString('vi-VN')}`);
  const els = json(`select element_code, amount from cp_v_element where estimate_id = '${id1}' order by element_code`);
  check(els.length === S.elements.length && els.every(e => near(+e.amount, S.byCode.get(e.element_code).amount)), `cp_v_element: ${els.length} element, thành tiền từng element khớp`);
  check(+psql(ADMIN + `select count(*) from cp_boq_line where estimate_id = '${id1}' and excluded`) === 1, 'dòng thuế được lưu với excluded = true');
  check(psql(ADMIN + `select nrm1_code || ':' || hits from cp_class_learn`) === '9.1:1', 'dòng QS chọn được ghi vào cp_class_learn');

  console.log('Sửa phân loại một dòng sau khi lưu: cost plan đổi theo');
  psql(ADMIN + `update cp_boq_line set nrm1_code = '2.7', nrm1_how = 'qs', confidence = 'cao' where estimate_id = '${id1}' and description = 'Xây tường bao ngoài nhà gạch không nung dày 200';`);
  const a25 = +psql(ADMIN + `select amount from cp_v_element where estimate_id = '${id1}' and element_code = '2.5'`);
  check(near(a25, S.byCode.get('2.5').amount - 2600 * 420000), 'element 2.5 giảm đúng thành tiền dòng vừa chuyển sang 2.7');

  console.log('Phiên bản, bản tốt nhất, benchmark');
  const id2 = save(N.toPayload({ ...est, estimate: { ...est.estimate, data_class: 'HD', cost_base_date: '2026-05' } }));
  const id3 = save(N.toPayload({ project: { code: 'MAU-02', name: 'Dự án mẫu 2', building_type_code: 'OFF' }, estimate: { data_class: 'DT', cost_base_date: '2025', gfa: 10000 },
    lines: lines.map(l => ({ ...l, amount: N.amountOf(l) === null ? null : N.amountOf(l) * 0.4 })) }));
  const vs = json(`select id, version, rank_in_project from cp_v_estimate order by project_code, version`);
  check(vs.length === 3 && vs[1].id === id2 && vs[1].version === 2 && vs[1].rank_in_project === 1 && vs[0].rank_in_project === 2, 'cùng dự án: phiên bản 2 (HĐ) là bản tốt nhất, bản báo giá xếp sau');
  const bm = json(`select * from cp_v_benchmark where element_code = '1.1'`)[0];
  const r1 = S.byCode.get('1.1').amount / 20000, r2 = S.byCode.get('1.1').amount * 0.4 / 10000;
  check(bm && bm.n_projects === 2 && near(+bm.median_per_m2, (r1 + r2) / 2) && near(+bm.min_per_m2, Math.min(r1, r2)) && bm.year_from === 2025 && bm.year_to === 2026,
    `cp_v_benchmark 1.1: 2 dự án, trung vị ${bm && Math.round(bm.median_per_m2).toLocaleString('vi-VN')} đ/m², năm 2025–2026`);

  console.log('Quyền');
  check(+psql(USER + 'select count(*) from cp_v_estimate') === 0 && +psql(USER + 'select count(*) from cp_boq_line') === 0, 'tài khoản không phải admin: không đọc được');
  let loi = ''; try { psql(USER + `select cp_save_estimate('{"project":{"code":"X","name":"X","building_type_code":"OFF"},"estimate":{"cost_base_date":"2026-01-01"}}');`); } catch (e) { loi = String(e.stderr || e.message); }
  check(/Chỉ tài khoản admin/.test(loi), 'tài khoản không phải admin: không lưu được');
  loi = ''; try { save({ project: { code: 'Y', name: 'Y', building_type_code: 'OFF' }, estimate: { cost_base_date: '2026-01-01', gfa: 1 }, lines: [{ line_no: 1, description: 'x', nrm1_code: '9.9' }] }); } catch (e) { loi = String(e.stderr || e.message); }
  check(/foreign key/.test(loi) && +psql(ADMIN + `select count(*) from cp_project where code = 'Y'`) === 0, 'mã element không có trong danh mục: không lưu gì (nguyên khối)');

  console.log('Xóa phiên bản');
  psql(ADMIN + `delete from cp_estimate where id = '${id1}';`);
  check(+psql(ADMIN + `select count(*) from cp_boq_line where estimate_id = '${id1}'`) === 0 && json('select id from cp_v_estimate').length === 2, 'xóa phiên bản xóa luôn dòng BOQ của nó; dự án vẫn còn bản khác');
} catch (e) {
  console.error(String(e.stderr || ''), e.message); fails++;
} finally {
  try { psql(`drop database if exists ${DB};`, 'postgres'); } catch (e) { /* bỏ qua */ }
}
console.log(fails ? `${fails} kiểm tra KHÔNG đạt.` : 'Đạt.');
process.exit(fails ? 1 : 0);
