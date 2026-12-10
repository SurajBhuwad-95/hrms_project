begin;

alter table public.letter_email add column purpose text not null default 'letters'
    check (purpose in ('letters', 'reminder', 'signed'));
alter table public.letter_email add column submitted_at timestamptz;
alter table public.letter_email drop constraint letter_email_status_check;
alter table public.letter_email add constraint letter_email_status_check
    check (status in ('Queued', 'Sending', 'Submitted', 'Failed', 'Unknown', 'Skipped'));
create unique index one_automatic_email_per_version
    on public.letter_email (letter_ids, purpose) where purpose <> 'letters';

create function app_private.set_email_submitted_at() returns trigger
language plpgsql set search_path = '' as $$
begin
    if new.status = 'Submitted' and old.status <> 'Submitted' then new.submitted_at := now(); end if;
    return new;
end
$$;
revoke all on function app_private.set_email_submitted_at() from public;
create trigger email_submitted_at before update of status on public.letter_email
    for each row execute function app_private.set_email_submitted_at();

create function public.queue_automatic_letter_mail(p_portal text) returns void
language sql security definer set search_path = '' as $$
    insert into public.letter_email (id, candidate_id, letter_ids, recipient, subject, body, purpose)
    select gen_random_uuid(), l.candidate_id, array[l.id], c.email,
        case when l.status = 'Signed' then 'Your signed letter is available' else 'Reminder to sign your letter' end,
        case when l.status = 'Signed' then 'Both signatures have been recorded. Download your signed letter at '
            else 'Please sign in to review and sign your issued letter at ' end || p_portal || '.',
        case when l.status = 'Signed' then 'signed' else 'reminder' end
    from public.letters as l
    join public.candidates as c on c.id = l.candidate_id
    join public.candidate_accounts as a on a.candidate_id = c.id
    join auth.users as u on u.id = a.user_id and lower(u.email) = c.email and u.email_confirmed_at is not null
    where l.status = 'Signed' or (
        l.status = 'Awaiting signature' and l.pdf_path is not null
        and coalesce(nullif(l.details->>'expiry', ''), '9999-12-31') >= to_char(current_date, 'YYYY-MM-DD')
        and not exists (select 1 from public.letter_signatures as s where s.letter_id = l.id and s.signatory = 'Candidate')
        and not exists (
            select 1 from public.letters as newer where newer.candidate_id = c.id and newer.kind = l.kind
                and newer.version > l.version and newer.released_at is not null
        )
        and exists (
            select 1 from public.letter_email as e where l.id = any(e.letter_ids) and e.purpose = 'letters'
                and e.status = 'Submitted' and e.recipient = c.email
                and (e.submitted_at <= now() - interval '3 days'
                    or l.details->>'expiry' = to_char(current_date + 1, 'YYYY-MM-DD'))
        )
    )
    on conflict (letter_ids, purpose) where purpose <> 'letters' do nothing
$$;
revoke all on function public.queue_automatic_letter_mail(text) from public, anon, authenticated;
grant execute on function public.queue_automatic_letter_mail(text) to service_role;

commit;
