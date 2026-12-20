import { heicTo } from "heic-to/next";

self.onmessage = async ({ data: url }) => {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Photo unavailable");
    const blob = await response.blob();
    self.postMessage(await heicTo({ blob, type: "image/jpeg", quality: 0.85 }));
  } catch {
    self.postMessage(null);
  }
};
