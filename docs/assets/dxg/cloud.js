/* Kết nối Supabase (chỉ bản admin): đăng nhập ở cổng, tải CSDL đơn giá (cloud-db.js), Kho giá, lưu phiên "Điền giá BOQ".
 * - Nạp TRƯỚC cổng đăng nhập (shared/secure.js), vì cổng đăng nhập bằng tài khoản Supabase.
 * - Chỉ gọi đúng 1 domain Supabase (CSP của bản admin cho phép đúng domain này).
 * - Khóa dưới đây là khóa CÔNG KHAI (publishable): an toàn khi nằm trong mã. Dữ liệu được bảo vệ bởi
 *   đăng nhập Supabase Auth + RLS (chỉ app_metadata.role = 'admin'), không phải bởi việc giấu khóa.
 * - Token đăng nhập chỉ giữ trong bộ nhớ trang; tải lại trang là đăng xuất.
 * - Mỗi lần lưu là một PHIÊN BẢN MỚI; không ghi đè, không xóa được qua API. */
(function () {
  'use strict';
  const URL_ = 'https://jzwmzpwcpjvhpylkhapg.supabase.co';
  const KEY = 'sb_publishable_fHLD4RIdRQVZ_R-ud9aMFA_ORNbxBUH';
  let tok = null, refresh = null, exp = 0, email = '';

  // Mỗi lệnh gọi có hạn 20 giây: app tra cứu chờ nguồn Kho giá khi khởi động, mạng treo thì bỏ qua Kho giá chứ không đứng ở màn hình nạp dữ liệu.
  const HAN_MS = 20000;
  async function raw(path, { hanMs = HAN_MS, ...opt } = {}, bearer) {
    const ac = new AbortController(), han = setTimeout(() => ac.abort(), hanMs);
    let r, txt;
    try {
      r = await fetch(URL_ + path, {
        ...opt, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', signal: ac.signal,
        headers: { apikey: KEY, 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}), ...(opt.headers || {}) },
      });
      txt = await r.text();
    } catch (e) {
      throw new Error(ac.signal.aborted ? `Supabase không phản hồi sau ${hanMs / 1000} giây` : 'Không kết nối được Supabase (' + (e && e.message || e) + ')');
    } finally { clearTimeout(han); }
    let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* không phải JSON */ }
    if (!r.ok) { const e = new Error((j && (j.msg || j.message || j.error_description)) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  function setSession(j) {
    tok = j.access_token; refresh = j.refresh_token; exp = Date.now() + (j.expires_in || 3600) * 1000 - 60000;
    email = (j.user && j.user.email) || email;
  }
  // Refresh token chỉ dùng được một lần: các lệnh gọi song song phải chờ chung một lượt đổi token.
  let dangDoi = null;
  async function bearer() {
    if (!tok) throw new Error('Chưa đăng nhập Supabase.');
    if (Date.now() > exp && refresh) {
      dangDoi = dangDoi || raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: refresh }) }).then(setSession).finally(() => { dangDoi = null; });
      await dangDoi;
    }
    return tok;
  }
  const rest = async (path, opt) => raw('/rest/v1/' + path, opt, await bearer());

  // ---- Kho tệp riêng tư 'dg-ban-nen' (sql/005): bản nén dựng sẵn của CSDL đơn giá ----
  const KHO = '/storage/v1/object/', XO = 'dg-ban-nen', HAN_TEP = 180000;
  // Tải một tệp → Blob; chưa có tệp đó → null. cache: 'no-store' để trình duyệt không ghi dữ liệu ra đĩa. tienDo(byte đã tải, tổng byte | 0)
  async function docTep(ten, tienDo) {
    const t = await bearer(), ac = new AbortController(), han = setTimeout(() => ac.abort(), HAN_TEP);
    try {
      const r = await fetch(URL_ + KHO + 'authenticated/' + XO + '/' + ten, { cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', signal: ac.signal, headers: { apikey: KEY, Authorization: 'Bearer ' + t } });
      if (r.status === 404 || r.status === 400) return null;   // Storage báo "không có tệp" bằng 400 hoặc 404
      if (!r.ok) throw Object.assign(new Error('Kho tệp: HTTP ' + r.status), { status: r.status });
      const tong = +r.headers.get('content-length') || 0, phan = [], doc = r.body.getReader(); let n = 0;
      for (;;) { const { done, value } = await doc.read(); if (done) break; phan.push(value); n += value.length; if (tienDo) tienDo(n, tong); }
      return new Blob(phan);
    } finally { clearTimeout(han); }
  }
  async function ghiTep(ten, blob) {
    const t = await bearer(), ac = new AbortController(), han = setTimeout(() => ac.abort(), HAN_TEP);
    try {
      const r = await fetch(URL_ + KHO + XO + '/' + ten, { method: 'POST', body: blob, referrerPolicy: 'no-referrer', credentials: 'omit', signal: ac.signal,
        headers: { apikey: KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/gzip', 'x-upsert': 'true' } });
      if (!r.ok) throw new Error('Kho tệp: HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    } finally { clearTimeout(han); }
  }
  // Tên các tệp trong một thư mục của kho
  const lietKe = async muc => (await raw('/storage/v1/object/list/' + XO, { method: 'POST', body: JSON.stringify({ prefix: muc, limit: 100, offset: 0 }) }, await bearer()) || []).map(x => x.name);
  const xoaTep = async ds => raw(KHO + XO, { method: 'DELETE', body: JSON.stringify({ prefixes: ds }) }, await bearer());

  // { loai_hinh, tinh } đã gọn khoảng trắng; ô để trống: bỏ qua (giuRong = false) hoặc ghi null (giuRong = true, khi sửa)
  function thongTin(info, giuRong) {
    const out = {};
    for (const c of ['loai_hinh', 'tinh']) {
      if (!info || info[c] === undefined) continue;
      const v = String(info[c] === null ? '' : info[c]).replace(/\s+/g, ' ').trim().slice(0, 100);
      if (v) out[c] = v; else if (giuRong) out[c] = null;
    }
    return out;
  }
  window.DXGCloud = {
    get email() { return email; },
    get signedIn() { return !!tok; },
    async login(mail, pass) {
      setSession(await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: mail, password: pass }) }));
      email = mail;
      // Kiểm tra quyền admin ngay từ token (RLS chỉ trả rỗng, không báo lỗi, nên không dùng truy vấn để kiểm tra).
      let role = '';
      try { role = (JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).app_metadata || {}).role || ''; } catch (e) { /* token lạ */ }
      if (role !== 'admin') { this.logout(); throw new Error('Tài khoản này chưa có vai trò admin trên Supabase. Nhờ quản trị cấp quyền rồi đăng nhập lại.'); }
    },
    // Liên kết một lần: đăng nhập bằng mật khẩu Supabase hiện có, rồi đổi mật khẩu đó thành khóa dẫn xuất từ gói admin.
    async link(mail, oldPass, secret) {
      setSession(await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: mail, password: oldPass }) }));
      await raw('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password: secret }) }, tok);
      this.logout();
      await this.login(mail, secret);
    },
    logout() { tok = refresh = null; exp = 0; email = ''; },
    // Gọi hàm SQL (vd dg_tai_dong): trả về JSON. hanMs: hạn riêng cho lệnh tải dữ liệu lớn.
    rpc(ten, thamSo, hanMs) { return rest('rpc/' + ten, { method: 'POST', body: JSON.stringify(thamSo || {}), hanMs }); },
    docTep, ghiTep, lietKe, xoaTep,
    // Kết quả mục Phân tích: [{ khoa, du_lieu }]
    loadAnalysis() { return rest('dg_phan_tich?select=khoa,du_lieu', { hanMs: 60000 }); },
    listProjects() { return rest('dxg_projects?select=id,name,loai_hinh,tinh,created_at&archived=eq.false&order=name.asc'); },
    // info: { loai_hinh, tinh } — loại hình dự án và Tỉnh/TP (sql/003), cho bộ lọc của nguồn Kho giá; không truyền thì để trống
    async createProject(name, info) {
      const r = await rest('dxg_projects', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name, ...thongTin(info) }) });
      return r[0];
    },
    // Sửa loại hình / tỉnh của dự án (chỉ hai cột này sửa được qua API; chuỗi rỗng = xóa giá trị)
    async updateProject(id, info) {
      const r = await rest('dxg_projects?id=eq.' + encodeURIComponent(id), { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(thongTin(info, true)) });
      return r[0];
    },
    async saveVersion(projectId, fileName, payload) {
      const r = await rest('dxg_versions', { method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ project_id: projectId, file_name: fileName, payload, item_count: (payload.items || []).length }) });
      return r[0];
    },
    listVersions(projectId) { return rest(`dxg_versions?select=id,version,file_name,item_count,created_at&project_id=eq.${encodeURIComponent(projectId)}&order=version.desc&limit=50`); },
    // ---- Kho đơn giá tra cứu (sheet "PHAN TICH THEO MA"): mỗi lần lưu là một lô mới, không ghi đè ----
    // Dự án theo tên (không phân biệt hoa thường), chưa có thì tạo. Có info khác với thông tin đang lưu thì cập nhật.
    async ensureProject(name, info) {
      const ps = await this.listProjects(), k = String(name).trim().toLowerCase();
      const p = ps.find(x => x.name.trim().toLowerCase() === k);
      if (!p) return this.createProject(String(name).trim(), info);
      const moi = thongTin(info);
      return Object.keys(moi).some(c => moi[c] !== (p[c] || null)) ? (await this.updateProject(p.id, moi)) || p : p;
    },
    async savePrices(projectId, fileName, rows) {
      const batch = (crypto.randomUUID && crypto.randomUUID()) || ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
      for (let i = 0; i < rows.length; i += 400) {
        const part = rows.slice(i, i + 400).map(r => ({ project_id: projectId, batch_id: batch, source_file: fileName, description: r.description, desc_search: r.desc_search,
          unit_raw: r.unit_raw, unit_norm: r.unit_norm, multi_unit: r.multi_unit, unit_price: r.unit_price }));
        await rest('dxg_price_lookup', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(part) });
      }
      return { batch, count: rows.length };
    },
    // Xóa toàn bộ đơn giá (mọi lô) của một dự án; trả về số dòng đã xóa
    async deletePrices(projectId) {
      const r = await rest('dxg_price_lookup?project_id=eq.' + encodeURIComponent(projectId), { method: 'DELETE', headers: { Prefer: 'return=representation' } });
      return (r || []).length;
    },
    // Lô mới nhất của mỗi dự án (phân trang 1000 dòng); projectId rỗng = mọi dự án
    async loadPrices(projectId) {
      const out = [], flt = projectId ? '&project_id=eq.' + encodeURIComponent(projectId) : '';
      for (let off = 0; ; off += 1000) {
        const part = await rest('dxg_price_lookup_latest?select=id,project_id,description,desc_search,unit_raw,unit_norm,multi_unit,unit_price,source_file,created_at&order=id.asc&limit=1000&offset=' + off + flt);
        out.push(...part); if (part.length < 1000) return out;
      }
    },
    async getVersion(id) { const r = await rest(`dxg_versions?select=payload&id=eq.${encodeURIComponent(id)}`); return r[0] && r[0].payload; },
  };
})();
