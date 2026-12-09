// Local speech to text with Whisper, running in the page through WebAssembly.
// Audio never leaves the Mac. The model downloads from Hugging Face on first use
// (about 140 MB for base.en) and is cached after that.
import { pipeline, env } from '../../node_modules/@huggingface/transformers/dist/transformers.min.js';

env.allowLocalModels = false;
env.useBrowserCache = typeof caches !== 'undefined';
// Load the ONNX runtime files from our own node_modules, not a CDN.
env.backends.onnx.wasm.wasmPaths = new URL('../../node_modules/@huggingface/transformers/dist/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

let current = { model: null, promise: null };

export function preloadWhisper(model, onStatus = () => {}) {
  if (current.model === model && current.promise) return current.promise;
  current = {
    model,
    promise: pipeline('automatic-speech-recognition', model, {
      progress_callback: (p) => {
        if (p.status === 'progress' && p.total) onStatus(`⏳ Model ${Math.round((p.loaded / p.total) * 100)}%`);
      },
    }),
  };
  current.promise.catch(() => (current = { model: null, promise: null }));
  return current.promise;
}

// Whisper wants mono 16 kHz samples.
async function toMono16k(blob) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (audio.numberOfChannels === 1) return audio.getChannelData(0);
    const a = audio.getChannelData(0);
    const b = audio.getChannelData(1);
    const mono = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) mono[i] = (a[i] + b[i]) / 2;
    return mono;
  } finally {
    ctx.close();
  }
}

export async function transcribe(blob, model, onStatus = () => {}) {
  const asr = await preloadWhisper(model, onStatus);
  onStatus('⏳ Transcribing');
  const samples = await toMono16k(blob);
  const result = await asr(samples, { chunk_length_s: 30, stride_length_s: 5 });
  return (result.text || '').trim();
}
