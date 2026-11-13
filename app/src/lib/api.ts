import type { SetMuteRequest, SetStatusRequest, UserStatus } from "@api/index";
import type { AppError } from "./errors";

export class Api {
  constructor(
    private base: string,
    private token: string | null,
    private onUnauthorized: () => void,
  ) {}

  setToken(t: string | null): void {
    this.token = t;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PATCH", path, body);
  }

  async del(path: string): Promise<void> {
    await this.request<void>("DELETE", path);
  }

  /** Sets (or, with null, clears) my display name (`204`). The name follows the server's `user_updated`. */
  async updateProfile(displayName: string | null): Promise<void> {
    await this.request<void>("PATCH", "/api/me/profile", { display_name: displayName });
  }

  /** Sets (or, with null, clears) the server's name (`204`). The name follows the server's `server_updated`. */
  async updateServer(name: string | null): Promise<void> {
    await this.request<void>("PATCH", "/api/server", { name });
  }

  /** Removes the server's icon (`204`). */
  async deleteServerIcon(): Promise<void> {
    await this.request<void>("DELETE", "/api/server/icon");
  }

  /** Removes my photo (`204`). */
  async deleteAvatar(): Promise<void> {
    await this.request<void>("DELETE", "/api/me/avatar");
  }

  /** `PUT`s an image as the raw body (`Content-Type` = the blob's type); the profile image routes. */
  putImage(path: "/api/me/avatar" | "/api/server/icon", blob: Blob): Promise<unknown> {
    return this.request<unknown>("PUT", path, undefined, blob);
  }

  /** Mutes or unmutes a channel for me (`204`). The state follows the server's `mute_updated`, not this call. */
  async setMute(channelId: number, muted: boolean): Promise<void> {
    await this.request<void>("POST", `/api/channels/${channelId}/mute`, { muted } satisfies SetMuteRequest);
  }

  /** Sets my chosen status (`204`). The state follows the server's `status_updated`, not this call. */
  async setStatus(status: UserStatus): Promise<void> {
    await this.request<void>("POST", "/api/me/status", { status } satisfies SetStatusRequest);
  }

  private async request<T>(method: string, path: string, body?: unknown, raw?: Blob): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const init: RequestInit = { method, headers };
    if (raw) {
      headers["Content-Type"] = raw.type;
      init.body = raw;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await fetch(this.base + path, init);
    } catch {
      // TypeError (network down) and anything else fetch rejects with (AbortError,
      // DOMException, ...): the request never got an answer.
      throw { kind: "unreachable" } satisfies AppError;
    }

    if (res.ok) {
      let text: string;
      try {
        text = await res.text();
      } catch {
        throw { kind: "unreachable" } satisfies AppError;
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        // e.g. an HTML page from a proxy in front of the backend
        throw { kind: "api", status: res.status, code: "invalid_response" } satisfies AppError;
      }
    }
    let code = "unknown";
    try {
      const parsed = (await res.json()) as { code?: unknown };
      if (typeof parsed.code === "string") code = parsed.code;
    } catch {
      // non-JSON body: keep "unknown"
    }
    // 401 without a token (login) is a normal API error, not a lost session; so is
    // invalid_credentials with one (wrong current password on a password change).
    if (res.status === 401 && this.token && code !== "invalid_credentials") {
      this.onUnauthorized();
      throw { kind: "unauthorized" } satisfies AppError;
    }
    throw { kind: "api", status: res.status, code } satisfies AppError;
  }
}
