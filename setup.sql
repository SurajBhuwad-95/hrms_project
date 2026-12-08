-- Run once in Supabase SQL editor. HR accounts must be created in Authentication.
create table public.hr_users (id uuid primary key references auth.users(id));
alter table public.hr_users enable row level security;
create function public.is_hr() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from public.hr_users where id=auth.uid()) $$;
create table public.candidates(id uuid primary key, details jsonb not null, email text unique not null, owner uuid references auth.users(id), created_at timestamptz default now());
create table public.templates(id uuid primary key default gen_random_uuid(), kind text not null, employment text not null, path text not null, name text not null, created_at timestamptz default now(), unique(kind,employment));
create table public.letters(id uuid primary key default gen_random_uuid(), candidate_id uuid references public.candidates(id), kind text not null, version int not null, status text not null, path text not null, actor text, details jsonb not null, created_at timestamptz default now(), unique(candidate_id,kind,version));
create table public.documents(id uuid primary key default gen_random_uuid(), candidate_id uuid references public.candidates(id), kind text not null, path text not null, name text not null, created_at timestamptz default now());
create table public.audit(id uuid primary key default gen_random_uuid(), candidate_id uuid references public.candidates(id), action text not null, actor text, created_at timestamptz default now());
do $$ declare t text; begin foreach t in array array['candidates','templates','letters','documents'] loop execute format('alter table public.%I enable row level security',t); execute format('create policy hr_access on public.%I for all to authenticated using (public.is_hr()) with check (public.is_hr())',t); end loop; end $$;
alter table public.audit enable row level security;
create policy audit_read on public.audit for select to authenticated using(public.is_hr());
create policy audit_insert on public.audit for insert to authenticated with check(public.is_hr());
insert into storage.buckets(id,name,public) values('letters','letters',false);
create policy hr_storage on storage.objects for all to authenticated using(bucket_id='letters' and public.is_hr()) with check(bucket_id='letters' and public.is_hr());
-- After creating HR user in Authentication, replace UUID and execute:
-- insert into public.hr_users(id) values ('YOUR-HR-USER-UUID');
