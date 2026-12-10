begin;

-- Candidate signature is the acceptance event for the Offer. The explicit
-- Accept button remains idempotent for existing sessions, while this makes
-- the required signature-first flow authoritative on the server.
create or replace function public.record_letter_signature(p_letter uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
    letter public.letters;
    signer text;
begin
    select * into letter from public.letters where id = p_letter;
    if not found then raise exception 'This letter cannot be signed'; end if;
    perform 1 from public.candidates where id = letter.candidate_id for update;
    select * into letter from public.letters where id = p_letter for update;
    if public.current_company_signatory() then signer := 'Company';
    elsif public.current_candidate() = letter.candidate_id then
        signer := 'Candidate';
        if lower(trim(p_name)) is distinct from lower(trim(letter.details->>'name')) then
            raise exception 'Enter your name exactly as it appears on the issued letter';
        end if;
    else raise exception 'Authorized signatory access required' using errcode = '42501'; end if;
    if exists (select 1 from public.letter_signatures where letter_id = p_letter and signatory = signer and signer_id = auth.uid() and name = trim(p_name)) then return; end if;
    if letter.status <> 'Awaiting signature' or letter.pdf_path is null
        or coalesce(trim(p_name), '') ~ '[[:cntrl:]]'
        or (nullif(letter.details->>'expiry', '') is not null and letter.details->>'expiry' < to_char(current_date, 'YYYY-MM-DD'))
        or exists (select 1 from public.letters newer where newer.candidate_id = letter.candidate_id and newer.kind = letter.kind and newer.version > letter.version and newer.released_at is not null)
    then raise exception 'This letter cannot be signed'; end if;
    insert into public.letter_signatures (letter_id, signatory, signer_id, name) values (letter.id, signer, auth.uid(), trim(p_name));
    if signer = 'Candidate' and letter.kind = 'Offer' then
        update public.letters set accepted_at = coalesce(accepted_at, now()) where id = letter.id;
        update public.candidates set review_status = 'Offer Accepted' where id = letter.candidate_id;
    elsif signer = 'Candidate' and letter.kind = 'Appointment' then
        update public.candidates set review_status = 'Onboarded' where id = letter.candidate_id and review_status in ('Documents Verified', 'Selected');
    end if;
    insert into public.audit (candidate_id, action, actor, actor_id) values (letter.candidate_id, signer || ' signature recorded for ' || letter.kind || ' v' || letter.version, auth.jwt()->>'email', auth.uid());
end
$$;

revoke all on function public.record_letter_signature(uuid, text) from public, anon;
grant execute on function public.record_letter_signature(uuid, text) to authenticated;

commit;
