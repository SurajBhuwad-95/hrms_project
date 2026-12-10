import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const url = 'http://127.0.0.1:54321';
const accountsFile = '.local-test/demo-accounts.json';
const npm = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm';
const localCli = process.platform === 'win32'
  ? ['/d', '/c', 'npm.cmd', 'exec']
  : ['exec'];
const cli = (args) => spawnSync(npm, [
  ...localCli, '--yes', '--cache', '.local-tools/npm-cache', '--package', 'supabase@3.5.0', '--',
  'supabase', ...args,
], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  env: { ...process.env, USERPROFILE: resolve('.local-tools/user-profile'), HOME: resolve('.local-tools/user-profile') } });
let status = cli(['status', '-o', 'json']);
if (status.status !== 0) {
  console.log('Starting the local Supabase stack. First-time image downloads may take several minutes.');
  const started = cli(['start']);
  if (started.status !== 0) throw Error('Could not start local Supabase. Check that Docker Desktop is running.');
  status = cli(['status', '-o', 'json']);
}
const config = JSON.parse(status.stdout);
if (!/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(config.API_URL)) {
  throw Error('The demo requires the isolated local Supabase project.');
}
const options = {auth: {persistSession: false, autoRefreshToken: false}};
const admin = createClient(url, config.SERVICE_ROLE_KEY, options);
const client = createClient(url, config.ANON_KEY, options);
const existing = existsSync(accountsFile) ? JSON.parse(await readFile(accountsFile, 'utf8')) : null;
const accounts = existing ?? Object.fromEntries(['hr', 'admin', 'candidate'].map(role => [role, {
  email: role + '-' + randomUUID().slice(0, 8) + '@example.com',
  password: randomUUID(),
}]));

function data(result) {
  if (result.error) throw Error(result.error.message);
  return result.data;
}

for (const account of Object.values(accounts)) {
  const current = account.id ? await admin.auth.admin.getUserById(account.id) : null;
  if (!current?.data?.user) {
    account.id = data(await admin.auth.admin.createUser({
      email: account.email, password: account.password, email_confirm: true,
    })).user.id;
  }
  if (!/^[a-f0-9-]{36}$/.test(account.id)) throw Error('A demo user could not be provisioned.');
}
await mkdir('.local-test', { mode: 0o700, recursive: true });
await writeFile(accountsFile, JSON.stringify(accounts, null, 2) + '\n', { mode: 0o600 });
const staff = spawnSync('docker', ['exec', '-i', 'supabase_db_mustardteams', 'psql', '-U', 'postgres',
  '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
  encoding: 'utf8',
  input: "insert into public.hr_users (id,role) values ('" + accounts.hr.id + "','hr'),('" +
    accounts.admin.id + "','admin') on conflict (id) do nothing;" +
    "insert into public.company_signatories values ('" + accounts.admin.id + "') on conflict do nothing;",
});
if (staff.status !== 0) throw Error('The local demo staff roles could not be provisioned.');

data(await client.auth.signInWithPassword(accounts.admin));
let candidate = data(await client.from('candidates').select('id').eq('email', accounts.candidate.email).maybeSingle());
if (!candidate) {
  candidate = data(await client.from('candidates').insert({details: {
    name: 'Fictional Aster',
    email: accounts.candidate.email,
    designation: 'Demo Analyst',
    department: 'Fictional Operations',
    recruiter: 'Fictional Recruiter',
    employment: 'Permanent',
    offer_date: '2027-01-04',
    appointment_date: '2027-01-08',
    joining_date: '2027-01-11',
    location: 'Example City',
    manager: 'Fictional Manager',
    address: '10 Example Road, Example City',
    ctc: '600000',
    gross: '45000',
  }}).select('id').single());
}
data(await client.rpc('link_candidate_account', {p_candidate: candidate.id}));
await client.auth.signOut({scope: 'local'});
console.log('Demo account details were saved in ' + accountsFile + '.');
if (!process.argv.includes('--seed-only')) {
  const localOffice = resolve('.local-tools', 'office', 'program', 'soffice.com');
  const pythonPath = [existsSync('.local-tools/pypdf') ? resolve('.local-tools') : '', process.env.PYTHONPATH]
    .filter(Boolean).join(delimiter);
  spawn('python', ['serve.py'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PYTHONPATH: pythonPath,
      MUSTARD_SOFFICE: process.env.MUSTARD_SOFFICE || (existsSync(localOffice) ? localOffice : ''),
      MUSTARD_MAIL_SUPABASE_URL: url,
      MUSTARD_MAIL_PUBLIC_KEY: config.ANON_KEY,
      MUSTARD_MAIL_SERVER_KEY: config.SERVICE_ROLE_KEY,
      MUSTARD_SMTP_HOST: '127.0.0.1',
      MUSTARD_SMTP_PORT: '54325',
      MUSTARD_SMTP_TLS: 'local',
      MUSTARD_SMTP_USER: '',
      MUSTARD_SMTP_FROM: 'demo@mustardteams.example',
      MUSTARD_AUTO_EMAIL: '0',
      MUSTARD_PORTAL_URL: 'http://127.0.0.1:8000',
    },
  });
}
