/* Tải CSDL đơn giá từ Supabase (các bảng dg_*) thay cho gói .dgbw, dựng lại ĐÚNG định dạng khối dữ liệu của gói
 * (cột theo dòng + từ điển, như window.DB) nên app.js, dash.js, dxg-app.js dùng được mà không phải biết dữ liệu đến từ đâu.
 *   khối 'db'       = Nội bộ + CTG đã làm sạch (dg_don_gia)     khối 'doithu' = đối thủ (dg_goc_doi_thu + dg_doi_thu_nhom)
 *   khối 'analysis' = kết quả mục Phân tích (dg_phan_tich)
 * Đọc từ các bảng mất cả phút trên máy chủ gói nhỏ, nên lần mở đầu tiên sau khi dữ liệu đổi sẽ cất kết quả thành BẢN NÉN trong kho tệp
 * riêng tư của Supabase; các lần sau (mọi máy) chỉ tải tệp đó. Số phiên bản do trigger trên các bảng tự tăng, nên không bao giờ dùng bản cũ.
 * SQL: sql/004_dg_tai_du_lieu.sql, sql/005_dg_ban_nen.sql. Quyền do RLS is_admin() quyết định. Dữ liệu chỉ nằm trong bộ nhớ trang, không ghi ra đĩa. */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(); else root.DXGCloudDB = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SONG_SONG = 3, THU_LAI = 3, HAN_MS = 75000;   // máy chủ gói nhỏ: gọi song song nhiều hơn không nhanh hơn. Hạn phía máy chủ của các hàm: 60 giây

  // Cột mã hóa theo từ điển: khóa trong app → cột trên Supabase
  const TU_DIEN = { u: 'don_vi', w: 'loai_cong_viec', e: 'cau_kien', c: 'nha_thau', cur: 'tien_te', warn: 'canh_bao_gia', ol: 'phan_loai_ngoai_lai', chk: 'kiem_tra_kl_dg',
    st: 'trang_thai', src: 'nguon_phan_loai_nrm2', loc: 'vi_tri', vt: 'vat_tu_chuan_hoa', par: 'hang_muc_cha', sh: 'sheet', ng: 'nguon' };
  // Cột giữ nguyên giá trị
  const GIA_TRI = { name: 'ten_cong_viec', oname: 'ten_cong_viec_goc', id: 'ma_dong', code: 'ma_hieu_goc', lk: 'ma_cong_tac_ctg', why: 'ly_do_review', y: 'nam', row: 'dong',
    tot: 'dg_tong_hop', mat: 'dg_vat_lieu', lab: 'dg_nhan_cong', mac: 'dg_may', cp: 'dg_quy_doi', p26: 'dg_2026' };

  // Dự án: một mã = một mục [mã, tên, loại hình, tỉnh, tỉnh 2025, CĐT]. meta.du_an xếp theo số dòng giảm dần: mã có nhiều địa điểm
  // lấy theo địa điểm nhiều dòng nhất (như đề xuất của báo cáo DU_AN_NHIEU_TINH); ô trống được bù từ địa điểm còn lại.
  function duAn(meta) {
    const projects = [], theoMa = new Map(), theoId = new Map();
    for (const [id, ma, ten, loai, tinh, tinh25] of meta.du_an) {
      let k = theoMa.get(ma);
      if (k === undefined) { k = projects.push([ma, ten || ma, loai || '', tinh || '', tinh25 || '', (meta.chu_dau_tu || {})[ma] || '']) - 1; theoMa.set(ma, k); }
      else {
        const p = projects[k];
        if (!p[2]) p[2] = loai || '';
        if (!p[3] && !p[4]) { p[3] = tinh || ''; p[4] = tinh25 || ''; }   // hai cột tỉnh đi cùng nhau
      }
      theoId.set(id, k);
    }
    return { projects, theoId };
  }

  /* meta: kết quả dg_tai_meta; lo: các lô dg_tai_dong theo thứ tự; nhom: kết quả dg_tai_nhom (khối db).
   * Khối đối thủ không có bảng nhóm riêng: tên nhóm đi theo dòng, đơn vị nhóm = đơn vị dòng, giá chưa quy đổi = đơn giá tổng hợp. */
  function dungKhoi(meta, lo, nhom) {
    const C = {}, D = {}, ix = {};
    const idx = (k, v) => {
      if (v === null || v === undefined || v === '') return -1;
      let j = ix[k].get(v);
      if (j === undefined) { j = D[k].push(v) - 1; ix[k].set(v, j); }
      return j;
    };
    const { projects, theoId } = duAn(meta);
    const nrm2 = meta.nrm2.map(x => x.slice()), maNrm = new Map(nrm2.map((x, j) => [x[0], j]));
    const maTep = new Map(meta.tep.map((x, j) => [x[0], j]));
    const maNhom = nhom ? new Map(nhom[0].map((ma, j) => [ma, j])) : null;
    const co = c => lo.some(k => Array.isArray(k[c]));   // khối đối thủ không có nguồn, trạng thái làm sạch… → không tạo cột (app ẩn bộ lọc tương ứng)

    const dien = Object.entries(TU_DIEN).filter(([, c]) => co(c)), tri = Object.entries(GIA_TRI).filter(([, c]) => co(c));
    for (const k of ['g', 'gn', 'cu', ...Object.keys(TU_DIEN)]) { D[k] = []; ix[k] = new Map(); }
    for (const k of ['ng', 'st', 'ol', 'src', 'loc', 'vt']) if (!co(TU_DIEN[k])) delete D[k];
    for (const [k] of [...dien, ...tri]) C[k] = [];
    for (const k of ['spec', 'dup', 'n', 'p', 'f', 'g', 'gn', 'cu']) C[k] = [];
    if (!co('dg_quy_doi')) C.cp = [];

    for (const k of lo) {
      const M = k.ma_dong.length;
      for (const [a, c] of tri) { const v = k[c], out = C[a]; for (let i = 0; i < M; i++) out.push(v[i]); }
      for (const [a, c] of dien) { const v = k[c], out = C[a]; for (let i = 0; i < M; i++) out.push(idx(a, v[i])); }
      for (let i = 0; i < M; i++) {
        C.spec.push(k.thong_so[i] || '');
        C.dup.push(k.so_ban_ghi_gop[i] || 1);
        const n = maNrm.get(k.ma_nrm2[i]), p = theoId.get(k.du_an_vt_id[i]), f = maTep.get(k.tep_id[i]);
        C.n.push(n === undefined ? -1 : n); C.p.push(p === undefined ? -1 : p); C.f.push(f === undefined ? -1 : f);
        const g = k.ma_nhom[i], j = maNhom ? maNhom.get(g) : undefined;
        C.g.push(idx('g', g));
        C.gn.push(idx('gn', g === null ? null : j !== undefined ? nhom[1][j] : k.ten_nhom ? k.ten_nhom[i] : k.ten_cong_viec[i]));
        C.cu.push(idx('cu', j !== undefined && nhom[2][j] ? nhom[2][j] : k.don_vi[i]));
        if (!k.dg_quy_doi) C.cp.push(k.dg_tong_hop[i]);
      }
    }
    D.p = projects.map(p => p[0]);
    D.f = meta.tep.map(x => x[1]);
    const db = meta.dong_bo, doDang = db && db.trang_thai !== 'xong';   // máy admin đang đẩy, hoặc lần đẩy gần nhất bị lỗi giữa chừng
    return { built: (meta.tao_luc || '') + (doDang ? ' (lần đồng bộ gần nhất chưa hoàn tất, dữ liệu có thể chưa đủ)' : ''), baseYear: meta.nam_goc || 2026, nguonTai: 'supabase',
      count: C.name.length, cols: C, dicts: D, projects, nrm2, filePaths: meta.tep.map(x => (x[2] || '').replace(/\\/g, '/')) };
  }

  const ngu = ms => new Promise(r => setTimeout(r, ms));
  // Lỗi mạng, quá hạn, máy chủ bận: thử lại. Lỗi 4xx (hết phiên, không có quyền, thiếu hàm SQL): dừng ngay.
  async function thuLai(fn) {
    for (let k = 1; ; k++) {
      try { return await fn(); }
      catch (e) {
        const qua = /statement timeout/i.test(String(e && e.message));
        if (k >= THU_LAI || (e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 && !qua)) throw e;
        await ngu(700 * k);
      }
    }
  }
  async function songSong(viec, n) {
    const out = new Array(viec.length); let k = 0, dung = false;
    await Promise.all(Array.from({ length: Math.min(n, viec.length) }, async () => {
      while (k < viec.length && !dung) { const i = k++; try { out[i] = await viec[i](); } catch (e) { dung = true; throw e; } }
    }));
    return out;
  }

  // Tải một khối dòng đơn giá. tienDo(số dòng đã tải, tổng số dòng)
  async function taiKhoi(C, khoi, tienDo) {
    const goi = (ten, ts) => thuLai(() => C.rpc(ten, ts, HAN_MS));
    for (let lan = 1; ; lan++) {
      const meta = await goi('dg_tai_meta', { p_khoi: khoi });
      if (!meta || !meta.dong) throw Object.assign(new Error(khoi === 'db' ? 'Supabase chưa có dữ liệu đơn giá (bảng dg_don_gia trống).' : `Supabase không có dữ liệu khối "${khoi}".`), { code: 'THIEU_KHOI' });
      const moc = [null, ...meta.moc.filter(Boolean), null];
      let xong = 0; if (tienDo) tienDo(0, meta.dong);
      const viec = moc.slice(1).map((den, i) => async () => {
        const r = await goi('dg_tai_dong', { p_khoi: khoi, p_sau: moc[i], p_den: den });
        xong += r && r.ma_dong ? r.ma_dong.length : 0; if (tienDo) tienDo(xong, meta.dong);
        return r;
      });
      if (khoi === 'db') viec.push(() => goi('dg_tai_nhom', {}));
      const kq = await songSong(viec, SONG_SONG), nhom = khoi === 'db' ? kq.pop() : null;
      const lo = kq.filter(r => r && r.ma_dong);
      if (lo.reduce((a, r) => a + r.ma_dong.length, 0) === meta.dong) return dungKhoi(meta, lo, nhom);
      // máy admin đang đẩy dữ liệu trong lúc tải: số dòng đổi → tải lại từ đầu một lần
      if (lan >= 2) throw new Error('Dữ liệu trên Supabase đang được cập nhật. Chờ đồng bộ xong rồi đăng nhập lại.');
      await ngu(1500);
    }
  }
  async function taiPhanTich(C) {
    const r = await thuLai(() => C.loadAnalysis());
    if (!r || !r.length) throw Object.assign(new Error('Supabase chưa có kết quả phân tích (bảng dg_phan_tich trống).'), { code: 'THIEU_KHOI' });
    return Object.fromEntries(r.map(x => [x.khoa, x.du_lieu]));
  }
  // Cùng hợp đồng với SECURE.load(kind) của gói .dgbw: trả về Promise(khối dữ liệu)
  function tai(C, kind, tienDo) {
    if (kind === 'analysis') return taiPhanTich(C);
    if (kind === 'db' || kind === 'doithu') return taiKhoi(C, kind, tienDo);
    return Promise.reject(Object.assign(new Error(`Supabase không có khối "${kind}".`), { code: 'THIEU_KHOI' }));   // vd 'ctg': đã nằm trong khối db
  }

  /* ---------- Bản nén dựng sẵn ---------- */
  const THU_MUC = 'v1';   // đổi số này khi dungKhoi() đổi định dạng khối, để không dùng lại bản nén của mã cũ
  // Phiên bản dữ liệu; null = không dùng bản nén (máy admin đang đẩy dữ liệu dở, hoặc Supabase chưa có sql/005)
  async function phienBan(C) {
    try { const r = await thuLai(() => C.rpc('dg_tai_phien_ban', {}, 20000)); return r && r.so && r.dong_bo !== 'dang_chay' ? `${r.so}-${r.dong_bo || 'moi'}` : null; }
    catch (e) { return null; }
  }
  const tenTep = (kind, pb) => `${kind}.${pb}.json.gz`;
  const nen = txt => new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  const giaiNen = blob => new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();

  // Một phiên làm việc = một lần đăng nhập. lay(kind, bao) → Promise(chuỗi JSON). bao({ nen: true, n, tong } byte | { n, tong } dòng)
  function phien(C) {
    const pb = phienBan(C), dangDoc = {};
    const docBanNen = (kind, bao) => dangDoc[kind] || (dangDoc[kind] = (async () => {
      const v = await pb; if (!v) return null;
      try { const b = await C.docTep(THU_MUC + '/' + tenTep(kind, v), bao && ((n, tong) => bao({ nen: true, n, tong }))); return b && await giaiNen(b); }
      catch (e) { console.warn(`Không đọc được bản nén ${kind}, đọc từ các bảng:`, e && e.message || e); return null; }
    })());
    async function cat(kind, txt) {
      const v = await pb;
      if (!v || await phienBan(C) !== v) return;   // dữ liệu đổi trong lúc đọc các bảng: không cất, lần mở sau dựng lại
      await C.ghiTep(THU_MUC + '/' + tenTep(kind, v), await nen(txt));
      const so = parseInt(v, 10), cu = (await C.lietKe(THU_MUC)).filter(t => t.startsWith(kind + '.') && parseInt(t.slice(kind.length + 1), 10) < so);
      if (cu.length) await C.xoaTep(cu.map(t => THU_MUC + '/' + t));
    }
    docBanNen('doithu');   // app luôn cần khối đối thủ ngay sau khối db: tải song song (chỉ bản nén; chưa có thì đọc bảng khi tới lượt)
    return {
      daCat: Promise.resolve(),   // hoàn tất khi các bản nén đang cất đã xong
      async lay(kind, bao) {
        const san = await docBanNen(kind, bao); delete dangDoc[kind];
        if (san) return san;
        const txt = JSON.stringify(await tai(C, kind, bao && ((n, tong) => bao({ n, tong }))));
        // Cất ở nền, không bắt người dùng chờ; lỗi thì lần mở sau làm lại
        const viec = cat(kind, txt).catch(e => console.warn(`Chưa cất được bản nén ${kind}:`, e && e.message || e));
        this.daCat = Promise.all([this.daCat, viec]);
        return txt;
      },
    };
  }
  return { tai, dungKhoi, phien };
});
