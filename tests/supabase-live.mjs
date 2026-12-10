import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import PizZip from 'pizzip';

const url = 'http://127.0.0.1:54321';
const base = 'http://127.0.0.1:8000';
const publicKey = process.env.MUSTARD_LOCAL_PUBLIC_KEY;
const serviceKey = process.env.MUSTARD_LOCAL_SERVICE_KEY;
assert.ok(publicKey && serviceKey, 'Set the local Supabase keys in the test process environment');
const dockerDb = process.env.MUSTARD_LOCAL_DB_CONTAINER ?? 'supabase_db_mustardteams';
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(url, serviceKey, clientOptions);
const accountTypes = ['hr', 'admin', 'candidate', 'outsider'];
const suffix = randomUUID().slice(0, 8);
const accounts = Object.fromEntries(accountTypes.map(type => [type, {
  email: type + '-' + suffix + '@example.com',
  password: randomUUID(),
}]));

function check(response) {
  if (response.error) throw response.error;
  return response.data;
}

for (const account of Object.values(accounts)) {
  const result = check(await service.auth.admin.createUser({ ...account, email_confirm: true }));
  account.id = result.user.id;
  assert.match(account.id, /^[0-9a-f-]{36}$/);
}
const sql = "insert into public.hr_users (id, role) values ('" + accounts.hr.id +
  "', 'hr'), ('" + accounts.admin.id + "', 'admin'); insert into public.company_signatories values ('" +
  accounts.admin.id + "');";
const seed = spawnSync('docker', ['exec', '-i', dockerDb, 'psql', '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' });
assert.equal(seed.status, 0, seed.stderr || seed.error?.message);

const browser = await chromium.launch({
  executablePath: process.env.MUSTARD_TEST_BROWSER ??
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
});
const errors = [];
const page = await browser.newPage();
page.setDefaultTimeout(30_000);
const apiStatuses = [];
page.on('pageerror', error => errors.push(error.message));
page.on('response', response => {
  if (response.url().startsWith(url)) {
    apiStatuses.push([new URL(response.url()).pathname, response.status()]);
  }
});
const button = name => page.getByRole('button', { name, exact: true });
async function signIn(account) {
  await button('Connection').click();
  await page.getByLabel('Project URL').fill(url);
  await page.getByLabel('Publishable / anon key').fill(publicKey);
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await button('Sign in').click();
  if (account === accounts.candidate) {
    await page.getByRole('heading', {name: 'Issued letters'}).waitFor();
  } else if (account !== accounts.outsider) {
    await page.getByRole('heading', {name: 'Candidate records'}).waitFor();
  }
}

async function signOut() {
  await button('Connection').click();
  await button('Sign out').click();
  await page.getByText('Not connected', { exact: true }).waitFor();
}

try {
  await page.goto(base);
  await signIn(accounts.outsider);
  await page.getByText('This account has no assigned staff or candidate access.').waitFor();
  await signIn(accounts.hr);
  await button('+ Candidate').click();
  await page.getByLabel('Candidate Full Name').fill('Fictional Aster ' + suffix);
  await page.getByLabel('Email Address').fill(accounts.candidate.email);
  await page.getByLabel('Designation').fill('Demo Analyst');
  await page.getByLabel('Department').fill('Fictional Operations');
  await page.getByLabel('Recruiter').fill('Demo Recruiter');
  await page.getByLabel('Employee ID').fill('DEMO-' + suffix);
  await page.getByLabel('Date of Offer').fill('2027-01-04');
  await page.getByLabel('Appointment Letter Date').fill('2027-01-05');
  await page.getByLabel('Date of Joining').fill('2027-01-11');
  await page.getByLabel('Annual CTC').fill('600000');
  await page.getByLabel('Monthly Gross Salary').fill('45000');
  const candidateFile = new PizZip();
  candidateFile.file('[Content_Types].xml', '<Types/>');
  candidateFile.file('word/document.xml', '<document><p>Fictional upload</p></document>');
  const uploadName = 'fictional-' + suffix + '.docx';
  await page.getByLabel('Candidate documents (PDF / Word)').setInputFiles({
    name: uploadName,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: candidateFile.generate({ type: 'nodebuffer' }),
  });
  await button('Save candidate').click();
  await page.getByText('Candidate saved.', { exact: true }).waitFor();

  await page.reload();
  await page.getByText('Fictional Aster ' + suffix, { exact: true }).waitFor();
  await page.getByPlaceholder('Name, email or employee ID').fill('DEMO-' + suffix);
  await page.locator('#datefilter').fill('2027-01-11');
  await page.locator('#f_department').selectOption('Fictional Operations');
  await page.locator('#f_recruiter').selectOption('Demo Recruiter');
  await page.getByRole('row', {name: /Fictional Aster/}).getByRole('button', {name: 'Open'}).click();
  await button('Edit candidate').click();
  await page.getByLabel('Work Location').fill('Demo City');
  await button('Save candidate').click();
  await page.getByText('Candidate saved.', { exact: true }).waitFor();
  await page.getByRole('row', {name: new RegExp(suffix)}).getByRole('button', {name: 'Open'}).click();
  await button('Generate letters').click();
  await button('Preview / edit').first().waitFor();
  const [wordDownload] = await Promise.all([page.waitForEvent('download'), button('Word').first().click()]);
  const downloaded = await wordDownload.path();
  assert.match(new PizZip(await readFile(downloaded)).file('word/document.xml').asText(), /Fictional Aster/);
  const layoutPdf = process.env.MUSTARD_SKIP_LAYOUT_PDF !== '1';
  if (layoutPdf) {
    const [report] = await Promise.all([page.waitForEvent('download', {timeout: 210_000}), button('Preview PDF').first().click()]);
    const pdf = await readFile(await report.path());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  }
  await button('Preview / edit').first().click();
  await page.getByText('Text preview.', { exact: false }).waitFor();
  await button('Submit for approval').click();
  await page.getByText('Letter status updated.').waitFor();
  await button('Close').click();
  await button('Approvals').click();
  const approval = page.getByText('Fictional Aster ' + suffix, {exact: false})
    .getByRole('button', {name: 'Approve', exact: true});
  assert.equal(await approval.isDisabled(), true);
  await button('Documents').click();
  const [upload] = await Promise.all([page.waitForEvent('download'),
    page.getByText(uploadName, {exact: false}).getByRole('button', {name: 'Download'}).click()]);
  assert.equal(upload.suggestedFilename(), uploadName);
  await signOut();

  await signIn(accounts.admin);
  await button('Approvals').click();
  await page.getByRole('heading', {name: 'Pending approval'}).last().waitFor();
  await approval.click();
  await page.getByText('Letter status updated.').waitFor();
  await button('Dashboard').click();
  await page.getByRole('row', {name: new RegExp(suffix)}).getByRole('button', {name: 'Open'}).click();
  await button('Link verified candidate login').click();
  await page.getByText('Verified candidate login linked.').waitFor();
  await button('Publish to candidate portal').click();
  await button('Publish letter').click();
  await page.getByText('Letter published to the candidate portal.').waitFor();
  await button('Close').click();
  console.log('Verified staff login, persistence, private documents, approval and publication.');

  if (process.env.MUSTARD_SMTP_HOST) {
    await button('Email').click();
    await page.getByText('Fictional Aster ' + suffix, { exact: false })
      .getByRole('button', {name: 'Send offer'}).click();
    await page.getByLabel('Subject').fill('Fictional offer ' + suffix);
    await page.getByLabel('Message').fill('A fictional test message for the local mail inbox.');
    await button('Send email').click();
    await page.getByText('Email status: Submitted.').waitFor();
    const delivery = check(await service.from('letter_email').select('id').eq('subject', 'Fictional offer ' + suffix).single());
    check(await service.from('letter_email').update({
      submitted_at: new Date(Date.now() - 4 * 86400000).toISOString(),
    }).eq('id', delivery.id));
    const automatic = () => {
      const run = spawnSync('python', ['-c', 'from letter_mail import deliver_automatic_mail; deliver_automatic_mail()'],
        {encoding: 'utf8'});
      assert.equal(run.status, 0, run.stderr);
    };
    if (layoutPdf) {
      automatic();
      automatic();
      const reminders = check(await service.from('letter_email').select('status')
        .eq('recipient', accounts.candidate.email).eq('purpose', 'reminder'));
      assert.deepEqual(reminders, [{status: 'Submitted'}]);
    }
  }

  if (layoutPdf) {
    await button('Signatures').click();
    await page.getByText('Fictional Aster ' + suffix, { exact: false })
      .getByRole('button', {name: 'Sign for company'}).click();
    await page.getByLabel('Type your full name').fill('Fictional Company Signer');
    await page.getByLabel(/I have reviewed the PDF/).check();
    await button('Confirm signature').click();
    await page.getByText('Signature recorded.', {exact: true}).waitFor();
  }
  await signOut();

  await signIn(accounts.candidate);
  await page.getByRole('heading', { name: 'Issued letters' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: /Appointment/ }).count(), 0);
  const [candidateDownload] = await Promise.all([
    page.waitForEvent('download'), button('Download Word letter').click(),
  ]);
  assert.equal(candidateDownload.suggestedFilename(), 'Offer-v1.docx');
  await button('Accept offer').click();
  await button('Confirm acceptance').click();
  await page.getByText('Offer acceptance recorded.').waitFor();
  assert.equal(await button('Accept offer').count(), 0);
  if (layoutPdf) {
    await button('Sign letter').click();
    await page.getByLabel('Type your full name').fill('Fictional Aster ' + suffix);
    await page.getByLabel(/I have reviewed the PDF/).check();
    await button('Confirm signature').click();
    await page.getByText('Signed PDF is available.').waitFor();
    const [signed] = await Promise.all([page.waitForEvent('download'), button('Download signed PDF').click()]);
    assert.equal(signed.suggestedFilename(), 'Offer-v1-signed.pdf');
  }
  await page.reload();
  await page.getByText(/^Accepted /).waitFor();
  assert.deepEqual(errors, []);
  process.stdout.write('Live Supabase browser workflow passed. Fictional run ' + suffix +
    (layoutPdf ? ' used a layout-preserving PDF and both signatures.' : ' verified the Word-only workflow.') + '\n');
} catch (error) {
  const message = await page.locator('#message,[data-feedback]').allTextContents().catch(() => []);
  console.error('Application feedback:', message, 'Browser errors:', errors, 'Recent API responses:', apiStatuses.slice(-15));
  throw error;
} finally {
  await browser.close();
}
