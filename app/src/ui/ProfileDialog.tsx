import type { User } from "@api/index";
import { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../copy";
import type { AppError } from "../lib/errors";
import type { Api } from "../lib/api";
import { pickImage } from "../profile/pick-image";
import { photoUrl, shownName } from "../state/people";
import { adminErrorText, imageUploadErrorText } from "./admin-model";
import { Avatar } from "./Avatar";
import { CropEditor } from "./CropEditor";
import { trapTab, useEscapeLayer } from "./layers";

export const MAX_DISPLAY_NAME = 32;

export type ProfileDialogProps = {
  api: Api;
  /** My user, as the store has it (it follows `user_updated`). */
  me: User;
  serverUrl: string;
  /** Must be stable (it is the dialog's Escape layer). */
  onClose(): void;
};

const errorText = (e: unknown) =>
  (e as Partial<AppError> | null)?.kind === "api" && (e as { code?: string }).code === "invalid_display_name"
    ? copy.profile.errors.invalidName
    : adminErrorText(e);

/** "Editar perfil": my photo (saved from the crop editor) and my display name (saved with "Salvar"). */
export function ProfileDialog(p: ProfileDialogProps) {
  const { me, onClose } = p;
  const [name, setName] = useState(me.display_name ?? "");
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cropping = bitmap !== null;
  useEscapeLayer(onClose);

  useEffect(() => {
    if (cropping) return;
    nameRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) nameRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [cropping]);

  const closeCrop = useCallback(() => {
    setBitmap((b) => {
      b?.close();
      return null;
    });
    setPhotoError(null);
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    const r = await pickImage(file);
    if ("error" in r) setPhotoError(copy.profile.errors[r.error]);
    else setBitmap(r.bitmap);
  };

  const savePhoto = async (blob: Blob) => {
    setBusy(true);
    setPhotoError(null);
    try {
      await p.api.putImage("/api/me/avatar", blob);
      closeCrop();
    } catch (e) {
      setPhotoError(imageUploadErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async () => {
    setBusy(true);
    setPhotoError(null);
    try {
      await p.api.deleteAvatar();
    } catch (e) {
      setPhotoError(adminErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveName = async () => {
    if (busy) return;
    setBusy(true);
    setNameError(null);
    const trimmed = name.trim();
    try {
      await p.api.updateProfile(trimmed === "" ? null : trimmed);
      onClose();
    } catch (e) {
      setNameError(errorText(e));
      setBusy(false);
    }
  };

  if (bitmap) {
    return (
      <CropEditor bitmap={bitmap} mask="circle" busy={busy} error={photoError} onCancel={closeCrop} onSave={savePhoto} />
    );
  }

  const t = copy.profile;
  return (
    <div
      className="scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-title"
        onKeyDown={(e) => {
          if (dialogRef.current) trapTab(dialogRef.current, e);
        }}
      >
        <header>
          <h2 id="profile-title">{t.title}</h2>
        </header>
        <section>
          <div className="profile-photo">
            <Avatar id={me.id} name={shownName(me)} size="xl" photo={photoUrl(p.serverUrl, me.avatar)} />
            <div className="profile-photo-acts">
              <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                {t.changePhoto}
              </button>
              {me.avatar && (
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void removePhoto()}>
                  {t.removePhoto}
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                className="profile-file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void onFile(f);
                }}
              />
            </div>
          </div>
          {photoError && (
            <p className="profile-error" role="alert">
              {photoError}
            </p>
          )}
          <label className="field">
            <span>{t.nameLabel}</span>
            <input
              ref={nameRef}
              type="text"
              value={name}
              maxLength={MAX_DISPLAY_NAME}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName();
              }}
            />
          </label>
          <p className="hint">{t.nameHint(me.username)}</p>
          {nameError && (
            <p className="profile-error" role="alert">
              {nameError}
            </p>
          )}
        </section>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t.cancel}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveName()}>
            {t.save}
          </button>
        </div>
      </div>
    </div>
  );
}
