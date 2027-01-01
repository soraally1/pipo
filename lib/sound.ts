"use client";

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export const SFX_PATHS = {
  // Umum
  ui_select: "/audio/sfx/ui_select.mp3",
  ui_confirm: "/audio/sfx/ui_confirm.mp3",
  victory: "/audio/sfx/victory.mp3",
  // PIPO Objection!
  topic_roll: "/audio/sfx/objection/topic_roll.mp3",
  objection_slam: "/audio/sfx/objection/objection_slam.mp3",
  gavel_knock: "/audio/sfx/objection/gavel_knock.mp3",
  verdict_accept: "/audio/sfx/objection/verdict_accept.mp3",
  verdict_reject: "/audio/sfx/objection/verdict_reject.mp3",
  // PileTrash
  countdown_tick: "/audio/sfx/piletrash/countdown_tick.mp3",
  countdown_go: "/audio/sfx/piletrash/countdown_go.mp3",
  card_shuffle: "/audio/sfx/piletrash/card_shuffle.mp3",
  trash_throw: "/audio/sfx/piletrash/trash_throw.mp3",
  trash_correct: "/audio/sfx/piletrash/trash_correct.mp3",
  trash_wrong: "/audio/sfx/piletrash/trash_wrong.mp3",
  card_fast_up: "/audio/sfx/piletrash/card_fast_up.mp3",
  card_slow_mo: "/audio/sfx/piletrash/card_slow_mo.mp3",
  card_add_trash: "/audio/sfx/piletrash/card_add_trash.mp3",
  card_swap_bins: "/audio/sfx/piletrash/card_swap_bins.mp3",
} as const;

export const BGM_PATHS = {
  piletrash: "/audio/music/piletrash.ogg",
  objection: "/audio/music/objection.ogg",
} as const;

export type BgmTrack = keyof typeof BGM_PATHS;

let activeBgmAudio: HTMLAudioElement | null = null;
let activeBgmTrack: BgmTrack | null = null;
let activeBgmTargetVolume = 0.28;
let activeBgmMuted = false;
let bgmFadeRaf: number | null = null;
let bgmUnlockCleanup: (() => void) | null = null;

function clearBgmFade() {
  if (bgmFadeRaf !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(bgmFadeRaf);
    bgmFadeRaf = null;
  }
}

function clearBgmUnlock() {
  if (bgmUnlockCleanup) {
    bgmUnlockCleanup();
    bgmUnlockCleanup = null;
  }
}

function fadeBgmTo(target: number, durationMs = 260) {
  if (!activeBgmAudio || typeof window === "undefined") return;
  clearBgmFade();
  const audio = activeBgmAudio;
  const clampedTarget = Math.max(0, Math.min(1, target));
  const startVol = Math.max(0, Math.min(1, audio.volume));
  if (Math.abs(clampedTarget - startVol) < 0.005 || durationMs <= 0) {
    audio.volume = clampedTarget;
    return;
  }
  const startTime = performance.now();
  const step = (now: number) => {
    if (activeBgmAudio !== audio) {
      bgmFadeRaf = null;
      return;
    }
    // Clamp t >= 0 because rAF timestamp can slightly precede performance.now()
    const t = Math.max(0, Math.min(1, (now - startTime) / durationMs));
    audio.volume = Math.max(
      0,
      Math.min(1, startVol + (clampedTarget - startVol) * t)
    );
    if (t < 1) {
      bgmFadeRaf = window.requestAnimationFrame(step);
    } else {
      bgmFadeRaf = null;
    }
  };
  bgmFadeRaf = window.requestAnimationFrame(step);
}

function tryPlayBgm(audio: HTMLAudioElement) {
  if (activeBgmMuted) return;
  void audio.play().catch((err: unknown) => {
    if (activeBgmAudio !== audio) return;
    const isAbort =
      err instanceof DOMException && err.name === "AbortError";
    if (isAbort) return;
    if (typeof window === "undefined" || bgmUnlockCleanup) return;
    const resume = () => {
      clearBgmUnlock();
      if (activeBgmAudio === audio && !activeBgmMuted) {
        void audio.play().catch(() => {});
        fadeBgmTo(activeBgmTargetVolume, 240);
      }
    };
    window.addEventListener("pointerdown", resume, { passive: true });
    window.addEventListener("keydown", resume, { passive: true });
    bgmUnlockCleanup = () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
    };
  });
}

export function startBgm(
  track: BgmTrack,
  opts?: { muted?: boolean; volume?: number }
): void {
  if (typeof window === "undefined") return;
  const vol = Math.max(0, Math.min(1, opts?.volume ?? 0.28));
  const muted = opts?.muted ?? false;
  activeBgmTargetVolume = vol;
  activeBgmMuted = muted;

  if (activeBgmAudio && activeBgmTrack === track) {
    activeBgmAudio.muted = muted;
    fadeBgmTo(muted ? 0 : vol, 260);
    if (!muted && activeBgmAudio.paused) {
      tryPlayBgm(activeBgmAudio);
    }
    return;
  }

  stopBgm();

  const audio = new Audio(BGM_PATHS[track]);
  audio.loop = true;
  audio.preload = "auto";
  audio.muted = muted;
  audio.volume = muted ? 0 : Math.min(0.02, vol);
  audio.addEventListener("error", () => {
    console.warn("[BGM] Gagal memuat/memutar audio:", BGM_PATHS[track], audio.error);
  });
  activeBgmAudio = audio;
  activeBgmTrack = track;
  activeBgmTargetVolume = vol;
  activeBgmMuted = muted;

  if (!muted) {
    tryPlayBgm(audio);
    fadeBgmTo(vol, 420);
  }
}

export function setBgmVolume(volume: number, durationMs = 260): void {
  const next = Math.max(0, Math.min(1, volume));
  const unchanged = Math.abs(next - activeBgmTargetVolume) < 0.005;
  activeBgmTargetVolume = next;
  if (!activeBgmAudio || activeBgmMuted) return;
  if (unchanged && !activeBgmAudio.paused && bgmFadeRaf !== null) return;
  fadeBgmTo(activeBgmTargetVolume, durationMs);
}

export function setBgmMuted(muted: boolean): void {
  const wasMuted = activeBgmMuted;
  activeBgmMuted = muted;
  if (!activeBgmAudio) return;
  activeBgmAudio.muted = muted;
  if (muted) {
    clearBgmFade();
    activeBgmAudio.volume = 0;
    activeBgmAudio.pause();
  } else if (wasMuted || activeBgmAudio.paused) {
    tryPlayBgm(activeBgmAudio);
    fadeBgmTo(activeBgmTargetVolume, 260);
  }
}

export function stopBgm(): void {
  clearBgmFade();
  clearBgmUnlock();
  if (activeBgmAudio) {
    activeBgmAudio.pause();
    activeBgmAudio.removeAttribute("src");
    activeBgmAudio.load();
    activeBgmAudio = null;
  }
  activeBgmTrack = null;
}

export type SfxName = keyof typeof SFX_PATHS;

const bufferCache = new Map<SfxName, AudioBuffer>();
const inflightLoads = new Map<SfxName, Promise<AudioBuffer | null>>();

function loadSfxBuffer(name: SfxName): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(name);
  if (cached) return Promise.resolve(cached);

  const existing = inflightLoads.get(name);
  if (existing) return existing;

  const ctx = getCtx();
  if (!ctx) return Promise.resolve(null);

  const promise = fetch(SFX_PATHS[name])
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((arr) => (arr ? ctx.decodeAudioData(arr) : null))
    .then((buf) => {
      if (buf) bufferCache.set(name, buf);
      inflightLoads.delete(name);
      return buf;
    })
    .catch(() => {
      inflightLoads.delete(name);
      return null;
    });

  inflightLoads.set(name, promise);
  return promise;
}

/**
 * Preload a list of SFX MP3 files into Web Audio buffers for 0 ms overlapping playback.
 */
export function preloadSfx(names: SfxName[]): void {
  if (typeof window === "undefined") return;
  for (const name of names) {
    void loadSfxBuffer(name);
  }
}

/**
 * Plays an MP3 SFX from `public/audio/sfx/` via Web Audio API (polyphonic, 0 ms delay).
 * Falls back cleanly to synthesized `playTone` when not yet decoded or unavailable.
 */
export function playSfx(
  name: SfxName,
  muted = false,
  volume = 0.72
): void {
  if (muted || typeof window === "undefined") return;
  const ctx = getCtx();
  if (!ctx) return;

  const cached = bufferCache.get(name);
  if (cached) {
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = cached;
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);
    return;
  }

  // Trigger background decode & play right away once ready
  void loadSfxBuffer(name).then((buf) => {
    if (!buf) return;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buf;
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);
  });
}

export function playTone(
  type: "select" | "confirm" | "swoosh" | "correct" | "wrong" | "finish" | "gavel",
  muted = false
) {
  if (muted) return;
  const mapped: Record<typeof type, SfxName> = {
    select: "ui_select",
    confirm: "ui_confirm",
    swoosh: "trash_throw",
    correct: "trash_correct",
    wrong: "trash_wrong",
    finish: "victory",
    gavel: "gavel_knock",
  };
  const sfxName = mapped[type];
  if (bufferCache.has(sfxName)) {
    playSfx(sfxName, muted);
    return;
  }
  // Ensure MP3 loads for next plays while sounding immediately
  void loadSfxBuffer(sfxName);

  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;

  const beep = (
    freq: number,
    endFreq: number,
    duration: number,
    wave: OscillatorType = "sine",
    gainPeak = 0.08,
    delay = 0
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now + delay);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, endFreq),
      now + delay + duration
    );
    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.linearRampToValueAtTime(gainPeak, now + delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + duration + 0.02);
  };

  switch (type) {
    case "select":
      beep(520, 620, 0.08, "triangle", 0.06);
      break;
    case "confirm":
      beep(440, 660, 0.12, "triangle", 0.08);
      beep(660, 880, 0.14, "sine", 0.07, 0.07);
      break;
    case "swoosh":
      beep(780, 240, 0.15, "sawtooth", 0.035);
      break;
    case "correct":
      beep(587, 880, 0.11, "triangle", 0.09);
      beep(880, 1174, 0.18, "sine", 0.08, 0.07);
      break;
    case "wrong":
      beep(240, 150, 0.2, "sawtooth", 0.055);
      break;
    case "gavel":
      beep(210, 85, 0.08, "triangle", 0.14, 0);
      beep(190, 75, 0.09, "triangle", 0.12, 0.13);
      break;
    case "finish":
      beep(523, 523, 0.12, "triangle", 0.08, 0);
      beep(659, 659, 0.12, "triangle", 0.08, 0.11);
      beep(784, 784, 0.14, "triangle", 0.08, 0.22);
      beep(1046, 1046, 0.35, "sine", 0.09, 0.34);
      break;
  }
}
