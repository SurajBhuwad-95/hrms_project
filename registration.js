"use strict";

document.documentElement.classList.toggle("dark", localStorage.getItem("mustard_theme") === "dark");

const form = document.querySelector("#registration");
const steps = Array.from(form.querySelectorAll("[data-step]"));
const feedback = document.querySelector("#status");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");
const submit = document.querySelector("#submit");
const education = document.querySelector("#education");
const token = location.hash.slice(1) || sessionStorage.getItem("mustard_registration_token") || "";
if (token) sessionStorage.setItem("mustard_registration_token", token);
history.replaceState(null, "", location.pathname);
let step = 0;

const field = (name) => form.elements.namedItem(name);
const educationKeys = ["qualification", "institution", "board", "specialization", "year", "score"];
const fileKeys = ["aadhaar", "pan", "resume", "experience_letter", "degree_10", "degree_12", "masters", "postgraduation"];
const experienceFiles = document.querySelector("#experienced-files");
document.querySelector("#same-address").addEventListener("change", event => {
  if (event.target.checked) field("permanent_address").value = field("current_address").value;
});
field("current_address").addEventListener("input", () => {
  if (document.querySelector("#same-address").checked) field("permanent_address").value = field("current_address").value;
});
function experienced() {
  return field("experience").value === "Experienced";
}
function show(index) {
  step = index;
  for (const [position, section] of steps.entries()) {
    section.hidden = position !== step;
    section.disabled = position !== step;
  }
  experienceFiles.hidden = !experienced();
  field("experience_letter").required = experienced();
  const workHistoryLabel = document.querySelector("#work-history-label");
  if (workHistoryLabel) workHistoryLabel.hidden = !experienced();
  field("work_history").required = experienced();
  if (!experienced()) field("work_history").value = "";
  previous.hidden = step === 0;
  next.hidden = step === steps.length - 1;
  submit.hidden = !next.hidden;
  if (next.hidden) review();
  window.scrollTo(0, 0);
}
function application() {
  const keys = ["first_name", "middle_name", "last_name", "email", "mobile", "region", "alternate_mobile",
    "alternate_region", "current_address", "permanent_address", "city", "state", "postal_code", "address_country",
    "experience", "work_history"];
  const data = Object.fromEntries(keys.map(key => [key, field(key).value.trim()]));
  if (document.querySelector("#same-address").checked) data.permanent_address = data.current_address;
  data.education = Array.from(education.children, row =>
    Object.fromEntries(educationKeys.map(key => [key, row.querySelector("[data-field=" + key + "]").value.trim()])));
  data.consent = field("consent").checked;
  return data;
}
function files() {
  const entries = fileKeys.filter(key => (experienced() || key !== "experience_letter") &&
    (field(key).required || field(key).files[0])).map(key => [key, field(key).files[0]]);
  for (const [index, row] of Array.from(education.children).entries()) {
    entries.push(["certificate_" + index, row.querySelector("input[type=file]").files[0]]);
  }
  return entries;
}
function review() {
  const data = application();
  const country = field("region").selectedOptions[0].textContent;
  document.querySelector("#review").textContent = [
    [data.first_name, data.middle_name, data.last_name].filter(Boolean).join(" "),
    data.email, country + " " + data.mobile, data.current_address, data.permanent_address,
    [data.city, data.state, data.postal_code, data.address_country].filter(Boolean).join(", "),
    data.experience, data.work_history,
    ...data.education.map(row => row.qualification + " · " + row.institution + " · " + row.year),
    ...files().map(([key, file]) => key.replaceAll("_", " ") + ": " + (file?.name ?? "Missing")),
  ].filter(Boolean).join("\n");
}
function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({name:file.name, mime:file.type, data:String(reader.result).split(",")[1]});
    reader.onerror = () => reject(Error("A document could not be read."));
    reader.readAsDataURL(file);
  });
}
async function request(path, payload) {
  const response = await fetch("/registration/" + path, {
    method: "POST",
    headers: {Authorization:"Invitation " + token, "Content-Type":"application/json"},
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
function addEducation() {
  if (education.children.length >= 8) return;
  const row = document.createElement("div");
  row.className = "qualification";
  const labels = ["Qualification", "Institution", "University or board", "Specialization", "Passing year", "Percentage or CGPA"];
  row.innerHTML = educationKeys.map((key, index) => '<label>' + labels[index] + '<input data-field="' + key + '" maxlength="120" ' +
    (key === "year" ? 'required pattern="[0-9]{4}" inputmode="numeric"' : "required") + '></label>').join("") +
    '<label>Certificate PDF<input type="file" accept="application/pdf,.pdf" required></label><button type="button">Remove qualification</button>';
  row.querySelector("button").onclick = () => row.remove();
  education.append(row);
}
document.querySelector("#add-education").onclick = addEducation;
previous.onclick = () => show(step - 1);
next.onclick = () => { if (form.reportValidity()) show(step + 1); };
form.onsubmit = async event => {
  event.preventDefault();
  if (step !== steps.length - 1) return;
  const attachments = files();
  if (attachments.some(([, file]) => !file || file.size > 5 * 1024 * 1024) ||
      attachments.reduce((sum, [, file]) => sum + file.size, 0) > 40 * 1024 * 1024) {
    feedback.textContent = "Check the required PDFs and upload limits in the earlier steps.";
    return;
  }
  submit.disabled = previous.disabled = true;
  try {
    const data = {};
    for (const [index, [key, file]] of attachments.entries()) {
      feedback.textContent = "Preparing document " + (index + 1) + " of " + attachments.length + "…";
      data[key] = await readFile(file);
    }
    feedback.textContent = "Submitting registration and documents…";
    const result = await request("submit", {application:application(), files:data});
    sessionStorage.removeItem("mustard_registration_token");
    form.reset();
    form.hidden = true;
    education.replaceChildren();
    feedback.textContent = "Registration submitted. Your reference is " + result.reference + ".";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    submit.disabled = previous.disabled = false;
  }
};

(async () => {
  try {
    if (!/^[0-9a-f]{64}$/.test(token)) throw Error("This registration link is invalid.");
    const invite = await request("check");
    form.reset();
    if (invite.expected_email) {
      field("email").value = invite.expected_email;
      field("email").readOnly = true;
      field("email").title = "This email is locked to the candidate selected by HR.";
    }
    const response = await fetch("/registration/countries");
    const countries = await response.json();
    if (!response.ok) throw Error(countries.error);
    const names = new Intl.DisplayNames(["en"], {type:"region"});
    const options = Object.entries(countries).map(([code, dial]) =>
      [code, names.of(code) + " (+" + dial + ")"]).sort((a, b) => a[1].localeCompare(b[1]));
    for (const name of ["region", "alternate_region"]) {
      field(name).replaceChildren(...options.map(([code, label]) => new Option(label, code)));
      field(name).value = "IN";
    }
    feedback.textContent = "";
    form.hidden = false;
    addEducation();
    show(0);
  } catch (error) {
    feedback.textContent = error.message;
  }
})();

