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

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await fetch(this.base + path, init);
    } catch (e) {
      if (e instanceof TypeError) throw { kind: "unreachable" } satisfies AppError;
      throw e;
    }

    if (res.ok) {
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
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
