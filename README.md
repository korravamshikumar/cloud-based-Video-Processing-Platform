# CloudClip — Full Project (Dashboard + API + Worker + Database)

This ZIP contains the full CloudClip demo project. The dashboard is included in `frontend/index.html`; the root `index.html` redirects to it so Live Server can be started from the project root too.

## 1. Extract and open the project

1. Extract `cloudclip-full-project.zip`.
2. In VS Code, choose **File → Open Folder** and select the extracted `cloudclip-full-project` folder.
3. You should see `index.html`, `frontend/`, and `backend/` in the Explorer.

## 2. Start the backend services

Make sure Docker Desktop is running and says the engine is ready. In the VS Code terminal:

```powershell
cd backend
docker compose up --build -d
docker compose ps
```

Wait for the services to start. Check `http://localhost:8000/health` and `http://localhost:8000/docs` in your browser. `/docs` is API documentation, not the dashboard.

## 3. Open the dashboard

**Option A — VS Code Live Server (recommended):**

1. In VS Code, open the project-root `index.html` OR `frontend/index.html`.
2. Right-click the open file and choose **Open with Live Server**.
3. The root `index.html` redirects to `frontend/index.html`. The browser should display the CloudClip dashboard.

**Option B — Python local server:**

Open a second terminal from the project root:

```powershell
cd frontend
py -m http.server 5500
```

Then visit `http://localhost:5500`.

The frontend calls the API at `http://localhost:8000`. The Compose configuration allows common Live Server origins on ports 5500 and 5173. If Live Server uses a different port, add that origin to `CORS_ORIGINS` in `backend/docker-compose.yml`, then recreate the backend container:

```powershell
cd backend
docker compose up -d --force-recreate backend
```

## Dashboard features

- Upload a video and track processing jobs.
- Compress video.
- Optionally generate a JPG thumbnail from a frame you select with the video preview and timeline slider.
- Convert to MP4, WebM, or MOV.
- Choose original resolution or 1080p, 720p, 480p, or 360p.
- Trim video using the preview player and start/end sliders.
- Extract audio to MP3.
- View job outputs and delete jobs.

Choose the relevant operation checkbox to reveal its settings. For a custom thumbnail, select a video, tick **Generate thumbnail**, then use the preview player and frame-position slider to choose the frame. For trimming, tick **Trim video**, then set the start and end sliders before clicking **Process video**.

## Useful commands

Run these from the `backend` directory:

```powershell
# Follow service logs
docker compose logs -f backend
docker compose logs -f worker

# Stop services but keep persisted data
docker compose down

# WARNING: also deletes persisted database and file volumes
docker compose down -v
```

## Demo limitations

This is a student/demo project, not production-ready. It does not include authentication, quotas, malware scanning, or production secrets management. MinIO is configured as an S3-compatible service, but this version stores upload/output files in shared Docker volumes rather than uploading them to MinIO. Try a small video first and check the worker logs if a job fails.
