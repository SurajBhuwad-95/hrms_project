# Development plan

1. Preserve a screened Git baseline of the supplied prototype. Prepare a loopback-only launcher that serves only application assets.
2. Trace the original requirements PDF against the existing artwork, forms, workflow, database and Word templates. Resolve confirmed local defects within the existing UI.
3. Build Supabase migrations for explicit roles, RLS, private storage and audit records. Validate database rules locally before seeking cloud approval.
4. Verify authentication, session restoration, candidate updates, searches, filters and document access through the existing controls.
5. Generate versioned Word letters from the supplied templates and test against their original content and formatting. Use an approved annexure when supplied and confirm fidelity for PDF output.
6. Add candidate access, approval, signature, acceptance, email, delivery tracking, reminders and backup workflows according to the approved operating rules.
7. Exercise staff and candidate use cases with fictional records, including rejection cases. Document the local startup process, demo coverage and unresolved limitations.
