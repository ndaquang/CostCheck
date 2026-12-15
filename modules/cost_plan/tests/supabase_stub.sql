-- Giả lập tối thiểu môi trường Supabase để chạy thử migration trên PostgreSQL thường (KHÔNG chạy trên Supabase thật):
-- vai trò anon / authenticated, auth.users, auth.uid(), is_admin() đọc claim JWT, bảng dxg_projects của module Điền giá BOQ.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create extension if not exists pgcrypto;
create schema if not exists auth;
grant usage on schema auth, public to anon, authenticated;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create or replace function public.is_admin() returns boolean language sql stable as
  $$ select coalesce(current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'role', '') = 'admin' $$;
grant execute on function public.is_admin() to anon, authenticated;
create table if not exists public.dxg_projects (
  id uuid primary key default gen_random_uuid(), name text not null, archived boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table public.dxg_projects enable row level security;
