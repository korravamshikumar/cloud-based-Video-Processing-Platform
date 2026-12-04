const API_BASE = "http://localhost:8000";

const $ = (id) => document.getElementById(id);
const formatBytes = (bytes) => {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${units[i]}`;
};
const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function setStatus(message, isError = false) {
  const el = $("upload-status");
  if (el) {
    el.textContent = message;
    el.style.color = isError ? "#ff8d9b" : "";
  }
}
function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2800);
}

async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, options);
  let body = {};
  try { body = await response.json(); } catch (_) {}
  if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`);
  return body;
}

function secondsToTimestamp(value) {
  const total = Math.max(0, Math.floor(Number(value) * 10) / 10);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = (total % 60).toFixed(1).padStart(4, "0");
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${seconds}`;
}
function formatTimestamp(value) {
  const total = Math.max(0, Number(value) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = Math.floor(total % 60);
  return hours ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function selectedOperations() {
  return [...document.querySelectorAll('input[name="operation"]:checked')].map((el) => el.value);
}

async function processSelectedVideo() {
  const file = $("file")?.files?.[0];
  if (!file) {
    setStatus("Please choose a video file first.", true);
    showToast("Choose a video first");
    return;
  }
  const ops = selectedOperations();
  const data = new FormData();
  data.append("file", file);
  data.append("compress", String(ops.includes("compress")));
  data.append("thumbnail", String(ops.includes("thumbnail")));
  data.append("thumbnail_time", String(Number($("thumbnail-time-range")?.value || 0)));
  data.append("convert_format", ops.includes("convert") ? ($("convert-format")?.value || "mp4") : "");
  data.append("extract_audio", String(ops.includes("audio")));
  data.append("resolution", ops.includes("resolution") ? ($("resolution-size")?.value || "720p") : "original");
  const trimEnabled = ops.includes("trim");
  const trimStart = Number($("trim-start-range")?.value || 0);
  const trimEnd = Number($("trim-end-range")?.value || 0);
  if (trimEnabled && (!Number.isFinite(trimStart) || !Number.isFinite(trimEnd) || trimEnd <= trimStart)) {
    setStatus("Choose a valid trim range: the end must be later than the start.", true);
    showToast("Adjust the trim start and end times");
    return;
  }
  data.append("trim_start", trimEnabled ? secondsToTimestamp(trimStart) : "");
  data.append("trim_end", trimEnabled ? secondsToTimestamp(trimEnd) : "");

  const button = $("process-btn");
  if (button) { button.disabled = true; button.textContent = "Uploading…"; }
  setStatus("Uploading video and creating a processing job…");
  try {
    const job = await api("/api/jobs", { method: "POST", body: data });
    setStatus(`Upload complete. Job ${job.id} is ${job.status}.`);
    showToast("Video queued for processing");
    if ($("file")) $("file").value = "";
    const selected = $("selected-file");
    if (selected) selected.style.display = "none";
    await refreshJobs();
    pollJob(job.id);
  } catch (error) {
    setStatus(error.message || "Could not upload video.", true);
    showToast("Upload failed");
  } finally {
    if (button) { button.disabled = false; button.innerHTML = "Process video &nbsp; →"; }
  }
}

async function refreshJobs() {
  const container = $("videos");
  if (!container) return;
  try {
    const result = await api("/api/jobs");
    const jobs = result.jobs || [];
    const placeholder = $("video-placeholder");
    if (placeholder) placeholder.style.display = jobs.length ? "none" : "";
    $("video-count") && ($("video-count").textContent = String(jobs.length));
    $("job-count") && ($("job-count").textContent = String(jobs.filter(j => ["queued", "processing"].includes(j.status)).length));
    if (!jobs.length) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = jobs.map((job) => {
      const status = job.status || "queued";
      const label = status.charAt(0).toUpperCase() + status.slice(1);
      const output = job.output_url
        ? `<a class="download-link" href="${API_BASE}${job.output_url}" download>Download result ↗</a>` : "";
      const thumbnail = job.thumbnail_url
        ? `<img class="job-thumbnail" src="${API_BASE}${job.thumbnail_url}" alt="Thumbnail for ${escapeText(job.original_name)}">` : "";
      return `<article class="job-card">
        ${thumbnail}
        <div class="job-main">
          <div class="job-title" title="${escapeText(job.original_name)}">${escapeText(job.original_name)}</div>
          <div class="job-meta">${formatBytes(job.size_bytes)} · ${job.created_at ? new Date(job.created_at).toLocaleString() : "Recently added"}</div>
          <div class="job-status ${escapeText(status)}">${escapeText(label)}</div>
          ${job.error ? `<div class="job-error">${escapeText(job.error)}</div>` : ""}
          ${output}
        </div>
        <button class="delete-job" type="button" data-delete="${escapeText(job.id)}" aria-label="Delete ${escapeText(job.original_name)}" title="Delete job">×</button>
      </article>`;
    }).join("");
  } catch (error) {
    container.innerHTML = `<p class="hint">Cannot reach the API. Start Docker and refresh this page.</p>`;
    $("video-count") && ($("video-count").textContent = "—");
    $("job-count") && ($("job-count").textContent = "—");
  }
}

async function pollJob(id) {
  for (let attempt = 0; attempt < 240; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 2500));
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
      await refreshJobs();
      if (job.status === "completed") {
        setStatus("Processing complete. Your result is ready in Recent videos.");
        showToast("Your processed video is ready");
        return;
      }
      if (job.status === "failed") {
        setStatus(`Processing failed: ${job.error || "Unknown error"}`, true);
        return;
      }
    } catch (_) {}
  }
}

async function deleteJob(id) {
  if (!confirm("Delete this video job and its files?")) return;
  try {
    const response = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!response.ok) {
      let body = {};
      try { body = await response.json(); } catch (_) {}
      throw new Error(body.detail || "Could not delete job.");
    }
    showToast("Video job deleted");
    await refreshJobs();
  } catch (error) {
    showToast(error.message || "Delete failed");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const fileInput = $("file");
  const drop = $("drop");
  const selected = $("selected-file");
  const selectedName = $("selected-name");
  const selectedSize = $("selected-size");
  const trimCheckbox = document.querySelector('input[name="operation"][value="trim"]');
  const convertCheckbox = document.querySelector('input[name="operation"][value="convert"]');
  const resolutionCheckbox = document.querySelector('input[name="operation"][value="resolution"]');
  const convertSettings = $("convert-settings");
  const resolutionSettings = $("resolution-settings");
  const syncProcessingSettings = () => {
    convertSettings?.classList.toggle("visible", Boolean(convertCheckbox?.checked));
    resolutionSettings?.classList.toggle("visible", Boolean(resolutionCheckbox?.checked));
  };
  convertCheckbox?.addEventListener("change", syncProcessingSettings);
  resolutionCheckbox?.addEventListener("change", syncProcessingSettings);
  syncProcessingSettings();
  const trimPanel = $("trim-panel");
  const trimPreview = $("trim-preview");
  const trimStartRange = $("trim-start-range");
  const trimEndRange = $("trim-end-range");
  const trimStartLabel = $("trim-start-label");
  const trimEndLabel = $("trim-end-label");
  const trimSummary = $("trim-summary");
  let previewUrl = null;
  let videoDuration = 0;

  const thumbnailCheckbox = document.querySelector('input[name="operation"][value="thumbnail"]');
  const thumbnailPanel = $("thumbnail-panel");
  const thumbnailPreview = $("thumbnail-preview");
  const thumbnailRange = $("thumbnail-time-range");
  const thumbnailTimeLabel = $("thumbnail-time-label");
  const thumbnailFrameSummary = $("thumbnail-frame-summary");
  let thumbnailPreviewUrl = null;
  let thumbnailDuration = 0;

  const updateThumbnailPosition = (seek = false) => {
    if (!thumbnailRange) return;
    const time = Number(thumbnailRange.value || 0);
    if (thumbnailTimeLabel) thumbnailTimeLabel.textContent = formatTimestamp(time);
    if (thumbnailFrameSummary) thumbnailFrameSummary.textContent = `Thumbnail will be captured at ${formatTimestamp(time)}.`;
    if (seek && thumbnailPreview && thumbnailPreview.readyState >= 1) {
      thumbnailPreview.currentTime = Math.min(time, Math.max(0, thumbnailPreview.duration - 0.05));
    }
  };
  const loadThumbnailPreview = (file) => {
    if (!thumbnailPreview || !file) return;
    if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
    thumbnailPreviewUrl = URL.createObjectURL(file);
    thumbnailPreview.src = thumbnailPreviewUrl;
    thumbnailPreview.load();
    thumbnailDuration = 0;
    if (thumbnailFrameSummary) thumbnailFrameSummary.textContent = "Loading video duration…";
  };
  thumbnailPreview?.addEventListener("loadedmetadata", () => {
    thumbnailDuration = Number.isFinite(thumbnailPreview.duration) ? thumbnailPreview.duration : 0;
    if (!thumbnailDuration || thumbnailDuration <= 0) {
      if (thumbnailFrameSummary) thumbnailFrameSummary.textContent = "Could not read this video's duration.";
      return;
    }
    thumbnailRange.min = "0";
    thumbnailRange.max = String(Math.max(0, thumbnailDuration - 0.05));
    thumbnailRange.step = "0.1";
    thumbnailRange.value = String(Math.min(1, Math.max(0, thumbnailDuration - 0.05)));
    updateThumbnailPosition(true);
  });
  thumbnailRange?.addEventListener("input", () => updateThumbnailPosition(true));
  thumbnailPreview?.addEventListener("seeked", () => updateThumbnailPosition(false));
  thumbnailCheckbox?.addEventListener("change", () => {
    thumbnailPanel?.classList.toggle("visible", thumbnailCheckbox.checked);
    if (thumbnailCheckbox.checked && fileInput?.files?.[0] && !thumbnailPreviewUrl) loadThumbnailPreview(fileInput.files[0]);
    if (thumbnailCheckbox.checked) thumbnailPanel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  const updateTrimUi = (seekPreview = false) => {
    if (!trimStartRange || !trimEndRange || !videoDuration) return;
    let start = Number(trimStartRange.value);
    let end = Number(trimEndRange.value);
    if (start >= end) {
      if (document.activeElement === trimStartRange) {
        end = Math.min(videoDuration, start + 0.1);
        trimEndRange.value = String(end);
      } else {
        start = Math.max(0, end - 0.1);
        trimStartRange.value = String(start);
      }
    }
    trimStartLabel.textContent = formatTimestamp(start);
    trimEndLabel.textContent = formatTimestamp(end);
    trimSummary.textContent = `Selected clip: ${formatTimestamp(end - start)} (${formatTimestamp(start)} – ${formatTimestamp(end)})`;
    if (seekPreview && trimPreview && trimPreview.readyState >= 1) {
      trimPreview.currentTime = start;
    }
  };

  const loadTrimPreview = (file) => {
    if (!trimPreview || !file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    trimPreview.src = previewUrl;
    trimPreview.load();
    videoDuration = 0;
    if (trimSummary) trimSummary.textContent = "Loading video duration…";
  };

  trimPreview?.addEventListener("loadedmetadata", () => {
    if (!Number.isFinite(trimPreview.duration) || trimPreview.duration <= 0) {
      trimSummary.textContent = "Could not read this video's duration. Try another video format.";
      return;
    }
    videoDuration = trimPreview.duration;
    trimStartRange.min = "0";
    trimStartRange.max = String(videoDuration);
    trimStartRange.step = "0.1";
    trimStartRange.value = "0";
    trimEndRange.min = "0.1";
    trimEndRange.max = String(videoDuration);
    trimEndRange.step = "0.1";
    trimEndRange.value = String(videoDuration);
    updateTrimUi();
  });
  trimStartRange?.addEventListener("input", () => updateTrimUi(true));
  trimEndRange?.addEventListener("input", () => updateTrimUi());
  trimCheckbox?.addEventListener("change", () => {
    trimPanel?.classList.toggle("visible", trimCheckbox.checked);
    if (trimCheckbox.checked && fileInput?.files?.[0] && !previewUrl) loadTrimPreview(fileInput.files[0]);
    if (trimCheckbox.checked) trimPanel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  const displayFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|mkv|avi|webm|m4v|mpeg|mpg)$/i.test(file.name)) {
      setStatus("Please select a supported video file.", true);
      if (fileInput) fileInput.value = "";
      return;
    }
    if (selectedName) selectedName.textContent = file.name;
    if (selectedSize) selectedSize.textContent = formatBytes(file.size);
    if (selected) selected.style.display = "flex";
    loadTrimPreview(file);
    loadThumbnailPreview(file);
    setStatus("Video selected. Choose your operations and press Process video.");
  };

  drop?.addEventListener("click", () => fileInput?.click());
  drop?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); fileInput?.click(); }
  });
  fileInput?.addEventListener("change", () => displayFile(fileInput.files?.[0]));
  ["dragenter", "dragover"].forEach(type => drop?.addEventListener(type, (event) => {
    event.preventDefault(); drop.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach(type => drop?.addEventListener(type, (event) => {
    event.preventDefault(); drop.classList.remove("dragging");
  }));
  drop?.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    if (fileInput && event.dataTransfer.files.length) {
      try { fileInput.files = event.dataTransfer.files; } catch (_) {}
    }
    displayFile(file);
  });
  $("remove-file")?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (fileInput) fileInput.value = "";
    if (selected) selected.style.display = "none";
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null; videoDuration = 0;
    if (trimPreview) { trimPreview.removeAttribute("src"); trimPreview.load(); }
    if (trimCheckbox) trimCheckbox.checked = false;
    trimPanel?.classList.remove("visible");
    if (thumbnailCheckbox) thumbnailCheckbox.checked = false;
    thumbnailPanel?.classList.remove("visible");
    if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
    thumbnailPreviewUrl = null; thumbnailDuration = 0;
    if (thumbnailPreview) { thumbnailPreview.removeAttribute("src"); thumbnailPreview.load(); }
    setStatus("Video selection cleared.");
  });
  $("process-btn")?.addEventListener("click", processSelectedVideo);
  $("videos")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete]");
    if (button) deleteJob(button.dataset.delete);
  });

  // A few small presentation rules for elements rendered by this integration script.
  const style = document.createElement("style");
  style.textContent = `
    .job-card{display:flex;gap:12px;align-items:flex-start;padding:13px;margin:10px 0;border:1px solid var(--line,#34354c);border-radius:13px;background:#171827;color:#f5f5ff;min-width:0}
    .job-main{flex:1;min-width:0}.job-title{font-size:12px;font-weight:800;overflow-wrap:anywhere}
    .job-meta{font-size:10px;color:var(--muted,#a2a5bd);margin-top:5px}
    .job-status{display:inline-block;font-size:10px;font-weight:800;padding:4px 7px;border-radius:7px;margin-top:8px;background:#ffffff12}
    .job-status.completed{color:#65e5b6;background:#65e5b61a}.job-status.failed{color:#ff8d9b;background:#ff8d9b1a}
    .job-status.processing{color:#78e6ff;background:#78e6ff1a}.job-status.queued{color:#c0b6ff;background:#c0b6ff1a}
    .job-error{font-size:11px;color:#ff9eaa;margin-top:7px;overflow-wrap:anywhere}
    .download-link{display:inline-block;margin-top:9px;color:#78e6ff;font-size:11px;font-weight:800;text-decoration:none}
    .job-thumbnail{width:70px;aspect-ratio:16/10;object-fit:cover;border-radius:8px}
    .delete-job{border:0;border-radius:8px;background:#ffffff12;color:#ddd;cursor:pointer;padding:3px 9px;font-size:18px}
    .dragging{outline:2px dashed #78e6ff;outline-offset:3px}
    #process-btn:disabled{opacity:.65;cursor:wait}
  `;
  document.head.appendChild(style);
  refreshJobs();
});
