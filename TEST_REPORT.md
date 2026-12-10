# Local implementation and verification

## Final workflow registration increment

The local Supabase registration migration and the latest browser and PostgreSQL regression suites passed. `tests/registration-live.mjs` verified that an HR-generated link lasts exactly 168 hours, replacing a link invalidates the old one, an incomplete request fails, and a candidate can submit from a 390-pixel browser without signing in. The submitted fictional diploma certificate and three required PDFs were stored privately, the mobile number was normalized to E.164, anonymous download was denied, and the used token stopped working. Production scanning, cloud hosting, Gmail OAuth, and an isolated restore have not been verified by this run.

The Royal Violet application runs at `http://127.0.0.1:8000` with the local Supabase PostgreSQL, Auth and private Storage services. The demo launcher creates fictional HR, admin and candidate logins. The original prototype baseline is committed as `469779a`.

| Area | Observed result |
| --- | --- |
| Browser and authentication | The browser tests passed with Microsoft Edge. The live tests checked staff sign-in, unauthorized account rejection, session restoration after reload, and sign-out. |
| Candidate records and documents | Real local Supabase saved, retrieved and updated fictional records. The browser exercised search and filters, uploaded a Word file and downloaded it from private storage. The PostgreSQL tests checked normalized duplicate email prevention and private access denials. |
| Word generation and PDF fidelity | Both original templates produced valid fictional Word letters. The generated Word files retained the original header, footer, logo and styles. LibreOffice rendered a two-page Offer and three-page Appointment. The header and footer regions matched each original template on every page. The live browser archived and retrieved the converted Offer PDF. |
| Staff approval and audit | The live browser submitted a draft, confirmed the HR approval control was unavailable, and approved and published from an admin login. PostgreSQL tests checked stale-version rejection and database-derived audit actors. |
| Bulk, version history, print and ZIP | The browser generated both letters in bulk, edited a letter into a new draft while retaining the first version, invoked a simulated print command and downloaded a ZIP containing both Word files and both PDFs. A first PDF conversion took about a minute on this Windows environment. |
| Candidate portal and signatures | The live browser linked a verified candidate, displayed the issued Offer, retrieved the letter, and recorded acceptance. The designated company signer and the candidate signed the archived PDF. The candidate downloaded the signed PDF. A separate certificate test verified it adds a dated signature record while preserving the issued pages. |
| Email and reminders | Mailpit captured manual letter emails, one reminder and a signed-copy notification. The automated check simulated elapsed time and verified a repeated check did not send a second reminder. |
| Database and dependency checks | All local migrations applied and Supabase lint found no schema errors in the application schemas. npm found zero known runtime dependency advisories after removing the affected browser PDF bundle. |
| Backup | A local snapshot exported the PostgreSQL records and 28 private document objects, including a signed PDF. The complete manifest checksums matched and `pg_restore --list` confirmed the expected application tables. A restore rehearsal remains pending. |

The local demo accepts entered salary amounts. The approved salary annexure and formula, plus Offer and Appointment templates for Contract and Deputation, remain owner inputs. Hosted migrations, a live sender with delivery receipts, a hosted restore rehearsal, production deployment and actual candidate data require a separate approval and verification step.
