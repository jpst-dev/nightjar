import type { Upload } from "@api/index";
import type { AppError } from "../lib/errors";

type UploadOptions = {
  base: string;
  token: string | null;
  file: Blob;
  width: number;
  height: number;
  onProgress: (fraction: number) => void;
  xhr?: () => XMLHttpRequest;
};

/**
 * `POST {base}/api/uploads` with the raw file as the body (XHR, for upload progress). Failures are the
 * `AppError` shapes `Api` throws. A network error stays `unreachable` (retryable); callers pre-check
 * type and size with `checkImageFile`, because the server's early 413/415 can arrive as a reset.
 */
export function uploadImage(o: UploadOptions): { done: Promise<Upload>; abort(): void } {
  const x = o.xhr ? o.xhr() : new XMLHttpRequest();
  const done = new Promise<Upload>((resolve, reject) => {
    const unreachable = () => reject({ kind: "unreachable" } satisfies AppError);
    x.open("POST", `${o.base}/api/uploads?width=${o.width}&height=${o.height}`);
    if (o.token) x.setRequestHeader("Authorization", `Bearer ${o.token}`);
    x.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) o.onProgress(e.loaded / e.total);
    };
    x.onerror = unreachable;
    x.onabort = unreachable;
    x.ontimeout = unreachable;
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) {
        try {
          resolve(JSON.parse(x.responseText) as Upload);
        } catch {
          reject({ kind: "api", status: x.status, code: "invalid_response" } satisfies AppError);
        }
        return;
      }
      let code = "unknown";
      try {
        const parsed = JSON.parse(x.responseText) as { code?: unknown };
        if (typeof parsed.code === "string") code = parsed.code;
      } catch {
        // non-JSON body: keep "unknown"
      }
      if (x.status === 401 && o.token) reject({ kind: "unauthorized" } satisfies AppError);
      else reject({ kind: "api", status: x.status, code } satisfies AppError);
    };
    x.send(o.file);
  });
  return { done, abort: () => x.abort() };
}
