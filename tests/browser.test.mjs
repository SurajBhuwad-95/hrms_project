import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import PizZip from 'pizzip';

const edge = String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`;
const executablePath = process.env.MUSTARD_TEST_BROWSER || (existsSync(edge) ? edge : undefined);

test('Royal Violet UI, private local files and original Word letter rendering', { timeout: 60_000 }, async () => {
  const server = spawn('python', ['serve.py', '--port', '0']);
  let browser;
  try {
    const [started] = await once(server.stdout, 'data');
    const base = String(started).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(base, 'The app server started on loopback');
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage();
    const exceptions = [];
    page.on('pageerror', (error) => exceptions.push(error.message));
    await page.goto(base);
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
    assert.equal(await page.getByRole('button', { name: '+ Candidate', exact: true }).isDisabled(), true);
    await page.evaluate(() => {
      candidateAccount = 'fictional-candidate';
      show('My Letters');
    });
    assert.equal(await page.getByRole('button', {name:'+ Candidate',exact:true}).count(), 0);
    await page.getByText(/open the seven-day registration link from HR/).waitFor();
    await page.evaluate(() => {
      candidateAccount = null;
      show('Dashboard');
    });
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), 'rgb(39, 22, 76)');
    await page.getByRole('button', { name: 'Open connection' }).click();
    await page.getByRole('heading', { name: 'Supabase connection' }).waitFor();
    await page.getByLabel('Project URL').fill('https://mustard-test.supabase.co');
    await page.getByLabel('Publishable / anon key').fill('sb_secret_demo_invalid');
    await page.getByLabel('Email', { exact: true }).fill('staff@example.test');
    await page.getByLabel('Password').fill('fictional-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Use the project publishable key or legacy anon key.').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('mt_key')), null);
    assert.equal((await page.request.get(base + '/.git/config')).status(), 404);
    assert.equal((await page.request.get(base + '/setup.sql')).status(), 404);
    assert.equal((await page.request.get(base + '/.local-tools/supabase-start.log')).status(), 404);

    await page.evaluate(() => {
      role = 'hr';
      rows = [
        {id:'active', details:{name:'Active candidate'}},
        {id:'expired', details:{name:'Expired candidate'}},
        {id:'accepted', details:{name:'Accepted candidate'}},
      ];
      letters = [
        {id:'active-offer', candidate_id:'active', kind:'Offer', version:1, released_at:'2026-01-01', status:'Awaiting signature', details:{}},
        {candidate_id:'active', kind:'Offer', version:2, status:'Draft', details:{}},
        {candidate_id:'expired', kind:'Offer', version:1, released_at:'2026-01-01', status:'Awaiting signature', details:{expiry:'2020-01-01'}},
        {candidate_id:'accepted', kind:'Offer', version:1, released_at:'2026-01-01', status:'Signed', accepted_at:'2026-01-02', details:{}},
      ];
      show('Dashboard');
    });
    for (const [filter, name] of [
      ['signature', 'Active candidate'],
      ['acceptance', 'Active candidate'],
      ['expired', 'Expired candidate'],
    ]) {
      await page.getByLabel('Candidate follow-up').selectOption(filter);
      assert.equal(await page.locator('#records').getByText(name, {exact:true}).count(), 1);
    }

    await page.getByRole('button', {name:'Salary Slip', exact:true}).click();
    const totals = page.locator('#salary-totals td');
    assert.deepEqual(await totals.allTextContents(), ['$2,025.00', '$175.00', '$1,850.00']);
    await page.getByLabel('Tax', {exact:true}).fill('95.01');
    assert.equal(await totals.last().textContent(), '$1,849.99');
    await page.getByLabel('Deductions', {exact:true}).fill('-80');
    assert.match(await page.locator('#salary-totals').textContent(), /Enter positive amounts/);
    await page.getByRole('button', {name:'Restore sample amounts'}).click();
    assert.equal(await totals.last().textContent(), '$1,850.00');

    await page.evaluate(() => composeReminder('active-offer'));
    assert.equal(await page.getByLabel('Subject', {exact:true}).inputValue(), 'Reminder to review your offer letter');
    await page.getByRole('button', {name:'Cancel', exact:true}).click();

    for (const kind of ['Offer', 'Appointment']) {
      const original = await readFile(kind + '_Template.docx');
      const rendered = await page.evaluate(async (kind) => {
        const source = await (await fetch('/' + kind + '_Template.docx')).arrayBuffer();
        const data = await renderWord(source, kind, {
          name: 'Fictional Aster & Delta',
          designation: 'Fictional Analyst',
          department: 'Demo Department',
          offer_date: '2027-01-04',
          appointment_date: '2027-01-08',
          joining_date: '2027-01-11',
          address: 'Example Road',
          location: 'Example City',
          manager: 'Fictional Manager',
          employment: 'Permanent',
          ctc: '600000',
          gross: '45000',
        }).arrayBuffer();
        return Array.from(new Uint8Array(data));
      }, kind);
      const template = new PizZip(original);
      const letter = new PizZip(Uint8Array.from(rendered));
      if (process.env.MUSTARD_WORD_REVIEW_DIR) {
        await mkdir(process.env.MUSTARD_WORD_REVIEW_DIR, {recursive: true});
        await writeFile(join(process.env.MUSTARD_WORD_REVIEW_DIR, kind + '_Demo.docx'), Uint8Array.from(rendered));
      }
      const xml = letter.file('word/document.xml').asText();
      assert.match(xml, /Fictional Aster &amp; Delta/);
      assert.match(xml, /11 January 2027/);
      assert.match(xml, kind === 'Offer' ? /4 January 2027/ : /8 January 2027/);
      assert.doesNotMatch(xml, /\{[a-z_]+\}/);
      for (const name of Object.keys(template.files).filter(name => /^word\/(?:header|footer|media\/|styles)/.test(name))) {
        if (!template.files[name].dir) {
          assert.deepEqual(letter.file(name).asUint8Array(), template.file(name).asUint8Array(), name);
        }
      }
    }
    assert.deepEqual(exceptions, []);
  } finally {
    await browser?.close();
    server.kill();
  }
});
