// AudioWorkletProcessor "noise-gate": thin wrapper over NoiseGate + GateWindow.
// Bundled by Vite (`?worker&url`) and served from the app origin (CSP script-src 'self').

import { NoiseGate, type GateMode } from "./gate";
import { GateWindow } from "./gate-window";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const METER_EVERY_MS = 50;

class NoiseGateProcessor extends AudioWorkletProcessor {
  private readonly gate = new NoiseGate({ kind: "auto" });
  private readonly win = new GateWindow(this.gate, sampleRate);
  // The monitor (second output): same mode and input, but no push-to-talk and no hold.
  private readonly monitorGate = new NoiseGate({ kind: "auto" });
  private readonly monitorWin = new GateWindow(this.monitorGate, sampleRate);
  private sinceMeter = 0;
  private wasOpen = false;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ type: string; mode?: GateMode; open?: boolean | null; on?: boolean }>) => {
      if (e.data.type === "mode" && e.data.mode) {
        this.gate.setMode(e.data.mode);
        this.monitorGate.setMode(e.data.mode);
      }
      if (e.data.type === "talk" && e.data.open !== undefined) this.gate.setTalk(e.data.open);
      if (e.data.type === "hold" && e.data.on !== undefined) this.win.setHold(e.data.on);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (!out) return true;
    const monitor = outputs[1]?.[0];
    const inp = inputs[0]?.[0];
    if (!inp) {
      this.win.idle(out); // no input counts as closed (my ring goes off)
      if (monitor) this.monitorWin.idle(monitor);
    } else {
      this.win.process(inp, out);
      if (monitor) this.monitorWin.process(inp, monitor);
    }
    // Each open/close at once (the speaking ring), not only in the 50 ms meter message.
    if (this.win.open !== this.wasOpen) {
      this.wasOpen = this.win.open;
      this.port.postMessage({ type: "gate", open: this.wasOpen });
    }
    this.sinceMeter += (out.length * 1000) / sampleRate;
    if (this.sinceMeter >= METER_EVERY_MS) {
      this.sinceMeter -= METER_EVERY_MS;
      this.port.postMessage({
        levelDb: this.win.levelDb,
        floorDb: this.win.floorDb,
        thresholdDb: this.win.thresholdDb,
        open: this.win.open,
      });
    }
    return true;
  }
}

registerProcessor("noise-gate", NoiseGateProcessor);
