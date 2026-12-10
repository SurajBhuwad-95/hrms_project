import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import PizZip from 'pizzip';

const {admin} = JSON.parse(await readFile('.local-test/demo-accounts.json', 'utf8'));
const browser = await chromium.launch({
  executablePath: process.env.MUSTARD_TEST_BROWSER ??
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
});
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8000');
  const button = (name) => page.getByRole('button', {name, exact: true});
  await button('Connection').click();
  await page.getByLabel('Project URL').waitFor();
  await page.getByLabel('Email', {exact: true}).fill(admin.email);
  await page.getByLabel('Password').fill(admin.password);
  await button('Sign in').click();
  await page.getByRole('heading', {name: 'Candidate records'}).waitFor();
  await page.getByPlaceholder('Name, email or employee ID').fill('Fictional Aster');
  const record = page.getByRole('row').filter({has: page.getByText('Fictional Aster', {exact: true})});
  await record.locator('.pick').check();
  await button('Generate selected letters').click();
  await page.getByText(/^[02] letters generated\.$/).waitFor();
  await record.getByRole('button', {name: 'Open'}).click();
  await page.getByRole('button', {name: 'Preview / edit'}).first().click();
  const approval = page.getByRole('button', {name: 'Submit for approval'});
  if (await approval.isEnabled()) {
    await page.getByLabel('Designation', {exact: true}).fill('Fictional Senior Analyst');
    await button('Save as new draft').click();
    await page.getByText('New draft saved.').waitFor();
    assert.equal(await button('v1').first().isVisible(), true);
    await page.getByRole('button', {name: 'Preview / edit'}).first().click();
  }
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      ...descriptor,
      get() {
        if (this.title !== 'Letter print preview') return descriptor.get.call(this);
        return {
          addEventListener() {},
          print() { window.demoPrintInvoked = true; },
        };
      },
    });
  });
  await button('Print').click();
  await page.waitForFunction(() => window.demoPrintInvoked === true);
  await button('Back').click();
  const [download] = await Promise.all([
    page.waitForEvent('download', {timeout: 420_000}), button('Download both ZIP').click(),
  ]);
  const zip = new PizZip(await readFile(await download.path()));
  for (const kind of ['Offer', 'Appointment']) {
    assert.ok(zip.file(kind + '.docx'));
    assert.match(zip.file(kind + '.pdf').asText().slice(0, 8), /^%PDF-/);
  }
  console.log('Demo controls passed: bulk generation, version history, browser print request and ZIP contents.');
} finally {
  await browser.close();
}
