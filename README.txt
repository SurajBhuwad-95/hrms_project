Mustardteams Candidate Letter Management

Local application

1. Use Python 3.12 and Node.js 22 or later. From the project folder run npm.cmd ci.
2. Start Docker Desktop. Run npm.cmd run demo. This starts or reuses the local
   Supabase stack, provisions fictional users and launches the application.
3. Open http://127.0.0.1:8000. Copy the relevant email and password from
   .local-test/demo-accounts.json into the Connection page. The project URL and
   browser-safe key are prefilled by the demo launcher.
4. Use the Fictional Aster record to see draft letters and version history.
   Sign in as admin to approve and publish. Sign in as the candidate to
   review published letters, accept the offer and sign the issued PDF.

Manual local startup

1. Start local Supabase from the project folder:
   npm.cmd exec --yes --package supabase@3.5.0 -- supabase start
   The CLI applies the ordered migrations in supabase/migrations.
2. Run npm.cmd start and open http://127.0.0.1:8000.
3. In Connection enter http://127.0.0.1:54321 and the local publishable or
   anon key. Use the account's own credentials to sign in. Keep admin and
   service credentials outside the browser.

Local provisioning

- In the candidate record, create a seven-day registration link for a fictional
  candidate awaiting registration. The link opens an accountless, six-step form.
  Use dummy PDFs only in the local demo. After submission, HR can open
  Registration details and download the files from Candidate review.
- On Windows, start the installed demo with .\start-mustard.ps1 from PowerShell.
  The URL stays on this computer until an approved cloud deployment exists.

- Create and confirm fictional auth accounts through the local Supabase Auth admin
  interface. Grant staff access by inserting account UUIDs into public.hr_users
  with role hr or admin. Public self-registration is disabled. Use an admin login
  to approve letters and manage approved templates.
- To authorize a company signatory, add their staff account UUID to
  public.company_signatories.
- Once a fictional candidate has a verified login with the recorded email, open
  the candidate as admin and use Link verified candidate login. Publishing a
  current approved version makes that letter available to the linked candidate.
  A candidate can confirm acceptance of an issued offer. Acceptance and signing
  are separate states.
- The supplied Word files are the defaults for Permanent employment. Upload
  approved Offer and Appointment DOCX files for Contract and Deputation. Enter
  fictional salary values directly for the demo. The app does not populate the
  salary annexure referenced in the original appointment letter.

PDFs and email

- Word downloads use the original templates. The PDF control renders through
  LibreOffice when soffice is on PATH or MUSTARD_SOFFICE names the executable.
  A PDF generated from a draft is archived with the letter version. Review the
  Word and PDF files before approving. Install the renderer to use PDF or ZIP
  export. Browser printing uses the text preview.
- For signing and certificate pages, install the Python dependencies with
  python -m pip install -r requirements.txt. Archive the generated PDF while
  the version is in Draft. After approval and publication, the candidate and
  the designated company signatory can each sign the issued PDF. The final
  copy appends a dated electronic signature record to the issued pages.
- To submit email in the local demo, configure the launcher process for the
  local Supabase service and Mailpit SMTP. Supply MUSTARD_MAIL_SUPABASE_URL,
  MUSTARD_MAIL_PUBLIC_KEY, MUSTARD_MAIL_SERVER_KEY, MUSTARD_SMTP_HOST,
  MUSTARD_SMTP_FROM and MUSTARD_SMTP_TLS. Use http://127.0.0.1:54321,
  127.0.0.1, a fictional sender and tls mode local for the isolated demo.
  The local SMTP port defaults to 54325 and can be set with MUSTARD_SMTP_PORT.
  Keep server credentials in the launcher environment and out of Git.
  Submitted means the SMTP server accepted the message, before final delivery.
- Set MUSTARD_AUTO_EMAIL=1 for one pending signature reminder and a signed-copy
  notification. Use MUSTARD_PORTAL_URL to set the link in automatic messages.
  The reminder is queued 24 hours after the first email, or the day before
  the deadline if that is sooner. It is skipped once the candidate signs.
  Open http://127.0.0.1:54324 to view captured demo messages.
- Use python backup_local.py for a local data dump and private document export.
  Stop app writes during the export for a consistent snapshot. Output is under
  backups/. Include the migrations when keeping a copy for a restore rehearsal.
  View PROGRESS.md for verification status.

Tests

- npm.cmd test runs PostgreSQL policy/workflow tests and browser checks using
  local Microsoft Edge. Set MUSTARD_TEST_BROWSER to a Chromium executable if
  Edge is installed elsewhere. The browser test starts its own loopback server.
- node tests/supabase-live.mjs drives the app against local Supabase and needs
  the app at port 8000, the local stack, Docker and the local publishable and
  service keys in MUSTARD_LOCAL_PUBLIC_KEY and MUSTARD_LOCAL_SERVICE_KEY.
  The test creates fictional accounts and records only.
- node tests/demo-controls.mjs exercises bulk generation, letter revisions,
  the simulated print action and ZIP export against the running local demo.

Cloud changes

This configuration has separate preparation and deployment steps. Get owner
approval before applying database migrations to a hosted project, configuring
live outbound email, deploying the app or entering actual candidate data.
