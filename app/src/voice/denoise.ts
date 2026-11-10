// RNNoise ("strong" noise suppression) as an AudioWorklet node. Loaded only when asked for:
// nothing here runs (and no wasm is fetched) until the first createDenoiser call.
import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import workletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import wasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import simdUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";

/** The wasm binary, fetched and checked once per app run (a failure is not kept: next call retries). */
let binary: Promise<ArrayBuffer> | null = null;

async function fetchBinary(): Promise<ArrayBuffer> {
  // Picks the SIMD build when WebAssembly.validate of a SIMD probe passes.
  const bytes = await loadRnnoise({ url: wasmUrl, simdUrl });
  // The worklet instantiates the binary by itself and swallows a failure (its output would
  // just stay silent). Compiling here fails the same way first: CSP without
  // 'wasm-unsafe-eval', a wrong file (e.g. an HTML 404 page), an unsupported build.
  await WebAssembly.compile(bytes);
  return bytes;
}

function loadBinary(): Promise<ArrayBuffer> {
  if (!binary) {
    const p = fetchBinary();
    binary = p;
    p.catch(() => {
      if (binary === p) binary = null;
    });
  }
  return binary;
}

/**
 * A mono RNNoise node for `ctx` (48 kHz), not connected to anything. Throws on any load
 * failure (wasm fetch or compile, worklet module, node creation).
 */
export async function createDenoiser(ctx: AudioContext): Promise<AudioNode> {
  const [wasmBinary] = await Promise.all([loadBinary(), ctx.audioWorklet.addModule(workletUrl)]);
  return new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
}
