begin;

create or replace function public.queue_automatic_letter_mail(p_portal text) returns void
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
                and (e.submitted_at <= now() - interval '24 hours'
                    or l.details->>'expiry' = to_char(current_date + 1, 'YYYY-MM-DD'))
        )
    )
    on conflict (letter_ids, purpose) where purpose <> 'letters' do nothing
$$;
alter function public.my_letters() set timezone to 'Asia/Kolkata';
alter function public.my_signing() set timezone to 'Asia/Kolkata';
alter function public.record_letter_signature(uuid, text) set timezone to 'Asia/Kolkata';
alter function public.queue_automatic_letter_mail(text) set timezone to 'Asia/Kolkata';

commit;
