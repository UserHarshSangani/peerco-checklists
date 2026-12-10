"use client";

// A soft, tactile UI "tick" played on taps — synthesised once with Web Audio
// (no audio file to download, works offline in the PWA) and replayed from a
// cached buffer so it lands with no perceptible delay.

export const CLICK_SOUND_STORAGE_KEY = "peerco:click-sound";

const listeners = new Set<() => void>();

let ctx: AudioContext | null = null;
let buffer: AudioBuffer | null = null;
let lastPlayed = 0;

export function readClickSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(CLICK_SOUND_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setClickSoundEnabled(enabled: boolean) {
  try {
    window.localStorage.setItem(CLICK_SOUND_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Preference just won't be remembered.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeClickSound(callback: () => void) {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

function renderClick(audio: AudioContext): AudioBuffer {
  const rate = audio.sampleRate;
  const length = Math.floor(rate * 0.06);
  const out = audio.createBuffer(1, length, rate);
  const data = out.getChannelData(0);
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    // Pitch glides down quickly: a rounded "tock" body…
    const freq = 1500 * Math.exp(-t * 40) + 650;
    phase += (2 * Math.PI * freq) / rate;
    const body = Math.sin(phase) * Math.exp(-t * 95);
    // …plus a very short, softened noise transient for the "click" edge.
    lp += 0.45 * (Math.random() * 2 - 1 - lp);
    const transient = lp * Math.exp(-t * 900);
    const attack = Math.min(1, i / (rate * 0.0008));
    data[i] = attack * (0.55 * body + 0.35 * transient);
  }
  return out;
}

export function playClick() {
  if (typeof window === "undefined") return;
  const now = performance.now();
  if (now - lastPlayed < 35) return; // de-dupe pointer + synthetic events
  lastPlayed = now;
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
      buffer = renderClick(ctx);
    }
    if (ctx.state === "suspended") void ctx.resume();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0.35;
    source.connect(gain).connect(ctx.destination);
    source.start();
  } catch {
    // Audio is a nicety; never let it break a tap.
  }
}
