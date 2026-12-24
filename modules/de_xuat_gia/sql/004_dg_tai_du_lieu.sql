-- App web đọc thẳng CSDL đơn giá (các bảng dg_*) thay cho gói .dgbw.
-- Ba hàm CHỈ ĐỌC, SECURITY INVOKER: vẫn qua RLS is_admin() của từng bảng, tài khoản không phải admin nhận kết quả rỗng.
-- Vì sao dùng hàm thay cho đọc bảng qua REST: REST trả tối đa 1.000 dòng mỗi lần gọi và lặp tên cột ở từng dòng;
-- hàm trả 10.000 dòng mỗi lần, dạng cột, nên tải ~190.000 dòng chỉ khoảng 20 lần gọi.
-- p_khoi: 'db' = Nội bộ + CTG đã làm sạch (dg_don_gia); 'doithu' = đối thủ (dg_goc_doi_thu, chỉ dòng đã có nhóm đại diện).

-- Thông tin chung của một khối: số dòng, mốc chia lô, danh mục NRM2, dự án, file nguồn, năm gốc, lần đồng bộ gần nhất
-- (tách nhánh theo khối để mốc chia lô chỉ đọc chỉ mục khóa chính; bình thường dưới 0,5 giây, hạn của API là 8 giây)
create or replace function public.dg_tai_meta(p_khoi text, p_n integer default 10000)
returns json language plpgsql stable security invoker set search_path = '' as $f$
declare
  v_kq json; v_moc json; v_dong bigint; v_n integer := greatest(1000, least(p_n, 20000));
  v_da integer[]; v_tep integer[]; v_sl bigint[];   -- từng cặp dự án × file nguồn và số dòng
begin
  if p_khoi = 'db' then
    select count(*), json_agg(ma_dong order by r) filter (where r % v_n = 0) into v_dong, v_moc
      from (select ma_dong, row_number() over (order by ma_dong) r from public.dg_don_gia) s;
    select array_agg(x.du_an_vt_id), array_agg(x.tep_id), array_agg(x.n) into v_da, v_tep, v_sl
      from (select du_an_vt_id, tep_id, count(*) n from public.dg_don_gia group by 1, 2) x;
  elsif p_khoi = 'doithu' then
    select count(*), json_agg(ma_dong order by r) filter (where r % v_n = 0) into v_dong, v_moc
      from (select d.ma_dong, row_number() over (order by d.ma_dong) r from public.dg_goc_doi_thu d join public.dg_doi_thu_nhom g on g.ma_dong = d.ma_dong) s;
    select array_agg(x.du_an_vt_id), array_agg(x.tep_id), array_agg(x.n) into v_da, v_tep, v_sl
      from (select d.du_an_vt_id, d.tep_id, count(*) n from public.dg_goc_doi_thu d join public.dg_doi_thu_nhom g on g.ma_dong = d.ma_dong group by 1, 2) x;
  else raise exception 'Khối không hợp lệ: %', p_khoi;
  end if;
  select json_build_object(
    'dong', v_dong,
    'moc', coalesce(v_moc, '[]'::json),
    'nrm2', (select coalesce(json_agg(json_build_array(ma, ten, nhom_lon) order by ma), '[]'::json) from public.dg_nrm2),
    'du_an', (select coalesce(json_agg(json_build_array(a.id, a.ma_da, a.ten_du_an, a.loai_hinh, a.tinh_tp, a.tinh_tp_2025, x.n) order by x.n desc, a.id), '[]'::json)
              from (select u.da, sum(u.n)::bigint n from unnest(v_da, v_sl) u(da, n) group by 1) x join public.dg_du_an_vi_tri a on a.id = x.da),
    'chu_dau_tu', (select coalesce(json_object_agg(ma_da, chu_dau_tu), '{}'::json) from public.dg_dm_du_an
                   where chu_dau_tu is not null and goi = case p_khoi when 'db' then 'noi_bo' else 'doi_thu' end),
    'tep', (select coalesce(json_agg(json_build_array(f.id, f.ten, f.duong_dan) order by f.id), '[]'::json)
            from public.dg_tep_nguon f where f.id = any (v_tep)),
    'nam_goc', (select du_lieu from public.dg_phan_tich where khoa = 'baseYear'),
    'tao_luc', (select du_lieu from public.dg_phan_tich where khoa = 'built'),
    'dong_bo', (select json_build_object('trang_thai', trang_thai, 'bat_dau', bat_dau, 'ket_thuc', ket_thuc) from public.dg_dong_bo order by id desc limit 1)
  ) into v_kq;
  return v_kq;
end $f$;

-- Nhóm đại diện: [[mã nhóm…], [tên nhóm…], [đơn vị quy đổi…]]
create or replace function public.dg_tai_nhom()
returns json language sql stable security invoker set search_path = '' as $f$
  select json_build_array(coalesce(json_agg(ma_nhom), '[]'::json), coalesce(json_agg(ten_nhom), '[]'::json), coalesce(json_agg(don_vi_quy_doi), '[]'::json))
  from public.dg_nhom_dai_dien
$f$;

-- Một lô dòng đơn giá có mã trong (p_sau, p_den], dạng cột: { ma_dong: […], ten_cong_viec: […], … }. null = không giới hạn đầu đó.
create or replace function public.dg_tai_dong(p_khoi text, p_sau text default null, p_den text default null)
returns json language plpgsql stable security invoker set search_path = '' as $f$
declare v_kq json;
begin
  if p_khoi = 'db' then
    select json_build_object(
      'ma_dong', json_agg(d.ma_dong), 'nguon', json_agg(d.nguon), 'trang_thai', json_agg(d.trang_thai), 'ly_do_review', json_agg(d.ly_do_review),
      'nam', json_agg(d.nam), 'du_an_vt_id', json_agg(d.du_an_vt_id), 'nha_thau', json_agg(d.nha_thau), 'ma_nrm2', json_agg(d.ma_nrm2),
      'nguon_phan_loai_nrm2', json_agg(d.nguon_phan_loai_nrm2), 'loai_cong_viec', json_agg(d.loai_cong_viec), 'cau_kien', json_agg(d.cau_kien),
      'ma_hieu_goc', json_agg(d.ma_hieu_goc), 'ma_cong_tac_ctg', json_agg(d.ma_cong_tac_ctg), 'ma_nhom', json_agg(d.ma_nhom),
      'ten_cong_viec', json_agg(d.ten_cong_viec), 'ten_cong_viec_goc', json_agg(d.ten_cong_viec_goc), 'vi_tri', json_agg(d.vi_tri),
      'vat_tu_chuan_hoa', json_agg(d.vat_tu_chuan_hoa), 'don_vi', json_agg(d.don_vi), 'dg_vat_lieu', json_agg(d.dg_vat_lieu),
      'dg_nhan_cong', json_agg(d.dg_nhan_cong), 'dg_may', json_agg(d.dg_may), 'dg_tong_hop', json_agg(d.dg_tong_hop), 'tien_te', json_agg(d.tien_te),
      'dg_quy_doi', json_agg(d.dg_quy_doi), 'dg_2026', json_agg(d.dg_2026), 'thong_so', json_agg(d.thong_so), 'hang_muc_cha', json_agg(d.hang_muc_cha),
      'canh_bao_gia', json_agg(d.canh_bao_gia), 'phan_loai_ngoai_lai', json_agg(d.phan_loai_ngoai_lai), 'kiem_tra_kl_dg', json_agg(d.kiem_tra_kl_dg),
      'so_ban_ghi_gop', json_agg(d.so_ban_ghi_gop), 'tep_id', json_agg(d.tep_id), 'sheet', json_agg(d.sheet), 'dong', json_agg(d.dong)
    ) into v_kq
    from (select * from public.dg_don_gia t where (p_sau is null or t.ma_dong > p_sau) and (p_den is null or t.ma_dong <= p_den) order by t.ma_dong) d;
  elsif p_khoi = 'doithu' then
    select json_build_object(
      'ma_dong', json_agg(d.ma_dong), 'nam', json_agg(d.nam), 'du_an_vt_id', json_agg(d.du_an_vt_id), 'nha_thau', json_agg(d.nha_thau),
      'ma_nrm2', json_agg(d.ma_nrm2), 'loai_cong_viec', json_agg(d.loai_cong_viec), 'cau_kien', json_agg(d.cau_kien),
      'ma_hieu_goc', json_agg(d.ma_hieu_goc), 'ma_nhom', json_agg(d.ma_nhom), 'ten_nhom', json_agg(d.ten_nhom),
      'ten_cong_viec', json_agg(d.ten_cong_viec), 'ten_cong_viec_goc', json_agg(d.mo_ta_goc), 'don_vi', json_agg(d.don_vi),
      'dg_vat_lieu', json_agg(d.dg_vat_lieu), 'dg_nhan_cong', json_agg(d.dg_nhan_cong), 'dg_may', json_agg(d.dg_may),
      'dg_tong_hop', json_agg(d.dg_tong_hop), 'tien_te', json_agg(d.tien_te), 'dg_2026', json_agg(d.dg_2026), 'thong_so', json_agg(d.thong_so),
      'hang_muc_cha', json_agg(d.hang_muc_cha), 'canh_bao_gia', json_agg(d.canh_bao_gia), 'kiem_tra_kl_dg', json_agg(d.kiem_tra_kl_dg),
      'so_ban_ghi_gop', json_agg(d.so_ban_ghi_gop), 'tep_id', json_agg(d.tep_id), 'sheet', json_agg(d.sheet), 'dong', json_agg(d.dong)
    ) into v_kq
    from (select t.*, g.ma_nhom, g.ten_nhom, g.dg_2026 from public.dg_goc_doi_thu t join public.dg_doi_thu_nhom g on g.ma_dong = t.ma_dong
          where (p_sau is null or t.ma_dong > p_sau) and (p_den is null or t.ma_dong <= p_den) order by t.ma_dong) d;
  else raise exception 'Khối không hợp lệ: %', p_khoi;
  end if;
  return v_kq;
end $f$;

revoke all on function public.dg_tai_meta(text, integer), public.dg_tai_nhom(), public.dg_tai_dong(text, text, text) from public, anon;
grant execute on function public.dg_tai_meta(text, integer), public.dg_tai_nhom(), public.dg_tai_dong(text, text, text) to authenticated;
