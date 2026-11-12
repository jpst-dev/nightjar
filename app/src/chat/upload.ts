import type { Upload } from "@api/index";
import type { AppError } from "../lib/errors";
import type { TimerLike } from "../lib/ws";

/**
 * An upload with no progress for this long (or, once the body is out, no answer) is aborted and fails as
 * `unreachable`, so a stalled upload does not hold the session's upload queue until the user clicks X.
 */
export const UPLOAD_STALL_MS = 30000;

type UploadOptions = {
  base: string;
  token: string | null;
  file: Blob;
  width: number;
  height: number;
  onProgress: (fraction: number) => void;
  xhr?: () => XMLHttpRequest;
  timers?: TimerLike;
};

const defaultTimers: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * `POST {base}/api/uploads` with the raw file as the body (XHR, for upload progress). Failures are the
 * `AppError` shapes `Api` throws. A network error stays `unreachable` (retryable); callers pre-check
 * type and size with `checkImageFile`, because the server's early 413/415 can arrive as a reset.
 * No progress for `UPLOAD_STALL_MS` (the body out and no answer counts too) aborts it: `unreachable`.
 */
export function uploadImage(o: UploadOptions): { done: Promise<Upload>; abort(): void } {
  const x = o.xhr ? o.xhr() : new XMLHttpRequest();
  const timers = o.timers ?? defaultTimers;
  let stall: unknown = null;
  const disarm = () => {
    if (stall !== null) timers.clearTimeout(stall);
    stall = null;
  };
  const arm = () => {
    disarm();
    stall = timers.setTimeout(() => {
      stall = null;
      x.abort();
    }, UPLOAD_STALL_MS);
  };
  const done = new Promise<Upload>((resolve, reject) => {
    const unreachable = () => {
      disarm();
      reject({ kind: "unreachable" } satisfies AppError);
    };
    x.open("POST", `${o.base}/api/uploads?width=${o.width}&height=${o.height}`);
    if (o.token) x.setRequestHeader("Authorization", `Bearer ${o.token}`);
    x.upload.onprogress = (e) => {
      arm();
      if (e.lengthComputable && e.total > 0) o.onProgress(e.loaded / e.total);
    };
    // The body is out: the same time for the answer.
    x.upload.onload = arm;
    x.onerror = unreachable;
    x.onabort = unreachable;
    x.onload = () => {
      disarm();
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
    arm();
    x.send(o.file);
  });
  return {
    done,
    abort: () => {
      disarm();
      x.abort();
    },
  };
}
