"""Serve the locally installed application on loopback."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from base64 import urlsafe_b64decode
from binascii import Error as Base64Error
import json
from os import environ
from pathlib import Path
from threading import Event, Thread
from urllib.parse import urlsplit
from registration import MAX_BODY, UPLOADS, candidate_email, countries, rate_limit, submit_registration, verify_invite
from letter_mail import DeliveryError, deliver_automatic_mail, dispatch_letter_mail
from letter_sign import sign_letter
from pdf_render import MAX_DOCUMENT_SIZE, RenderError, convert_docx

ROOT = Path(__file__).resolve().parent
ASSETS = {
    "/": "index.html",
    "/index.html": "index.html",
    "/app.js": "app.js",
    "/register": "register.html",
    "/registration.js": "registration.js",
    "/Offer_Template.docx": "Offer_Template.docx",
    "/Appointment_Template.docx": "Appointment_Template.docx",
    "/vendor/supabase.js": "node_modules/@supabase/supabase-js/dist/umd/supabase.js",
    "/vendor/pizzip.js": "node_modules/pizzip/dist/pizzip.min.js",
    "/vendor/pizzip.min.js": "node_modules/pizzip/dist/pizzip.min.js",
    "/vendor/docxtemplater.js": "node_modules/docxtemplater/build/docxtemplater.js",
    "/vendor/mammoth.js": "node_modules/mammoth/mammoth.browser.min.js",
    "/vendor/mammoth.browser.min.js": "node_modules/mammoth/mammoth.browser.min.js",
    "/vendor/purify.js": "node_modules/dompurify/dist/purify.min.js",
    "/vendor/purify.min.js": "node_modules/dompurify/dist/purify.min.js",
}
MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class AppHandler(BaseHTTPRequestHandler):
    def serve_asset(self, send_body):
        path = ASSETS.get(urlsplit(self.path).path)
        if path is None:
            self.send_error(404)
            return
        asset = ROOT / path
        if not asset.is_file():
            self.send_error(503, "Application assets are missing. Run npm ci.")
            return
        content = asset.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", MIME_TYPES[asset.suffix])
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
            "connect-src 'self' https://*.supabase.co http://127.0.0.1:54321 "
            "http://localhost:54321; base-uri 'none'; form-action 'none'; "
            "frame-ancestors 'none'; frame-src 'self' blob:; font-src 'self' data:",
        )
        self.end_headers()
        if send_body:
            self.wfile.write(content)

    def do_GET(self):
        if self.path == "/registration/countries":
            try:
                data = countries()
                self.send_result(200, json.dumps(data).encode(), "application/json")
            except ImportError:
                self.send_result(503, b'{"error":"Install the registration dependencies."}', "application/json")
            return
        if self.path == "/connection.json":
            self.send_result(200, json.dumps(public_connection()).encode(), "application/json")
            return
        self.serve_asset(True)

    def do_HEAD(self):
        self.serve_asset(False)

    def do_POST(self):
        if self.path not in {"/mail", "/render-pdf", "/sign", "/registration/check", "/registration/submit"}:
            self.send_error(404)
            return
        local_origin = f"http://127.0.0.1:{self.server.server_port}"
        if self.headers.get("Origin") != local_origin:
            self.send_error(403)
            return
        if self.path == "/render-pdf":
            self.render_pdf()
            return
        if self.path.startswith("/registration/"):
            self.registration()
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            self.send_error(401)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                raise ValueError
            payload = json.loads(self.rfile.read(length))
            dispatch = dispatch_letter_mail if self.path == "/mail" else sign_letter
            response = {"status": dispatch(auth[7:], payload)}
            status = 200
        except DeliveryError as err:
            response, status = {"error": str(err)}, err.status
        except (OSError, ValueError, TypeError):
            response, status = {"error": "Unable to confirm the outcome. Refresh before retrying."}, 502
        self.send_result(status, json.dumps(response).encode(), "application/json")

    def registration(self):
        acquired = False
        try:
            rate_limit()
            token = self.headers.get("Authorization", "").removeprefix("Invitation ")
            candidate = verify_invite(token)
            result = {"available": True, "expected_email": candidate_email(candidate)}
            if self.path.endswith("/submit"):
                if self.headers.get_content_type() != "application/json":
                    raise DeliveryError(415, "Use the registration form to submit.")
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_BODY:
                    raise DeliveryError(413, "The combined document upload is too large.")
                acquired = UPLOADS.acquire(blocking=False)
                if not acquired:
                    raise DeliveryError(429, "The upload service is busy. Try again shortly.")
                self.connection.settimeout(45)
                result = {"reference": submit_registration(token, candidate, json.loads(self.rfile.read(size)))}
            status = 200
        except DeliveryError as error:
            result, status = {"error": str(error)}, error.status
        except (OSError, ValueError, ImportError):
            result, status = {"error": "Registration could not be confirmed. Please contact HR if the link stops working."}, 502
        finally:
            if acquired:
                UPLOADS.release()
        self.close_connection = True
        self.send_result(status, json.dumps(result).encode(), "application/json")

    def render_pdf(self):
        if self.headers.get_content_type() != MIME_TYPES[".docx"]:
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_DOCUMENT_SIZE:
                raise RenderError(400, "The Word document must be 10 MiB or smaller.")
            self.send_result(200, convert_docx(self.rfile.read(size)), "application/pdf")
        except (RenderError, ValueError) as error:
            self.send_result(getattr(error, "status", 400), json.dumps({"error": str(error)}).encode(),
                             "application/json")

    def send_result(self, status, content, media_type):
        self.send_response(status)
        self.send_header("Content-Type", media_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(content)


def public_connection():
    url = environ.get("MUSTARD_MAIL_SUPABASE_URL", "")
    key = environ.get("MUSTARD_MAIL_PUBLIC_KEY", "")
    if not url or not key:
        return {}
    if not key.startswith("sb_publishable_"):
        try:
            payload = key.split(".")[1]
            jwt = json.loads(urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
            if jwt.get("role") != "anon":
                return {}
        except (AttributeError, Base64Error, IndexError, TypeError, ValueError):
            return {}
    return {"url": url, "key": key}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    stop = Event()

    def mail_scheduler():
        while not stop.wait(60):
            try:
                deliver_automatic_mail()
            except (DeliveryError, OSError, ValueError):
                print("Automatic email could not run. Check the sender settings and email history.", flush=True)

    with ThreadingHTTPServer(("127.0.0.1", args.port), AppHandler) as server:
        print(f"Mustardteams is available at http://127.0.0.1:{server.server_port}", flush=True)
        if environ.get("MUSTARD_AUTO_EMAIL") == "1":
            Thread(target=mail_scheduler, daemon=True).start()
        try:
            server.serve_forever()
        finally:
            stop.set()
