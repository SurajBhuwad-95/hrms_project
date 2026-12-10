"""Deliver an authorized, previously issued letter through a configured SMTP server."""

from email.message import EmailMessage
from os import environ
from smtplib import SMTP, SMTP_SSL, SMTPRecipientsRefused
import json
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from uuid import UUID


class DeliveryError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def mail_project():
    project = environ.get("MUSTARD_MAIL_SUPABASE_URL")
    public_key = environ.get("MUSTARD_MAIL_PUBLIC_KEY")
    server_key = environ.get("MUSTARD_MAIL_SERVER_KEY")
    if not all((project, public_key, server_key, environ.get("MUSTARD_SMTP_HOST"), environ.get("MUSTARD_SMTP_FROM"))):
        raise DeliveryError(503, "The letter email sender has not been configured.")

    def api(path, key, bearer=None, method="GET", body=None, as_json=True):
        headers = {"apikey": key, "Authorization": "Bearer " + (bearer or key)}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers.update({"Content-Type": "application/json", "Prefer": "return=representation"})
        with urlopen(Request(project.rstrip("/") + path, data, headers, method=method), timeout=20) as response:
            return json.loads(response.read() or b"null") if as_json else response.read(10485761)

    return api, public_key, server_key


def dispatch_letter_mail(token, payload):
    api, public_key, server_key = mail_project()
    try:
        identifier = str(UUID(payload["id"]))
        ids = [str(UUID(value)) for value in payload["letterIds"]]
        subject = payload["subject"].strip()
        message_body = payload["body"].strip()
        cc = payload.get("cc", "").strip()
        if not 1 <= len(ids) <= 2 or not subject or not message_body:
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError):
        raise DeliveryError(400, "Enter a subject and message and select one or two issued letters.") from None

    try:
        api("/rest/v1/rpc/queue_letter_email", public_key, token, method="POST", body={
            "p_id": identifier, "p_ids": ids, "p_cc": cc, "p_subject": subject, "p_body": message_body,
        })
    except HTTPError as err:
        if err.code in (401, 403):
            raise DeliveryError(403, "Sign in with an authorized staff account.") from None
        raise DeliveryError(400, "Email requires valid fields and issued letters for the same candidate.") from None

    return deliver_job(identifier, api, server_key)


def deliver_job(identifier, api, server_key):
    delivery_path = "/rest/v1/letter_email?" + urlencode({"id": "eq." + identifier})

    def update(previous, next_status):
        return api(delivery_path + "&status=eq." + previous, server_key, method="PATCH", body={"status": next_status})

    claimed = update("Queued", "Sending")
    if not claimed:
        rows = api(delivery_path, server_key)
        if rows:
            return rows[0]["status"]
        raise DeliveryError(500, "The email record could not be read.")

    job = claimed[0]
    status = "Failed"
    try:
        letter_filter = urlencode({
            "id": "in.(" + ",".join(job["letter_ids"]) + ")",
            "select": "id,kind,version,path,pdf_path,signed_path",
        })
        letters = api("/rest/v1/letters?" + letter_filter, server_key)
        if len(letters) != len(job["letter_ids"]):
            return status
        email = EmailMessage()
        email["From"] = environ["MUSTARD_SMTP_FROM"]
        email["To"] = job["recipient"]
        if job["cc"]:
            email["Cc"] = job["cc"]
        email["Subject"] = job["subject"]
        email.set_content(job["body"])
        for letter in letters:
            if job["purpose"] == "reminder":
                signatures = api("/rest/v1/letter_signatures?" + urlencode({
                    "letter_id": "eq." + letter["id"], "signatory": "eq.Candidate", "select": "letter_id",
                }), server_key)
                if signatures:
                    status = "Skipped"
                    return status
                continue
            archive = letter["signed_path"] if job["purpose"] == "signed" else letter["pdf_path"]
            data = api("/storage/v1/object/authenticated/letters/" + quote(archive or letter["path"]),
                       server_key, as_json=False)
            if len(data) > 10485760:
                return status
            email.add_attachment(
                data,
                maintype="application",
                subtype="pdf" if archive else "vnd.openxmlformats-officedocument.wordprocessingml.document",
                filename=f'{letter["kind"]}-v{letter["version"]}' + (".pdf" if archive else ".docx"),
            )
        tls = environ.get("MUSTARD_SMTP_TLS", "ssl")
        smtp_host = environ["MUSTARD_SMTP_HOST"]
        if tls == "local" and smtp_host not in {"127.0.0.1", "localhost", "::1"}:
            return status
        if tls not in {"ssl", "starttls", "local"}:
            return status
        from ssl import create_default_context
        smtp_class = SMTP_SSL if tls == "ssl" else SMTP
        options = {"context": create_default_context()} if tls == "ssl" else {}
        default_port = {"ssl": 465, "starttls": 587, "local": 54325}[tls]
        with smtp_class(smtp_host, int(environ.get("MUSTARD_SMTP_PORT", default_port)), timeout=15, **options) as conn:
            if tls == "starttls":
                conn.starttls(context=create_default_context())
            if environ.get("MUSTARD_SMTP_USER"):
                conn.login(environ["MUSTARD_SMTP_USER"], environ["MUSTARD_SMTP_PASSWORD"])
            status = "Unknown"
            refused = conn.send_message(email)
            if not refused:
                status = "Submitted"
    except SMTPRecipientsRefused:
        status = "Failed"
    except (OSError, ValueError, KeyError):
        pass
    finally:
        update("Sending", status)
    return status


def deliver_automatic_mail():
    api, _, server_key = mail_project()
    portal = environ.get("MUSTARD_PORTAL_URL", "http://127.0.0.1:8000")
    api("/rest/v1/rpc/queue_automatic_letter_mail", server_key, method="POST", body={"p_portal": portal})
    ready = api("/rest/v1/letter_email?status=eq.Queued&purpose=neq.letters&order=created_at&limit=20",
                server_key)
    for job in ready:
        deliver_job(job["id"], api, server_key)
