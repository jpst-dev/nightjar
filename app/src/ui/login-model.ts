// Login screen logic (pure; the component only renders it).
import type { SetupStatus } from "@api/SetupStatus";

export type SetupCheck = {
  /** GET /api/setup for `http`; overlapping calls for one address share one request. */
  check(http: string): Promise<SetupStatus>;
  /** Drops the cached answer (and an in-flight one): the next check asks again. */
  forget(): void;
};

/** The host (and port) of a saved address; anything without a host comes back as it is. */
export function serverLabel(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/**
 * Setup checks for the login form. The mount (a saved address), blur and submit all check the
 * address and can overlap: they share the request (and so its result), and a success is cached
 * per address.
 */
export function createSetupCheck(get: (http: string) => Promise<SetupStatus>): SetupCheck {
  let done: { http: string; status: SetupStatus } | null = null;
  let inflight: { http: string; promise: Promise<SetupStatus> } | null = null;
  let generation = 0;
  return {
    check(http) {
      if (done?.http === http) return Promise.resolve(done.status);
      if (inflight?.http === http) return inflight.promise;
      const mine = generation;
      const promise: Promise<SetupStatus> = get(http).then(
        (status) => {
          if (inflight?.promise === promise) inflight = null;
          if (generation === mine) done = { http, status };
          return status;
        },
        (e: unknown) => {
          if (inflight?.promise === promise) inflight = null;
          throw e;
        },
      );
      inflight = { http, promise };
      return promise;
    },
    forget() {
      generation++;
      done = null;
      inflight = null;
    },
  };
}
