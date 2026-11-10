// AudioWorkletProcessor "speaking-detector": thin wrapper over SpeakingDetector. Posts only
// the state changes (a boolean). Bundled by Vite (`?worker&url`) and served from the app
// origin (CSP script-src 'self'), like the gate worklet.

import { SpeakingDetector } from "./speaking";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const QUANTUM = 128;

class SpeakingProcessor extends AudioWorkletProcessor {
  private readonly detector = new SpeakingDetector(sampleRate);
  private readonly silence = new Float32Array(QUANTUM);
  private alive = true;

  constructor() {
    super();
    // "stop": the node was disconnected; returning false lets it be collected.
    this.port.onmessage = () => {
      this.alive = false;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.alive) return false;
    // No input (e.g. the track ended) counts as silence, so the hangover still runs out.
    const change = this.detector.process(inputs[0]?.[0] ?? this.silence);
    if (change !== null) this.port.postMessage(change);
    return true;
  }
}

registerProcessor("speaking-detector", SpeakingProcessor);
