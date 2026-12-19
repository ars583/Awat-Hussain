
from __future__ import annotations

import hashlib
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data" / "uploads"
WEB_DIR = BASE_DIR / "web"
MAX_FILE_SIZE = 32 * 1024 * 1024  # 32 MiB starter limit
DATA_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="ATune by AWAT API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:8000", "http://localhost:8000"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "application": "ATune by AWAT", "version": "0.1.0"}

@app.post("/api/files")
async def upload_file(file: UploadFile = File(...)) -> dict[str, Any]:
    name = Path(file.filename or "uploaded.bin").name
    if not name:
        raise HTTPException(400, "A filename is required.")
    data = await file.read(MAX_FILE_SIZE + 1)
    if len(data) > MAX_FILE_SIZE:
        raise HTTPException(413, "File exceeds the 32 MiB starter limit.")
    if not data:
        raise HTTPException(400, "The selected file is empty.")

    file_id = uuid.uuid4().hex
    stored_path = DATA_DIR / f"{file_id}.bin"
    stored_path.write_bytes(data)  # preserve the original bytes exactly

    return {
        "id": file_id,
        "filename": name,
        "size_bytes": len(data),
        "sha256": sha256(data),
        "stored_unchanged": True,
        "note": "File stored unchanged. Identification is not inferred from filename."
    }

@app.get("/api/files/{file_id}")
def file_info(file_id: str) -> dict[str, Any]:
    path = DATA_DIR / f"{file_id}.bin"
    if not path.is_file():
        raise HTTPException(404, "File not found.")
    data = path.read_bytes()
    return {
        "id": file_id,
        "size_bytes": len(data),
        "sha256": sha256(data),
        "first_bytes_hex": data[:64].hex(" ").upper(),
        "identification": {
            "status": "not_identified",
            "manufacturer": None,
            "ecu_family": None,
            "confidence": 0.0
        }
    }

@app.get("/api/files/{file_id}/hex")
def hex_preview(file_id: str, offset: int = 0, length: int = 256) -> dict[str, Any]:
    path = DATA_DIR / f"{file_id}.bin"
    if not path.is_file():
        raise HTTPException(404, "File not found.")
    if offset < 0 or length < 1 or length > 4096:
        raise HTTPException(400, "Use offset >= 0 and length between 1 and 4096.")
    data = path.read_bytes()
    chunk = data[offset:offset + length]
    rows = []
    for row_offset in range(0, len(chunk), 16):
        row = chunk[row_offset:row_offset + 16]
        rows.append({
            "offset": offset + row_offset,
            "hex": " ".join(f"{b:02X}" for b in row),
            "ascii": "".join(chr(b) if 32 <= b <= 126 else "." for b in row)
        })
    return {"id": file_id, "offset": offset, "length": len(chunk), "rows": rows}

@app.post("/api/compare")
async def compare_files(original: UploadFile = File(...), modified: UploadFile = File(...)) -> dict[str, Any]:
    a = await original.read(MAX_FILE_SIZE + 1)
    b = await modified.read(MAX_FILE_SIZE + 1)
    if len(a) > MAX_FILE_SIZE or len(b) > MAX_FILE_SIZE:
        raise HTTPException(413, "Each file must be 32 MiB or smaller.")
    limit = min(len(a), len(b))
    changed = [i for i in range(limit) if a[i] != b[i]]
    return {
        "original_size": len(a),
        "modified_size": len(b),
        "same_length": len(a) == len(b),
        "changed_byte_count": len(changed) + abs(len(a) - len(b)),
        "first_changed_offsets": changed[:100],
        "original_sha256": sha256(a),
        "modified_sha256": sha256(b)
    }

@app.get("/")
def index():
    return FileResponse(WEB_DIR / "index.html")

ASSETS_DIR = WEB_DIR / "assets"

if ASSETS_DIR.is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=ASSETS_DIR),
        name="assets"
    )
