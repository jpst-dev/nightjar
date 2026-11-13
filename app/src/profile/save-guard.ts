/**
 * One save at a time. `toBlob` is async, so the parent's `busy` turns true only after it yields: a second click in
 * that gap must not start a second upload. `begin` claims the slot (false when taken); `end` frees it, for a save
 * that produced nothing to upload.
 */
export type SaveGuard = { begin(): boolean; end(): void };

export function createSaveGuard(): SaveGuard {
  let taken = false;
  return {
    begin() {
      if (taken) return false;
      taken = true;
      return true;
    },
    end() {
      taken = false;
    },
  };
}
