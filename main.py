import json, os, uuid
from pathlib import Path
from fastapi import FastAPI, Depends, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from redis import Redis
from .db import Base, engine, get_db
from .models import VideoJob

UPLOAD_DIR = Path("/app/uploads")
OUTPUT_DIR = Path("/app/outputs")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "500"))
redis_client = Redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True)

app = FastAPI(title="CloudClip API", version="1.0.0", description="Docker-based video processing API")
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware, allow_origins=origins if origins != ["*"] else ["*"],
    allow_credentials=False, allow_methods=["*"], allow_headers=["*"]
)

@app.on_event("startup")
def startup():
    Base.metadata.create_all(bind=engine)

@app.get("/")
def root():
    return {"app": "CloudClip", "message": "Video processing API is running", "docs": "/docs"}

@app.get("/health")
def health():
    try:
        redis_client.ping()
        return {"status": "ok", "redis": "ok"}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Redis unavailable: {exc}")

def job_dict(job: VideoJob):
    return {
        "id": job.id, "name": job.original_name, "original_name": job.original_name,
        "status": job.status, "options": json.loads(job.options_json or "{}"),
        "output_url": f"/api/jobs/{job.id}/download" if job.output_path else None,
        "thumbnail_url": f"/api/jobs/{job.id}/thumbnail" if job.thumbnail_path else None,
        "error": job.error, "size_bytes": job.size_bytes,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "updated_at": job.updated_at.isoformat() if job.updated_at else None,
    }

@app.post("/api/jobs", status_code=202)
async def create_job(
    file: UploadFile = File(...),
    compress: bool = Form(False),
    thumbnail: bool = Form(False),
    thumbnail_time: float = Form(1.0),
    convert_format: str = Form(""),
    extract_audio: bool = Form(False),
    resolution: str = Form("original"),
    trim_start: str = Form(""),
    trim_end: str = Form(""),
    db: Session = Depends(get_db),
):
    name = Path(file.filename or "video").name
    allowed = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".mpeg", ".mpg"}
    if Path(name).suffix.lower() not in allowed:
        raise HTTPException(415, "Please upload a supported video file (MP4, MOV, MKV, AVI, WEBM, M4V).")
    job_id = str(uuid.uuid4())
    destination = UPLOAD_DIR / f"{job_id}{Path(name).suffix.lower()}"
    max_bytes = MAX_UPLOAD_MB * 1024 * 1024
    total = 0
    try:
        with destination.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > max_bytes:
                    out.close()
                    destination.unlink(missing_ok=True)
                    raise HTTPException(413, f"File exceeds the {MAX_UPLOAD_MB} MB limit.")
                out.write(chunk)
    finally:
        await file.close()
    if total == 0:
        destination.unlink(missing_ok=True)
        raise HTTPException(400, "The uploaded file is empty.")

    options = {
        "compress": compress, "thumbnail": thumbnail,
        "thumbnail_time": max(0.0, thumbnail_time),
        "convert_format": convert_format.lower().strip(),
        "extract_audio": extract_audio,
        "resolution": resolution,
        "trim_start": trim_start.strip(), "trim_end": trim_end.strip(),
    }
    if options["convert_format"] not in ("", "mp4", "webm", "mov"):
        destination.unlink(missing_ok=True)
        raise HTTPException(400, "Conversion format must be mp4, webm, or mov.")
    if resolution not in ("original", "1080p", "720p", "480p", "360p"):
        destination.unlink(missing_ok=True)
        raise HTTPException(400, "Unsupported resolution.")
    job = VideoJob(id=job_id, original_name=name, input_path=str(destination),
                   status="queued", options_json=json.dumps(options), size_bytes=total)
    db.add(job)
    db.commit()
    try:
        redis_client.lpush("cloudclip:jobs", job_id)
    except Exception as exc:
        job.status = "failed"
        job.error = f"Could not queue job: {exc}"
        db.commit()
        raise HTTPException(503, "Could not queue processing job.")
    return job_dict(job)

@app.get("/api/jobs")
def list_jobs(db: Session = Depends(get_db)):
    jobs = db.query(VideoJob).order_by(VideoJob.created_at.desc()).limit(100).all()
    return {"jobs": [job_dict(job) for job in jobs]}

@app.get("/api/jobs/{job_id}")
def get_job(job_id: str, db: Session = Depends(get_db)):
    job = db.get(VideoJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found.")
    return job_dict(job)

@app.get("/api/jobs/{job_id}/download")
def download_job(job_id: str, db: Session = Depends(get_db)):
    job = db.get(VideoJob, job_id)
    if not job or not job.output_path or not Path(job.output_path).is_file():
        raise HTTPException(404, "Output is not ready yet.")
    return FileResponse(job.output_path, filename=Path(job.output_path).name, media_type="application/octet-stream")

@app.get("/api/jobs/{job_id}/thumbnail")
def get_thumbnail(job_id: str, db: Session = Depends(get_db)):
    job = db.get(VideoJob, job_id)
    if not job or not job.thumbnail_path or not Path(job.thumbnail_path).is_file():
        raise HTTPException(404, "Thumbnail is not ready yet.")
    return FileResponse(job.thumbnail_path, media_type="image/jpeg")

@app.delete("/api/jobs/{job_id}", status_code=204)
def delete_job(job_id: str, db: Session = Depends(get_db)):
    job = db.get(VideoJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found.")
    for p in (job.input_path, job.output_path, job.thumbnail_path):
        if p:
            Path(p).unlink(missing_ok=True)
    db.delete(job)
    db.commit()
    return None
