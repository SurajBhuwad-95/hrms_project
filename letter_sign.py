"""Record authenticated electronic signatures and archive the exact issued PDF."""

from hashlib import sha256
from io import BytesIO
import json
from os import environ
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

from letter_mail import DeliveryError


def signed_copy(original, letter_id, signatures):
    from pypdf import PdfReader, PdfWriter
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas

    certificate = BytesIO()
    sheet = canvas.Canvas(certificate, pagesize=A4, invariant=True)
    font = "Helvetica"
    if font_path := environ.get("MUSTARD_SIGNATURE_FONT"):
        font = "SignatureCertificate"
        pdfmetrics.registerFont(TTFont(font, font_path))
    sheet.setTitle("Electronic signature record")
    sheet.setFont(font, 18)
    sheet.drawString(50, 770, "Electronic signature record")
    sheet.setFont(font, 10)
    sheet.drawString(50, 745, "Issued letter version ID")
    sheet.drawString(50, 730, letter_id)
    sheet.drawString(50, 705, "SHA-256 of the issued PDF")
    sheet.drawString(50, 690, sha256(original).hexdigest())
    y = 650
    for signer in signatures:
        sheet.setFont(font, 12)
        sheet.drawString(50, y, signer["signatory"] + " signature")
        sheet.setFont(font, 10)
        # The typed signature appears on a separate sheet so the issued pages retain their layout.
        names = signer["name"]
        while names:
            length = len(names)
            while pdfmetrics.stringWidth(names[:length], font, 10) > 480:
                length -= 1
            sheet.drawString(50, y - 18, names[:length])
            names = names[length:]
            y -= 16
        sheet.drawString(50, y - 20, signer["signed_at"])
        y -= 63
    sheet.save()
    output = BytesIO()
    pdf = PdfWriter(clone_from=PdfReader(BytesIO(original)))
    certificate.seek(0)
    pdf.append(PdfReader(certificate))
    pdf.write(output)
    return output.getvalue()


def sign_letter(token, payload):
    project = environ.get("MUSTARD_MAIL_SUPABASE_URL")
    public_key = environ.get("MUSTARD_MAIL_PUBLIC_KEY")
    server_key = environ.get("MUSTARD_MAIL_SERVER_KEY")
    if not all((project, public_key, server_key)):
        raise DeliveryError(503, "The signing service has not been configured.")
    try:
        letter_id = str(UUID(payload["id"]))
        name = payload["name"].strip()
        if not 2 <= len(name) <= 120 or not payload["confirmed"]:
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError):
        raise DeliveryError(400, "Enter your name and confirm that you reviewed the issued PDF.") from None

    def request(path, caller=None, data=None, raw=False, content_type="application/json", method=None):
        key = public_key if caller else server_key
        headers = {"apikey": key, "Authorization": "Bearer " + (caller or key)}
        if data is not None:
            headers["Content-Type"] = content_type
            if content_type == "application/json":
                data = json.dumps(data).encode()
        with urlopen(Request(project.rstrip("/") + path, data=data, headers=headers, method=method),
                     timeout=20) as response:
            if raw:
                return response.read(10485761)
            return json.loads(response.read() or b"null")

    try:
        request("/rest/v1/rpc/record_letter_signature", caller=token,
                data={"p_letter": letter_id, "p_name": name})
    except HTTPError as error:
        if error.code in (401, 403):
            message = "This account cannot sign the letter."
        else:
            message = "Check that the name matches the issued letter and the signing period is still open."
        raise DeliveryError(400, message) from None

    letter = request("/rest/v1/letters?id=eq." + letter_id + "&select=candidate_id,pdf_path,signed_path")[0]
    if letter["signed_path"]:
        return "Signed"
    signatures = request(
        "/rest/v1/letter_signatures?letter_id=eq." + letter_id + "&select=signatory,name,signed_at&order=signatory"
    )
    if len(signatures) < 2:
        return "Signature recorded"
    try:
        original = request("/storage/v1/object/authenticated/letters/" + quote(letter["pdf_path"]), raw=True)
        if len(original) > 10485760 or not original.startswith(b"%PDF-"):
            raise ValueError
        document = signed_copy(original, letter_id, signatures)
        path = letter["candidate_id"] + "/" + str(uuid4()) + "-signed.pdf"
        request("/storage/v1/object/letters/" + quote(path), data=document, content_type="application/pdf")
        final_path = request("/rest/v1/rpc/finalize_signed_letter", data={
            "p_letter": letter_id, "p_path": path, "p_sha256": sha256(document).hexdigest(),
        })
        if final_path != path:
            request("/storage/v1/object/letters", data={"prefixes": [path]}, method="DELETE")
    except (ImportError, OSError, ValueError, IndexError, KeyError):
        raise DeliveryError(502, "Your signature was recorded. Retry to finish archiving the signed PDF.") from None
    return "Signed"
