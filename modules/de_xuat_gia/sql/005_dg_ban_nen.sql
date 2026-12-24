-- Bản nén dựng sẵn của CSDL đơn giá, để mở app không phải đọc lại ~180.000 dòng từ các bảng mỗi lần.
-- • dg_phien_ban: một dòng duy nhất, số phiên bản tăng mỗi khi các bảng mà app đọc có thay đổi (trigger theo câu lệnh).
-- • Kho lưu trữ riêng tư 'dg-ban-nen': tệp v1/<khối>.<phiên bản>-<trạng thái đồng bộ>.json.gz do trình duyệt admin tạo ở lần mở đầu tiên
--   sau khi dữ liệu đổi. Dữ liệu không đổi thì mọi lần mở sau chỉ tải tệp này. Quyền: chỉ admin (is_admin()).

create table if not exists public.dg_phien_ban (
  id smallint primary key default 1 check (id = 1),
  so bigint not null default 1,
  luc timestamptz not null default now()
);
insert into public.dg_phien_ban (id) values (1) on conflict do nothing;
alter table public.dg_phien_ban enable row level security;
revoke all on public.dg_phien_ban from public, anon, authenticated;
grant select, update on public.dg_phien_ban to authenticated;
drop policy if exists dg_phien_ban_admin_doc on public.dg_phien_ban;
create policy dg_phien_ban_admin_doc on public.dg_phien_ban for select to authenticated using ((select public.is_admin()));
drop policy if exists dg_phien_ban_admin_sua on public.dg_phien_ban;
create policy dg_phien_ban_admin_sua on public.dg_phien_ban for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Cập nhật dòng (không dùng sequence): số mới chỉ hiện ra cùng lúc với dữ liệu mới khi giao dịch hoàn tất,
-- nên không có lúc nào đọc được "số mới, dữ liệu cũ".
create or replace function public.dg_tang_phien_ban() returns trigger
language plpgsql security invoker set search_path = '' as $f$
begin
  update public.dg_phien_ban set so = so + 1, luc = now() where id = 1;
  return null;
end $f$;
revoke all on function public.dg_tang_phien_ban() from public, anon;
grant execute on function public.dg_tang_phien_ban() to authenticated, service_role;

do $$
declare b text;
begin
  foreach b in array array['dg_don_gia', 'dg_nhom_dai_dien', 'dg_goc_doi_thu', 'dg_doi_thu_nhom', 'dg_nrm2', 'dg_du_an_vi_tri', 'dg_dm_du_an', 'dg_tep_nguon', 'dg_phan_tich'] loop
    execute format('drop trigger if exists dg_tang_phien_ban on public.%I', b);
    execute format('create trigger dg_tang_phien_ban after insert or update or delete or truncate on public.%I for each statement execute function public.dg_tang_phien_ban()', b);
  end loop;
end $$;

-- Phiên bản hiện tại + trạng thái lần đồng bộ gần nhất (null = chưa có lần nào)
create or replace function public.dg_tai_phien_ban()
returns json language sql stable security invoker set search_path = '' as $f$
  select json_build_object('so', (select so from public.dg_phien_ban where id = 1),
                           'dong_bo', (select trang_thai from public.dg_dong_bo order by id desc limit 1))
$f$;
revoke all on function public.dg_tai_phien_ban() from public, anon;
grant execute on function public.dg_tai_phien_ban() to authenticated;

-- Máy chủ nguội đọc bảng lớn có thể quá hạn 8 giây mặc định của API; các hàm này chỉ chạy khi cần dựng lại bản nén.
alter function public.dg_tai_meta(text, integer) set statement_timeout = '60s';
alter function public.dg_tai_nhom() set statement_timeout = '60s';
alter function public.dg_tai_dong(text, text, text) set statement_timeout = '60s';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dg-ban-nen', 'dg-ban-nen', false, 52428800, array['application/gzip']) on conflict (id) do nothing;
drop policy if exists dg_ban_nen_doc on storage.objects;
create policy dg_ban_nen_doc on storage.objects for select to authenticated using (bucket_id = 'dg-ban-nen' and (select public.is_admin()));
drop policy if exists dg_ban_nen_them on storage.objects;
create policy dg_ban_nen_them on storage.objects for insert to authenticated with check (bucket_id = 'dg-ban-nen' and (select public.is_admin()));
drop policy if exists dg_ban_nen_sua on storage.objects;
create policy dg_ban_nen_sua on storage.objects for update to authenticated using (bucket_id = 'dg-ban-nen' and (select public.is_admin())) with check (bucket_id = 'dg-ban-nen' and (select public.is_admin()));
drop policy if exists dg_ban_nen_xoa on storage.objects;
create policy dg_ban_nen_xoa on storage.objects for delete to authenticated using (bucket_id = 'dg-ban-nen' and (select public.is_admin()));
