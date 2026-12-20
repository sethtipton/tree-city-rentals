import { useEffect, useState } from "react";
import { isHeic } from "../lib/media";

// Decode one large phone photo at a time, off the UI thread.
let queue = Promise.resolve();

export function usePhotoPreview(photo, url) {
  const [preview, setPreview] = useState(null);
  const convert = !!url && isHeic(photo.file_name, photo.mime_type);
  useEffect(() => {
    if (!convert) return;
    let disposed = false;
    let objectUrl;
    let cancel;
    queue = queue.then(() => {
      if (disposed) return;
      return new Promise(resolve => {
        const worker = new Worker(new URL("../lib/heicPreview.worker.js", import.meta.url), { type: "module" });
        const timeout = setTimeout(fail, 30000);
        function fail() {
          if (!disposed) setPreview({ url, objectUrl: null });
          cancel();
        }
        cancel = () => {
          clearTimeout(timeout);
          worker.terminate();
          resolve();
        };
        worker.onmessage = ({ data }) => {
          if (!data) return fail();
          if (!disposed) {
            objectUrl = URL.createObjectURL(data);
            setPreview({ url, objectUrl });
          }
          cancel();
        };
        worker.onerror = fail;
        worker.postMessage(url);
      });
    }).catch(() => {
      if (!disposed) setPreview({ url, objectUrl: null });
      cancel?.();
    });
    return () => {
      disposed = true;
      cancel?.();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [convert, url]);
  if (!convert) return { src: url };
  return preview?.url === url ? { src: preview.objectUrl } : { loading: true };
}
