import json, os, subprocess, time
from pathlib import Path
from redis import Redis
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy import text

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+psycopg://cloudclip:cloudclippass@localhost:5432/cloudclip")
redis_client = Redis.from_url(REDIS_URL, decode_responses=True)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
OUTPUT_DIR = Path("/app/outputs")
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

def update_job(job_id, **fields):
    allowed = {"status", "output_path", "thumbnail_path", "error"}
    fields = {k: v for k, v in fields.items() if k in allowed}
    if not fields:
        return
    assignments = ", ".join(f"{k} = :{k}" for k in fields)
    fields["id"] = job_id
    with engine.begin() as conn:
        conn.execute(text(f"UPDATE video_jobs SET {assignments}, updated_at = now() WHERE id = :id"), fields)

def run(cmd):
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60 * 60)
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout or "FFmpeg failed")[-2500:])
    return result

def process(job_id):
    with Session(engine) as session:
        row = session.execute(text("SELECT id, original_name, input_path, options_json FROM video_jobs WHERE id=:id"), {"id": job_id}).mappings().first()
    if not row:
        print(f"Job {job_id} was deleted; skipping", flush=True)
        return
    source = Path(row["input_path"])
    if not source.is_file():
        raise RuntimeError("Uploaded source file is missing.")
    options = json.loads(row["options_json"] or "{}")
    ext = source.suffix.lower()
    output_ext = options.get("convert_format") or ("mp3" if options.get("extract_audio") else ext.lstrip("."))
    if output_ext not in ("mp4", "webm", "mov", "mp3", "mkv", "avi", "m4v"):
        output_ext = "mp4"
    output = OUTPUT_DIR / f"{job_id}_processed.{output_ext}"
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if options.get("trim_start"):
        cmd += ["-ss", options["trim_start"]]
    cmd += ["-i", str(source)]
    if options.get("trim_end"):
        # End value is interpreted as a timestamp; calculate duration using ffprobe.
        start = options.get("trim_start") or "00:00:00"
        def seconds(v):
            parts = [float(x) for x in v.split(":")]
            if len(parts) == 3: return parts[0]*3600 + parts[1]*60 + parts[2]
            if len(parts) == 2: return parts[0]*60 + parts[1]
            return parts[0]
        duration = seconds(options["trim_end"]) - seconds(start)
        if duration <= 0:
            raise RuntimeError("Trim end must be later than trim start.")
        cmd += ["-t", str(duration)]
    if options.get("extract_audio"):
        cmd += ["-vn", "-codec:a", "libmp3lame", "-q:a", "3"]
        output = OUTPUT_DIR / f"{job_id}_audio.mp3"
    else:
        resolution = options.get("resolution", "original")
        heights = {"1080p": 1080, "720p": 720, "480p": 480, "360p": 360}
        if resolution in heights:
            cmd += ["-vf", f"scale=-2:'min({heights[resolution]},ih)'"]
        if options.get("compress"):
            cmd += ["-c:v", "libx264", "-crf", "28", "-preset", "medium", "-c:a", "aac", "-b:a", "128k"]
        fmt = options.get("convert_format")
        if fmt == "webm":
            cmd += ["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-c:a", "libopus"]
        elif fmt == "mp4":
            cmd += ["-c:v", "libx264", "-crf", "23", "-c:a", "aac", "-movflags", "+faststart"]
        elif fmt == "mov":
            cmd += ["-c:v", "libx264", "-c:a", "aac"]
    cmd.append(str(output))
    run(cmd)
    thumb_path = None
    if options.get("thumbnail"):
        thumb = OUTPUT_DIR / f"{job_id}_thumbnail.jpg"
        # Seek to the timestamp selected by the user in the dashboard.
        thumb_time = max(0.0, float(options.get("thumbnail_time", 1.0)))
        run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", str(thumb_time),
             "-i", str(source), "-frames:v", "1", "-q:v", "2", str(thumb)])
        thumb_path = str(thumb)
    update_job(job_id, status="completed", output_path=str(output), thumbnail_path=thumb_path, error=None)
    print(f"Completed job {job_id}", flush=True)

def main():
    print("CloudClip FFmpeg worker started; waiting for jobs...", flush=True)
    while True:
        try:
            item = redis_client.brpop("cloudclip:jobs", timeout=5)
            if not item:
                continue
            job_id = item[1]
            try:
                update_job(job_id, status="processing", error=None)
                process(job_id)
            except Exception as exc:
                update_job(job_id, status="failed", error=str(exc)[:4000])
                print(f"Job {job_id} failed: {exc}", flush=True)
        except Exception as exc:
            print(f"Worker connection error: {exc}", flush=True)
            time.sleep(3)

if __name__ == "__main__":
    main()
