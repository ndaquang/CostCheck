'use strict';
/* Kiểm thử bản đã dựng docs/ (Chromium, CSP thật, Supabase GIẢ LẬP bằng page.route): admin đăng nhập bằng tài khoản Supabase, KHÔNG có gói .dgbw.
   • Tra cứu, Phân tích, Điền giá BOQ (đủ nguồn Nội bộ + Đối thủ + Kho giá) chạy từ dữ liệu tải qua các hàm dg_tai_*;
   • lần mở thứ hai chỉ tải bản nén trong kho tệp, không đọc bảng;
   • sai mật khẩu, tài khoản không phải admin, mất mạng: báo lỗi đúng, không mở giao diện;
   • mật khẩu Supabase đang là khóa dẫn xuất từ mật khẩu gói: vẫn vào được; mở bằng gói vẫn dùng được khi không có mạng.
   Dùng: node modules/de_xuat_gia/tests/e2e_supabase.js <thư mục tạm> [số lần nhân dữ liệu, để đo tốc độ; vd 1065 ≈ 180.000 dòng] */
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { pbkdf2Sync } = require('crypto');
const { execFileSync } = require('child_process');
let pw; try { pw = require('playwright'); } catch { pw = require(path.join(execFileSync('npm', ['root', '-g']).toString().trim(), 'playwright')); }
const { goiMau } = require('../../ctg/tests/mau.js');
const { makeDB, makeDoiThu, fullDB } = require('./fixture_db.js');
const { mayChu } = require('./mau_supabase.js');

const DOCS = path.resolve(__dirname, '../../../docs');
const WORK = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-')));
const NHAN = +process.argv[3] || 1;
fs.mkdirSync(WORK, { recursive: true });
execFileSync('python3', [path.join(__dirname, 'make_boq.py'), WORK]);
const SB = 'https://jzwmzpwcpjvhpylkhapg.supabase.co', MAIL = 'quantri@example.com', PASS = 'mat-khau-supabase';
const danXuat = (mk, ten) => pbkdf2Sync(mk, 'dgbw-supabase|' + ten, 600000, 32, 'sha256').toString('base64url');

function serve(dir) {
  const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  }).listen(0);
}
let fails = 0; const check = (ok, text) => { console.log(`  ${ok ? '✓' : '✗'} ${text}`); if (!ok) fails++; };
const nhan = (db, k) => { if (k > 1) { const n = db.count; for (const c of Object.keys(db.cols)) { const v = db.cols[c]; db.cols[c] = Array.from({ length: n * k }, (_, i) => c === 'name' && i >= n ? v[i % n] + ' loại ' + (Math.floor(i / n) % 300) : v[i % n]); } db.count = n * k; } return db; };

(async () => {
  const db = nhan(fullDB(makeDB()), NHAN), dt = fullDB(makeDoiThu());
  const may = mayChu({ db, doithu: dt }, { lo: NHAN > 1 ? 10000 : 60, phanTich: { built: '2026-10-22 14:26', baseYear: 2026,
    overview: { rows: db.count, projects: 4, rowsAnalysis: db.count, items: 12, groups: 12, years: [2021, 2026], byStatus: [['KEEP', 1]], byYear: [[2026, 5]], byGroup: [['KẾT CẤU', 5]], byType: [['Nhà xưởng', 5]], byProv: [['Hà Nội', 5]], quality: { scores: [], issues: [] } } } });
  const goi = path.join(WORK, 'du_phong.dgbw');
  if (NHAN === 1) fs.writeFileSync(goi, JSON.stringify(await goiMau({ db: [db, 'admin'], doithu: [dt, 'admin'] })));

  const PID = '11111111-2222-3333-4444-555555555555';
  const kho = [{ id: 'r1', project_id: PID, description: 'Bê tông móng M300 đá 1x2', desc_search: 'be tong mong', unit_raw: 'm3', unit_norm: 'm3', multi_unit: false, unit_price: 1700000, source_file: 'kho.xlsx', created_at: '2026-11-11T00:00:00Z' }];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const srv = serve(DOCS), base = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await pw.chromium.launch();

  // Mỗi trang một phiên trình duyệt riêng; tk: { pass, role, mang }
  async function moTrang(tk = {}) {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 } }), page = await ctx.newPage();
    page.errs = []; page.goi = [];
    page.on('pageerror', e => page.errs.push(e.stack || e.message));
    page.on('console', m => { if (['error', 'warning'].includes(m.type()) && /Content Security|Refused to/i.test(m.text())) page.errs.push(m.text()); });
    await page.route(SB + '/**', route => {
      const req = route.request(), u = new URL(req.url()), json = (body, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (tk.mang === false) return route.abort();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      page.goi.push(u.pathname);
      if (u.pathname === '/auth/v1/token') {
        const b = JSON.parse(req.postData());
        if (b.email !== MAIL || b.password !== (tk.pass || PASS)) return json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
        return json({ access_token: ['x', Buffer.from(JSON.stringify({ app_metadata: { role: tk.role || 'admin' } })).toString('base64url'), 'x'].join('.'), refresh_token: 'r', expires_in: 3600, user: { email: MAIL } });
      }
      if (!/^Bearer x\./.test(req.headers().authorization || '')) return json({ message: 'permission denied' }, 401);
      const KHO = '/storage/v1/object/', XO = 'dg-ban-nen';
      if (u.pathname === KHO + 'list/' + XO) return json([...may.kho.keys()].map(t => ({ name: t.replace(/^v1\//, '') })));
      if (u.pathname.startsWith(KHO + 'authenticated/' + XO + '/')) {
        const b = may.kho.get(u.pathname.slice((KHO + 'authenticated/' + XO + '/').length));
        return b ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/gzip' }, body: b }) : json({ statusCode: '404', error: 'not_found' }, 400);
      }
      if (u.pathname.startsWith(KHO + XO + '/') && req.method() === 'POST') { may.kho.set(u.pathname.slice((KHO + XO + '/').length), req.postDataBuffer()); return json({ Key: 'x' }); }
      const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
      if (m) return json(may.rpc(m[1], JSON.parse(req.postData())));
      if (u.pathname === '/rest/v1/dg_phan_tich') return json(may.phanTich());
      if (u.pathname === '/rest/v1/dxg_projects') return json([{ id: PID, name: 'Dự án Kho', loai_hinh: 'Nhà xưởng', tinh: 'Hà Nội', created_at: '2026-11-11T00:00:00Z' }]);
      if (u.pathname === '/rest/v1/dxg_price_lookup_latest') return json(+u.searchParams.get('offset') ? [] : kho);
      return json([]);
    });
    await page.goto(base);
    return page;
  }
  const dangNhap = async (page, mail, pass) => { await page.fill('#gate-user', mail); await page.fill('#gate-pass', pass); await page.click('#gate-go'); };
  const vao = page => page.waitForSelector('#splash', { state: 'detached', timeout: 120000 });
  const loiCong = async page => { await page.waitForSelector('#gate-err:not([hidden])', { timeout: 30000 }); return (await page.textContent('#gate-err')).trim(); };

  console.log('admin đăng nhập bằng Supabase, không có gói');
  const page = await moTrang();
  check(await page.isHidden('#gate-file') && (await page.textContent('#gate-user-lb')) === 'Email', 'cổng hỏi email + mật khẩu, không đòi gói .dgbw');
  await page.screenshot({ path: path.join(WORK, 'cong.png') });
  const t0 = Date.now(); await dangNhap(page, MAIL, PASS); await vao(page);
  console.log(`    mở app sau ${((Date.now() - t0) / 1000).toFixed(1)} giây với ${db.count} dòng (máy chủ giả lập, chưa tính đường truyền thật)`);
  const S = await page.evaluate(() => ({ role: window.SECURE.role, nguon: window.SECURE.nguon, dong: window.DB.count, ng: window.DB.dicts.ng }));
  check(S.role === 'admin' && S.nguon === 'supabase' && S.dong === db.count + dt.count + kho.length, `dữ liệu đủ ba nguồn ${S.ng.join(' + ')}: ${S.dong} dòng`);
  await page.fill('#q', 'be tong mong'); await page.waitForTimeout(500);
  check(/[1-9]/.test(await page.textContent('#count')), 'Tra cứu: ' + (await page.textContent('#count')).trim().replace(/\s+/g, ' '));
  await page.screenshot({ path: path.join(WORK, 'tra_cuu.png') });
  await page.click('.topnav [data-sec="phan-tich"]'); await page.waitForFunction(() => /Kết quả phân tích lúc/.test((document.querySelector('#an-meta') || {}).textContent || ''));
  check(/2026-10-22/.test(await page.textContent('#an-meta')), 'Phân tích: ' + (await page.textContent('#an-meta')).trim());
  if (await page.$('.topnav [data-sec="diem-roi"]')) { await page.click('.topnav [data-sec="diem-roi"]'); await page.waitForTimeout(500); check(true, 'Điểm rơi giá mở được'); }
  await page.click('.topnav [data-sec="dien-gia"]');
  await page.waitForFunction(m => document.querySelector('#cl-who') && document.querySelector('#cl-who').textContent === m, MAIL, { timeout: 60000 });
  check(await page.isHidden('#cl-login') && await page.isVisible('#cl-main'), 'Điền giá BOQ: phần lưu Supabase dùng luôn phiên ở cổng, không đòi liên kết');
  await page.setInputFiles('#f-boq', path.join(WORK, 'BOQ_mau.xlsx')); await page.waitForSelector('#step-map:not([hidden])');
  await page.click('#go'); await page.waitForSelector('#step-res:not([hidden])', { timeout: 60000 });
  const nFill = await page.evaluate(() => window.__DXG_STATE.items.filter(it => it.c.fill).length);
  check(nFill >= 10, `Điền giá BOQ: ${nFill} dòng có giá đề xuất — ${await page.textContent('#dxg-src')}`);
  check(page.goi.filter(x => x === '/auth/v1/token').length === 1, 'chỉ đăng nhập một lần');
  check(await page.evaluate(p => !JSON.stringify(localStorage).includes(p) && !JSON.stringify(sessionStorage).includes(p), PASS), 'không lưu mật khẩu trong trình duyệt');
  check(!page.errs.length, 'không lỗi trang / CSP' + (page.errs.length ? ': ' + page.errs.join(' | ') : ''));
  // lần mở thứ hai (phiên trình duyệt mới, như máy khác)
  for (let i = 0; i < 100 && may.kho.size < 3; i++) await page.waitForTimeout(200);
  check(may.kho.size === 3, 'đã cất bản nén: ' + [...may.kho].map(([t, b]) => `${t} ${(b.length / 1048576).toFixed(2)} MB`).join(', '));
  const p2 = await moTrang(), t2 = Date.now(); await dangNhap(p2, MAIL, PASS); await vao(p2);
  console.log(`    mở lần hai sau ${((Date.now() - t2) / 1000).toFixed(1)} giây`);
  const dong2 = await p2.evaluate(() => window.DB.count);
  await p2.click('.topnav [data-sec="phan-tich"]'); await p2.waitForFunction(() => /Kết quả phân tích lúc/.test((document.querySelector('#an-meta') || {}).textContent || ''));
  check(dong2 === S.dong && !p2.goi.some(x => /dg_tai_(meta|dong|nhom)|dg_phan_tich/.test(x)) && !p2.errs.length, `lần mở thứ hai: đủ ${dong2} dòng, không đọc bảng nào, ${p2.goi.length} lệnh gọi (lần đầu ${page.goi.length})`);
  await p2.context().close();
  await page.reload();
  check(await page.isVisible('#gate') && (await page.inputValue('#gate-user')) === MAIL, 'tải lại trang = đăng xuất, email được điền sẵn');
  await page.context().close();

  if (NHAN === 1) {
    console.log('các trường hợp khác');
    let p = await moTrang(); await dangNhap(p, MAIL, 'sai'); check(await loiCong(p) === 'Sai email hoặc mật khẩu.' && !(await p.evaluate(() => !!window.SECURE)), 'sai mật khẩu: báo lỗi, không mở giao diện'); await p.context().close();
    p = await moTrang({ role: 'nhan_vien' }); await dangNhap(p, MAIL, PASS); let t = await loiCong(p); check(/chưa có vai trò admin/.test(t) && !p.goi.some(x => /rpc/.test(x)), 'không phải admin: ' + t); await p.context().close();
    p = await moTrang({ mang: false }); await dangNhap(p, MAIL, PASS); t = await loiCong(p); check(/Không kết nối được Supabase/.test(t), 'mất mạng: ' + t);
    await p.click('#gate-doi'); await p.setInputFiles('#gate-file', goi); await dangNhap(p, 'admin', 'matkhau'); await vao(p);
    check(await p.evaluate(() => window.SECURE.nguon) === 'goi', 'mất mạng: chuyển sang mở bằng gói .dgbw vẫn được'); await p.context().close();
    for (const ten of ['admin', MAIL]) { p = await moTrang({ pass: danXuat('matkhau-goi', ten) }); await dangNhap(p, MAIL, 'matkhau-goi'); await vao(p); check(true, `mật khẩu Supabase từng được "Liên kết" từ gói (tên ${ten === MAIL ? 'là email' : ten}): đăng nhập bằng mật khẩu gói vẫn vào`); await p.context().close(); }
  }
  await browser.close(); srv.close();
  console.log(fails ? `${fails} kiểm tra KHÔNG đạt.` : 'Đạt.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
