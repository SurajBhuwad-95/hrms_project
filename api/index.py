"""Vercel entrypoint for the Mustard HR Portal server-side operations."""
import json
from flask import Flask, Response, jsonify, request, send_from_directory
from pathlib import Path

from letter_mail import DeliveryError, dispatch_letter_mail
from letter_sign import sign_letter
from pdf_render import convert_docx, RenderError
from registration import countries, submit_registration, verify_invite, MAX_BODY, UPLOADS

app = Flask(__name__)
ROOT = Path(__file__).resolve().parent.parent

@app.get("/")
def home():
    return send_from_directory(ROOT, "index.html")

@app.get("/<path:asset>")
def static_asset(asset):
    if asset.startswith(("api/", ".")):
        return jsonify(error="Not found."), 404
    candidate = ROOT / asset
    if candidate.is_file():
        return send_from_directory(ROOT, asset)
    return jsonify(error="Not found."), 404

def error_response(error):
    return jsonify(error=str(error)), getattr(error, "status", 502)

@app.get("/api/registration/countries")
def registration_countries():
    try: return jsonify(countries())
    except ImportError: return jsonify(error="Registration dependencies are not installed."), 503

@app.post("/api/registration/check")
@app.post("/api/registration/submit")
def registration():
    try:
        token = request.headers.get("Authorization", "").removeprefix("Invitation ")
        candidate = verify_invite(token)
        if request.path.endswith("/check"):
            from registration import candidate_email
            return jsonify(available=True, expected_email=candidate_email(candidate))
        raw = request.get_data(cache=False)
        if not raw or len(raw) > MAX_BODY: raise DeliveryError(413, "The combined document upload is too large.")
        if not UPLOADS.acquire(blocking=False): raise DeliveryError(429, "The upload service is busy. Try again shortly.")
        try: return jsonify(reference=submit_registration(token, candidate, json.loads(raw)))
        finally: UPLOADS.release()
    except DeliveryError as error: return error_response(error)
    except (ValueError, TypeError, OSError) as error: return jsonify(error="Registration could not be confirmed. Please try again."), 502

@app.post("/api/sign")
def sign():
    try: return jsonify(status=sign_letter(request.headers.get("Authorization", "").removeprefix("Bearer "), request.get_json(force=True)))
    except DeliveryError as error: return error_response(error)

@app.post("/api/mail")
def mail():
    try: return jsonify(status=dispatch_letter_mail(request.headers.get("Authorization", "").removeprefix("Bearer "), request.get_json(force=True)))
    except DeliveryError as error: return error_response(error)

@app.post("/api/render-pdf")
def render_pdf():
    try:
        if request.content_type != "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
            return jsonify(error="A DOCX request is required."), 415
        pdf = convert_docx(request.get_data(cache=False))
        return Response(pdf, mimetype="application/pdf", headers={"Content-Disposition":"inline; filename=letter.pdf"})
    except (RenderError, OSError, ValueError) as error:
        return jsonify(error=str(error)), 422

