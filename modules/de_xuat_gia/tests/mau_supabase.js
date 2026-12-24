'use strict';
/* Supabase GIẢ LẬP cho kiểm thử: nhận khối dữ liệu dạng window.DB, trả lời các hàm dg_tai_* như sql/004_dg_tai_du_lieu.sql. */
const COT = { u: 'don_vi', w: 'loai_cong_viec', e: 'cau_kien', c: 'nha_thau', cur: 'tien_te', warn: 'canh_bao_gia', chk: 'kiem_tra_kl_dg', par: 'hang_muc_cha', sh: 'sheet', st: 'trang_thai', ol: 'phan_loai_ngoai_lai', src: 'nguon_phan_loai_nrm2', loc: 'vi_tri', vt: 'vat_tu_chuan_hoa', ng: 'nguon' };
const GIA = { name: 'ten_cong_viec', oname: 'ten_cong_viec_goc', code: 'ma_hieu_goc', y: 'nam', row: 'dong', tot: 'dg_tong_hop', mat: 'dg_vat_lieu', lab: 'dg_nhan_cong', mac: 'dg_may', p26: 'dg_2026', lk: 'ma_cong_tac_ctg', why: 'ly_do_review', cp: 'dg_quy_doi' };
const CHI_DB = ['trang_thai', 'phan_loai_ngoai_lai', 'nguon_phan_loai_nrm2', 'vi_tri', 'vat_tu_chuan_hoa', 'nguon', 'ma_cong_tac_ctg', 'ly_do_review', 'dg_quy_doi'];   // đối thủ không có

function mayChu(khoi, { lo = 60, dongBo = null, phanTich = {}, so = 1 } = {}) {
  const bang = {};
  for (const [k, db] of Object.entries(khoi)) {
    const C = db.cols, D = db.dicts, tu = (c, i) => (C[c] && C[c][i] >= 0 ? D[c][C[c][i]] : null);
    const ma = i => k + String(i).padStart(7, '0'), rows = [];
    for (let i = 0; i < db.count; i++) {
      const r = { ma_dong: ma(i), du_an_vt_id: C.p[i] >= 0 ? C.p[i] + 1 : null, tep_id: C.f[i] >= 0 ? C.f[i] + 1 : null, ma_nrm2: C.n && C.n[i] >= 0 ? db.nrm2[C.n[i]][0] : null,
        ma_nhom: tu('g', i), ten_nhom: tu('gn', i), thong_so: C.spec[i] || null, so_ban_ghi_gop: C.dup ? C.dup[i] : 1 };
      for (const [a, b] of Object.entries(COT)) r[b] = tu(a, i);
      for (const [a, b] of Object.entries(GIA)) r[b] = C[a] ? C[a][i] : null;
      if (k === 'db') { r.nguon = r.nguon || 'Nội bộ'; delete r.ten_nhom; } else for (const c of CHI_DB) delete r[c];
      rows.push(r);
    }
    const dem = {}; for (const r of rows) dem[r.du_an_vt_id] = (dem[r.du_an_vt_id] || 0) + 1;
    const nhom = new Map(); for (let i = 0; i < db.count; i++) if (C.g[i] >= 0) nhom.set(D.g[C.g[i]], [tu('gn', i), tu('cu', i)]);
    bang[k] = { rows, nhom, meta: { dong: rows.length, moc: rows.filter((_, i) => (i + 1) % lo === 0).map(r => r.ma_dong), nrm2: db.nrm2,
      du_an: db.projects.map((p, i) => [i + 1, p[0], p[1], p[2], p[3], p[4], dem[i + 1] || 0]).sort((a, b) => b[6] - a[6] || a[0] - b[0]),
      chu_dau_tu: Object.fromEntries(db.projects.map(p => [p[0], p[5]])), tep: D.f.map((t, i) => [i + 1, t, 'thu muc\\' + t]), nam_goc: db.baseYear, tao_luc: db.built, dong_bo: dongBo } };
  }
  return {
    bang, so, dongBo, kho: new Map(),   // kho: tệp trong bucket dg-ban-nen (tên → Buffer / Blob)
    rpc(ten, ts) {
      if (ten === 'dg_tai_phien_ban') return { so: this.so, dong_bo: this.dongBo && this.dongBo.trang_thai };
      const b = bang[ts.p_khoi || 'db'];
      if (ten === 'dg_tai_meta') return b ? b.meta : { dong: 0, moc: [], nrm2: [], du_an: [], chu_dau_tu: {}, tep: [] };
      if (ten === 'dg_tai_nhom') { const v = [...bang.db.nhom]; return [v.map(x => x[0]), v.map(x => x[1][0]), v.map(x => x[1][1])]; }
      if (ten === 'dg_tai_dong') {
        const r = b.rows.filter(x => (ts.p_sau === null || x.ma_dong > ts.p_sau) && (ts.p_den === null || x.ma_dong <= ts.p_den));
        return Object.fromEntries(Object.keys(b.rows[0]).map(c => [c, r.length ? r.map(x => x[c]) : null]));   // json_agg của 0 dòng = null
      }
      throw Object.assign(new Error('hàm lạ ' + ten), { status: 404 });
    },
    phanTich: () => Object.entries(phanTich).map(([khoa, du_lieu]) => ({ khoa, du_lieu })),
  };
}
module.exports = { mayChu };
