import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright-core';

const url = 'http://127.0.0.1:54321';
assert.equal(process.env.MUSTARD_MAIL_SUPABASE_URL, url);
const {hr} = JSON.parse(await readFile('.local-test/demo-accounts.json', 'utf8'));
const key = process.env.MUSTARD_MAIL_PUBLIC_KEY;
assert.ok(key);
const staff = createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false}});
const anonymous = createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false}});
const check = ({data,error}) => { if (error) throw error; return data; };
check(await staff.auth.signInWithPassword({email:hr.email,password:hr.password}));
const suffix = randomUUID().slice(0,8);
const email = 'registration-' + suffix + '@example.test';
const candidate = check(await staff.from('candidates').insert({details:{name:'Fictional registration',email}}).select('id').single());
const invite = () => staff.rpc('create_candidate_invite',{p_candidate:candidate.id,p_expires_at:null}).then(check);
const replaced = await invite();
const token = await invite();
const [summary] = check(await staff.rpc('candidate_invite_status',{p_candidate:candidate.id}));
assert.equal(Date.parse(summary.expires_at) - Date.parse(summary.created_at), 7 * 86400000);
assert.ok((await anonymous.rpc('registration_candidate',{p_token:token})).error);

const fixture = spawnSync('python',['-c','import sys; from pypdf import PdfWriter; p=PdfWriter(); p.add_blank_page(100,100); p.write(sys.stdout.buffer)']);
assert.equal(fixture.status,0,fixture.stderr.toString());
const sample = {name:'fictional.pdf', mimeType:'application/pdf', buffer:fixture.stdout};
const server = spawn('python',['serve.py','--port','0'],{stdio:['ignore','pipe','inherit']});
let browser;
try {
  const [started] = await once(server.stdout,'data');
  const base = String(started).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  const post = (route, secret, body) => fetch(base + '/registration/' + route, {
    method:'POST',headers:{Origin:base,Authorization:'Invitation '+secret,'Content-Type':'application/json'},
    body:body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal((await post('check',replaced)).status,404);
  assert.equal((await post('submit',token,{application:{first_name:'Demo'}})).status,400);
  assert.equal((await post('check',token)).status,200);
  browser = await chromium.launch({executablePath:process.env.MUSTARD_TEST_BROWSER ??
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`});
  const page = await browser.newPage({viewport:{width:390,height:840}});
  await page.goto(base+'/register#'+token);
  await page.getByLabel('First name').fill('Demo');
  await page.getByLabel('Last name').fill('Candidate');
  assert.equal(await page.getByLabel('Email address').inputValue(), email);
  assert.equal(await page.getByLabel('Email address').isEditable(), false);
  assert.equal(await page.getByLabel('Mobile country code',{exact:true}).inputValue(),'IN');
  await page.getByLabel('Mobile number',{exact:true}).fill('8123456789');
  const forward = () => page.getByRole('button',{name:'Continue',exact:true}).click();
  await forward();
  await page.getByLabel('Current address').fill('123 Fictional Street, Fictional District, Fictional City, Fictional State, 123456, India');
  await page.getByText('Permanent address is the same').click();
  await page.getByLabel('City').fill('Fictional City');
  await page.getByLabel('State').fill('Fictional State');
  await page.getByLabel('Postal code').fill('123456');
  await page.getByLabel('Country',{exact:true}).fill('India');
  await forward();
  await page.getByLabel('Qualification',{exact:true}).fill('Diploma');
  await page.getByLabel('Institution',{exact:true}).fill('Fictional Institute');
  await page.getByLabel('University or board',{exact:true}).fill('Fictional Board');
  await page.getByLabel('Specialization',{exact:true}).fill('General Studies');
  await page.getByLabel('Passing year',{exact:true}).fill('2025');
  await page.getByLabel('Percentage or CGPA',{exact:true}).fill('75');
  await page.getByLabel('Certificate PDF').setInputFiles(sample);
  await forward();
  await forward();
  for (const name of ['Masked Aadhaar sample','PAN sample','Resume']) {
    await page.getByLabel(name,{exact:true}).setInputFiles(sample);
  }
  await forward();
  await page.getByText('I agree to store and review this demo registration.').click();
  await page.getByRole('button',{name:'Submit registration'}).click();
  await page.getByText(/Registration submitted. Your reference is/).waitFor();
  assert.equal((await post('check',token)).status,404);
  const stored = check(await staff.from('candidates').select('details,review_status').eq('id',candidate.id).single());
  assert.equal(stored.review_status,'Registration Submitted');
  assert.equal(stored.details.phone,'+918123456789');
  const documents = check(await staff.from('documents').select('kind,path').eq('candidate_id',candidate.id));
  assert.equal(documents.length,4);
  const pdf = check(await staff.storage.from('letters').download(documents[0].path));
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()),sample.buffer);
  assert.ok((await anonymous.storage.from('letters').download(documents[0].path)).error);
  console.log('Live registration passed: seven-day invite, rotation, validation, accountless mobile submission, private PDFs, and one-time use.');
} finally {
  await browser?.close();
  server.kill();
}
