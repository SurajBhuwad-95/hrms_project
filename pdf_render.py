"""Optional loopback DOCX-to-PDF conversion using a headless LibreOffice instance."""

from io import BytesIO
from os import environ
from pathlib import Path
from shutil import which
from subprocess import DEVNULL, SubprocessError, run
from sys import platform
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

RENDER_SLOTS = BoundedSemaphore(1)
MAX_DOCUMENT_SIZE = 10485760


class RenderError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def convert_docx(document):
    office = environ.get("MUSTARD_SOFFICE") or which("soffice")
    if not office:
        raise RenderError(503, "The layout-preserving PDF renderer is unavailable.")
    try:
        with ZipFile(BytesIO(document)) as archive:
            entries = archive.infolist()
            if (
                len(entries) > 500
                or sum(entry.file_size for entry in entries) > 40 * 1024 * 1024
                or "word/document.xml" not in archive.namelist()
                or "[Content_Types].xml" not in archive.namelist()
            ):
                raise ValueError
            for name in archive.namelist():
                normalized = name.lower()
                if "vbaproject" in normalized or normalized.startswith(("word/embeddings/", "word/activex/")):
                    raise ValueError
                if name.endswith(".rels"):
                    root = ElementTree.fromstring(archive.read(name))
                    if any(rel.get("TargetMode") == "External" for rel in root):
                        raise ValueError
    except (BadZipFile, ValueError, ElementTree.ParseError, RuntimeError):
        raise RenderError(400, "The renderer needs a valid self-contained Word document.") from None

    if not RENDER_SLOTS.acquire(blocking=False):
        raise RenderError(429, "The PDF renderer is busy. Try again shortly.")
    try:
        workspace = Path(__file__).resolve().parent / ".local-tools" / "pdf-temp"
        workspace.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix="mustard-pdf-", dir=workspace) as directory:
            temp = Path(directory)
            source = temp / "letter.docx"
            source.write_bytes(document)
            profile = (workspace / "office-profile").as_uri()
            args = [
                office, "--headless", "--nologo", f"-env:UserInstallation={profile}",
                "--convert-to", "pdf:writer_pdf_Export", "--outdir", directory, str(source),
            ]
            launcher_env = None
            if platform == "win32":
                launcher_env = {
                    **environ, "MUSTARD_RENDER_ENGINE": office, "MUSTARD_RENDER_PROFILE_URI": profile,
                    "MUSTARD_RENDER_OUTPUT_DIR": directory, "MUSTARD_RENDER_SOURCE_FILE": str(source),
                }
                args = [
                    "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                    '& $env:MUSTARD_RENDER_ENGINE "--headless" "--nologo" '
                    '"-env:UserInstallation=$env:MUSTARD_RENDER_PROFILE_URI" '
                    '"--convert-to" "pdf:writer_pdf_Export" "--outdir" $env:MUSTARD_RENDER_OUTPUT_DIR '
                    '$env:MUSTARD_RENDER_SOURCE_FILE; exit $LASTEXITCODE',
                ]
            run(args, env=launcher_env, timeout=180, check=True, stdin=DEVNULL, stdout=DEVNULL, stderr=DEVNULL)
            target = temp / "letter.pdf"
            if not target.is_file() or target.stat().st_size > MAX_DOCUMENT_SIZE:
                raise ValueError
            return target.read_bytes()
    except (OSError, SubprocessError, ValueError):
        raise RenderError(502, "The Word document could not be converted to PDF.") from None
    finally:
        RENDER_SLOTS.release()
