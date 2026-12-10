import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const directory = new URL('../supabase/migrations/', import.meta.url);
const migrations = await Promise.all((await readdir(directory)).filter(name => name.endsWith('.sql'))
  .sort().map(name => readFile(new URL(name, directory), 'utf8')));

test('candidate, document, version, approval and audit permissions', async () => {
  const db = new PGlite();
  const hr = '11111111-1111-4111-8111-111111111111';
  const admin = '22222222-2222-4222-8222-222222222222';
  const outsider = '33333333-3333-4333-8333-333333333333';
  const candidateUser = '77777777-7777-4777-8777-777777777777';
  const candidate = '44444444-4444-4444-8444-444444444444';
  const wordPath = candidate + '/55555555-5555-4555-8555-555555555555-offer.docx';
  const secondPath = candidate + '/66666666-6666-4666-8666-666666666666-offer.docx';
  const pdfPath = candidate + '/99999999-9999-4999-8999-999999999999-offer.pdf';
  const signedPath = candidate + '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-signed.pdf';
  const candidateData = JSON.stringify({ name: 'Fictional Aster', email: ' Aster@example.test ' });
  const claims = (id) => JSON.stringify({ sub: id, email: 'tester-' + id[0] + '@example.test' });
  async function as(id) {
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, false)", [claims(id)]);
  }
  try {
    // Mirror the Supabase roles and helper interfaces needed by this migration.
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.jwt() returns jsonb language sql stable as
        $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as
        $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth, storage to anon, authenticated;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]
      );
      create table storage.objects (bucket_id text, name text unique, owner_id text);
      alter table storage.objects enable row level security;
      grant select, insert, update, delete on storage.objects to authenticated;
    `);
    for (const migration of migrations) await db.exec(migration);
    for (const id of [hr, admin, outsider]) {
      await db.query('insert into auth.users (id) values ($1)', [id]);
    }
    await db.query("insert into auth.users values ($1, 'aster@example.test', now())", [candidateUser]);
    await db.query("insert into public.hr_users values ($1, 'hr'), ($2, 'admin')", [hr, admin]);
    await db.query('insert into public.company_signatories values ($1)', [admin]);
    assert.equal((await db.query("select public from storage.buckets where id = 'letters'")).rows[0].public, false);

    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.candidates'), { code: '42501' });
    await as(outsider);
    assert.equal((await db.query('select public.current_staff_role() as role')).rows[0].role, null);
    assert.equal((await db.query('select * from public.candidates')).rows.length, 0);
    await assert.rejects(db.query('insert into public.candidates (details) values ($1)', [candidateData]), { code: '42501' });

    await as(hr);
    const insert = 'insert into public.candidates (id, details) values ($1, $2) returning owner, email';
    const saved = (await db.query(insert, [candidate, candidateData])).rows[0];
    assert.deepEqual(saved, { owner: hr, email: 'aster@example.test' });
    const invite = 'select public.create_candidate_invite($1, now() + interval \'1 day\') as token';
    const firstToken = (await db.query(invite, [candidate])).rows[0].token;
    const newToken = (await db.query(invite, [candidate])).rows[0].token;
    assert.match(firstToken, /^[0-9a-f]{64}$/);
    assert.notEqual(firstToken, newToken);
    await as(outsider);
    await assert.rejects(db.query(invite, [candidate]), {code:'42501'});
    await as(hr);
    await db.query('select public.revoke_candidate_invite($1)', [candidate]);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as count from app_private.candidate_invites where revoked_at is not null')).rows[0].count, 2);
    await as(hr);
    await assert.rejects(db.query('insert into public.candidates (details) values ($1)', [
      JSON.stringify({ name: 'Other Fictional Aster', email: 'ASTER@example.test' }),
    ]), { code: '23505' });
    await assert.rejects(db.query('update public.candidates set owner = $1', [admin]), { code: '42501' });
    await assert.rejects(db.query("insert into public.audit (action, actor) values ('x', 'y')"), { code: '42501' });
    await assert.rejects(db.query("insert into public.documents (candidate_id, kind, path, name) values ($1, 'Upload', $2, 'missing.docx')", [candidate, wordPath]), { code: '42501' });
    await assert.rejects(db.query("insert into storage.objects values ('letters', 'other/file.pdf', $1)", [hr]), { code: '42501' });
    const upload = "insert into storage.objects values ('letters', $1, $2)";
    await db.query(upload, [wordPath, hr]);
    await db.query(upload, [secondPath, hr]);
    const create = "select public.save_letter($1, 'Offer', $2, $3, $4) as id";
    const letter = (await db.query(create, [candidate, null, wordPath, candidateData])).rows[0].id;
    await db.query(upload, [pdfPath, hr]);
    assert.equal((await db.query('select public.attach_letter_pdf($1, $2) as path', [letter, pdfPath])).rows[0].path, pdfPath);
    const queue = 'select public.queue_letter_email($1, $2, $3, $4, $5)';
    const emailId = '88888888-8888-4888-8888-888888888888';
    const message = [emailId, [letter], null, 'Fictional offer', 'Please review the issued letter.'];
    await assert.rejects(db.query(queue, message), /latest archived PDF for a selected candidate/);
    const review = 'select public.update_candidate_review($1, $2)';
    await assert.rejects(db.query(review, [candidate, 'Selected']), /status change/);
    await db.query(review, [candidate, 'Documents Under Verification']);
    await assert.rejects(db.query(review, [candidate, 'Documents Verified']), /Verify the uploaded documents/);
    const document = (await db.query(
      "insert into public.documents (candidate_id, kind, path, name) values ($1, 'Upload', $2, 'sample.docx') returning id",
      [candidate, wordPath],
    )).rows[0].id;
    await as(outsider);
    await assert.rejects(db.query('select public.verify_candidate_document($1)', [document]), {code:'42501'});
    await as(hr);
    await db.query('select public.verify_candidate_document($1)', [document]);
    await db.query(review, [candidate, 'Documents Verified']);
    await db.query(review, [candidate, 'Selected']);
    await db.query(queue, message);
    await assert.rejects(db.query(create, [candidate, null, secondPath, candidateData]), { code: '40001' });
    assert.equal((await db.query('delete from storage.objects where name = $1 returning name', [wordPath])).rows.length, 0);
    assert.equal((await db.query('update storage.objects set owner_id = $1 returning name', [admin])).rows.length, 0);
    await assert.rejects(db.query("update public.letters set status = 'Signed'"), { code: '42501' });

    const transition = 'select public.transition_letters($1, $2)';
    await db.query(transition, [[letter], 'Pending approval']);
    await assert.rejects(db.query(transition, [[letter], 'Approved']), { code: '42501' });
    await as(admin);
    await assert.rejects(db.query(transition, [[letter], 'Signed']), /Invalid letter status/);
    await db.query(transition, [[letter], 'Approved']);
    await db.query('select public.link_candidate_account($1)', [candidate]);
    await as(candidateUser);
    assert.equal((await db.query('select id from public.my_letters()')).rows.length, 0);
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0);
    await as(hr);
    await db.query('select public.publish_letter($1)', [letter]);
    await db.query(queue, message);
    await db.query(queue, message);
    assert.deepEqual((await db.query('select recipient, status from public.letter_email')).rows,
      [{ recipient: 'aster@example.test', status: 'Queued' }]);
    await assert.rejects(db.query("update public.letter_email set status = 'Submitted'"), { code: '42501' });
    await assert.rejects(db.query('select public.record_letter_signature($1, $2)', [letter, 'Fictional HR']), { code: '42501' });
    await db.exec('reset role');
    await db.query("update public.letter_email set status = 'Submitted' where id = $1", [emailId]);
    await db.query("update public.letter_email set submitted_at = now() - interval '4 days' where id = $1", [emailId]);
    await db.exec('set role service_role');
    await db.query("select public.queue_automatic_letter_mail('http://127.0.0.1:8000')");
    await db.query("select public.queue_automatic_letter_mail('http://127.0.0.1:8000')");
    assert.equal((await db.query("select count(*)::int as count from public.letter_email where purpose = 'reminder'")).rows[0].count, 1);
    await as(candidateUser);
    assert.equal((await db.query('select * from public.candidates')).rows.length, 0);
    assert.deepEqual((await db.query('select name from storage.objects order by name')).rows, [{ name: wordPath }, { name: pdfPath }]);
    assert.deepEqual((await db.query('select id from public.my_letters()')).rows, [{ id: letter }]);
    assert.equal((await db.query('select public.accept_offer($1) as accepted', [letter])).rows[0].accepted instanceof Date, true);
    assert.equal((await db.query('select can_accept from public.my_letters()')).rows[0].can_accept, false);
    await assert.rejects(db.query('select public.record_letter_signature($1, $2)', [letter, 'Fictional Wrong']), /exactly/);
    await db.query('select public.record_letter_signature($1, $2)', [letter, 'Fictional Aster']);
    await assert.rejects(db.query('select public.finalize_signed_letter($1, $2, $3)', [letter, signedPath, 'f'.repeat(64)]), { code: '42501' });
    await as(admin);
    await db.query('select public.record_letter_signature($1, $2)', [letter, 'Fictional Company Signer']);
    await db.query(upload, [signedPath, admin]);
    await db.exec('set role service_role');
    await db.query('select public.finalize_signed_letter($1, $2, $3)', [letter, signedPath, 'f'.repeat(64)]);
    await db.query("select public.queue_automatic_letter_mail('http://127.0.0.1:8000')");
    assert.equal((await db.query("select count(*)::int as count from public.letter_email where purpose = 'signed'")).rows[0].count, 1);
    await as(candidateUser);
    assert.deepEqual((await db.query('select signed_path from public.my_signing()')).rows, [{ signed_path: signedPath }]);

    await as(hr);
    const revision = (await db.query(create, [candidate, letter, secondPath, candidateData])).rows[0].id;
    const versions = (await db.query('select id, version, status from public.letters order by version')).rows;
    assert.deepEqual(versions, [
      { id: letter, version: 1, status: 'Signed' }, { id: revision, version: 2, status: 'Draft' },
    ]);
    await assert.rejects(db.query(transition, [[letter], 'Pending approval']), /current version/);
    const audit = (await db.query("select actor, actor_id from public.audit where action = 'Offer v1 Approved'")).rows;
    assert.deepEqual(audit, [{ actor: 'tester-2@example.test', actor_id: admin }]);
    await as(outsider);
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0);
    assert.equal((await db.query('select * from public.letters')).rows.length, 0);
    assert.equal((await db.query('select * from public.audit')).rows.length, 0);
    assert.equal((await db.query('select * from public.letter_email')).rows.length, 0);
  } finally {
    await db.close();
  }
});
