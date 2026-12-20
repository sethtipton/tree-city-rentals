export function isHeic(name, type) {
  return /^image\/hei[cf](-sequence)?$/i.test(type) ||
    ((!type || type === "application/octet-stream") && /\.hei[cf]$/i.test(name));
}

export function getAttachmentKind(file, fallback = "file") {
  if (file.type.startsWith("image/") || isHeic(file.name, file.type)) return "photo";
  if (file.type.startsWith("audio/")) return "audio";
  return fallback;
}

export function formatDuration(durationMs = 0) {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = String(seconds % 60).padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
