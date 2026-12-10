begin;

create table public.letter_email (
    id uuid primary key,
    candidate_id uuid not null references public.candidates(id),
    letter_ids uuid[] not null check (cardinality(letter_ids) between 1 and 2),
    recipient text not null,
    cc text,
    subject text not null check (length(subject) between 1 and 200),
    body text not null check (length(body) between 1 and 10000),
    actor_id uuid references auth.users(id) on delete set null,
    status text not null default 'Queued' check (status in ('Queued', 'Sending', 'Submitted', 'Failed', 'Unknown')),
    created_at timestamptz not null default now()
);
alter table public.letter_email enable row level security;
revoke all on public.letter_email from anon, authenticated;
grant select on public.letter_email to authenticated;
grant select, update on public.letter_email to service_role;
create policy staff_email_read on public.letter_email for select to authenticated
    using ((select app_private.staff_role()) is not null);

create function public.queue_letter_email(
    p_id uuid, p_ids uuid[], p_cc text, p_subject text, p_body text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid;
    target_email text;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    if coalesce(cardinality(p_ids), 0) not between 1 and 2 then
        raise exception 'Select one or two issued letters';
    end if;
    if p_subject ~ '[[:cntrl:]]' or coalesce(p_cc, '') ~ '[[:cntrl:]]'
        or (nullif(p_cc, '') is not null and p_cc !~ '^[^[:space:],;@]+@[^[:space:],;@]+[.][^[:space:],;@]+$') then
        raise exception 'Enter a valid subject and a single CC address';
    end if;
    select candidate_id into candidate from public.letters where id = p_ids[1];
    select email into target_email from public.candidates where id = candidate for update;
    if not found or cardinality(p_ids) <> (
        select count(*) from public.letters as l where l.id = any(p_ids)
            and l.candidate_id = candidate and l.released_at is not null
            and not exists (
                select 1 from public.letters as newer where newer.candidate_id = candidate
                    and newer.kind = l.kind and newer.version > l.version and newer.released_at is not null
            )
    ) then
        raise exception 'Choose issued letters for the same candidate';
    end if;
    insert into public.letter_email (id, candidate_id, letter_ids, recipient, cc, subject, body, actor_id)
    values (p_id, candidate, p_ids, target_email, nullif(p_cc, ''), trim(p_subject), trim(p_body), auth.uid())
    on conflict (id) do nothing;
    if not exists (
        select 1 from public.letter_email where id = p_id and actor_id = auth.uid()
            and candidate_id = candidate and letter_ids = p_ids and cc is not distinct from nullif(p_cc, '')
            and subject = trim(p_subject) and body = trim(p_body)
    ) then raise exception 'The email request identifier is already in use'; end if;
    return p_id;
end
$$;
revoke all on function public.queue_letter_email(uuid, uuid[], text, text, text) from public, anon;
grant execute on function public.queue_letter_email(uuid, uuid[], text, text, text) to authenticated;

create function app_private.audit_email_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if new.status <> old.status and new.status in ('Submitted', 'Failed', 'Unknown') then
        insert into public.audit (candidate_id, action, actor, actor_id)
        values (new.candidate_id, 'Letter email ' || lower(new.status),
            (select email from auth.users where id = new.actor_id), new.actor_id);
    end if;
    return new;
end
$$;
revoke all on function app_private.audit_email_status() from public;
create trigger letter_email_audit after update of status on public.letter_email
    for each row execute function app_private.audit_email_status();

commit;
