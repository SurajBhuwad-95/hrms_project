const $ = (id) => document.getElementById(id),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
let db,
  user,
  role,
  candidateAccount,
  companySignatory = false,
  candidateLetters = [],
  rows = [],
  letters = [],
  templates = [],
  docs = [],
  audit = [],
  page = "Dashboard",
  editing = null,
  recordMode = "grid";
const types = ["Offer", "Appointment"],
  fields = [
    ["name", "Candidate Full Name"],
    ["designation", "Designation"],
    ["department", "Department"],
    ["offer_date", "Date of Offer", "date"],
    ["appointment_date", "Appointment Letter Date", "date"],
    ["joining_date", "Date of Joining", "date"],
    ["address", "Local / Residential Address"],
    ["email", "Email Address", "email"],
    ["phone", "Contact Number", "tel"],
    ["location", "Work Location"],
    ["manager", "Reporting Manager"],
    ["employment", "Employment Type", "select"],
    ["ctc", "Annual CTC", "number"],
    ["gross", "Monthly Gross Salary", "number"],
    ["basic", "Basic Salary", "number"],
    ["hra", "HRA", "number"],
    ["allowances", "Other Allowances", "number"],
    ["probation", "Probation Period"],
    ["notice", "Notice Period"],
    ["hours", "Working Days / Hours"],
    ["conditions", "Special Conditions"],
    ["employee_id", "Employee ID"],
    ["recruiter", "Recruiter"],
    ["expiry", "Acceptance Deadline", "date"],
  ];
const pages = [
  "Dashboard",
  "Candidates",
  "Documents",
  "Approvals",
  "Signatures",
  "Email",
  "Templates",
  "Audit Trail",
  "Salary Slip",
  "Connection",
];

const salarySlipFields = [
  ["basic", "Basic Salary", "1500.00"],
  ["transport", "Transportation Allowance", "150.00"],
  ["meal", "Meal Allowance", "100.00"],
  ["overtime", "Overtime", "75.00"],
  ["bonus", "Bonus", "200.00"],
  ["deductions", "Deductions", "80.00"],
  ["tax", "Tax", "95.00"],
];

function salarySlipView() {
  $("view").innerHTML = `<section><h2>Demo salary slip</h2>
    <p>USD amounts from the reference image. Enter deductions and tax as positive amounts to subtract. Tax is entered manually.</p>
    <form id="salary-slip"><div class="fields">${salarySlipFields.map(([key, label, sample]) =>
      `<label>${label}<input name="${key}" inputmode="decimal" value="${sample}"></label>`
    ).join("")}</div>
    <p><button type="reset">Restore sample amounts</button></p>
    <div id="salary-totals" aria-live="polite"></div></form></section>`;
  const form = $("salary-slip");
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const update = () => {
    const data = new FormData(form);
    const cents = salarySlipFields.map(([key]) => {
      const value = String(data.get(key)).trim();
      if (!value) return 0;
      if (!/^\d{1,9}(?:\.\d{0,2})?$/.test(value)) return NaN;
      const [whole, fractional = ""] = value.split(".");
      return Number(whole) * 100 + Number(fractional.padEnd(2, "0"));
    });
    if (cents.some(Number.isNaN)) {
      $("salary-totals").textContent = "Enter positive amounts with up to two decimal places.";
      return;
    }
    const [basic, transport, meal, overtime, bonus, deductions, tax] = cents;
    const gross = basic + transport + meal + overtime + bonus;
    const withheld = deductions + tax;
    $("salary-totals").innerHTML = table(["Gross earnings", "Total withheld", "Total paid"],
      [[gross, withheld, gross - withheld].map((amount) => currency.format(amount / 100))]);
  };
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("input", update);
  form.addEventListener("reset", () => setTimeout(update, 0));
  update();
}

const letterFields = new Set([
  "name",
  "designation",
  "department",
  "offer_date",
  "appointment_date",
  "joining_date",
  "address",
  "location",
  "manager",
  "ctc",
  "gross",
]);

function table(headers, rs) {
  return (
    '<div class="scroll"><table><thead><tr>' +
    headers.map((h) => "<th>" + esc(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rs
      .map(
        (r) =>
          "<tr>" + r.map((c) => "<td>" + esc(c) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
function dashboard() {
  let current = letters.filter(
    (l) =>
      !letters.some(
        (n) =>
          n.candidate_id === l.candidate_id &&
          n.kind === l.kind &&
          n.version > l.version,
      ),
  );
  $("view").innerHTML =
    '<div class="cards">' +
    [
      ["Total Candidates", rows.length],
      ["Letters Generated", current.length],
      [
        "Pending Approval",
        current.filter((l) => l.status === "Pending approval").length,
      ],
      [
        "Awaiting Signature",
        current.filter((l) => l.status === "Awaiting signature").length,
      ],
    ]
      .map(([k, v]) => `<div class="card">${k}<strong>${v}</strong></div>`)
      .join("") +
    '</div><section class="pipeline"><div class="toolbar"><div><h2>Candidate pipeline</h2><p class="section-subtitle">Find candidates, see where they stand, and take the next action.</p></div><div class="toolbar-actions"><button class="primary" onclick="bulk()">Generate selected letters</button><button onclick="recordMode=\'list\';filterRows()">List</button><button class="mode-active" onclick="recordMode=\'grid\';filterRows()">Grid</button></div></div><div class="searchbar"><input id="search" placeholder="⌕  Search candidate name, ID, or role" oninput="filterRows()"><button onclick="document.querySelector(\'.advanced-filters\').classList.toggle(\'open\')">Filters</button><button class="primary" onclick="filterRows()">Search</button></div><div class="filter-chips"><button class="chip active" onclick="setFollowup(\'\')">All candidates</button><button class="chip" onclick="setFollowup(\'ready\')">Ready for review</button><button class="chip" onclick="setFollowup(\'invite\')">Invite sent</button><button class="chip" onclick="setFollowup(\'signature\')">Awaiting signature</button><button class="chip" onclick="setFollowup(\'completed\')">Completed</button></div><div class="fields advanced-filters"><input id="datefilter" type="date" onchange="filterRows()">' +
    ["designation", "department", "recruiter"]
      .map(
        (k) =>
          `<select id="f_${k}" onchange="filterRows()"><option value="">All ${k}s</option>${[...new Set(rows.map((r) => r.details[k]).filter(Boolean))].map((v) => `<option>${esc(v)}</option>`).join("")}</select>`,
      )
    .join("") +
    '<select id="followup" aria-label="Candidate follow-up" onchange="filterRows()"><option value="">All candidates</option><option value="signature">Awaiting signature</option><option value="acceptance">Offer acceptance pending</option><option value="expired">Offer deadline passed</option></select></div><div id="records"></div></section>';
  filterRows();
}

function setFollowup(value) {
  const select = $("followup");
  if (select) select.value = value === "ready" || value === "invite" || value === "completed" ? "" : value;
  document.querySelectorAll(".filter-chips .chip").forEach((chip) => chip.classList.remove("active"));
  [...document.querySelectorAll(".filter-chips .chip")].find((chip) => chip.textContent.trim().toLowerCase().includes(value === "signature" ? "awaiting" : value || "all candidates"))?.classList.add("active");
  filterRows();
}

function latest(id, k) {
  return letters
    .filter((l) => l.candidate_id === id && l.kind === k)
    .sort((a, b) => b.version - a.version)[0];
}
function status(l) {
  return `<span class="pill ${l?.status === "Signed" ? "signed" : l?.status === "Awaiting signature" ? "sent" : ""}">${esc(l?.status || "Not generated")}</span>`;
}
function followupStatus(id, today) {
  const issued = letters.filter((letter) => letter.candidate_id === id && letter.released_at);
  const offer = issued.filter((letter) => letter.kind === "Offer")
    .reduce((latest, letter) => !latest || letter.version > latest.version ? letter : latest, null);
  const deadline = offer?.details?.expiry;
  const acceptancePending = Boolean(offer && !offer.accepted_at);
  return {
    signature: ["Offer", "Appointment"].some((kind) => {
      const current = issued.filter((letter) => letter.kind === kind)
        .reduce((latest, letter) => !latest || letter.version > latest.version ? letter : latest, null);
      return current?.status === "Awaiting signature" && (!current.details?.expiry || current.details.expiry >= today);
    }),
    acceptance: acceptancePending && (!deadline || deadline >= today),
    expired: acceptancePending && Boolean(deadline && deadline < today),
  };
}
function filterRows() {
  let q = $("search").value.toLowerCase();
  const followup = $("followup").value;
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Kolkata"}).format(new Date());
  let rs = rows.filter(
    (r) =>
      [r.details.name, r.details.email, r.details.employee_id]
        .join(" ")
        .toLowerCase()
        .includes(q) &&
      (!$("datefilter").value ||
        r.details.joining_date === $("datefilter").value) &&
      (!followup || followupStatus(r.id, today)[followup]) &&
      ["designation", "department", "recruiter"].every(
        (k) => !$("f_" + k).value || r.details[k] === $("f_" + k).value,
      ),
  );
  const cardStatus = (r) => {
    const offer = latest(r.id, "Offer");
    const appointment = latest(r.id, "Appointment");
    if (r.review_status === "Onboarded" || appointment?.status === "Signed") return ["Completed", "completed"];
    if (offer?.status === "Awaiting signature") return ["Candidate signature due", "signature"];
    if (r.review_status === "Offer Accepted") return ["Ready for review", "ready"];
    if (r.review_status === "Registration Submitted" || r.review_status === "Documents Under Verification") return ["Ready for review", "ready"];
    if (offer?.released_at) return ["Invite sent", "invite"];
    return ["Draft", "draft"];
  };
  const visible = rs.filter((r) => {
    const [label] = cardStatus(r);
    const chip = document.querySelector(".filter-chips .chip.active")?.textContent?.trim();
    return !chip || chip === "All candidates" || label === chip || (chip === "Awaiting signature" && label === "Candidate signature due");
  });
  if (recordMode === "grid") {
    $("records").innerHTML = visible.length ? '<div class="candidate-grid">' + visible.map((r) => {
      const [label, tone] = cardStatus(r);
      return `<article class="candidate-card"><div class="candidate-avatar">${esc((r.details.name || "?").slice(0, 1).toUpperCase())}</div><p class="eyebrow">${esc(r.details.designation || "Candidate")}</p><h3>${esc(r.details.name)}</h3><p>${esc(r.details.employment || "Permanent")}</p><span class="pipeline-status ${tone}">${esc(label)}</span><div class="candidate-action"><button onclick="openCandidate('${r.id}')">${label === "Completed" ? "View signed PDF" : label === "Ready for review" ? "Review documents" : label === "Invite sent" ? "Send reminder" : "Open candidate record"}</button><small>${esc(r.details.email || "")}</small></div><input type="checkbox" class="pick card-pick" value="${r.id}" aria-label="Select ${esc(r.details.name)}"></article>`;
    }).join("") + "</div>" : "<p>No candidate records.</p>";
  } else {
    $("records").innerHTML = '<div class="scroll"><table><tr><th></th><th>Candidate</th><th>Designation</th><th>Offer</th><th>Appointment</th><th>Actions</th></tr>' + visible.map((r) => `<tr><td><input type="checkbox" class="pick" value="${r.id}"></td><td><b>${esc(r.details.name)}</b><br><small>${esc(r.id)}<br>${esc(r.details.email)}</small></td><td>${esc(r.details.designation)}</td><td>${status(latest(r.id, "Offer"))}</td><td>${status(latest(r.id, "Appointment"))}</td><td><button onclick="openCandidate('${r.id}')">Open</button></td></tr>`).join("") + "</table></div>" + (!visible.length ? "<p>No candidate records.</p>" : "");
  }
}

function candidateForm() {
  let r = rows.find((r) => r.id === editing);
  $("view").innerHTML =
    `<section><h2>${r ? "Edit" : "Enter"} candidate details</h2><form id="candidate"><div class="fields">${fields.map(([k, n, t]) => `<label>${n}${t === "select" ? `<select name="${k}">${["Permanent", "Contract", "Deputation"].map((v) => `<option ${r?.details[k] === v ? "selected" : ""}>${v}</option>`).join("")}</select>` : `<input name="${k}" type="${t || "text"}" ${["name", "email"].includes(k) ? "required" : ""} ${t === "number" ? 'min="0" step="0.01"' : ""} value="${esc(r?.details[k])}">`}</label>`).join("")}<label>Candidate documents (PDF / Word)<input type="file" name="files" multiple accept=".pdf,.doc,.docx"></label></div><p><button class="primary">Save candidate</button> <button type="button" onclick="show('Dashboard')">Cancel</button></p></form></section>`;
  bindCandidateForm(r);
}

function candidateReview(candidate) {
  const status = candidate.review_status;
  const transitions = {
    "Registration Pending": ["Documents Under Verification"],
    "Registration Submitted": ["Documents Under Verification"],
    "Documents Under Verification": ["Documents Verified"],
    "Documents Verified": ["Selected", "Not Selected"],
  };
  const canInvite = status === "Offer Accepted";
  return `<section><h2>Candidate review</h2><p>${esc(status || "Review migration required")}</p>
    ${canInvite ? `<p>Offer accepted. HR can now collect the candidate documents.</p><button onclick="createRegistrationLink('${candidate.id}')">Create or replace 7-day document link</button>
      <button onclick="revokeRegistrationLink('${candidate.id}')">Revoke link</button>` : ""}
    <button onclick="showRegistration('${candidate.id}')">Registration details</button>
    <div id="registration-information"></div>
    ${docs.filter(doc => doc.candidate_id === candidate.id).map(doc =>
      `<p>${esc(doc.name)} <button onclick="getDoc('${doc.id}')">Download</button> ${doc.verified_at ? "Verified" :
        `<button onclick="verifyCandidateDocument('${candidate.id}','${doc.id}')">Verify document</button>`}</p>`
    ).join("")}
    ${(transitions[status] || []).map(next =>
      `<button onclick="updateCandidateReview('${candidate.id}','${next}')">${next}</button>`
    ).join("")}
  </section>`;
}

const createRegistrationLink = run(async (candidateId) => {
  const token = check(await db.rpc("create_candidate_invite", {
    p_candidate: candidateId, p_expires_at: null,
  }));
  const pane = $("registration-information");
  pane.innerHTML = '<label>Registration link<input readonly id="registration-link"></label><button type="button" id="copy-registration-link">Copy Registration Link</button><p role="status"></p>';
  $("registration-link").value = new URL("/register#" + token, location.origin).href;
  $("copy-registration-link").onclick = async () => {
    const field = $("registration-link");
    try {
      await navigator.clipboard.writeText(field.value);
      pane.querySelector('[role="status"]').textContent = "Registration link copied.";
    } catch {
      field.select();
      pane.querySelector('[role="status"]').textContent = "Copy the selected link.";
    }
  };
});

const revokeRegistrationLink = run(async (candidateId) => {
  check(await db.rpc("revoke_candidate_invite", {p_candidate: candidateId}));
  $("registration-information").textContent = "Active registration link revoked.";
});

const showRegistration = run(async (candidateId) => {
  const [invites, submission, submittedDocs] = await Promise.all([
    db.rpc("candidate_invite_status", {p_candidate: candidateId}),
    db.from("candidate_registrations").select("application,submitted_at,consent_version").eq("candidate_id", candidateId).maybeSingle(),
    db.from("documents").select("id,name,kind,verified_at").eq("candidate_id", candidateId).order("created_at", {ascending: true}),
  ]);
  const invite = check(invites)[0];
  const registration = check(submission);
  const pane = $("registration-information");
  pane.replaceChildren();
  const status = document.createElement("p");
  status.textContent = invite ? `Link ${invite.status}. Created ${new Date(invite.created_at).toLocaleString()}. Expires ${new Date(invite.expires_at).toLocaleString()}.` : "No invite created.";
  pane.append(status);
  if (registration) {
    const data = document.createElement("pre");
    data.textContent = JSON.stringify(registration.application, null, 2);
    pane.append(data);
  }
  const files = check(submittedDocs);
  const heading = document.createElement("h3");
  heading.textContent = "Submitted documents";
  pane.append(heading);
  if (!files.length) {
    const empty = document.createElement("p");
    empty.textContent = "No submitted documents found.";
    pane.append(empty);
  } else {
    for (const file of files) {
      const row = document.createElement("p");
      row.append(document.createTextNode(`${file.kind || "Document"}: ${file.name} `));
      const download = document.createElement("button");
      download.type = "button";
      download.textContent = "Download";
      download.onclick = () => getDoc(file.id);
      row.append(download);
      const state = document.createElement("span");
      state.textContent = file.verified_at ? " Verified" : " Awaiting verification";
      row.append(state);
      pane.append(row);
    }
  }
});

const verifyCandidateDocument = run(async (candidateId, documentId) => {
  check(await db.rpc("verify_candidate_document", { p_document: documentId }));
  await refresh();
  openCandidate(candidateId);
});

const updateCandidateReview = run(async (candidateId, status) => {
  check(await db.rpc("update_candidate_review", { p_candidate: candidateId, p_status: status }));
  await refresh();
  openCandidate(candidateId);
});

function openCandidate(id) {
  let r = rows.find((r) => r.id === id);
  if (!r) return;
  $("modal").innerHTML =
    `<div class="toolbar"><h2>${esc(r.details.name)}</h2><button onclick="modal.close()">Close</button></div><p>${esc(r.details.email)}</p><button onclick="editCandidate('${id}')">Edit candidate</button> <button class="primary" onclick="generateBoth('${id}')">Generate letters</button> ${r.review_status === "Selected" ? "" : `<button ${role === "admin" ? "" : "disabled"} onclick="approveBoth('${id}')">Approve both</button>`} <button onclick="zipBoth('${id}')">Download both ZIP</button>${role === "admin" ? ` <button onclick="linkCandidate('${id}')">Link verified candidate login</button>` : ""}${candidateReview(r)}${types
      .map((k) => {
        let l = latest(id, k);
        return `<section><h2>${k} letter ${status(l)}</h2>${l ? `<p>Version ${l.version} · ${esc(l.actor)}</p>${l.accepted_at ? `<p>Accepted ${esc(new Date(l.accepted_at).toLocaleString())}</p>` : ""}<button onclick="preview('${l.id}')">Preview / edit</button> <button onclick="downloadLetter('${l.id}')">Word</button> <button onclick="pdfLetter('${l.id}')">Preview PDF</button>${l.status === "Approved" ? ` <button onclick="confirmPublish('${l.id}')">Publish to candidate portal</button>` : ""}` : ""}<p>Version history: ${letters
          .filter((x) => x.candidate_id === id && x.kind === k)
          .map(
            (x) =>
              `<button onclick="downloadLetter('${x.id}')">v${x.version}</button>`,
          )
          .join(" ")}</p></section>`;
      })
      .join("")}`;
  if (!$("modal").open) $("modal").showModal();
}

function templateView() {
  $("view").innerHTML =
    `<section><h2>Existing letter templates</h2><p>Original Mustard Teams offer and appointment Word templates are included for Permanent employees. Upload approved alternatives for Contract or Deputation. The original probation, notice and working hours clauses are fixed.</p><p>Upload DOCX templates containing placeholders such as {name}, {designation}, {joining_date}. Keep fixed clauses in the original Word document.</p><form id="tf"><fieldset class="fields" style="border:0;margin:0;padding:0" ${role === "admin" ? "" : "disabled"}><label>Letter<select name="kind"><option>Offer</option><option>Appointment</option></select></label><label>Employment<select name="employment"><option>Permanent</option><option>Contract</option><option>Deputation</option></select></label><label>Existing template<input required type="file" name="file" accept=".docx"></label><button class="primary">Upload template</button></fieldset></form>${table(
      ["Letter", "Employment", "File"],
      templates.map((t) => [t.kind, t.employment, t.name]),
    )}<p>Available placeholders: ${fields.map(([k]) => "{" + k + "}").join(", ")}</p></section>`;
  $("tf").onsubmit = run(uploadTemplate);
}

const preview = run(async (id) => {
  let l = letters.find((x) => x.id === id);
  $("modal").innerHTML =
    `<div class="toolbar"><h2>${l.kind} · v${l.version}</h2><button onclick="openCandidate('${l.candidate_id}')">Back</button></div><p>Text preview. Download the Word file for the original document layout.</p><section id="paper">${await htmlLetter(l)}</section><form id="editLetter"><h2>Edit variable fields only</h2><div class="fields">${fields
      .filter(([k]) => letterFields.has(k))
      .map(
        ([k, n, t]) =>
          `<label>${n}<input name="${k}" type="${t === "date" || t === "number" ? t : "text"}" value="${esc(l.details[k])}"></label>`,
      )
      .join(
        "",
      )}</div><p><button class="primary">Save as new draft</button>  ${rows.find(row => row.id === l.candidate_id)?.review_status === "Selected"
    ? '<small>Generate the PDF, then send it from Email.</small>' : `<button type="button" ${l.status === "Draft" && latest(l.candidate_id, l.kind)?.id === id ? "" : "disabled"} onclick="changeStatus('${id}','Pending approval')">Submit for approval</button>`} <button type="button" onclick="pdfLetter('${id}')">Regenerate PDF</button> <button type="button" onclick="printLetter('${id}')">Print</button></p></form>`;
  if (!$("modal").open) $("modal").showModal();
  $("editLetter").onsubmit = run(async (e) => {
    e.preventDefault();
    await makeLetter(l.candidate_id, l.kind, l.id, {
      ...l.details,
      ...Object.fromEntries(new FormData(e.target)),
    });
    await refresh();
    openCandidate(l.candidate_id);
    msg("New draft saved.");
  });
});

function documentView() {
  $("view").innerHTML =
    "<section><h2>Stored documents</h2>" +
    docs
      .map(
        (d) =>
          `<p>${esc(d.kind)} · ${esc(d.name)} <button onclick="getDoc('${d.id}')">Download</button></p>`,
      )
      .join("") +
    letters
      .map(
        (
          letter,
        ) => `<p>${esc(rows.find((row) => row.id === letter.candidate_id)?.details.name)}
      · ${esc(letter.kind)} v${letter.version} <button onclick="downloadLetter('${letter.id}')">Word</button></p>`,
      )
      .join("") +
    (docs.length || letters.length
      ? ""
      : "<p>No documents have been stored.</p>") +
    "</section>";
}

function connection() {
  $("view").innerHTML =
    `<section><h2>Supabase connection</h2><form id="connect"><div class="fields"><label>Project URL<input name="url" type="url" required value="${esc(localStorage.getItem("mt_url"))}"></label><label>Publishable / anon key<input name="key" required value="${esc(localStorage.getItem("mt_key"))}"></label><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label></div><p><button class="primary">Sign in</button> <button type="button" onclick="signout()">Sign out</button></p></form><p>Use the Supabase project URL and its publishable key. Your administrator assigns access.</p></section>`;
  $("connect").onsubmit = signin;
}

function letterView() {
  if (page === "Email") return emailView();
  if (page === "Signatures") {
    const issued = letters.filter((letter) => letter.released_at);
    $("view").innerHTML =
      "<section><h2>Issued letters</h2>" +
      issued
        .map(
          (
            letter,
          ) => `<p>${esc(rows.find((row) => row.id === letter.candidate_id)?.details.name)}
        · ${esc(letter.kind)} v${letter.version} ${status(letter)}
        ${
          letter.signed_path
            ? `<button onclick="downloadSigned('${letter.id}')">Signed PDF</button>`
            : companySignatory && letter.pdf_path
              ? `<button onclick="openSigning('${letter.id}')">Sign for company</button>`
              : ""
        }
      </p>`,
        )
        .join("") +
      (issued.length ? "" : "<p>No letters have been issued yet.</p>") +
      "</section>";
    return;
  }
  const pending = letters.filter(
    (l) =>
      latest(l.candidate_id, l.kind)?.id === l.id &&
      l.status === "Pending approval",
  );
  $("view").innerHTML =
    "<section><h2>Pending approval</h2>" +
    pending
      .map(
        (l) =>
          "<p>" +
          esc(rows.find((r) => r.id === l.candidate_id)?.details.name) +
          " · " +
          esc(l.kind) +
          " <button onclick=\"preview('" +
          l.id +
          "')\">Preview</button> <button " +
          (role === "admin" ? "" : "disabled") +
          " onclick=\"changeStatus('" +
          l.id +
          "','Approved')\">Approve</button></p>",
      )
      .join("") +
    (pending.length ? "" : "<p>No letters are awaiting approval.</p>") +
    "</section>";
}

function msg(text) {
  $("message").replaceChildren();
  const dialog = $("modal");
  dialog.querySelector("[data-feedback]")?.remove();
  if (!text) return;
  const notice = document.createElement("div");
  notice.className = "notice";
  notice.textContent = text;
  if (dialog.open) {
    notice.dataset.feedback = "true";
    notice.setAttribute("role", "status");
    dialog.prepend(notice);
  } else {
    $("message").append(notice);
  }
}
function fail(error) {
  msg(
    error.code === "23505"
      ? "A matching record already exists. Refresh before trying again."
      : error.message || String(error),
  );
}
function check(result) {
  if (result.error) throw result.error;
  return result.data;
}
function run(action) {
  return async (...args) => {
    const button =
      args[0]?.submitter ?? document.activeElement?.closest("button");
    if (button?.dataset.pending) return;
    if (button) {
      button.dataset.pending = "true";
      button.disabled = true;
    }
    try {
      await action(...args);
    } catch (error) {
      fail(error);
    } finally {
      if (button) {
        delete button.dataset.pending;
        button.disabled = false;
      }
    }
  };
}
function requireDB() {
  if (!db || !user || !role) throw Error("Sign in with a staff account first.");
}
async function readRows(client, name) {
  const result = [];
  for (let start = 0; ; start += 250) {
    const batch = check(
      await client
        .from(name)
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(start, start + 249),
    );
    result.push(...batch);
    if (batch.length < 250) return result;
  }
}
async function refresh() {
  requireDB();
  const client = db;
  const session = sessionRevision;
  const data = await Promise.all(
    ["candidates", "letters", "templates", "documents", "audit"].map((name) =>
      readRows(client, name),
    ),
  );
  if (session !== sessionRevision || client !== db) return;
  [rows, letters, templates, docs, audit] = data;
  render();
}
function show(nextPage) {
  if (candidateAccount && nextPage !== "Connection") nextPage = "My Letters";
  if (nextPage === "Candidates") editing = null;
  page = nextPage;
  render();
}
function render() {
  $("heading").textContent = page;
  let theme = document.querySelector("#theme-toggle");
  if (!theme) {
    theme = document.createElement("button");
    theme.id = "theme-toggle";
    theme.type = "button";
    theme.onclick = () => {
      document.documentElement.classList.toggle("dark");
      localStorage.setItem("mustard_theme", document.documentElement.classList.contains("dark") ? "dark" : "light");
      theme.textContent = document.documentElement.classList.contains("dark") ? "☀ Light" : "☾ Dark";
    };
    document.querySelector("main > header").append(theme);
  }
  const dark = localStorage.getItem("mustard_theme") === "dark";
  document.documentElement.classList.toggle("dark", dark);
  theme.textContent = dark ? "☀ Light" : "☾ Dark";
  const addCandidate = document.querySelector("main > header button");
  addCandidate.disabled = !role;
  addCandidate.hidden = Boolean(candidateAccount);
  document.querySelector("main > header p").textContent = candidateAccount
    ? "Review letters issued to you by HR."
    : "Manage candidate letters from one place.";
  const visiblePages = candidateAccount ? ["My Letters", "Connection"] : pages;
  $("nav").innerHTML = visiblePages
    .map(
      (p) =>
        '<button class="' +
        (p === page ? "active" : "") +
        '" onclick="show(\'' +
        p +
        "')\">" +
        p +
        "</button>",
    )
    .join("");
  if (page === "Connection") return connection();
  if (candidateAccount) return candidateView();
  if (!role) {
    $("view").innerHTML =
      "<section><p>Sign in to access candidate records and letters.</p>" +
      '<button class="primary" onclick="show(\'Connection\')">Open connection</button></section>';
    return;
  }
  if (page === "Candidates") return candidateForm();
  if (page === "Salary Slip") return salarySlipView();
  if (page === "Templates") return templateView();
  if (page === "Audit Trail") {
    $("view").innerHTML = table(
      ["Action", "Candidate", "Actor", "Time"],
      audit.map((entry) => [
        entry.action,
        entry.candidate_id,
        entry.actor,
        entry.created_at,
      ]),
    );
    return;
  }
  if (page === "Documents") return documentView();
  if (["Approvals", "Signatures", "Email"].includes(page)) return letterView();
  dashboard();
}

const mimeTypes = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
async function fileType(file, approvedTypes) {
  const extension = file.name.split(".").at(-1).toLowerCase();
  if (!approvedTypes.includes(extension))
    throw Error("Choose a " + approvedTypes.join(", ") + " file.");
  if (file.size > 10 * 1024 * 1024)
    throw Error("Each file must be 10 MiB or smaller.");
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const magic = {
    pdf: [37, 80, 68, 70, 45],
    doc: [208, 207, 17, 224, 161, 177, 26, 225],
    docx: [80, 75, 3, 4],
  };
  if (!magic[extension].every((value, index) => value === bytes[index])) {
    throw Error("The file contents do not match the extension.");
  }
  if (extension === "docx") {
    const zip = new PizZip(await file.arrayBuffer());
    if (!zip.file("word/document.xml") || !zip.file("[Content_Types].xml")) {
      throw Error("Choose a valid Word document.");
    }
  }
  return mimeTypes[extension];
}
function documentPath(candidateId, name) {
  return (
    candidateId +
    "/" +
    crypto.randomUUID() +
    "-" +
    name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)
  );
}
async function withUpload(file, path, contentType, commit) {
  const client = db;
  const bucket = client.storage.from("letters");
  check(await bucket.upload(path, file, { contentType, upsert: false }));
  try {
    return await commit(client);
  } catch (error) {
    // Storage policy protects committed objects if the response is lost after a successful write.
    await bucket.remove([path]).catch(() => {});
    throw error;
  }
}
function storeDocument(file, id, kind, contentType) {
  const path = documentPath(id, file.name);
  return withUpload(file, path, contentType, async (client) => {
    check(
      await client
        .from("documents")
        .insert({ candidate_id: id, kind, path, name: file.name }),
    );
  });
}
function bindCandidateForm(record) {
  let savedId = record?.id;
  let savedDetails;
  const completedFiles = new Set();
  $("candidate").onsubmit = run(async (event) => {
    event.preventDefault();
    requireDB();
    const form = new FormData(event.target);
    const details = Object.fromEntries(
      fields.map(([key]) => [key, String(form.get(key) || "").trim()]),
    );
    details.email = details.email.toLowerCase();
    if (!details.name) throw Error("Enter the candidate name.");
    const files = form.getAll("files").filter((file) => file.name);
    const contentTypes = await Promise.all(
      files.map((file) => fileType(file, ["pdf", "doc", "docx"])),
    );
    msg("Saving candidate…");
    const client = db;
    const serialized = JSON.stringify(details);
    if (serialized !== savedDetails) {
      if (savedId) {
        check(
          await client
            .from("candidates")
            .update({ details })
            .eq("id", savedId)
            .select("id")
            .single(),
        );
      } else {
        savedId = check(
          await client
            .from("candidates")
            .insert({ details })
            .select("id")
            .single(),
        ).id;
      }
      savedDetails = serialized;
    }
    try {
      for (const [index, file] of files.entries()) {
        const fingerprint = JSON.stringify([
          file.name,
          file.size,
          file.lastModified,
        ]);
        if (completedFiles.has(fingerprint)) continue;
        if (db !== client) return;
        await storeDocument(
          file,
          savedId,
          "Candidate upload",
          contentTypes[index],
        );
        completedFiles.add(fingerprint);
      }
    } catch (error) {
      throw Error(
        "Candidate saved. " +
          (error.message || String(error)) +
          " Retry to finish uploading files.",
      );
    }
    if (db !== client) return;
    editing = null;
    page = "Dashboard";
    await refresh();
    msg("Candidate saved.");
  });
}
function editCandidate(id) {
  editing = id;
  page = "Candidates";
  $("modal").close();
  render();
}
async function uploadTemplate(event) {
  event.preventDefault();
  requireDB();
  if (role !== "admin")
    throw Error("Admin access is required to upload templates.");
  const form = new FormData(event.target);
  const file = form.get("file");
  const contentType = await fileType(file, ["docx"]);
  const kind = form.get("kind");
  const employment = form.get("employment");
  const path = "templates/" + crypto.randomUUID() + ".docx";
  new docxtemplater(new PizZip(await file.arrayBuffer()), {
    paragraphLoop: true,
    linebreaks: true,
  });
  await withUpload(file, path, contentType, async (client) => {
    const row = templates.find(
      (template) =>
        template.kind === kind && template.employment === employment,
    );
    if (row) {
      check(
        await client
          .from("templates")
          .update({ path, name: file.name })
          .eq("id", row.id)
          .select("id")
          .single(),
      );
    } else {
      check(
        await client
          .from("templates")
          .insert({ kind, employment, path, name: file.name }),
      );
    }
  });
  await refresh();
  msg("Template saved.");
}
async function blob(path) {
  requireDB();
  return check(await db.storage.from("letters").download(path));
}
function displayDate(date) {
  return date
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(date + "T00:00:00Z"))
    : "";
}
function renderWord(source, kind, values) {
  const date = kind === "Offer" ? values.offer_date : values.appointment_date;
  if (
    !values.name?.trim() ||
    !values.designation?.trim() ||
    !values.joining_date ||
    !date
  ) {
    throw Error(
      "Enter the candidate name, designation, joining date and " +
        kind.toLowerCase() +
        " letter date.",
    );
  }
  const letter = new docxtemplater(new PizZip(source), {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => "",
  });
  letter.render({
    ...values,
    first_name: values.name.trim().split(/\s+/)[0],
    letter_date: displayDate(date),
    joining_date: displayDate(values.joining_date),
  });
  return letter.getZip().generate({ type: "blob", mimeType: mimeTypes.docx });
}
async function makeLetter(id, kind, previous = null, details = null) {
  requireDB();
  const candidate = rows.find((row) => row.id === id);
  if (!candidate) throw Error("Refresh before generating this letter.");
  const values = details ?? candidate.details;
  const template = templates.find(
    (row) => row.kind === kind && row.employment === values.employment,
  );
  if (!template && values.employment !== "Permanent") {
    throw Error(
      "Upload the approved " +
        kind.toLowerCase() +
        " template for " +
        values.employment +
        " employment.",
    );
  }
  let source;
  if (template) {
    source = await (await blob(template.path)).arrayBuffer();
  } else {
    const response = await fetch("/" + kind + "_Template.docx");
    if (!response.ok)
      throw Error("The original Word template could not be loaded.");
    source = await response.arrayBuffer();
  }
  const file = new File(
    [renderWord(source, kind, values)],
    kind + "-" + id + ".docx",
    { type: mimeTypes.docx },
  );
  const path = documentPath(id, file.name);
  await withUpload(file, path, mimeTypes.docx, async (client) => {
    check(
      await client.rpc("save_letter", {
        p_candidate: id,
        p_kind: kind,
        p_previous: previous,
        p_path: path,
        p_details: values,
      }),
    );
  });
}
async function generateCandidates(ids) {
  if (ids.length === 0) throw Error("Select at least one candidate.");
  msg("Generating letters…");
  const failures = [];
  let generated = 0;
  for (const id of ids) {
    for (const kind of types) {
      if (latest(id, kind)) continue;
      try {
        await makeLetter(id, kind);
        generated += 1;
      } catch (error) {
        const candidate = rows.find((row) => row.id === id);
        failures.push(
          (candidate?.details.name ?? id) +
            " (" +
            kind +
            "): " +
            (error.message || error),
        );
      }
    }
  }
  await refresh();
  msg(
    generated +
      (generated === 1 ? " letter generated." : " letters generated.") +
      (failures.length ? " " + failures.join(" ") : ""),
  );
}
const generateBoth = run(async (id) => {
  await generateCandidates([id]);
  openCandidate(id);
});
const bulk = run(async () => {
  await generateCandidates(
    [...document.querySelectorAll(".pick:checked")].map((input) => input.value),
  );
});
function saveBlob(data, name) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(data);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
const downloadLetter = run(async (id) => {
  const letter = letters.find((row) => row.id === id);
  saveBlob(
    await blob(letter.path),
    letter.kind + "-v" + letter.version + ".docx",
  );
});
async function htmlLetter(letter) {
  const arrayBuffer = await (await blob(letter.path)).arrayBuffer();
  return DOMPurify.sanitize(
    (await mammoth.convertToHtml({ arrayBuffer })).value,
  );
}
async function pdfBlob(letter, archive = false) {
  if (letter.pdf_path) return blob(letter.pdf_path);
  const word = await blob(letter.path);
  const response = await fetch("/render-pdf", {
    method: "POST",
    headers: { "Content-Type": mimeTypes.docx },
    body: word,
  });
  if (response.ok) {
    const data = await response.blob();
    if (archive && letter.status === "Draft") {
      const name = letter.kind + "-v" + letter.version + ".pdf";
      const path = documentPath(letter.candidate_id, name);
      const archived = await withUpload(
        data,
        path,
        mimeTypes.pdf,
        async (client) =>
          check(
            await client.rpc("attach_letter_pdf", {
              p_letter: letter.id,
              p_path: path,
            }),
          ),
      );
      if (archived !== path) {
        await db.storage.from("letters").remove([path]);
        return blob(archived);
      }
      letter.pdf_path = archived;
    }
    return data;
  }
  throw Error((await response.json()).error || "PDF conversion failed.");
}
const pdfLetter = run(async (id) => {
  const letter = letters.find((row) => row.id === id);
  msg("Preparing PDF…");
  const data = await pdfBlob(letter, true);
  const name = letter.kind + "-v" + letter.version + ".pdf";
  saveBlob(data, name);
  msg("PDF downloaded.");
});
const printLetter = run(async (id) => {
  const letter = letters.find((row) => row.id === id);
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "Letter print preview";
  const content = await htmlLetter(letter);
  frame.addEventListener(
    "load",
    () => {
      frame.contentWindow.addEventListener("afterprint", () => frame.remove(), {
        once: true,
      });
      frame.contentWindow.print();
      setTimeout(() => frame.remove(), 60000);
    },
    { once: true },
  );
  frame.srcdoc =
    '<!doctype html><html lang="en"><title>Letter print preview</title><body>' +
    content +
    "</body></html>";
  document.body.append(frame);
});
const zipBoth = run(async (id) => {
  msg("Preparing ZIP…");
  const zip = new PizZip();
  for (const kind of types) {
    const letter = latest(id, kind);
    if (!letter) throw Error("Generate both letters first.");
    zip.file(kind + ".docx", await (await blob(letter.path)).arrayBuffer());
    const data = await pdfBlob(letter, true);
    zip.file(kind + ".pdf", await data.arrayBuffer());
  }
  saveBlob(zip.generate({ type: "blob" }), "Letters.zip");
  msg("ZIP downloaded.");
});
async function transition(ids, nextStatus) {
  requireDB();
  check(
    await db.rpc("transition_letters", { p_ids: ids, p_status: nextStatus }),
  );
  await refresh();
}
const changeStatus = run(async (id, nextStatus) => {
  const letter = letters.find((row) => row.id === id);
  await transition([id], nextStatus);
  if ($("modal").open) openCandidate(letter.candidate_id);
  msg("Letter status updated.");
});
const approveBoth = run(async (id) => {
  const pending = types
    .map((kind) => latest(id, kind))
    .filter((letter) => letter?.status === "Pending approval");
  if (pending.length !== 2)
    throw Error("Submit both letters for approval first.");
  await transition(
    pending.map((letter) => letter.id),
    "Approved",
  );
  openCandidate(id);
  msg("Both letters approved.");
});

const linkCandidate = run(async (id) => {
  check(await db.rpc("link_candidate_account", { p_candidate: id }));
  await refresh();
  msg("Verified candidate login linked.");
});

function confirmPublish(id) {
  const letter = letters.find((entry) => entry.id === id);
  $("modal").innerHTML =
    `<h2>Publish ${esc(letter.kind)} v${letter.version}</h2>
    <p>The linked candidate will be able to download this approved Word letter.</p>
    <button class="primary" onclick="publishLetter('${id}')">Publish letter</button>
    <button onclick="openCandidate('${letter.candidate_id}')">Cancel</button>`;
}

const publishLetter = run(async (id) => {
  const letter = letters.find((entry) => entry.id === id);
  check(await db.rpc("publish_letter", { p_letter: id }));
  await refresh();
  openCandidate(letter.candidate_id);
  msg("Letter published to the candidate portal.");
});

async function refreshCandidate() {
  const client = db;
  const revision = sessionRevision;
  const [released, signing] = await Promise.all(
    ["my_letters", "my_signing"].map(async (name) =>
      check(await client.rpc(name)),
    ),
  );
  if (client !== db || revision !== sessionRevision) return;
  candidateLetters = released.map((letter) => ({
    ...letter,
    ...signing.find((entry) => entry.letter_id === letter.id),
  }));
  show("My Letters");
}

function candidateView() {
  $("view").innerHTML =
    "<section><h2>Issued letters</h2><p>To enter your registration details, open the seven-day registration link from HR.</p>" +
    candidateLetters
      .map(
        (letter) => `<section><h2>${esc(letter.kind)} v${letter.version}</h2>
      ${letter.deadline ? `<p>Acceptance deadline ${esc(letter.deadline)}</p>` : ""}
      ${letter.accepted_at ? `<p>Accepted ${esc(new Date(letter.accepted_at).toLocaleString())}</p>` : ""}
      <button onclick="candidateDownload('${letter.id}')">Download Word letter</button>
      ${letter.pdf_path ? `<button onclick="candidateDownload('${letter.id}', true)">Download PDF letter</button>` : ""}
      ${letter.signed_path ? `<button onclick="downloadSigned('${letter.id}')">Download signed PDF</button>` : ""}
      ${letter.candidate_signed_at ? "<p>Candidate signature recorded.</p>" : ""}
      ${letter.can_sign ? `<button onclick="openSigning('${letter.id}')">${letter.candidate_signed_at ? "Review signature" : "Sign letter"}</button>` : ""}
      ${letter.can_accept ? `<button class="primary" onclick="confirmAccept('${letter.id}')">Accept offer</button>` : ""}
    </section>`,
      )
      .join("") +
    (candidateLetters.length
      ? ""
      : "<p>No letters have been issued to you yet.</p>") +
    "</section>";
}

const candidateDownload = run(async (id, pdf = false) => {
  const letter = candidateLetters.find((entry) => entry.id === id);
  if (!letter || !candidateAccount) return;
  const file = check(
    await db.storage
      .from("letters")
      .download(pdf ? letter.pdf_path : letter.path),
  );
  saveBlob(
    file,
    letter.kind + "-v" + letter.version + (pdf ? ".pdf" : ".docx"),
  );
});

function confirmAccept(id) {
  const letter = candidateLetters.find((entry) => entry.id === id);
  if (!letter?.can_accept) return;
  $("modal").innerHTML = `<h2>Confirm offer acceptance</h2>
    <p>I have reviewed Offer v${letter.version} and accept this offer.</p>
    <button class="primary" onclick="acceptOffer('${id}')">Confirm acceptance</button>
    <button onclick="modal.close()">Cancel</button>`;
  $("modal").showModal();
}

const acceptOffer = run(async (id) => {
  check(await db.rpc("accept_offer", { p_letter: id }));
  $("modal").close();
  await refreshCandidate();
  msg("Offer acceptance recorded.");
});

const downloadSigned = run(async (id) => {
  const letter = (candidateAccount ? candidateLetters : letters).find(
    (row) => row.id === id,
  );
  if (!letter?.signed_path) return;
  const data = check(
    await db.storage.from("letters").download(letter.signed_path),
  );
  saveBlob(data, letter.kind + "-v" + letter.version + "-signed.pdf");
});

function openSigning(id) {
  const letter = (candidateAccount ? candidateLetters : letters).find(
    (row) => row.id === id,
  );
  if (!letter?.pdf_path) return;
  const dialog = $("modal");
  dialog.innerHTML = `<h2>Sign ${esc(letter.kind)} v${letter.version}</h2>
    <button onclick="${candidateAccount ? "candidateDownload('" + id + "',true)" : "pdfLetter('" + id + "')"}">Download the issued PDF</button>
    <form id="signLetter"><label>Type your full name<input name="name" required minlength="2" maxlength="120"></label>
      <label><input name="confirmed" type="checkbox" required> I have reviewed the PDF and intend to sign this version electronically.</label>
      <p><button class="primary">Confirm signature</button> <button type="button" onclick="modal.close()">Cancel</button></p>
    </form>`;
  $("signLetter").onsubmit = run(async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const { session } = check(await db.auth.getSession());
    if (!session) throw Error("Sign in before signing.");
    const response = await fetch("/sign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({
        id,
        name: form.get("name"),
        confirmed: form.has("confirmed"),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    dialog.close();
    if (candidateAccount) await refreshCandidate();
    else await refresh();
    msg(
      result.status === "Signed"
        ? "Signed PDF is available."
        : "Signature recorded.",
    );
  });
  if (!dialog.open) dialog.showModal();
}

function emailView() {
  const issued = rows.flatMap((candidate) => {
    const available = types
      .map((kind) =>
        letters.find(
          (letter) =>
            letter.candidate_id === candidate.id &&
            letter.kind === kind &&
            (letter.released_at || (candidate.review_status === "Selected" && letter.pdf_path &&
              latest(candidate.id, kind)?.id === letter.id)),
        ),
      )
      .filter(Boolean);
    if (!available.length) return [];
    const buttons = available.map(
      (letter) => `<button onclick="composeEmail('${letter.id}')">
      Send ${esc(letter.kind.toLowerCase())}</button>`,
    );
    for (const letter of available) {
      if (letter.status === "Awaiting signature") {
        buttons.push(`<button onclick="composeReminder('${letter.id}')">Remind about ${esc(letter.kind.toLowerCase())}</button>`);
      }
    }
    if (available.length === 2) {
      buttons.push(
        `<button onclick="composeEmail('${available[0].id}','${available[1].id}')">Send both</button>`,
      );
    }
    return [`<p>${esc(candidate.details.name)} ${buttons.join(" ")}</p>`];
  });
  $("view").innerHTML =
    "<section><h2>Send or resend letters</h2>" +
    (issued.join("") || "<p>No letters are ready to send.</p>") +
    '<div id="emailHistory"></div></section>';
  run(refreshEmailHistory)();
}

async function refreshEmailHistory() {
  const client = db;
  const revision = sessionRevision;
  const deliveries = check(
    await client
      .from("letter_email")
      .select("recipient,subject,status,created_at")
      .order("created_at", { ascending: false })
      .limit(100),
  );
  if (revision !== sessionRevision || !$("emailHistory")) return;
  $("emailHistory").innerHTML =
    "<h2>Email history</h2>" +
    table(
      ["Recipient", "Subject", "Status", "Time"],
      deliveries.map((d) => [
        d.recipient,
        d.subject,
        d.status,
        new Date(d.created_at).toLocaleString(),
      ]),
    );
}

function composeReminder(id) {
  const letter = letters.find((row) => row.id === id);
  if (letter?.status !== "Awaiting signature") return;
  composeEmail(id);
  const form = $("letterEmail");
  form.elements.subject.value = `Reminder to review your ${letter.kind.toLowerCase()} letter`;
  form.elements.body.value = "Hello, please review your issued letter and complete the signature when convenient. Contact HR if you have questions.";
}

function composeEmail(...ids) {
  const candidateId = letters.find(
    (letter) => letter.id === ids[0],
  )?.candidate_id;
  const candidate = rows.find((row) => row.id === candidateId);
  if (!candidate) return;
  const modal = $("modal");
  modal.innerHTML = `<h2>Send letter${ids.length === 2 ? "s" : ""}</h2>
    <form id="letterEmail"><label>To<input readonly value="${esc(candidate.email)}"></label>
    <label>CC<input name="cc" type="email"></label>
    <label>Subject<input name="subject" required maxlength="200"></label>
    <label>Message<textarea name="body" rows="5" required maxlength="10000"></textarea></label>
    <p><button class="primary">Send email</button> <button type="button" onclick="modal.close()">Cancel</button></p></form>`;
  let requestId;
  let priorContent;
  $("letterEmail").onsubmit = run(async (event) => {
    event.preventDefault();
    const content = Object.fromEntries(new FormData(event.target));
    const serialized = JSON.stringify(content);
    if (serialized !== priorContent) {
      requestId = crypto.randomUUID();
      priorContent = serialized;
    }
    const { session } = check(await db.auth.getSession());
    if (!session) throw Error("Sign in before sending email.");
    const response = await fetch("/mail", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({ ...content, id: requestId, letterIds: ids }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    modal.close();
    await refreshEmailHistory();
    msg("Email status: " + result.status + ".");
  });
  modal.showModal();
}

const getDoc = run(async (id) => {
  const document = docs.find((entry) => entry.id === id);
  saveBlob(await blob(document.path), document.name);
});
function validateConnection(url, key) {
  const parsed = new URL(url);
  const hosted =
    parsed.protocol === "https:" &&
    /^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) &&
    !parsed.port;
  const local =
    parsed.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
    parsed.port === "54321";
  if (
    (!hosted && !local) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw Error(
      "Enter a Supabase project URL or the local Supabase URL on port 54321.",
    );
  }
  if (key.startsWith("sb_publishable_")) return parsed.origin;
  try {
    const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    if (JSON.parse(atob(payload)).role === "anon") return parsed.origin;
  } catch {
    // Reject malformed keys without saving or transmitting them.
  }
  throw Error("Use the project publishable key or legacy anon key.");
}
let sessionRevision = 0;
let subscription;
function clearSession() {
  sessionRevision += 1;
  user = null;
  role = null;
  companySignatory = false;
  candidateAccount = null;
  candidateLetters = [];
  editing = null;
  [rows, letters, templates, docs, audit] = [[], [], [], [], []];
  $("modal").close();
  $("modal").replaceChildren();
  $("connection").textContent = "Not connected";
  msg("");
}
function connectClient(url, key) {
  const origin = validateConnection(url, key);
  if (db && db.supabaseUrl === origin && localStorage.getItem("mt_key") === key)
    return db;
  subscription?.unsubscribe();
  clearSession();
  const client = supabase.createClient(origin, key);
  db = client;
  subscription = client.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT" && db === client) {
      clearSession();
      show("Connection");
    }
  }).data.subscription;
  return client;
}
async function activate(client, signedInUser) {
  if (client !== db) return;
  const revision = sessionRevision;
  const currentRole = check(await client.rpc("current_staff_role"));
  const candidateId = currentRole
    ? null
    : check(await client.rpc("current_candidate"));
  const signatory = currentRole
    ? check(await client.rpc("current_company_signatory"))
    : false;
  if (revision !== sessionRevision || client !== db) return;
  if (!currentRole && !candidateId) {
    await client.auth.signOut({ scope: "local" });
    throw Error("This account has no assigned staff or candidate access.");
  }
  user = signedInUser;
  role = currentRole;
  companySignatory = signatory;
  candidateAccount = candidateId;
  $("connection").textContent = user.email;
  if (candidateAccount) {
    await refreshCandidate();
  } else {
    page = "Dashboard";
    await refresh();
  }
  if (revision === sessionRevision) msg("");
}
const signin = run(async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const url = String(form.get("url")).trim();
  const key = String(form.get("key")).trim();
  const client = connectClient(url, key);
  msg("Signing in…");
  const result = check(
    await client.auth.signInWithPassword({
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
    }),
  );
  localStorage.setItem("mt_url", validateConnection(url, key));
  localStorage.setItem("mt_key", key);
  await activate(client, result.user);
});
const signout = run(async () => {
  const client = db;
  clearSession();
  show("Connection");
  if (client) check(await client.auth.signOut({ scope: "local" }));
});
const restore = run(async () => {
  let url = localStorage.getItem("mt_url");
  let key = localStorage.getItem("mt_key");
  if (!url || !key) {
    const response = await fetch("/connection.json");
    if (response.ok) {
      ({ url, key } = await response.json());
      if (url && key) {
        localStorage.setItem("mt_url", validateConnection(url, key));
        localStorage.setItem("mt_key", key);
        if (page === "Connection") render();
      }
    }
  }
  if (!url || !key) return;
  const client = connectClient(url, key);
  const { session } = check(await client.auth.getSession());
  if (!session) return;
  msg("Restoring session…");
  await activate(client, check(await client.auth.getUser()).user);
});
show("Dashboard");
restore();
