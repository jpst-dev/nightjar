import { copy } from "../copy";
import type { Offer } from "./launch";

export type NoticeState = { offer: Offer | null; postponed: boolean; confirming: boolean };
export const NOTICE_IDLE: NoticeState = { offer: null, postponed: false, confirming: false };

export type NoticeEvent =
  | { type: "offer"; offer: Offer } // a check found (and downloaded) a version: shows again after "Depois"
  | { type: "later" } // "Depois", on the notice or on the in-call question
  | { type: "install"; inCall: boolean } // "Reiniciar e atualizar"
  | { type: "confirm" } // "Atualizar agora" on the in-call question
  | { type: "failed" }; // the install came back: mark the offer as tried

export function reduceNotice(s: NoticeState, e: NoticeEvent): { state: NoticeState; install: boolean } {
  switch (e.type) {
    case "offer":
      return { state: { offer: e.offer, postponed: false, confirming: false }, install: false };
    case "later":
      if (s.confirming) return { state: { ...s, confirming: false }, install: false };
      return { state: { ...s, postponed: true }, install: false };
    case "install":
      if (s.offer === null) return { state: s, install: false };
      if (e.inCall) return { state: { ...s, confirming: true }, install: false };
      return { state: s, install: true };
    case "confirm":
      if (s.offer === null || !s.confirming) return { state: s, install: false };
      return { state: { ...s, confirming: false }, install: true };
    case "failed":
      if (s.offer === null) return { state: s, install: false };
      return { state: { offer: { ...s.offer, tried: true }, postponed: false, confirming: false }, install: false };
  }
}

export type NoticeView =
  | null
  | { kind: "ready"; text: string; download: boolean } // download = show "Baixar o instalador"
  | { kind: "confirm"; text: string };

export function noticeView(s: NoticeState): NoticeView {
  if (s.offer === null || s.postponed) return null;
  if (s.confirming) return { kind: "confirm", text: copy.update.leaveCall };
  return { kind: "ready", text: copy.update.ready(s.offer.version), download: s.offer.tried };
}
