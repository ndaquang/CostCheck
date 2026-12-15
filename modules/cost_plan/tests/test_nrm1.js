'use strict';
/* Kiểm thử lõi Cost Plan NRM1 (assets/nrm1.js) bằng Node, dữ liệu giả lập. Dùng: node modules/cost_plan/tests/test_nrm1.js
   • danh mục NRM1 / NRM2 trong JS khớp dữ liệu danh mục của sql/001_cp_schema.sql;
   • BOQ dạng NRM2 (tests/boq_nrm2_mau.js) đi qua đúng detectColumns / extractLines của module Điền giá BOQ rồi classifyBoq:
     từng dòng vào đúng element NRM1, cách xếp và độ tin cậy, dòng thuế bị loại, sheet tổng hợp không cộng trùng;
   • cột NRM2, mã hạng mục, tên file, dữ liệu học, QS chọn tay; tổng hợp A → M, suất /m², chỉ số; benchmark; quy đổi năm;
     nhập project.json của skill cost-plan-nrm1; payload lưu Supabase. */
const fs = require('fs'), path = require('path');
const N = require('../assets/nrm1.js');
const X = require('../../de_xuat_gia/assets/pricing.js');
const { boqMau } = require('./boq_nrm2_mau.js');

let fails = 0;
const check = (ok, text) => { console.log(`  ${ok ? '✓' : '✗'} ${text}`); if (!ok) fails++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
const opts = { kw: X.nrm2ByKeyword };
const sheetsOf = (b, skip = ['Tong hop']) => b.sheets.map(s => {
  const det = X.detectColumns(s.rows);
  return { name: s.name, grid: s.rows, det, lines: det ? X.extractLines(s.rows, det, s.name) : [], include: !skip.includes(s.name), expect: s.expect };
});

console.log('Danh mục khớp sql/001_cp_schema.sql');
{
  const sql = fs.readFileSync(path.join(__dirname, '../sql/001_cp_schema.sql'), 'utf8');
  const block = name => sql.slice(sql.indexOf(`insert into public.${name}`), sql.indexOf('on conflict', sql.indexOf(`insert into public.${name}`)));
  const rows = name => [...block(name).matchAll(/\(\s*'([^']+)',\s*(.+?)\)(?:,|\s*$)/gm)].map(m => [m[1], m[2]]);
  const el = rows('cp_nrm1_element').map(([code, rest]) => { const v = rest.match(/'((?:[^']|'')*)'/g).map(x => x.slice(1, -1).replace(/''/g, "'")); return { code, group: +rest.split(',')[0], en: v[0], vi: v[1], category: v[2], scope: v[3] }; });
  check(el.length === N.ELEMENTS.length && el.every((e, i) => { const j = N.ELEMENTS[i]; return j.code === e.code && j.group === e.group && j.en === e.en && j.vi === e.vi && j.category === e.category && j.scope === e.scope; }),
    `cp_nrm1_element: ${el.length} element trùng mã, nhóm, tên, category, area_scope với JS`);
  const n2 = rows('cp_nrm2_section').map(([code, rest]) => { const v = rest.match(/'((?:[^']|'')*)'/g).map(x => x.slice(1, -1).replace(/''/g, "'")); return { code, en: v[0], vi: v[1], def: v[2] }; });
  check(n2.length === 41 && n2.every((s, i) => { const j = N.NRM2[i]; return j.code === s.code && j.en === s.en && j.vi === s.vi && j.def === s.def; }), 'cp_nrm2_section: 41 work section trùng mã, tên, element mặc định');
  check(N.NRM2.every(s => N.EL.has(s.def) && N.SEC[s.code] && N.SEC[s.code].def === s.def), 'element mặc định của mỗi mục NRM2 có trong danh mục NRM1 và khớp bảng quy tắc');
  const grp = [...block('cp_nrm1_group').matchAll(/\((\d+), '((?:[^']|'')*)', '((?:[^']|'')*)', '([A-Z])'\)/g)];
  check(grp.length === 15 && N.GROUPS.every((g, i) => +grp[i][1] === g.no && grp[i][2].replace(/''/g, "'") === g.en && grp[i][3] === g.vi && grp[i][4] === g.sum),
    'cp_nrm1_group: 15 nhóm trùng tên, ký hiệu dòng tổng hợp A/B/C/E/G/H/J/L');
}

console.log('Nhận mã NRM2 từ tiêu đề, ô, tên file');
{
  const t = s => (N.nrm2FromText(s) || {}).code || null;
  check(t('WORK SECTION 05: EXCAVATING AND FILLING') === '05' && t('11 IN-SITU CONCRETE WORKS') === '11' && t('NRM2-23 Nhôm kính') === '23' && t('Section 38 - Mechanical') === '38',
    'tiêu đề có mã: "WORK SECTION 05", "11 IN-SITU…", "NRM2-23", "Section 38"');
  check(t('CÔNG TÁC CHỐNG THẤM') === '19' && t('BÊ TÔNG NHỰA') === '35' && t('Bê tông cốt thép') === '11', 'tiêu đề chỉ có tên mục: chống thấm → 19, bê tông nhựa → 35 (bí danh dài thắng), BTCT → 11');
  check(N.nrm2FromText('11 IN-SITU CONCRETE WORKS').strength === 3 && N.nrm2FromText('CÔNG TÁC CHỐNG THẤM').strength === 2, 'độ chắc: có mã 3, chỉ theo tên 2');
  check(t('HOÀN THIỆN') === null && t('MÓNG M1') === null && t('XÂY DỰNG') === null, 'tiêu đề chung chung / vị trí không bị gán mục NRM2');
  check(N.nrm2FromCell(11) === '11' && N.nrm2FromCell('11.2.3') === '11' && N.nrm2FromCell('WS 38') === '38' && N.nrm2FromCell('42') === null && N.nrm2FromCell('') === null, 'ô cột NRM2: số, "11.2.3", "WS 38"; 42 không hợp lệ');
  check((N.nrm2FromText('2026_DA01_NRM2-24_CuaGo_NTP', true) || {}).code === '24' && N.nrm2FromText('2026_DA01_CuaGo', true) === null, 'tên file theo quy ước 2026_MãDA_NRM2-xx_…');
}

console.log('Phân loại BOQ mẫu dạng NRM2');
const b = boqMau(), sheets = sheetsOf(b);
const recs = N.classifyBoq(sheets, opts);
{
  const exp = sheets.filter(s => s.include).flatMap(s => s.expect);
  const sai = recs.map((r, i) => [r, exp[i]]).filter(([r, e]) => (r.nrm1_code || null) !== e);
  check(recs.length === exp.length && !sai.length, `${recs.length} dòng hạng mục vào đúng element NRM1` + (sai.length ? ': sai ' + sai.map(([r, e]) => `"${r.description}" → ${r.nrm1_code} (đúng ${e})`).join('; ') : ''));
  const by = d => recs.find(r => r.description === d);
  const kinds = r => `${r.nrm2_code}/${r.nrm2_how} → ${r.nrm1_code}/${r.nrm1_how}/${r.confidence}`;
  check(kinds(by('Bê tông lót M100 đá 4x6')) === '11/tieu_de → 1.1/mo_ta/cao', 'mục từ tiêu đề "11 IN-SITU…", vị trí từ mô tả: độ tin cậy cao — ' + kinds(by('Bê tông lót M100 đá 4x6')));
  const cot = recs.filter(r => r.description === 'Bê tông B30 đá 1x2');
  check(cot.length === 2 && cot[0].nrm1_code === '1.1' && cot[1].nrm1_code === '2.1' && cot[1].nrm1_how === 'tieu_de' && cot[1].confidence === 'tb',
    'cùng mô tả "Bê tông B30" xếp theo tiêu đề vị trí: Móng → 1.1, "Cột, vách tầng 1 - mái" → 2.1 (cụm nêu đầu tiên), độ tin cậy TB');
  check(by('Trần thạch cao khung chìm').nrm2_how === 'tieu_de' && by('Trát tường trong nhà dày 15mm').nrm2_code === '28', 'sheet tiêu đề "WORK SECTION 28: …" không mã: mục NRM2 lấy từ tiêu đề, không nhầm dòng đầu là cột NRM2');
  check(['Đường bê tông nội bộ dày 250', 'Hố ga thoát nước mưa 1x1m'].every(d => by(d).nrm1_how === 'vung'), 'khu vực "HẠ TẦNG KỸ THUẬT": xếp vào nhóm 8 theo khu vực');
  const bv = recs.filter(r => r.heading && /NHÀ BẢO VỆ/.test(r.heading) && !/Chi phí|Thuế/.test(r.description));
  check(bv.length === 2 && bv.every(r => r.nrm1_code === '8.8' && r.nrm2_how === 'tu_khoa'), 'công trình phụ "NHÀ BẢO VỆ": mọi công tác vào 8.8, mục NRM2 theo từ khóa');
  const vat = by('Thuế VAT 10%');
  check(vat.excluded && !vat.nrm1_code && vat.nrm1_how === 'thue', 'dòng thuế VAT: giữ lại nhưng loại khỏi cost plan');
  check(by('Chi phí chung 3%').nrm1_code === '9.2' && by('Chi phí chung 3%').nrm2_code === '01', 'chi phí chung → 9.2 (NRM2 01)');
  check(recs.filter(r => r.sheet === 'MEP').every(r => r.nrm2_how === 'cot'), 'sheet MEP: mục NRM2 lấy từ cột "NRM2"');
  check(!recs.some(r => r.sheet === 'Tong hop'), 'sheet tổng hợp bị bỏ: không cộng trùng');
  check(recs.every((r, i) => r.line_no === i + 1 && r.row_no > 0 && r.sheet), 'mỗi dòng có số thứ tự, sheet, số dòng Excel để truy về file');
}

console.log('Tổng hợp elemental A → M');
const est = { estimate: { gfa: 20000, basement_area: 2500, facade_area: 6000, roof_area: 1500, external_works_area: 8000, units: 1, unit_name: 'công trình' }, lines: recs };
const S = N.summarize(est);
{
  const total = recs.filter(r => !r.excluded).reduce((s, r) => s + N.amountOf(r), 0);
  check(near(S.M, total) && near(S.AB + S.C, total) && S.unclassified === 0, `M = tổng thành tiền các dòng (trừ thuế) = ${total.toLocaleString('vi-VN')}; không còn dòng chưa phân loại`);
  check(S.excluded === 1500000000 * 10 && S.noPrice === 0, 'thành tiền dòng thuế tách riêng (không vào M)');
  const g9 = 350000000 + 120000000 + 3 * 52000000;
  check(near(S.C, g9) && S.groups[9] === S.C && S.E === 0 && near(S.F, S.D) && near(S.D, S.AB + S.C), `C (G9) = ${g9.toLocaleString('vi-VN')}; D = A + B + C; F = D + E`);
  const e11 = S.elements.find(e => e.code === '1.1');
  check(near(e11.perM2, e11.amount / 20000) && near(S.elements.filter(e => e.group <= 8).reduce((s, e) => s + e.shareAB, 0), 1), 'suất /m² GFA theo element; tỷ trọng % G0–8 cộng đủ 100%');
  const m = k => S.metrics.find(x => x.key === k);
  check(near(m('basement_per_basement_area').value, e11.amount / 2500) && near(m('facade_per_facade_area').value, (S.byCode.get('2.5').amount + S.byCode.get('2.6').amount) / 6000),
    'chỉ số đúng mẫu số: phần ngầm / m² sàn hầm, mặt dựng (2.5 + 2.6) / m² mặt dựng');
  check(S.conf.cao + S.conf.tb + S.conf.thap === S.AB + S.C && S.classifiedShare === 1, 'thành tiền theo độ tin cậy phân loại cộng đủ');
}

console.log('Cột NRM2, mã hạng mục, tên file, dữ liệu học, QS chọn');
{
  const g = [['Mã', 'Mô tả', 'ĐVT', 'KL', 'Đơn giá', 'Thành tiền'], ['23.1.1', 'Vách kính khung nhôm', 'm2', 10, 100, 1000], ['24.0.3', 'Cửa thép', 'bộ', 2, 50, 100], ['', 'Bả matit tường', 'm2', 5, 10, 50]];
  const det = X.detectColumns(g), sh = [{ name: 'S', grid: g, det, lines: X.extractLines(g, det, 'S') }];
  const a = N.classifyBoq(sh, opts), c = N.classifyBoq(sh, { ...opts, codeIsNrm2: true, fileName: '2026_DA_NRM2-29_Son_NTP.xlsx' });
  check(a[0].nrm2_how === 'tu_khoa' && c[0].nrm2_code === '23' && c[0].nrm2_how === 'ma' && c[1].nrm2_code === '24', 'tùy chọn "mã hạng mục bắt đầu bằng mã NRM2": 23.1.1 → 23, 24.0.3 → 24');
  check(c[2].nrm2_code === '29' && c[2].nrm2_how === 'file', 'dòng không có mã: mục NRM2 theo tên file "…_NRM2-29_…"');
  const learn = new Map([[N.descKey('Bả matit tường'), { nrm2_code: '29', nrm1_code: '2.5' }]]);
  const d = N.classifyBoq(sh, { ...opts, learn });
  check(d[2].nrm1_code === '2.5' && d[2].nrm1_how === 'hoc' && d[2].confidence === 'cao', 'dữ liệu học (QS đã xác nhận) thắng quy tắc');
  const r = N.setNrm1({ ...a[0] }, '2.7');
  check(r.nrm1_code === '2.7' && r.nrm1_how === 'qs' && r.confidence === 'cao', 'QS chọn element: ghi cách xếp "QS chọn", độ tin cậy cao');
  const p = N.toPayload({ project: { code: ' DA01 ', name: 'Dự án 1', building_type_code: 'OFF' }, estimate: { cost_base_date: 'Q4/2026', gfa: 1000 }, lines: [r, a[1]] });
  check(p.project.code === 'DA01' && p.estimate.cost_base_date === '2026-10-01' && p.lines.length === 2 && p.learn.length === 1 && p.learn[0].nrm1_code === '2.7' && p.learn[0].desc_key === N.descKey(r.description),
    'payload lưu: mã dự án gọn, ngày cơ sở giá Q4/2026 → 2026-10-01, dòng QS chọn gửi kèm để học');
}

console.log('Dòng lẻ: thuế, chi phí, MEP, từ khóa chung');
{
  const L = (desc, heads = [], o = {}) => N.classifyLine({ desc }, { heads: heads.map(t => ({ text: t, nrm2: N.nrm2FromText(t), zone: null })) }, { ...opts, ...o });
  check(L('Ống PPR D25 cấp nước').nrm1_code === '5.4', '"Ống PPR D25" là cấp nước, không phải cốt thép D25');
  check(L('Thiết bị PCCC: bình chữa cháy').nrm1_code === '5.11' && L('Cửa gió khuếch tán').nrm1_code === '5.7', 'từ khóa MEP chắc chắn thắng mục suy từ từ khóa chung (thiết bị → PCCC, cửa → cửa gió)');
  check(L('Cửa nhôm sơn tĩnh điện').nrm2_code === '24', '"sơn tĩnh điện" không kéo cửa sang hệ điện');
  check(L('Lợi nhuận').nrm1_code === '10.2' && L('Dự phòng phí 5%').nrm1_code === '13.2' && L('Dự phòng trượt giá').nrm1_code === '14.2', 'lợi nhuận 10.2, dự phòng 13.2, dự phòng trượt giá 14.2');
  check(L('Chi phí thiết kế bản vẽ thi công').nrm1_code === '11.3' && L('Chi phí thiết kế bản vẽ thi công', [], { perspective: 'employer' }).nrm1_code === '11.1', 'phí thiết kế: nhà thầu D&B 11.3, CĐT 11.1');
  check(L('Vật tư phụ', [], {}).excluded === false, '"Vật tư" không bị nhận là VAT');
  check(L('Hạng mục xyz').nrm1_code === null, 'không đủ căn cứ: để trống cho QS');
}

console.log('Benchmark và quy đổi thời điểm');
{
  const idx = N.indexFromYearFactors(new Map([[2024, 1.1], [2025, 1.05]]), 2026);
  const f = N.timeFactor(2024, 2026, idx);
  check(near(f.f, 1.1) && f.ok === true && N.timeFactor(2022, 2026, idx).ok === 'gan' && N.timeFactor(2024, 2026, new Map()).ok === false, 'hệ số năm từ CSDL đơn giá: 2024 → 2026 × 1,1; thiếu năm dùng năm gần nhất; không có chỉ số giữ nguyên');
  const mk = (gfa, k, year) => ({ gfa, f: N.timeFactor(year, 2026, idx).f, sum: N.summarize({ estimate: { gfa }, lines: recs.map(r => ({ ...r, amount: N.amountOf(r) * k })) }) });
  const rows = N.benchmark([mk(20000, 1, 2026), mk(10000, 0.6, 2024), mk(25000, 1.4, 2025)]);
  const r11 = rows.find(r => r.code === '1.1'), vals = [S.byCode.get('1.1').amount / 20000, S.byCode.get('1.1').amount * 0.6 * 1.1 / 10000, S.byCode.get('1.1').amount * 1.4 * 1.05 / 25000].sort((a, b) => a - b);
  check(r11.stats.n === 3 && near(r11.stats.min, vals[0]) && near(r11.stats.med, vals[1]) && near(r11.stats.max, vals[2]) && near(r11.stats.p25, vals[0] + (vals[1] - vals[0]) / 2),
    'element 1.1: n = 3, min / P25 / trung vị / max trên suất đã quy đổi (nội suy như percentile_cont)');
  check(rows[0].code === 'AB' && rows.some(r => r.code === 'G5') && !rows.some(r => r.code === '0.1'), 'dòng tổng hợp, nhóm, element; element không có giá ở dự án nào thì không hiện');
}

console.log('Nhập CSDL của skill cost-plan-nrm1 (project.json)');
{
  const j = {
    schema_version: '1.1',
    project: { project_code: 'VP-01', project_name: 'Văn phòng mẫu', building_type_code: 'OFF', work_type: 'new', location: 'Hà Nội', region: 'Miền Bắc',
      perspective: 'employer', design_stage: 'Concept', aace_class: 4, cost_base_date: 'Q4/2026', currency: 'VND', gfa: 25000, basement_area: 6000 },
    packages: [{ package_code: 'P01', package_name: 'Cọc - hầm', elements: ['1.1'], oncosts_in_rates: [] }],
    items: [
      { record_id: 'VP-01-E001', element_code: '1.1', resource: 'Total', amount: 9e10, data_type: 'Benchmark', confidence: 'Medium', data_class: 'HD', source_ref: 'S01' },
      { record_id: 'VP-01-E001-M', element_code: '1.1', resource: 'Material', amount: 5e10 },
      { record_id: 'VP-01-E002', element_code: '2.5', resource: 'Total', amount: 6e10, data_type: 'Assumption' },
      { record_id: 'VP-01-9.2-prelims', element_code: '9.2', resource: 'Total', amount: 1e10, category: 'oncost' },
      { record_id: 'VP-01-13.1', element_code: '13.1', resource: 'Total', amount: 8e9 },
    ],
    sources: [{ source_id: 'S01', data_class: 'HD', title: 'HĐ gói cọc dự án X', confidentiality: 'Nội bộ' }],
  };
  const e = N.fromSkill(j), s = N.summarize(e);
  check(e.project.code === 'VP-01' && e.project.building_type_code === 'OFF' && e.estimate.cost_base_date === '2026-10-01' && e.estimate.stage === 'Concept' && e.estimate.source_kind === 'skill_json',
    'dự án, loại hình, ngày cơ sở giá Q4/2026, giai đoạn, nguồn = skill');
  check(e.items.length === 4 && near(s.AB, 1.5e11) && near(s.C, 1e10) && near(s.J, 8e9) && near(s.M, 1.68e11), 'chỉ lấy dòng resource = Total (không cộng trùng phần vật liệu); A+B, C, J, M đúng');
  check(e.packages.length === 1 && e.sources.length === 1 && N.validate(e).length === 0, 'gói thầu, sổ nguồn; đủ điều kiện lưu');
  let loi = ''; try { N.fromSkill({ foo: 1 }); } catch (x) { loi = x.message; }
  check(/project\.json/.test(loi), 'file khác định dạng: báo lỗi rõ');
}

console.log('Kiểm tra trước khi lưu, ngày cơ sở giá');
{
  const v = N.validate({ project: { code: '', name: 'X', building_type_code: 'ZZZ' }, estimate: { cost_base_date: '', gfa: 0 }, lines: [] });
  check(v.length === 5, 'thiếu mã, loại hình, ngày cơ sở giá, GFA, dòng chi phí: ' + v.length + ' lỗi');
  check(N.parseBaseDate('10/2026') === '2026-10-01' && N.parseBaseDate('2026-03') === '2026-03-01' && N.parseBaseDate('15/03/2025') === '2025-03-01' && N.parseBaseDate('2024') === '2024-01-01' && N.parseBaseDate('abc') === null,
    'ngày cơ sở giá: 10/2026, 2026-03, 15/03/2025, 2024');
}

console.log(fails ? `${fails} kiểm tra KHÔNG đạt.` : 'Đạt.');
process.exit(fails ? 1 : 0);
