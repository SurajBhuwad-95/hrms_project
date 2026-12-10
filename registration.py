"""Accountless intake for the local, fictional-data environment."""

from base64 import b64decode
from collections import deque
from io import BytesIO
import json
from os import environ
import re
from threading import BoundedSemaphore, Lock
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import quote
from time import monotonic
from uuid import uuid4

from letter_mail import DeliveryError

MAX_PDF = 5 * 1024 * 1024
MAX_BODY = 56 * 1024 * 1024
UPLOADS = BoundedSemaphore(2)
REQUESTS = deque()
LOCK = Lock()
CONSENT_VERSION = "local-demo-2026-12-09"


def rate_limit():
    with LOCK:
        now = monotonic()
        while REQUESTS and REQUESTS[0] <= now - 60:
            REQUESTS.popleft()
        if len(REQUESTS) >= 30:
            raise DeliveryError(429, "Please wait a minute before trying again.")
        REQUESTS.append(now)


def supabase(path, data=None, mime="application/json", method="POST"):
    url = environ.get("MUSTARD_MAIL_SUPABASE_URL")
    key = environ.get("MUSTARD_MAIL_SERVER_KEY")
    if not url or not key:
        raise DeliveryError(503, "Registration storage is not configured.")
    request = Request(url.rstrip("/") + path, data=data, method=method, headers={
        "apikey": key, "Authorization": "Bearer " + key, "Content-Type": mime,
    })
    with urlopen(request, timeout=30) as response:
        content = response.read()
        return json.loads(content) if content else None


def rpc(name, data):
    return supabase("/rest/v1/rpc/" + name, json.dumps(data).encode())


def verify_invite(token):
    if re.fullmatch("[0-9a-f]{64}", token):
        candidate = rpc("registration_candidate", {"p_token": token})
        if candidate:
            return candidate
    raise DeliveryError(404, "This registration link is invalid, expired, or already used.")

def candidate_email(candidate):
    try:
        rows = supabase("/rest/v1/candidates?select=email&id=eq." + quote(str(candidate), safe=""), method="GET")
        email = ((rows or [{}])[0].get("email") or "").strip().lower()
        if not email:
            raise DeliveryError(400, "This candidate record has no HR email address. Contact HR.")
        return email
    except (HTTPError, IndexError, AttributeError, TypeError, KeyError):
        raise DeliveryError(503, "The candidate record could not be checked. Please try again.") from None


def countries():
    import phonenumbers as phones
    return {region: phones.country_code_for_region(region) for region in sorted(phones.SUPPORTED_REGIONS)}


def phone(number, region):
    import phonenumbers as phones
    try:
        if region not in phones.SUPPORTED_REGIONS:
            raise ValueError
        value = phones.parse(number, region)
        if not phones.is_valid_number_for_region(value, region):
            raise ValueError
        # Indian mobile numbers must contain ten national digits (and start 6–9).
        # phonenumbers also accepts some shorter Indian fixed-line formats, which
        # are not suitable for this candidate contact field.
        if region == "IN":
            national = str(value.national_number)
            if len(national) != 10 or national[0] not in "6789":
                raise ValueError
        return phones.format_number(value, phones.PhoneNumberFormat.E164)
    except (ValueError, phones.NumberParseException):
        raise DeliveryError(400, "Enter a valid phone number for the selected country.") from None


def pdf_file(file):
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError
    try:
        if file["mime"] != "application/pdf" or not file["name"].lower().endswith(".pdf"):
            raise ValueError
        body = b64decode(file["data"], validate=True)
        if not body.startswith(b"%PDF-") or len(body) > MAX_PDF:
            raise ValueError
        pdf = PdfReader(BytesIO(body), strict=True)
        if pdf.is_encrypted or not pdf.pages or any(key in pdf.root_object for key in ("/OpenAction", "/AA")):
            raise ValueError
        names = pdf.root_object.get("/Names")
        if names and any(key in names.get_object() for key in ("/JavaScript", "/EmbeddedFiles")):
            raise ValueError
        return body
    except (ValueError, TypeError, KeyError, AttributeError, PdfReadError, RecursionError):
        raise DeliveryError(400, "Each document must be a readable PDF of 5 MiB or less.") from None


def validate_application(payload):
    def fields(source, keys):
        result = {key: source.get(key, "").strip() for key in keys}
        if any(len(value) > 2000 for value in result.values()):
            raise ValueError
        return result

    try:
        data = payload["application"]
        if data.get("consent") is not True:
            raise DeliveryError(400, "Consent is required to submit.")
        info = fields(data, ("first_name", "middle_name", "last_name", "email", "current_address",
                            "permanent_address", "city", "state", "postal_code", "address_country",
                            "experience", "work_history"))
        if not info["first_name"] or not info["last_name"] or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", info["email"]):
            raise DeliveryError(400, "First name, last name and a valid email address are required.")
        if any(len(info[key]) < 51 for key in ("current_address", "permanent_address")):
            raise DeliveryError(400, "Current and permanent addresses must each be at least 51 characters.")
        if any(not info[key] for key in ("city", "state", "postal_code", "address_country")):
            raise DeliveryError(400, "City, state, postal code and country are required.")
        info["mobile"] = phone(data.get("mobile", ""), data.get("region", ""))
        if data.get("alternate_mobile", "").strip():
            info["alternate_mobile"] = phone(data["alternate_mobile"], data.get("alternate_region", ""))
        if info["experience"] not in ("Fresher", "Experienced"):
            raise ValueError
        if info["experience"] == "Experienced" and not info["work_history"]:
            raise DeliveryError(400, "Employment history is required for experienced candidates.")
        if info["experience"] == "Fresher":
            info["work_history"] = ""
        education = data.get("education", [])
        if not isinstance(education, list) or not education or len(education) > 8:
            raise ValueError
        info["education"] = [fields(entry, ("qualification", "institution", "board", "specialization", "year", "score"))
                             for entry in education]
        if any(any(not row[key] for key in ("qualification", "institution", "board", "specialization", "year", "score")) or not re.fullmatch(r"\d{4}", row["year"])
               for row in info["education"]):
            raise DeliveryError(400, "Complete every education field, including the certificate.")
        files = payload["files"]
        expected = {"aadhaar": "Masked Aadhaar", "pan": "PAN", "resume": "Resume"}
        if info["experience"] == "Experienced":
            expected.update(experience_letter="Experience Letter")
        expected.update({f"certificate_{i}": f"Educational Certificate {i + 1}" for i in range(len(education))})
        allowed_optional = {"degree_10": "10th Degree", "degree_12": "12th Degree", "masters": "Masters Degree", "postgraduation": "Postgraduation Degree"}
        if not isinstance(files, dict) or not set(expected).issubset(files) or not set(files).issubset(set(expected) | set(allowed_optional)):
            raise DeliveryError(400, "Supply every required document and a certificate for each qualification.")
        expected.update({key: label for key, label in allowed_optional.items() if key in files})
    except (AttributeError, KeyError, TypeError, ValueError):
        raise DeliveryError(400, "Check the registration details and try again.") from None
    return info, [(label, pdf_file(files[key])) for key, label in expected.items()]


def submit_registration(token, candidate, payload):
    application, documents = validate_application(payload)
    # Bind the accountless invitation to the contact HR entered. A candidate
    # may complete the remaining fields, but cannot submit under another
    # candidate's email address.
    try:
        expected_email = candidate_email(candidate)
    except (HTTPError, IndexError, AttributeError, TypeError, KeyError):
        raise DeliveryError(503, "The candidate record could not be checked. Please try again.") from None
    if expected_email and application["email"].lower() != expected_email:
        raise DeliveryError(400, "Use the email address HR entered for this candidate. This link belongs to another candidate.")
    files = []
    try:
        for label, pdf in documents:
            path = f"{candidate}/{uuid4()}-registration.pdf"
            supabase("/storage/v1/object/letters/" + path, pdf, "application/pdf")
            files.append({"kind": label, "name": label + ".pdf", "path": path})
        return rpc("submit_candidate_registration", {
            "p_token": token, "p_application": application, "p_files": files, "p_consent": CONSENT_VERSION,
        })
    except HTTPError as error:
        if 400 <= error.code < 500 and files:
            try:
                supabase("/storage/v1/object/letters", json.dumps({
                    "prefixes": [file["path"] for file in files],
                }).encode(), method="DELETE")
            except OSError:
                pass
        if error.code == 409:
            raise DeliveryError(409, "This email is already registered or the invitation has been used.") from None
        if error.code == 400:
            raise DeliveryError(400, "The invitation may have expired or been replaced. Contact HR.") from None
        raise
