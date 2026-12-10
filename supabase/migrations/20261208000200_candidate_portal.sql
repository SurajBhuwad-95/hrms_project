begin;

alter table public.letters add column released_at timestamptz;
alter table public.letters add column accepted_at timestamptz;
alter table public.letters add constraint acceptance_requires_release
    check (accepted_at is null or released_at is not null);

create function public.current_candidate() returns uuid
language sql stable security definer set search_path = '' as $$
    select a.candidate_id
    from public.candidate_accounts as a
    join public.candidates as c on c.id = a.candidate_id
    join auth.users as u on u.id = a.user_id
    where a.user_id = (select auth.uid()) and u.email_confirmed_at is not null
        and lower(u.email) = c.email
$$;
revoke all on function public.current_candidate() from public, anon;
grant execute on function public.current_candidate() to authenticated;

create function public.link_candidate_account(p_candidate uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
    account uuid;
begin
    if app_private.staff_role() is distinct from 'admin' then
        raise exception 'Admin access required' using errcode = '42501';
    end if;
    perform 1 from public.candidates where id = p_candidate for update;
    if not found then raise exception 'Candidate not found'; end if;
    select u.id into strict account
    from auth.users as u join public.candidates as c on lower(u.email) = c.email
    where c.id = p_candidate and u.email_confirmed_at is not null
        and not exists (select 1 from public.hr_users as staff where staff.id = u.id);
    insert into public.candidate_accounts (user_id, candidate_id) values (account, p_candidate)
        on conflict (candidate_id) do nothing;
    if not exists (
        select 1 from public.candidate_accounts where candidate_id = p_candidate and user_id = account
    ) then
        raise exception 'A different account is already linked. Ask an administrator to review it.';
    end if;
    if found then
        insert into public.audit (candidate_id, action, actor, actor_id)
        values (p_candidate, 'Candidate portal account linked', auth.jwt()->>'email', auth.uid());
    end if;
exception
    when no_data_found then raise exception 'Create and verify a candidate login with the registered email first';
    when too_many_rows then raise exception 'More than one verified account has the registered email';
end
$$;
revoke all on function public.link_candidate_account(uuid) from public, anon;
grant execute on function public.link_candidate_account(uuid) to authenticated;

create function public.publish_letter(p_letter uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    select candidate_id into candidate from public.letters where id = p_letter;
    perform 1 from public.candidates where id = candidate for update;
    if not found then raise exception 'Letter not found'; end if;
    if not exists (
        select 1 from public.candidate_accounts as a
        join auth.users as u on u.id = a.user_id
        join public.candidates as c on c.id = a.candidate_id
        where c.id = candidate and u.email_confirmed_at is not null and lower(u.email) = c.email
    ) then
        raise exception 'Link the candidate’s verified account before publishing';
    end if;
    update public.letters as l set released_at = now(), status = 'Awaiting signature'
    where l.id = p_letter and l.status = 'Approved' and l.released_at is null
        and not exists (
            select 1 from public.letters as newer
            where newer.candidate_id = candidate and newer.kind = l.kind and newer.version > l.version
        );
    if not found then raise exception 'Only the latest approved version can be published'; end if;
end
$$;
revoke all on function public.publish_letter(uuid) from public, anon;
grant execute on function public.publish_letter(uuid) to authenticated;

create function app_private.can_read_released_document(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.letters as l where l.candidate_id = (select public.current_candidate())
            and l.released_at is not null and p_path in (l.path, l.pdf_path)
    )
$$;
revoke all on function app_private.can_read_released_document(text) from public, anon;
grant execute on function app_private.can_read_released_document(text) to authenticated;
create policy candidate_released_documents on storage.objects for select to authenticated
    using (bucket_id = 'letters' and app_private.can_read_released_document(name));

create function public.my_letters()
returns table (
    id uuid, kind text, version integer, path text, pdf_path text,
    released_at timestamptz, accepted_at timestamptz, deadline text, can_accept boolean
)
language sql stable security definer set search_path = '' as $$
    select l.id, l.kind, l.version, l.path, l.pdf_path, l.released_at, l.accepted_at,
        nullif(l.details->>'expiry', ''),
        l.accepted_at is null and l.kind = 'Offer' and (
            nullif(l.details->>'expiry', '') is null or
            l.details->>'expiry' >= to_char(current_date, 'YYYY-MM-DD')
        ) and not exists (
            select 1 from public.letters as newer
            where newer.candidate_id = l.candidate_id and newer.kind = l.kind
                and newer.version > l.version and newer.released_at is not null
        )
    from public.letters as l
    where l.candidate_id = (select public.current_candidate()) and l.released_at is not null
    order by l.released_at desc, l.id
$$;
revoke all on function public.my_letters() from public, anon;
grant execute on function public.my_letters() to authenticated;

create function public.accept_offer(p_letter uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
    candidate uuid := public.current_candidate();
    accepted timestamptz;
begin
    if candidate is null then
        raise exception 'Verified candidate access required' using errcode = '42501';
    end if;
    perform 1 from public.candidates where id = candidate for update;
    select accepted_at into accepted from public.letters where id = p_letter and candidate_id = candidate;
    if accepted is not null then return accepted; end if;
    if not exists (select 1 from public.my_letters() where id = p_letter and can_accept) then
        raise exception 'This offer is unavailable for acceptance';
    end if;
    update public.letters set accepted_at = now() where id = p_letter returning accepted_at into accepted;
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (candidate, 'Candidate accepted Offer v' ||
        (select version from public.letters where id = p_letter), auth.jwt()->>'email', auth.uid());
    return accepted;
end
$$;
revoke all on function public.accept_offer(uuid) from public, anon;
grant execute on function public.accept_offer(uuid) to authenticated;

commit;
