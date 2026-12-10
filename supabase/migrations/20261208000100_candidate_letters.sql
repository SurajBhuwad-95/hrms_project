begin;

create schema if not exists app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to authenticated;

create table public.hr_users (
    id uuid primary key references auth.users(id) on delete cascade,
    role text not null check (role in ('hr', 'admin'))
);
create table public.candidates (
    id uuid primary key default gen_random_uuid(),
    details jsonb not null check (jsonb_typeof(details) = 'object' and coalesce(trim(details->>'name'), '') <> ''),
    email text generated always as (lower(trim(details->>'email'))) stored not null unique
        check (email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
    owner uuid default auth.uid() references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
);
create table public.candidate_accounts (
    user_id uuid primary key references auth.users(id) on delete cascade,
    candidate_id uuid not null unique references public.candidates(id)
);
create table public.templates (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('Offer', 'Appointment')),
    employment text not null check (employment in ('Permanent', 'Contract', 'Deputation')),
    path text not null unique check (path ~ '^templates/[0-9a-f-]{36}[.]docx$'),
    name text not null,
    created_at timestamptz not null default now(),
    unique (kind, employment)
);
create table public.letters (
    id uuid primary key default gen_random_uuid(),
    candidate_id uuid not null references public.candidates(id),
    kind text not null check (kind in ('Offer', 'Appointment')),
    version integer not null check (version > 0),
    status text not null default 'Draft'
        check (status in ('Draft', 'Pending approval', 'Approved', 'Awaiting signature', 'Signed')),
    path text not null unique check (split_part(path, '/', 1) = candidate_id::text),
    pdf_path text unique check (split_part(pdf_path, '/', 1) = candidate_id::text),
    actor text,
    details jsonb not null check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now(),
    unique (candidate_id, kind, version)
);
create table public.documents (
    id uuid primary key default gen_random_uuid(),
    candidate_id uuid not null references public.candidates(id),
    kind text not null,
    path text not null unique check (split_part(path, '/', 1) = candidate_id::text),
    name text not null,
    created_at timestamptz not null default now()
);
create table public.audit (
    id uuid primary key default gen_random_uuid(),
    candidate_id uuid references public.candidates(id),
    action text not null,
    actor text,
    actor_id uuid,
    created_at timestamptz not null default now()
);

alter table public.hr_users enable row level security;
alter table public.candidates enable row level security;
alter table public.candidate_accounts enable row level security;
alter table public.templates enable row level security;
alter table public.letters enable row level security;
alter table public.documents enable row level security;
alter table public.audit enable row level security;

revoke all on public.hr_users, public.candidates, public.candidate_accounts,
    public.templates, public.letters, public.documents, public.audit from anon, authenticated;
grant select on public.candidates, public.letters, public.templates, public.documents, public.audit to authenticated;
grant insert (id, details), update (details) on public.candidates to authenticated;
grant insert (candidate_id, kind, path, name) on public.documents to authenticated;
grant insert (kind, employment, path, name), update (path, name) on public.templates to authenticated;

create function app_private.staff_role() returns text
language sql stable security definer set search_path = '' as $$
    select role from public.hr_users where id = (select auth.uid())
$$;
revoke all on function app_private.staff_role() from public;
grant execute on function app_private.staff_role() to authenticated;

create function public.current_staff_role() returns text
language sql stable security invoker set search_path = '' as $$
    select app_private.staff_role()
$$;
revoke all on function public.current_staff_role() from public, anon;
grant execute on function public.current_staff_role() to authenticated;

create policy staff_candidate_read on public.candidates for select to authenticated
    using ((select app_private.staff_role()) is not null);
create policy staff_candidate_insert on public.candidates for insert to authenticated
    with check ((select app_private.staff_role()) is not null and owner = (select auth.uid()));
create policy staff_candidate_update on public.candidates for update to authenticated
    using ((select app_private.staff_role()) is not null)
    with check ((select app_private.staff_role()) is not null);
create policy staff_letter_read on public.letters for select to authenticated
    using ((select app_private.staff_role()) is not null);
create policy staff_template_read on public.templates for select to authenticated
    using ((select app_private.staff_role()) is not null);
create policy admin_template_insert on public.templates for insert to authenticated
    with check ((select app_private.staff_role()) = 'admin' and exists (
        select 1 from storage.objects as o where o.bucket_id = 'letters'
            and o.name = templates.path and o.owner_id = (select auth.uid())::text
    ));
create policy admin_template_update on public.templates for update to authenticated
    using ((select app_private.staff_role()) = 'admin')
    with check ((select app_private.staff_role()) = 'admin' and exists (
        select 1 from storage.objects as o where o.bucket_id = 'letters'
            and o.name = templates.path and o.owner_id = (select auth.uid())::text
    ));
create policy staff_document_read on public.documents for select to authenticated
    using ((select app_private.staff_role()) is not null);
create policy staff_document_insert on public.documents for insert to authenticated
    with check ((select app_private.staff_role()) is not null and exists (
        select 1 from storage.objects as o where o.bucket_id = 'letters'
            and o.name = documents.path and o.owner_id = (select auth.uid())::text
    ));
create policy staff_audit_read on public.audit for select to authenticated
    using ((select app_private.staff_role()) is not null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('letters', 'letters', false, 10485760, array[
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

create policy staff_read_letters on storage.objects for select to authenticated
    using (bucket_id = 'letters' and (select app_private.staff_role()) is not null);
create policy staff_upload_letters on storage.objects for insert to authenticated
    with check (bucket_id = 'letters' and (
        ((select app_private.staff_role()) = 'admin' and name ~ '^templates/[0-9a-f-]{36}[.]docx$')
        or ((select app_private.staff_role()) is not null and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}-[^/]+$'
            and exists (select 1 from public.candidates as c where c.id::text = split_part(name, '/', 1)))
    ));
create policy staff_clean_unlinked_upload on storage.objects for delete to authenticated
    using (
        bucket_id = 'letters' and (select app_private.staff_role()) is not null
        and owner_id = (select auth.uid())::text
        and not exists (select 1 from public.documents as d where d.path = objects.name)
        and not exists (select 1 from public.letters as l where objects.name in (l.path, l.pdf_path))
        and not exists (select 1 from public.templates as t where t.path = objects.name)
    );

create function app_private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid;
    event text;
begin
    case tg_table_name
        when 'candidates' then
            candidate := new.id;
            event := case when tg_op = 'INSERT' then 'Candidate created' else 'Candidate edited' end;
        when 'letters' then
            candidate := new.candidate_id;
            event := new.kind || ' v' || new.version || ' ' ||
                case when tg_op = 'INSERT' then 'generated' else new.status end;
        when 'documents' then
            candidate := new.candidate_id;
            event := 'Document added';
        when 'templates' then event := new.kind || ' template updated';
    end case;
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (candidate, event, auth.jwt()->>'email', auth.uid());
    return new;
end
$$;
revoke all on function app_private.audit_change() from public;
create trigger candidate_audit after insert or update on public.candidates
    for each row execute function app_private.audit_change();
create trigger letter_audit after insert or update of status on public.letters
    for each row execute function app_private.audit_change();
create trigger document_audit after insert on public.documents
    for each row execute function app_private.audit_change();
create trigger template_audit after insert or update on public.templates
    for each row execute function app_private.audit_change();

create function public.save_letter(
    p_candidate uuid, p_kind text, p_previous uuid, p_path text, p_details jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    previous public.letters;
    saved uuid;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    perform 1 from public.candidates where id = p_candidate for update;
    if not found then raise exception 'Candidate not found'; end if;
    select * into previous from public.letters where candidate_id = p_candidate and kind = p_kind
        order by version desc limit 1;
    if previous.id is distinct from p_previous then
        raise exception 'The letter version changed. Refresh before trying again.' using errcode = '40001';
    end if;
    if p_path !~ ('^' || p_candidate::text || '/[0-9a-f-]{36}-[^/]+[.]docx$')
       or not exists (
            select 1 from storage.objects where bucket_id = 'letters' and name = p_path
                and owner_id = auth.uid()::text
       ) then
        raise exception 'The Word upload is missing';
    end if;
    insert into public.letters (candidate_id, kind, version, path, actor, details)
    values (p_candidate, p_kind, coalesce(previous.version, 0) + 1, p_path, auth.jwt()->>'email', p_details)
    returning id into saved;
    return saved;
end
$$;
revoke all on function public.save_letter(uuid, text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_letter(uuid, text, uuid, text, jsonb) to authenticated;

create function public.transition_letters(p_ids uuid[], p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
    staff text := app_private.staff_role();
    target public.letters;
    letter_id uuid;
begin
    if staff is null or (p_status = 'Approved' and staff <> 'admin') then
        raise exception 'Insufficient permission for this action' using errcode = '42501';
    end if;
    if coalesce(cardinality(p_ids), 0) < 1 or cardinality(p_ids) > 2 then
        raise exception 'Select one or two letters';
    end if;
    for letter_id in select unnest(p_ids) order by 1 loop
        select * into target from public.letters where id = letter_id;
        if not found then raise exception 'Letter not found'; end if;
        perform 1 from public.candidates where id = target.candidate_id for update;
        select * into target from public.letters where id = letter_id for update;
        if exists (select 1 from public.letters where candidate_id = target.candidate_id
                   and kind = target.kind and version > target.version) then
            raise exception 'Only the current version can change status';
        end if;
        if (target.status = 'Draft' and p_status = 'Pending approval')
           or (target.status = 'Pending approval' and p_status = 'Approved') then
            update public.letters set status = p_status where id = letter_id;
        else
            raise exception 'Invalid letter status change';
        end if;
    end loop;
end
$$;
revoke all on function public.transition_letters(uuid[], text) from public, anon;
grant execute on function public.transition_letters(uuid[], text) to authenticated;

commit;
