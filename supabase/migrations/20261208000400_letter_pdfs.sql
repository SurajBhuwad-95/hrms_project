begin;

create function public.attach_letter_pdf(p_letter uuid, p_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare
    letter public.letters;
begin
    if app_private.staff_role() is null then
        raise exception 'Staff access required' using errcode = '42501';
    end if;
    select * into letter from public.letters where id = p_letter for update;
    if not found then raise exception 'Letter not found'; end if;
    if letter.pdf_path is not null then return letter.pdf_path; end if;
    if letter.status <> 'Draft' then raise exception 'Archive PDFs before submitting the draft'; end if;
    if p_path !~ ('^' || letter.candidate_id::text || '/[0-9a-f-]{36}-[^/]+[.]pdf$')
        or not exists (
            select 1 from storage.objects where bucket_id = 'letters' and name = p_path
                and owner_id = auth.uid()::text
        ) then
        raise exception 'The PDF upload is missing';
    end if;
    update public.letters set pdf_path = p_path where id = p_letter;
    insert into public.audit (candidate_id, action, actor, actor_id)
    values (letter.candidate_id, letter.kind || ' v' || letter.version || ' PDF archived',
        auth.jwt()->>'email', auth.uid());
    return p_path;
end
$$;
revoke all on function public.attach_letter_pdf(uuid, text) from public, anon;
grant execute on function public.attach_letter_pdf(uuid, text) to authenticated;

commit;
