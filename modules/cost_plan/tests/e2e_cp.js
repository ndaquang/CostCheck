'use strict';
/* Kiểm thử mục "Cost Plan NRM1" trên bản đã dựng docs/ (Chromium, CSP + cổng đăng nhập thật, Supabase GIẢ LẬP bằng page.route),
   dữ liệu giả lập:
   • nạp BOQ Excel dạng NRM2 (tests/boq_nrm2_mau.js) → mọi dòng vào đúng element NRM1, sheet tổng hợp không dùng;
   • QS sửa một dòng, gán hàng loạt; điền thông tin dự án; lưu (cp_save_estimate) — payload đủ dòng, ngày cơ sở giá, dữ liệu học;
   • tra cứu: dự án vừa lưu + dự án có sẵn, suất /m² quy đổi năm theo cp_price_index, benchmark và so sánh;
   • ngăn chi tiết: xem dòng BOQ, sửa phân loại, lưu (PATCH + học); xuất Excel / JSON, mở lại file JSON.
   Dùng: node modules/cost_plan/tests/e2e_cp.js <thư mục tạm> (cần Python + openpyxl để tạo file BOQ). */
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { execFileSync } = require('child_process');
let pw; try { pw = require('playwright'); } catch { pw = require(path.join(execFileSync('npm', ['root', '-g']).toString().trim(), 'playwright')); }
const { goiMau } = require('../../ctg/tests/mau.js');
const { makeDB, fullDB } = require('../../de_xuat_gia/tests/fixture_db.js');
const { boqMau } = require('./boq_nrm2_mau.js');
const N = require('../assets/nrm1.js');

const DOCS = path.resolve(__dirname, '../../../docs');
const WORK = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'cp-e2e-')));
fs.mkdirSync(WORK, { recursive: true });
const SB = 'https://jzwmzpwcpjvhpylkhapg.supabase.co';
let fails = 0; const check = (ok, text) => { console.log(`  ${ok ? '✓' : '✗'} ${text}`); if (!ok) fails++; };
const near = (a, b) => Math.abs(a - b) <= 1.01;   // ô hiển thị làm tròn đồng
const vnd = t => +String(t).replace(/[^\d-]/g, '');
// CP_SHOT=<thư mục>: chụp màn hình các bước để xem giao diện
const shot = async (page, name) => { if (process.env.CP_SHOT) { fs.mkdirSync(process.env.CP_SHOT, { recursive: true }); await page.screenshot({ path: path.join(process.env.CP_SHOT, name + '.png'), fullPage: false }); } };

function serve(dir) {
  const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  }).listen(0);
}
// File BOQ .xlsx từ lưới ô mẫu (openpyxl)
function taoBoq(file) {
  const b = boqMau(), j = path.join(WORK, 'boq.json');
  fs.writeFileSync(j, JSON.stringify(b.sheets.map(s => ({ name: s.name, rows: s.rows }))));
  execFileSync('python3', ['-I', '-c', `import json,sys\nfrom openpyxl import Workbook\nwb=Workbook();wb.remove(wb.active)\nfor s in json.load(open(sys.argv[1],encoding='utf-8')):\n  ws=wb.create_sheet(s['name'])\n  for r in s['rows']: ws.append(r)\nwb.save(sys.argv[2])`, j, file]);
  return b.sheets.filter(s => s.name !== 'Tong hop').flatMap(s => s.expect);
}

(async () => {
  const goi = path.join(WORK, 'admin_cp.dgbw');
  fs.writeFileSync(goi, JSON.stringify(await goiMau({ db: [fullDB(makeDB()), 'admin'] })));
  const boqFile = path.join(WORK, '2026_E2E01_NRM2_BOQ_mau.xlsx'), expect = taoBoq(boqFile);

  // ---- Supabase giả lập: view tính bằng nrm1.summarize như cp_v_estimate / cp_v_element ----
  const store = { ests: [], els: [], lines: new Map(), learn: [], saved: [], patches: [], learnPosts: [] };
  const addEst = (id, payload, created_at) => {
    const s = N.summarize(payload), v = store.ests.filter(e => e.project_code === payload.project.code).length + 1, e = payload.estimate;
    store.ests.push({ id, project_id: 'p-' + payload.project.code, version: v, ...e, base_year: +N.parseBaseDate(e.cost_base_date).slice(0, 4), cost_base_date: N.parseBaseDate(e.cost_base_date),
      project_code: payload.project.code, project_name: payload.project.name, building_type_code: payload.project.building_type_code, work_type: payload.project.work_type || 'new',
      province: payload.project.province || null, region: null, location: null, g0: s.groups[0], g1_8: s.B, g9: s.C, g10: s.E, g11: s.G, g12: s.H, g13: s.J, g14: s.L,
      unclassified: s.unclassified, low_conf: s.conf.thap, boq_lines: (payload.lines || []).filter(l => !l.excluded && N.amountOf(l) !== null).length,
      building_works: s.AB, works_cost: s.F, total_forecast: s.M, rank_in_project: 1, created_at, rates_include: e.rates_include || [] });
    for (const x of s.elements) store.els.push({ estimate_id: id, element_code: x.code, amount: x.amount, line_count: x.n });
    store.lines.set(id, (payload.lines || []).map((l, i) => ({ id: 1000 * store.ests.length + i, estimate_id: id, ...l })));
  };
  // dự án có sẵn trong CSDL: cùng BOQ nhân 0,5, GFA 10.000 m², giá năm 2025
  const b0 = boqMau(), sh0 = b0.sheets.map(s => { const det = require('../../de_xuat_gia/assets/pricing.js').detectColumns(s.rows); return { name: s.name, grid: s.rows, det, lines: require('../../de_xuat_gia/assets/pricing.js').extractLines(s.rows, det, s.name), include: s.name !== 'Tong hop' }; });
  const lines0 = N.classifyBoq(sh0, { kw: require('../../de_xuat_gia/assets/pricing.js').nrm2ByKeyword }).map(l => ({ ...l, amount: N.amountOf(l) === null ? null : N.amountOf(l) * 0.5 }));
  const seed = { project: { code: 'CO-SAN', name: 'Văn phòng có sẵn', building_type_code: 'OFF', province: 'Hà Nội' }, estimate: { stage: 'Contract', data_class: 'HD', cost_base_date: '2025-06-01', gfa: 10000 }, lines: lines0 };
  addEst('11111111-0000-0000-0000-000000000001', seed, '2026-01-01T00:00:00Z');
  const INDEX = [{ year: 2025, value: 100 }, { year: 2026, value: 106 }];

  const token = ['x', Buffer.from(JSON.stringify({ app_metadata: { role: 'admin' } })).toString('base64url'), 'x'].join('.');
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const srv = serve(DOCS), base = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.stack || e.message));
  page.on('console', m => { if (['error', 'warning'].includes(m.type()) && /Content Security|Refused|Error/i.test(m.text())) errs.push(m.text()); });
  await page.route(SB + '/**', async route => {
    const req = route.request(), u = new URL(req.url()), q = u.searchParams, json = (body, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (u.pathname === '/auth/v1/token') return json({ access_token: token, refresh_token: 'r', expires_in: 3600, user: { email: 'admin@example.com' } });
    const t = u.pathname.replace('/rest/v1/', ''), off = +q.get('offset') || 0, page1 = rows => json(off ? [] : rows);
    const eq = k => (q.get(k) || '').replace(/^eq\./, '');
    if (t === 'cp_v_estimate') return page1(store.ests);
    if (t === 'cp_v_element') return page1(store.els);
    if (t === 'cp_price_index') return page1(INDEX);
    if (t === 'cp_class_learn' && req.method() === 'GET') return page1(store.learn);
    if (t === 'cp_class_learn' && req.method() === 'POST') { store.learnPosts.push(JSON.parse(req.postData())); return route.fulfill({ status: 201, headers: cors, body: '' }); }
    if (t === 'rpc/cp_save_estimate') {
      const p = JSON.parse(req.postData()).p, id = '22222222-0000-0000-0000-00000000000' + (store.saved.length + 1);
      store.saved.push(p); addEst(id, p, '2026-12-15T00:00:00Z');
      for (const x of p.learn) store.learn.push(x);
      return json(id);
    }
    if (t === 'cp_boq_line' && req.method() === 'GET') return page1(store.lines.get(eq('estimate_id')) || []);
    if (t === 'cp_boq_line' && req.method() === 'PATCH') {
      const id = +eq('id'), body = JSON.parse(req.postData()); store.patches.push({ id, ...body });
      for (const ls of store.lines.values()) for (const l of ls) if (l.id === id) Object.assign(l, body);
      return route.fulfill({ status: 204, headers: cors, body: '' });
    }
    return json([]);   // dxg_projects, dxg_price_lookup_latest (Kho giá trống), cp_item, cp_package, cp_source
  });
  await page.addInitScript(() => { try { localStorage.setItem('dxg_cloud_email', 'admin@example.com'); } catch (e) { } });

  console.log('Mở mục Cost Plan NRM1');
  await page.goto(base);
  await page.setInputFiles('#gate-file', goi);
  await page.fill('#gate-user', 'admin'); await page.fill('#gate-pass', 'matkhau');
  await page.click('#gate-go');
  await page.waitForSelector('#splash', { state: 'detached', timeout: 30000 });
  const navs = await page.$$eval('.topnav a', as => as.filter(a => !a.hidden).map(a => a.textContent.trim()));
  check(navs.join(' | ') === 'Tra cứu | Điểm rơi giá | Phân tích | Điền giá BOQ | Cost Plan NRM1 | Đối thủ', 'thanh điều hướng: ' + navs.join(' | '));
  await page.click('.topnav [data-sec="cost-plan"]');
  await page.waitForFunction(() => /CSDL: 1 dự án/.test(document.querySelector('#cp-cloud').textContent), null, { timeout: 20000 });
  check(await page.isHidden('#sec-search') && await page.isVisible('#sec-cp'), 'mục Cost Plan hiện, mục Tra cứu ẩn; ' + (await page.textContent('#cp-cloud')).trim());
  check(/quy đổi theo chỉ số giá cp_price_index/.test(await page.textContent('#cp-index')), 'quy đổi năm theo cp_price_index');

  console.log('Phân loại BOQ dạng NRM2');
  await page.click('.cp-tab[data-tab="phan-loai"]');
  await page.setInputFiles('#cp-f-boq', boqFile);
  await page.waitForSelector('#cp-step-res:not([hidden])', { timeout: 20000 });
  const sheets = await page.$$eval('#cp-sheets tbody tr', trs => trs.map(tr => [tr.querySelector('b').textContent, tr.querySelector('input').checked]));
  check(JSON.stringify(sheets) === JSON.stringify([['BOQ', true], ['Hoan thien', true], ['MEP', true], ['Tong hop', false]]), 'sheet: ' + sheets.map(s => `${s[0]} ${s[1] ? '✓' : '✗'}`).join(', ') + ' (bảng tổng hợp không dùng)');
  const codes = () => page.$$eval('#cp-lines input.el-in', xs => xs.map(x => x.value || null));
  const got = await codes();
  check(got.length === expect.length && got.every((c, i) => c === expect[i]), `${got.length} dòng, element NRM1 đúng như kỳ vọng` + (got.length === expect.length ? '' : ` (kỳ vọng ${expect.length})`));
  check(await page.inputValue('#cp-form [data-p="code"]') === 'E2E01', 'mã dự án gợi ý từ tên file theo quy ước 2026_MãDA_NRM2…: E2E01');
  // QS sửa 1 dòng
  const huy = await page.$('#cp-lines tr:has-text("Huy động, giải thể") input.el-in');
  await huy.fill('9.1'); await huy.dispatchEvent('change');
  await page.waitForFunction(() => /1\s*dòng QS đã chọn/.test(document.querySelector('#cp-kpis').textContent), null, { timeout: 5000 }).catch(() => {});
  check(/1\s*dòng QS đã chọn/.test((await page.textContent('#cp-kpis')).replace(/\s+/g, ' ')), 'sửa tay 1 dòng: KPI "dòng QS đã chọn" = 1');
  // gán hàng loạt: lọc element 2.8, chọn tất cả, gán 2.6
  await page.selectOption('#cp-lel', '2.8');
  await page.click('#cp-lines [data-all]');
  await page.fill('#cp-bulk', '2.6'); await page.click('#cp-bulk-go');
  await page.selectOption('#cp-lel', '');
  const got2 = await codes();
  check(got2.filter((c, i) => c !== expect[i]).length === 2 && got2[expect.indexOf('2.8')] === '2.6', 'gán hàng loạt các dòng 2.8 sang 2.6; tổng cộng 2 dòng QS chọn');
  // thông tin dự án
  await shot(page, '1_phan_loai');
  await page.fill('#cp-form [data-p="name"]', 'Dự án E2E');
  await page.selectOption('#cp-form [data-p="building_type_code"]', 'OFF');
  await page.fill('#cp-form [data-p="province"]', 'Hà Nội');
  await page.fill('#cp-form [data-e="cost_base_date"]', '2026-11');
  await page.fill('#cp-form [data-e="gfa"]', '20.000');
  await page.check('#cp-form [data-inc="ohp"]');
  await page.waitForTimeout(300);
  check(!(await page.textContent('#cp-save-st')).trim(), 'đủ thông tin bắt buộc: không còn cảnh báo');
  await page.click('#cp-save');
  await page.waitForFunction(() => /Đã lưu E2E01/.test(document.querySelector('#cp-msg').textContent), null, { timeout: 20000 });
  const p = store.saved[0];
  check(p && p.lines.length === expect.length && p.lines.filter(l => l.excluded).length === 1 && p.estimate.cost_base_date === '2026-11-01' && p.estimate.gfa === 20000
    && JSON.stringify(p.estimate.rates_include) === '["ohp"]' && p.project.building_type_code === 'OFF', 'payload lưu: đủ dòng (kể cả dòng thuế loại trừ), ngày cơ sở giá, GFA, phạm vi giá, loại hình');
  check(p && p.learn.length === 2 && p.learn.some(x => x.nrm1_code === '9.1'), 'payload lưu: 2 lựa chọn của QS gửi kèm để học');
  console.log('  ' + (await page.textContent('#cp-msg')).trim());

  console.log('Tra cứu: dự án vừa lưu + dự án có sẵn');
  await page.click('.cp-tab[data-tab="tra-cuu"]');
  const rows = await page.$$eval('#cp-list tbody tr', trs => trs.map(tr => [...tr.cells].map(c => c.textContent.trim())));
  check(rows.length === 2, 'danh sách 2 cost plan');
  const S1 = N.summarize(p), S0 = N.summarize(seed), f0 = 106 / 100;
  const r1 = rows.find(r => /E2E01/.test(r[1])), r0 = rows.find(r => /CO-SAN/.test(r[1]));
  check(r1 && near(vnd(r1[7]), Math.round(S1.M / 20000)) && near(vnd(r1[6]), Math.round(S1.AB / 20000)), `E2E01 (năm 2026): M ${r1 && r1[7]} đ/m², G0–8 ${r1 && r1[6]} đ/m²`);
  check(r0 && near(vnd(r0[7]), Math.round(S0.M * f0 / 10000)), `CO-SAN (năm 2025, × 1,06 quy về 2026): M ${r0 && r0[7]} đ/m²`);
  for (const tr of await page.$$('#cp-list tbody tr input[data-cmp]')) await tr.check();
  const head = await page.$$eval('#cp-bm thead th', ths => ths.map(t => t.textContent.trim()));
  check(head.slice(-2).join(',') === 'CO-SAN,E2E01' || head.slice(-2).join(',') === 'E2E01,CO-SAN', 'so sánh 2 dự án: thêm 2 cột ' + head.slice(-2).join(', '));
  const mRow = await page.$$eval('#cp-bm tbody tr.sum', trs => trs.map(tr => [...tr.cells].map(c => c.textContent.trim())).find(c => /^M ·/.test(c[0])));
  const vals = [S1.M / 20000, S0.M * f0 / 10000].sort((a, b) => a - b);
  check(mRow && +mRow[1] === 2 && near(vnd(mRow[4]), Math.round((vals[0] + vals[1]) / 2)) && near(vnd(mRow[2]), Math.round(vals[0])), `benchmark dòng M: n = 2, min ${mRow && mRow[2]}, trung vị ${mRow && mRow[4]} đ/m²`);
  await page.click('#cp-bm [data-g="5"]');
  await shot(page, '2_tra_cuu');
  const mep = await page.$$eval('#cp-bm tbody tr.el', trs => trs.map(tr => tr.cells[0].textContent.trim().split(' · ')[0]));
  check(['5.4', '5.6', '5.7', '5.8', '5.10', '5.11', '5.12', '5.14'].every(c => mep.includes(c)), 'mở nhóm G5: hiện các element MEP ' + mep.join(', '));
  await page.click('.fchip[data-k="dc"][data-v="HD"]');
  check((await page.$$('#cp-list tbody tr')).length === 1, 'lọc loại dữ liệu HD: còn 1 cost plan');
  await page.click('.fchip[data-k="dc"][data-v="HD"]');

  console.log('Ngăn chi tiết: sửa phân loại dòng đã lưu');
  await page.click('#cp-list tbody tr:has-text("E2E01") td.desc');
  await page.waitForSelector('#cp-drawer:not([hidden])');
  const dSum = (await page.textContent('#cp-d-body')).replace(/\s+/g, ' ');
  check(/Tổng dự báo \(K \+ L\)/.test(dSum) && /Đơn giá đã gồm\s*OH&P/.test(dSum), 'chi tiết: tổng hợp A → M, phạm vi giá');
  await page.click('#cp-d-body [data-act="lines"]');
  await page.waitForSelector('#cp-d-body input.el-in');
  const inp = await page.$('#cp-d-body tr:has-text("Xây tường ngăn trong nhà") input.el-in');
  await inp.fill('2.5'); await inp.dispatchEvent('change');
  await shot(page, '3_chi_tiet');
  await page.click('#cp-d-body [data-act="save-lines"]');
  await page.waitForFunction(() => /Đã lưu 1 thay đổi phân loại/.test(document.querySelector('#cp-msg').textContent), null, { timeout: 20000 });
  check(store.patches.length === 1 && store.patches[0].nrm1_code === '2.5' && store.patches[0].nrm1_how === 'qs', 'PATCH cp_boq_line: element 2.5, cách xếp "qs"');
  check(store.learnPosts.length === 1 && store.learnPosts[0][0].desc_key === N.descKey('Xây tường ngăn trong nhà dày 100'), 'ghi dữ liệu học (cp_class_learn)');

  console.log('Xuất Excel / JSON, mở lại JSON');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#cp-d-body [data-act="xlsx"]')]);
  const xf = path.join(WORK, dl.suggestedFilename()); await dl.saveAs(xf);
  const sheetNames = execFileSync('python3', ['-I', '-c', 'import sys,openpyxl;print(",".join(openpyxl.load_workbook(sys.argv[1]).sheetnames))', xf]).toString().trim();
  check(/^CostPlanNRM1_E2E01_/.test(dl.suggestedFilename()) && sheetNames === 'TONG_HOP_NRM1,ELEMENT_NRM1,CHI_TIET_PHAN_LOAI', `Excel chi tiết: ${dl.suggestedFilename()} (${sheetNames})`);
  const [dj] = await Promise.all([page.waitForEvent('download'), page.click('#cp-d-body [data-act="json"]')]);
  const jf = path.join(WORK, dj.suggestedFilename()); await dj.saveAs(jf);
  const jj = JSON.parse(fs.readFileSync(jf, 'utf8'));
  check(jj.schema === 'costcheck.cp/1' && jj.project.code === 'E2E01' && jj.lines.length === expect.length, 'JSON: schema costcheck.cp/1, đủ dòng BOQ');
  await page.click('#cp-d-close');
  const [db] = await Promise.all([page.waitForEvent('download'), page.click('#cp-export-bm')]);
  const bf = path.join(WORK, db.suggestedFilename()); await db.saveAs(bf);
  const bmSheets = execFileSync('python3', ['-I', '-c', 'import sys,openpyxl;print(",".join(openpyxl.load_workbook(sys.argv[1]).sheetnames))', bf]).toString().trim();
  check(bmSheets === 'BENCHMARK_NRM1,DANH_SACH', 'Excel tra cứu: ' + bmSheets);
  await page.uncheck('#cp-best');
  await page.setInputFiles('#cp-f-json', jf);
  await page.waitForFunction(() => document.querySelectorAll('#cp-list tbody tr').length === 3);
  check(/file/.test(await page.textContent('#cp-list tbody')), 'mở lại file JSON: thêm vào danh sách (nguồn "file")');
  check(!errs.length, 'không lỗi trang / CSP' + (errs.length ? ': ' + errs.join(' | ') : ''));

  await browser.close(); srv.close();
  console.log(fails ? `${fails} kiểm tra KHÔNG đạt.` : 'Đạt.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
