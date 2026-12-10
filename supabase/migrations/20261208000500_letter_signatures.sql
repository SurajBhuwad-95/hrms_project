begin;

create table public.company_signatories (
    user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.company_signatories enable row level security;
revoke all on public.company_signatories from anon, authenticated;

alter table public.letters add column signed_path text unique
    check (split_part(signed_path, '/', 1) = candidate_id::text);
alter table public.letters add column signed_sha256 text check (signed_sha256 ~ '^[a-f0-9]{64}$');
alter table public.letters add constraint signed_letter_requires_file
    check (status <> 'Signed' or (signed_path is not null and signed_sha256 is not null));

create table public.letter_signatures (
    letter_id uuid not null references public.letters(id),
    signatory text not null check (signatory in ('Candidate', 'Company')),
    signer_id uuid references auth.users(id) on delete set null,
    name text not null check (length(name) between 2 and 120),
    signed_at timestamptz not null default now(),
    primary key (letter_id, signatory)
);
alter table public.letter_signatures enable row level security;
revoke all on public.letter_signatures from anon, authenticated;
grant select on public.letter_signatures to authenticated, service_role;
create policy staff_signature_read on public.letter_signatures for select to authenticated
    using ((select app_private.staff_role()) is not null);

create or replace function app_private.can_read_released_document(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.letters as l where l.candidate_id = (select public.current_candidate())
            and l.released_at is not null and p_path in (l.path, l.pdf_path, l.signed_path)
    )
$$;

create function public.current_company_signatory() returns boolean
language sql stable security definer set search_path = '' as $$
    select app_private.staff_role() is not null and exists (
        select 1 from public.company_signatories where user_id = (select auth.uid())
    )
$$;
revoke all on function public.current_company_signatory() from public, anon;
grant execute on function public.current_company_signatory() to authenticated;

create function public.my_signing()
returns table (letter_id uuid, candidate_signed_at timestamptz, signed_path text, can_sign boolean)
language sql stable security definer set search_path = '' as $$
    select l.id, s.signed_at, l.signed_path,
        l.status = 'Awaiting signature' and l.pdf_path is not null
        and (nullif(l.details->>'expiry', '') is null
            or l.details->>'expiry' >= to_char(current_date, 'YYYY-MM-DD'))
        and not exists (
            select 1 from public.letters as newer where newer.candidate_id = l.candidate_id
                and newer.kind = l.kind and newer.version > l.version and newer.released_at is not null
        )
    from public.letters as l left join public.letter_signatures as s
        on s.letter_id = l.id and s.signatory = 'Candidate'
    where l.candidate_id = (select public.current_candidate()) and l.released_at is not null
$$;
revoke all on function public.my_signing() from public, anon;
grant execute on function public.my_signing() to authenticated;

create function public.record_letter_signature(p_letter uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
    letter public.letters;
    signer text;
begin
    select * into letter from public.letters where id = p_letter;
    if not found then raise exception 'This letter cannot be signed'; end if;
    perform 1 from public.candidates where id = letter.candidate_id for update;
    select * into letter from public.letters where id = p_letter for update;
    if public.current_company_signatory() then
        signer := 'Company';
    elsif public.current_candidate() = letter.candidate_id then
        signer := 'Candidate';
        if lower(trim(p_name)) is distinct from lower(trim(letter.details->>'name')) then
            raise exception 'Enter your name exactly as it appears on the issued letter';
        end if;
    else
        raise exception 'Authorized signatory access required' using errcode = '42501';
    end if;
    if exists (
        select 1 from public.letter_signatures
        where letter_id = p_letter and signatory = signer and signer_id = auth.uid() and name = trim(p_name)
    ) then return; end if;
    if letter.status <> 'Awaiting signature' or letter.pdf_path is null
        or coalesce(trim(p_name), '') ~ '[[:cntrl:]]'
        or (nullif(letter.details->>'expiry', '') is not null
            and letter.details->>'expiry' < to_char(current_date, 'YYYY-MM-DD'))
        or exists (
            select 1 from public.letters as newer where newer.candidate_id = letter.candidate_id
                and newer.kind = letter.kind and newer.version > letter.version and newer.released_at is not null
        ) then raise exception 'This letter cannot be signed'; end if;
    insert into public.letter_signatures (letter_id, signatory, signer_id, name)
    values (p_letter, signer, auth.uid(), trim(p_name));
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (letter.candidate_id, signer || ' signature recorded for ' || letter.kind || ' v' || letter.version,
        auth.jwt()->>'email', auth.uid());
end
$$;
revoke all on function public.record_letter_signature(uuid, text) from public, anon;
grant execute on function public.record_letter_signature(uuid, text) to authenticated;

create function public.finalize_signed_letter(p_letter uuid, p_path text, p_sha256 text) returns text
language plpgsql security definer set search_path = '' as $$
declare
    letter public.letters;
begin
    select * into letter from public.letters where id = p_letter for update;
    if not found then raise exception 'Letter not found'; end if;
    if letter.signed_path is not null then return letter.signed_path; end if;
    if letter.status <> 'Awaiting signature' or letter.pdf_path is null
        or (select count(*) from public.letter_signatures where letter_id = p_letter) <> 2
        or p_path !~ ('^' || letter.candidate_id::text || '/[0-9a-f-]{36}-signed[.]pdf$')
        or not exists (select 1 from storage.objects where bucket_id = 'letters' and name = p_path)
    then raise exception 'An issued PDF and both signatures are required'; end if;
    update public.letters set status = 'Signed', signed_path = p_path, signed_sha256 = p_sha256
    where id = p_letter;
    return p_path;
end
$$;
revoke all on function public.finalize_signed_letter(uuid, text, text) from public, anon, authenticated;
grant execute on function public.finalize_signed_letter(uuid, text, text) to service_role;

drop policy staff_clean_unlinked_upload on storage.objects;
create policy staff_clean_unlinked_upload on storage.objects for delete to authenticated
    using (
        bucket_id = 'letters' and (select app_private.staff_role()) is not null
        and owner_id = (select auth.uid())::text
        and not exists (select 1 from public.documents as d where d.path = objects.name)
        and not exists (select 1 from public.letters as l where objects.name in (l.path, l.pdf_path, l.signed_path))
        and not exists (select 1 from public.templates as t where t.path = objects.name)
    );
commit;
