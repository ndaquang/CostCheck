'use strict';
/* Cổng đăng nhập và window.SECURE cho bản web (cùng hợp đồng với bản Windows: user, name, role, at, load(kind), logout()).
   Hai cách lấy dữ liệu:
   • Supabase (bản admin, mặc định): đăng nhập bằng email + mật khẩu Supabase, dữ liệu tải thẳng từ CSDL, KHÔNG cần gói .dgbw.
     Quyền do RLS is_admin() trên máy chủ quyết định. Mã tải: modules/de_xuat_gia/assets/cloud.js, cloud-db.js (nạp trước tệp này).
   • Gói dữ liệu .dgbw (bản nhân viên; bản admin: phương án dự phòng khi không có mạng): chọn gói, nhập tên đăng nhập và mật khẩu.
     Mật khẩu → PBKDF2 → mở khóa tài khoản. Sai mật khẩu thì không giải mã được gì.
   • Gói nhân viên KHÔNG chứa khối admin, nên nhân viên không có khóa để mở chúng.
   • Đăng xuất = tải lại trang, xóa sạch dữ liệu đã giải mã khỏi bộ nhớ.
   Tham số do build.py ghi vào thẻ script: data-build ('admin' | 'nhan_vien'), data-scripts (file ứng dụng, đúng thứ tự). */
(() => {
  const me = document.currentScript;
  const BUILD = (me && me.dataset.build) || 'nhan_vien';   // mặc định an toàn: chỉ quyền nhân viên
  const SCRIPTS = ((me && me.dataset.scripts) || '').split(',').filter(Boolean);
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let PKG = null;    // gói đã đọc: tài khoản + khối dữ liệu đã mã hóa
  let KEYS = null;   // khóa mở được sau đăng nhập, chỉ tồn tại trong bộ nhớ
  let fails = 0;
  let CLOUD = null;  // mật khẩu Supabase dẫn xuất từ mật khẩu gói admin (chỉ trong bộ nhớ)

  // PBKDF2-SHA256 (600.000 vòng, muối riêng) → 32 byte → base64url. Ở chế độ mở gói, mật khẩu gói không được gửi đi đâu cả.
  async function khoaDamMay(matKhau, ten) {
    const enc = new TextEncoder();
    const nen = await crypto.subtle.importKey('raw', enc.encode(matKhau), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('dgbw-supabase|' + ten.toLowerCase()), iterations: 600000, hash: 'SHA-256' }, nen, 256));
    return btoa(String.fromCharCode(...bits)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // Supabase chỉ có ở bản admin (build.py nạp cloud.js + cloud-db.js trước tệp này). Bản nhân viên không gọi mạng được (CSP).
  const CL = BUILD === 'admin' && window.DXGCloud && window.DXGCloudDB ? window.DXGCloud : null;
  const MAILKEY = 'dxg_cloud_email';   // chỉ nhớ email, không nhớ mật khẩu
  let dungGoi = !CL;                   // đang ở chế độ mở gói .dgbw

  const splash = $('#splash');
  if (splash) splash.style.display = 'none';   // ẩn màn hình nạp dữ liệu cho tới khi đăng nhập xong

  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.innerHTML = `
    <form class="gate-box" id="gate-form">
      <div class="gate-logo">ĐG</div>
      <h1>Đơn giá BOQ</h1>
      <p class="gate-sub">${BUILD === 'admin' ? 'Bản quản trị' : 'Bản nhân viên'} · Cơ sở dữ liệu nội bộ</p>
      <label id="gate-goi">Gói dữ liệu (.dgbw) do admin cấp<input type="file" id="gate-file" accept=".dgbw,application/json"></label>
      <label><span id="gate-user-lb"></span><input id="gate-user" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
      <label>Mật khẩu<input id="gate-pass" type="password" autocomplete="off" required></label>
      <div class="gate-err" id="gate-err" role="alert" hidden></div>
      <button id="gate-go" type="submit">Đăng nhập</button>
      ${CL ? '<button id="gate-doi" type="button"></button>' : ''}
    </form>`;
  document.body.appendChild(gate);
  $('#gate-form').addEventListener('submit', e => (dungGoi ? dangNhap(e) : dangNhapSupabase(e)));
  function doiCach(goi) {
    dungGoi = goi;
    $('#gate-goi').hidden = !goi;
    $('#gate-user-lb').textContent = goi ? 'Tên đăng nhập' : 'Email';
    $('#gate-err').hidden = true;
    const nut = $('#gate-doi');
    if (nut) nut.textContent = goi ? 'Đăng nhập bằng Supabase (không cần gói)' : 'Không có mạng? Mở bằng gói .dgbw';
    if (!goi && !$('#gate-user').value) try { $('#gate-user').value = localStorage.getItem(MAILKEY) || ''; } catch (e) { /* trình duyệt chặn lưu trữ */ }
  }
  doiCach(dungGoi);
  if (CL) {
    $('#gate-doi').addEventListener('click', () => { $('#gate-user').value = ''; doiCach(!dungGoi); });
    $('#gate-file').addEventListener('change', () => { if (!dungGoi) doiCach(true); });
  }

  /* ---------- Đăng nhập Supabase ---------- */
  // Mật khẩu Supabase có thể đang là khóa dẫn xuất từ mật khẩu GÓI admin (do bước "Liên kết" ở mục Điền giá BOQ đặt).
  // Vì vậy, khi mật khẩu gõ vào không đúng nguyên văn thì thử khóa dẫn xuất, để người dùng vẫn đăng nhập bằng mật khẩu gói quen dùng.
  // (Khi đó mật khẩu gõ vào vẫn được gửi một lần, qua HTTPS, tới Supabase Auth của chính dự án này.)
  // Muối của khóa là tên đăng nhập gói, ở đây không có gói nên thử các tên thường dùng.
  async function vaoSupabase(mail, matKhau) {
    const saiMatKhau = e => e && e.status === 400;
    let loi;
    try { return await CL.login(mail, matKhau); } catch (e) { if (!saiMatKhau(e)) throw e; loi = e; }
    for (const ten of new Set([mail.toLowerCase(), mail.split('@')[0].toLowerCase(), 'admin'])) {
      try { return await CL.login(mail, await khoaDamMay(matKhau, ten)); } catch (e) { if (!saiMatKhau(e)) throw e; }
    }
    throw loi;
  }
  async function dangNhapSupabase(e) {
    e.preventDefault();
    const btn = $('#gate-go'), err = $('#gate-err'), mail = $('#gate-user').value.trim();
    btn.disabled = true; btn.textContent = 'Đang kiểm tra…'; err.hidden = true;
    try {
      await vaoSupabase(mail, $('#gate-pass').value);
      $('#gate-pass').value = '';
      try { localStorage.setItem(MAILKEY, mail); } catch (ex) { /* trình duyệt chặn lưu trữ */ }
      moGiaoDien({ ten_dang_nhap: CL.email || mail }, 'admin', { load: taiSupabase, cloudSecret: async () => { throw new Error('Phiên Supabase đã hết. Đăng nhập lại.'); } });
    } catch (ex) {
      fails++;
      const sai = ex && ex.status === 400;
      await sleep(sai ? Math.min(4000, 400 * 2 ** fails) : 0);
      $('#gate-pass').value = '';
      err.textContent = sai ? 'Sai email hoặc mật khẩu.' : String(ex && ex.message || ex);
      err.hidden = false;
      btn.disabled = false; btn.textContent = 'Đăng nhập';
      $('#gate-pass').focus();
    }
  }
  // SECURE.load cho Supabase: cùng hợp đồng với gói (Promise → chuỗi JSON), nên app không phải phân biệt nguồn dữ liệu.
  let PHIEN = null;
  const DANG_TAI = {};
  function taiSupabase(kind) {
    const NF = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }), MB = 1048576;
    const bao = kind !== 'db' ? null : t => {
      const m = $('#splash-msg'); if (!m) return;
      m.textContent = t.nen ? `Đang tải dữ liệu… ${NF.format(t.n / MB)}${t.tong ? ' / ' + NF.format(t.tong / MB) : ''} MB`
        : `Dữ liệu vừa thay đổi, đang đọc lại từ Supabase (các lần mở sau sẽ nhanh)… ${NF.format(t.n)} / ${NF.format(t.tong)} đơn giá`;
    };
    if (bao) { const m = $('#splash-msg'); if (m) m.textContent = 'Đang tải dữ liệu từ Supabase…'; }
    PHIEN = PHIEN || window.DXGCloudDB.phien(CL);
    return DANG_TAI[kind] || (DANG_TAI[kind] = PHIEN.lay(kind, bao).finally(() => { delete DANG_TAI[kind]; }));
  }

  async function dangNhap(e) {
    e.preventDefault();
    const btn = $('#gate-go'), err = $('#gate-err');
    const file = $('#gate-file').files[0];
    const ten = $('#gate-user').value.trim();
    const matKhau = $('#gate-pass').value;
    btn.disabled = true; btn.textContent = 'Đang kiểm tra…'; err.hidden = true;
    let thongBao = 'Sai tên đăng nhập hoặc mật khẩu, hoặc tài khoản đã bị khóa.';
    try {
      if (!file) { thongBao = 'Chưa chọn gói dữ liệu.'; throw new Error(thongBao); }
      const pkg = JSON.parse(await file.text());
      if (pkg.dinh_dang !== 'DGW1' || !Array.isArray(pkg.users) || !pkg.khoi) { thongBao = 'Tệp này không phải gói dữ liệu của phần mềm.'; throw new Error(thongBao); }

      const u = pkg.users.find(x => x.ten_dang_nhap.toLowerCase() === ten.toLowerCase());
      if (!u || !u.hoat_dong || !u.khoa || !u.khoa.nv) throw new Error('auth');
      const kek = await DGW.khoaTuMatKhau(matKhau, DGW.b64(u.salt), u.kdf.iter);
      const keys = { nv: await DGW.moKhoaBoc(u.khoa.nv, kek, `${u.ten_dang_nhap}|nv`) };
      if (BUILD === 'admin' && u.khoa.admin) keys.admin = await DGW.moKhoaBoc(u.khoa.admin, kek, `${u.ten_dang_nhap}|admin`);

      PKG = pkg; KEYS = keys;
      if (keys.admin) CLOUD = await khoaDamMay(matKhau, u.ten_dang_nhap);   // trước khi xóa mật khẩu khỏi ô nhập
      $('#gate-pass').value = '';
      moGiaoDien(u, keys.admin ? 'admin' : 'nhan_vien');
    } catch (ex) {
      fails++;
      await sleep(Math.min(4000, 400 * 2 ** fails));   // chậm dần khi nhập sai liên tiếp (rào cản phụ, phía trình duyệt)
      $('#gate-pass').value = '';
      err.textContent = thongBao;
      err.hidden = false;
      btn.disabled = false; btn.textContent = 'Đăng nhập';
      $('#gate-pass').focus();
    }
  }

  function moGiaoDien(u, role, supabase) {
    window.SECURE = {
      user: u.ten_dang_nhap,
      name: u.ho_ten || u.ten_dang_nhap,
      role,
      at: new Date().toISOString(),
      nguon: supabase ? 'supabase' : 'goi',
      load: kind => layDuLieu(kind),
      ...(role === 'admin' && CLOUD ? { cloudSecret: async () => CLOUD } : {}),
      ...supabase,
      logout: () => { KEYS = null; PKG = null; if (CL) CL.logout(); location.reload(); },
    };
    gate.remove();
    if (splash) splash.style.display = '';
    // Nạp giao diện theo đúng thứ tự; async = false giữ nguyên thứ tự thực thi
    for (const src of SCRIPTS) {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      document.body.appendChild(s);
    }
  }

  // Trả về chuỗi JSON của khối dữ liệu nếu khóa đang đăng nhập mở được; ngược lại từ chối
  async function layDuLieu(kind) {
    if (!KEYS || !PKG) throw new Error('Chưa đăng nhập.');
    const khoi = PKG.khoi[kind];
    if (!khoi) throw Object.assign(new Error(`Gói dữ liệu không có khối "${kind}".`), { code: 'THIEU_KHOI' });
    const key = KEYS[khoi.khoa];
    if (!key) throw new Error('Không có quyền truy cập dữ liệu này.');
    return DGW.giaiKhoi(khoi.du_lieu, key, kind);
  }
})();
