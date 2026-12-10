# Development progress

## Completed

- Located the seven-page original requirements and six-page architecture PDFs in the parent folder. Extracted and reviewed both.
- Confirmed the original archive matches the supplied app, SQL, README and Word templates. Screened baseline source files for embedded credentials and candidate data patterns. Staged the original source and template files with .gitignore.
- Inspected the original Word package structure, placeholders, header, footer and media. Both embedded templates match their corresponding supplied DOCX files.
- Committed the owner-approved baseline as `469779a`. The owner confirmed the original requirements PDF governs scope and selected in-app electronic signatures for candidates and company signatories.
- Extracted the prototype JavaScript into a local asset while retaining the approved style rules. Replaced runtime CDN downloads with locked local dependencies and added a loopback launcher.
- Added local Supabase migrations for staff and candidate access, private storage, database audit, candidate portal, acceptance, approval, email history, PDF archives, and electronic signatures.
- Ran PostgreSQL workflow tests and a browser test against the two original templates. Browser tests confirmed the signed-out UI, private local asset allowlist, secret-key rejection, placeholder rendering and byte-for-byte preservation of header, footer, logo and styles in generated documents.

- Passed the live Edge browser workflow against Docker-based Supabase. It covered staff login and logout, unauthorized access, session restore, candidate edits, uploads and downloads, Word and PDF generation, approval, portal release, acceptance, both signatures, and signed PDF retrieval.
- Passed supplemental browser checks for bulk generation, draft version history, the simulated Print action and the four files contained in the Word/PDF ZIP.
- Confirmed manual email submission, a single reminder, and signed-copy notification in the local Mailpit inbox.
- Verified the local backup archive and all 28 private-file checksums. Verified the signed PDF was included. Prepared the one-command demo with a fictional starter candidate and three account roles.
- Completed the local implementation and testing report in TEST_REPORT.md.

## Pending

- Cloud migrations, live outbound mail, production deployment and actual candidate data require separate owner approval.
- Approved Contract and Deputation Offer and Appointment Word templates, plus the official salary annexure and calculation rules. The demo uses directly entered fictional salary amounts.
- Restore rehearsal and verification of delivery receipts from the selected live provider.

## Requirements completion

The revised Mustard HR Portal prompt supersedes conflicting workflow requirements. Added PostgreSQL review transitions and verification records, staff candidate review controls, and eligibility for HR to send the latest archived PDF of a selected candidate without manager approval. Earlier approval and release controls are still present during the transition. The screenshot provides demo sample inputs and arithmetic, with no company tax, PF, or rounding rules inferred from it. The new React and FastAPI architecture, accountless invitations, Gmail OAuth, and the remaining revised requirements are outstanding.

- Applied review, direct email, invitation and registration migrations to local Supabase. The finalized scope keeps the original UI and loopback Python server with evolving Supabase migrations. Added a six-step, accountless registration flow with staff-created seven-day links, phone validation, educational certificates, required PDFs and recorded consent. Large uploads are bounded. Hardened production document quarantine or malware scanning remains required.
- The local demo launcher defaults automatic reminders off. Staff can open a prefilled reminder for an issued letter awaiting signature. Correction links, accountless candidate signing links, approved salary configuration, draft employment templates, live Gmail and cloud rollout remain open.
- Updated candidate registration feedback: India mobile numbers require ten digits, addresses require 51+ characters with mandatory location fields, education fields and certificates are mandatory, fresher candidates do not see employment history, salary slips were removed, experience letters remain required only for experienced candidates, and optional 10th/12th/masters/postgraduation uploads were added.
- Live-tested the revised registration flow against local Docker/Supabase: invitation rotation and seven-day expiry, HR-email-bound first-page identity, stale-form reset, address/location and education validation, private PDF uploads, one-time submission and anonymous download denial all passed. Updated the live test fixture for the stricter fields.
- Implemented the requested order in the local workflow: offer acceptance precedes the document-registration link, accepting the Offer updates the candidate to Offer Accepted, HR can collect documents after acceptance, and server-side appointment publication requires verified documents and an accepted Offer. Existing legacy invite statuses remain callable only for migration/backfill compatibility; the HR UI exposes the document link only after Offer Accepted.

| Requirement | Current evidence or dependency |
| --- | --- |
| Candidate intake | The in-app form is working locally. Confirm whether a Google Form is required. |
| Dashboard and follow-up | Added filters for awaiting signature, pending acceptance and expired offers. Filters use the latest issued letter, including when a newer version is still a draft. |
| Letter preparation, approval, private storage and signing | The recorded local run covers both letter types through publication, and the full signature cycle for the Offer. |
| Automated first delivery and delivery status | Confirm whether approval or publication triggers the first send. Local mail verifies SMTP submission. Recipient delivery requires an approved provider and a test inbox. |
| Contract and Deputation templates | Awaiting approved DOCX files or approved changes to the Permanent templates. |
| Salary annexure | Added a separate demo Salary Slip calculator based on the supplied USD example. Its inputs and totals are temporary and do not change candidate records or letters. The production annexure format and calculation rules remain subject to client approval. |
| Print and backup | The print action was simulated. Backup export and checksums passed. A restore rehearsal remains open. |
