"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  ArrowLeft,
  Dices,
  History,
  Loader2,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { applyChibiStyle, createChibiOutlineMaterial } from "@/lib/chibi-shader";
import { getOrApplyChibiStyle, loadChibiGltf } from "@/lib/chibi-loader";
import { getSharedPipoBle, loadCalibrationData } from "@/lib/pipo-ble";
import {
  playSfx,
  preloadSfx,
  setBgmMuted,
  setBgmVolume,
  startBgm,
  stopBgm,
} from "@/lib/sound";
import { SelectedCharacterId } from "./CharacterSelectScreen";
import {
  dealInitialHands,
  DebateLogEntry,
  evaluateCardLocally,
  JudgeVerdict,
  OBJECTION_TOPICS,
  ObjectionCard,
  ObjectionTopic,
  pickRandomTopic,
} from "@/lib/objection-ai";

interface ObjectionGameScreenProps {
  p1Name?: string;
  p2Name?: string;
  p1Character?: SelectedCharacterId;
  p2Character?: SelectedCharacterId;
  onBack: () => void;
}

type GamePhase = "rolling" | "playing" | "objection" | "judging" | "gameover";

const MAX_TRUST = 100;

const JUDGE_CLIP_BANK = {
  opening: ["/audio/judge/opening_1.mp3", "/audio/judge/opening_2.mp3"],
  thinking: ["/audio/judge/thinking_1.mp3", "/audio/judge/thinking_2.mp3"],
  accepted: [
    "/audio/judge/accepted_1.mp3",
    "/audio/judge/accepted_2.mp3",
    "/audio/judge/accepted_3.mp3",
    "/audio/judge/accepted_4.mp3",
  ],
  rejected: [
    "/audio/judge/rejected_1.mp3",
    "/audio/judge/rejected_2.mp3",
    "/audio/judge/rejected_3.mp3",
    "/audio/judge/rejected_4.mp3",
  ],
  gameover: ["/audio/judge/gameover_1.mp3", "/audio/judge/gameover_2.mp3"],
} as const;

type JudgeClipCategory = keyof typeof JUDGE_CLIP_BANK;

const lastPickedClip: Partial<Record<JudgeClipCategory, string>> = {};

function pickJudgeClip(category: JudgeClipCategory): string {
  const list = JUDGE_CLIP_BANK[category];
  if (list.length <= 1) return list[0];
  const prev = lastPickedClip[category];
  const pool = prev ? list.filter((u) => u !== prev) : list;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  lastPickedClip[category] = picked;
  return picked;
}

function createCourtGradient(): THREE.DataTexture {
  const data = new Uint8Array([209, 171, 176, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createLightConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffd19e) },
      uOpacity: { value: 0.14 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float fade = pow(smoothstep(0.0, 1.0, vUv.y), 2.2);
        gl_FragColor = vec4(uColor, fade * uOpacity);
      }
    `,
  });
}

const NO_OUTLINE_PREFIX = [
  "Floor",
  "Court_Floor",
  "Back_Wall_Plaster",
  "Side_",
  "Ceiling_Main",
  "WinSky",
  "Window_Sky",
  "LightCone",
  "Lamp_Bulb",
  "Banner_L",
  "Banner_R",
  "Flag_Cloth_",
  "Court_Emblem",
];

function styleCourtroom(root: THREE.Object3D) {
  const toonGradient = createCourtGradient();
  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x5b2b2c,
    side: THREE.BackSide,
  });
  const lightConeMat = createLightConeMaterial();
  const outlinesToAdd: Array<[THREE.Mesh, THREE.Mesh]> = [];

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const origMat = mesh.material as THREE.MeshStandardMaterial | undefined;
    const matName = origMat?.name ?? "";

    if (mesh.name.startsWith("LightCone") || matName.includes("LightCone")) {
      mesh.material = lightConeMat;
      mesh.renderOrder = 10;
      return;
    }

    if (matName.includes("Bulb") || matName.includes("WindowSky")) {
      const map = origMat?.map ?? null;
      if (map) map.colorSpace = THREE.SRGBColorSpace;
      mesh.material = new THREE.MeshBasicMaterial({
        map,
        color: matName.includes("Bulb") ? 0xffdfb0 : 0xffffff,
      });
      return;
    }

    const map = origMat?.map ?? null;
    if (map) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.needsUpdate = true;
    }

    mesh.material = new THREE.MeshToonMaterial({
      map,
      color: map ? 0xffffff : origMat?.color ? origMat.color.clone() : 0xffffff,
      gradientMap: toonGradient,
    });

    const skipOutline = NO_OUTLINE_PREFIX.some((p) => mesh.name.startsWith(p));
    if (
      !skipOutline &&
      !matName.includes("Carpet_Trim") &&
      !matName.includes("BookPages") &&
      !matName.includes("BookBand")
    ) {
      const ol = new THREE.Mesh(mesh.geometry, outlineMat);
      ol.scale.setScalar(1.016);
      ol.renderOrder = -1;
      outlinesToAdd.push([mesh, ol]);
    }
  });

  for (const [parent, ol] of outlinesToAdd) {
    parent.add(ol);
  }
}

function applyMagistrateToon(
  root: THREE.Object3D,
  gradientMap: THREE.DataTexture
) {
  // Normal-extrusion outline shader (mencegah blotch z-fighting di rambut keriting SkinnedMesh hakim)
  const skinnedOutlineMat = createChibiOutlineMaterial(0.0085, 0x5b2b2c);
  const outlinesToAdd: Array<[THREE.Object3D, THREE.Object3D]> = [];

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const oldMat = mesh.material as THREE.MeshStandardMaterial | undefined;
    const map = oldMat?.map ?? null;
    if (map) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.needsUpdate = true;
    }

    mesh.material = new THREE.MeshToonMaterial({
      map,
      gradientMap,
      color: map ? 0xffffff : oldMat?.color ? oldMat.color.clone() : 0xffffff,
    });

    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinned = mesh as THREE.SkinnedMesh;
      const ol = new THREE.SkinnedMesh(skinned.geometry, skinnedOutlineMat);
      ol.bind(skinned.skeleton, skinned.bindMatrix);
      ol.frustumCulled = false;
      if (skinned.parent) outlinesToAdd.push([skinned.parent, ol]);
    } else {
      const ol = new THREE.Mesh(mesh.geometry, skinnedOutlineMat);
      ol.position.copy(mesh.position);
      ol.rotation.copy(mesh.rotation);
      ol.scale.copy(mesh.scale);
      if (mesh.parent) outlinesToAdd.push([mesh.parent, ol]);
    }
  });

  for (const [parent, ol] of outlinesToAdd) {
    parent.add(ol);
  }
}

function TrustBar({
  name,
  trust,
  isTurn,
  align = "left",
}: {
  name: string;
  trust: number;
  isTurn: boolean;
  align?: "left" | "right";
}) {
  const pct = Math.max(0, Math.min(100, (trust / MAX_TRUST) * 100));
  const barColor =
    pct > 55 ? "#4CAF50" : pct > 28 ? "#FF9F43" : "#E53935";

  return (
    <div
      className="relative flex flex-col gap-1"
      style={{
        minWidth: 210,
        maxWidth: 270,
        padding: "7px 12px",
        borderRadius: 16,
        backgroundColor: "rgba(255, 248, 235, 0.94)",
        border: isTurn ? "3px solid #FF8C00" : "2.5px solid #5B2B2C",
        boxShadow: isTurn ? "0 0 0 3px rgba(255,140,0,0.28)" : "none",
        textAlign: align,
      }}
    >
      <div
        className={`flex items-center justify-between gap-2 font-display font-extrabold text-xs ${
          align === "right" ? "flex-row-reverse" : ""
        }`}
        style={{ color: "#5B2B2C" }}
      >
        <span className="inline-flex items-center gap-1 truncate">
          <Shield className="w-3.5 h-3.5 shrink-0" style={{ color: barColor }} />
          {name}
          {isTurn && (
            <span
              className="rounded-md px-1.5 py-0.5 text-[10px]"
              style={{ backgroundColor: "#FF8C00", color: "#FFFFFF" }}
            >
              GILIRAN
            </span>
          )}
        </span>
      </div>
      <div
        style={{
          width: "100%",
          height: 10,
          borderRadius: 999,
          backgroundColor: "#E8D7C0",
          overflow: "hidden",
          border: "1.5px solid #5B2B2C",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            backgroundColor: barColor,
            transition: "width 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        />
      </div>
    </div>
  );
}

function JudgeComicBubble({
  mode,
  cardTitle,
  speakerName,
  opponentName,
  isValid,
  fullText,
  followUpText,
  typedLength,
  isDoneTyping,
  onSkipTyping,
  onNextTurn,
}: {
  mode: "thinking" | "verdict";
  cardTitle: string;
  speakerName: string;
  opponentName: string;
  isValid?: boolean;
  fullText: string;
  followUpText?: string;
  typedLength: number;
  isDoneTyping: boolean;
  onSkipTyping: () => void;
  onNextTurn: () => void;
}) {
  const accent =
    mode === "thinking" ? "#FF8C00" : isValid ? "#4CAF50" : "#E53935";
  const badgeText =
    mode === "thinking"
      ? "OBJECTION!"
      : isValid
      ? `DITERIMA! (${opponentName} goyah)`
      : `DITOLAK! (${speakerName} goyah)`;

  const shownComment =
    mode === "thinking" ? fullText : fullText.slice(0, typedLength);
  const showFollowUp = mode === "verdict" && isDoneTyping && followUpText;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 42,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      {/* Full-screen comic radial speedlines masked cleanly around the Judge's face so his silhouette stays crisp */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          background:
            mode === "thinking"
              ? "repeating-conic-gradient(from 0deg at 22% 56%, rgba(255,140,0,0.22) 0deg 5deg, transparent 5deg 13deg)"
              : isValid
              ? "repeating-conic-gradient(from 0deg at 22% 56%, rgba(76,175,80,0.16) 0deg 5deg, transparent 5deg 15deg)"
              : "repeating-conic-gradient(from 0deg at 22% 56%, rgba(229,57,53,0.18) 0deg 5deg, transparent 5deg 15deg)",
          WebkitMaskImage:
            "radial-gradient(circle at 22% 56%, transparent 22%, rgba(0,0,0,0.85) 56%, black 100%)",
          maskImage:
            "radial-gradient(circle at 22% 56%, transparent 22%, rgba(0,0,0,0.85) 56%, black 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Comic Speech Bubble placed cleanly to the RIGHT of the full-screen Judge */}
      <div
        className="animate-pop-in pointer-events-auto"
        onClick={() => {
          if (mode === "verdict" && !isDoneTyping) onSkipTyping();
        }}
        style={{
          position: "absolute",
          left: "44%",
          right: "clamp(24px, 5vw, 72px)",
          top: "52%",
          transform: "translateY(-50%)",
          maxWidth: 680,
          cursor: mode === "verdict" && !isDoneTyping ? "pointer" : "default",
        }}
      >
        {/* Jagged Comic SVG Tail pointing straight to the 3D Judge's face */}
        <svg
          aria-hidden="true"
          viewBox="0 0 54 44"
          width="54"
          height="44"
          style={{
            position: "absolute",
            left: -40,
            top: "38%",
            zIndex: 2,
            overflow: "visible",
          }}
        >
          <path
            d="M52 4 L4 24 L52 40 Z"
            fill="#5B2B2C"
            transform="translate(4, 5)"
          />
          <path
            d="M52 2 L2 22 L52 38"
            fill="#FFFDF5"
            stroke="#5B2B2C"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </svg>

        {/* Main Comic Bubble Box */}
        <div
          className="relative"
          style={{
            backgroundColor: "#FFFDF5",
            border: "5px solid #5B2B2C",
            borderRadius: "32px 38px 30px 36px",
            boxShadow: "9px 9px 0 #5B2B2C",
            padding: "24px 28px 20px",
            backgroundImage:
              "radial-gradient(rgba(255, 140, 0, 0.12) 1.5px, transparent 1.5px)",
            backgroundSize: "14px 14px",
            backgroundPosition: "0 0",
          }}
        >
          {/* Tilted Comic Stamp Badge */}
          <div
            className="font-display font-extrabold tracking-wide uppercase"
            style={{
              position: "absolute",
              top: -22,
              left: 22,
              transform: "rotate(-2.5deg)",
              backgroundColor: accent,
              color: "#FFFFFF",
              border: "4px solid #5B2B2C",
              boxShadow: "4px 4px 0 #5B2B2C",
              borderRadius: 14,
              padding: "4px 18px",
              fontSize: "clamp(13px, 1.3vw, 17px)",
              whiteSpace: "nowrap",
            }}
          >
            {badgeText}
          </div>

          {/* Speaker Nameplate */}
          <div className="flex items-center justify-between gap-2 mt-1 mb-2">
            <span
              className="font-display font-extrabold uppercase tracking-wider text-xs"
              style={{ color: "#8A4600" }}
            >
              ⚖️ Hakim Sidang
            </span>
            <span
              className="font-display font-bold rounded-full px-3 py-0.5 text-xs truncate max-w-[58%]"
              style={{
                backgroundColor: "#FFEED2",
                color: "#5B2B2C",
                border: "2px solid #5B2B2C",
              }}
            >
              {speakerName}: “{cardTitle}”
            </span>
          </div>

          {/* Typewriter Comic Dialogue */}
          <p
            className="font-display font-bold leading-snug"
            style={{
              color: "#5B2B2C",
              fontSize: "clamp(16px, 1.6vw, 22px)",
              minHeight: 62,
            }}
          >
            “{shownComment}
            {mode === "verdict" && !isDoneTyping && (
              <span
                className="inline-block w-2.5 h-5 ml-1 align-middle animate-pulse"
                style={{ backgroundColor: accent }}
              />
            )}
            ”
            {mode === "thinking" && (
              <Loader2 className="inline-block w-5 h-5 ml-2 animate-spin align-middle text-[#FF8C00]" />
            )}
          </p>

          {/* Lanjutan topik pembahasan dari Hakim */}
          {showFollowUp && (
            <div
              className="animate-pop-in mt-3 rounded-2xl px-4 py-2.5 font-display font-semibold"
              style={{
                backgroundColor: "#FFF0D1",
                border: "3px dashed #FF8C00",
                color: "#7E4133",
                fontSize: "clamp(13px, 1.2vw, 16px)",
              }}
            >
              <strong style={{ color: "#D97200" }}>Lanjut debat:</strong>{" "}
              {followUpText}
            </div>
          )}

          {/* Action Footer */}
          {mode === "verdict" && (
            <div className="flex items-center justify-between gap-3 mt-4">
              <span
                className="font-display font-semibold text-xs"
                style={{ color: "#9C6B43" }}
              >
                {isDoneTyping
                  ? "1x Tap / Ayun / Enter untuk lanjut"
                  : "Klik balon untuk lewati teks"}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNextTurn();
                }}
                className="cursor-pointer font-display font-extrabold transition-transform hover:scale-[1.04] active:scale-[0.96] shrink-0"
                style={{
                  backgroundColor: "#FF8C00",
                  color: "#FFFFFF",
                  border: "3.5px solid #5B2B2C",
                  boxShadow: "4px 4px 0 #5B2B2C",
                  borderRadius: 16,
                  padding: "8px 20px",
                  fontSize: "clamp(13px, 1.15vw, 16px)",
                }}
              >
                Giliran {opponentName} →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CardTemplate({
  card,
  index,
  hotkey,
  active,
  selected = false,
  disabled,
  onPlay,
}: {
  card: ObjectionCard;
  index: number;
  hotkey: string;
  active: boolean;
  selected?: boolean;
  disabled: boolean;
  onPlay: (card: ObjectionCard, index: number) => void;
}) {
  return (
    <button
      type="button"
      disabled={!active || disabled}
      onClick={() => onPlay(card, index)}
      className={`group relative shrink-0 text-left transition-all duration-200 focus:outline-none ${
        active && !disabled
          ? "hover:-translate-y-2 hover:scale-[1.04] active:scale-[0.98]"
          : ""
      }`}
      style={{
        width: "clamp(108px, 9.6vw, 134px)",
        aspectRatio: "380 / 643",
        background: "transparent",
        border: "none",
        padding: 0,
        opacity: active ? 1 : 0.68,
        cursor: active && !disabled ? "pointer" : "not-allowed",
        transform:
          active && selected && !disabled
            ? "translateY(-12px) scale(1.07)"
            : undefined,
        filter:
          active && selected && !disabled
            ? "drop-shadow(0 10px 18px rgba(255, 140, 0, 0.55))"
            : active
            ? "drop-shadow(0 6px 12px rgba(91, 43, 44, 0.28))"
            : "drop-shadow(0 3px 6px rgba(91, 43, 44, 0.14))",
      }}
    >
      {active && selected && !disabled && (
        <span
          className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 z-30 whitespace-nowrap font-display font-extrabold text-[10px] px-2 py-0.5 rounded-full text-white shadow"
          style={{ backgroundColor: "#FF8C00", border: "2px solid #5B2B2C" }}
        >
          1x Tap / Ayun!
        </span>
      )}
      {/* Template artwork kartu Sanggahan! */}
      <img
        src="/assets/card-sanggahan.webp"
        alt=""
        draggable={false}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "contain",
          pointerEvents: "none",
          userSelect: "none",
        }}
      />

      {/* Isi teks sanggahan berada rapi di area krem (tidak menutupi tulisan "Sanggahan!" di bawah) */}
      <div
        className="flex flex-col justify-between overflow-hidden"
        style={{
          position: "absolute",
          top: "7%",
          left: "10%",
          right: "10%",
          bottom: "23%",
          zIndex: 1,
        }}
      >
        <div className="flex items-center justify-center">
          <span
            className="font-display font-bold rounded-md px-1.5 py-0.5 truncate"
            style={{
              fontSize: 9,
              backgroundColor: "#FFE1B2",
              color: "#7E4133",
            }}
          >
            {card.tag} · [{hotkey}]
          </span>
        </div>

        <div className="my-auto py-1">
          <div
            className="font-display font-extrabold leading-tight text-center"
            style={{ fontSize: "clamp(11px, 0.95vw, 13px)", color: "#5B2B2C" }}
          >
            {card.title}
          </div>
          <div
            className="font-display font-medium leading-snug text-center mt-1"
            style={{
              fontSize: "clamp(9px, 0.72vw, 10.5px)",
              color: "#7E4133",
              display: "-webkit-box",
              WebkitLineClamp: 4,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {card.argument}
          </div>
        </div>
      </div>
    </button>
  );
}

export function ObjectionGameScreen({
  p1Name = "Player 1",
  p2Name = "Player 2",
  p1Character = "dirga",
  p2Character = "nita",
  onBack,
}: ObjectionGameScreenProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  // State gameplay Pipo Objection
  const [phase, setPhase] = useState<GamePhase>("rolling");
  const [isRolling, setIsRolling] = useState(false);
  const [aiSource, setAiSource] = useState<"ai" | "local">("local");
  const [aiProvider, setAiProvider] = useState<"groq" | "gemini" | null>(null);
  const [topic, setTopic] = useState<ObjectionTopic>(() => OBJECTION_TOPICS[0]);
  const [rollingPreview, setRollingPreview] = useState<string>(
    OBJECTION_TOPICS[0].title
  );
  const [discussionText, setDiscussionText] = useState<string>("");

  const [p1Hand, setP1Hand] = useState<ObjectionCard[]>([]);
  const [p2Hand, setP2Hand] = useState<ObjectionCard[]>([]);
  const [p1Trust, setP1Trust] = useState(MAX_TRUST);
  const [p2Trust, setP2Trust] = useState(MAX_TRUST);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [roundsPlayed, setRoundsPlayed] = useState(0);
  const [p1ValidCount, setP1ValidCount] = useState(0);
  const [p2ValidCount, setP2ValidCount] = useState(0);

  const [activeCard, setActiveCard] = useState<{
    player: 1 | 2;
    card: ObjectionCard;
  } | null>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [isJudgingBusy, setIsJudgingBusy] = useState(false);

  const [p1Flash, setP1Flash] = useState(false);
  const [p2Flash, setP2Flash] = useState(false);
  const [debateLog, setDebateLog] = useState<DebateLogEntry[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const phaseRef = useRef<GamePhase>("rolling");
  const [typedLen, setTypedLen] = useState(0);
  const judgeAudioRef = useRef<HTMLAudioElement | null>(null);
  const judgeAudioUrlRef = useRef<string | null>(null);
  const judgeTtsAbortRef = useRef<AbortController | null>(null);
  const missingClipsRef = useRef<Set<string>>(new Set());
  const judgeTalkingRef = useRef(false);
  const judgeFullRef = useRef(false);

  // Preload 14 klip suara hakim + SFX Objection agar pemutaran instan (0 ms delay) di lokal maupun Vercel
  useEffect(() => {
    if (typeof window === "undefined") return;
    preloadSfx([
      "ui_select",
      "ui_confirm",
      "victory",
      "topic_roll",
      "objection_slam",
      "gavel_knock",
      "verdict_accept",
      "verdict_reject",
    ]);
    const links: HTMLLinkElement[] = [];
    for (const group of Object.values(JUDGE_CLIP_BANK)) {
      for (const href of group) {
        const link = document.createElement("link");
        link.rel = "preload";
        link.as = "audio";
        link.href = href;
        document.head.appendChild(link);
        links.push(link);
      }
    }
    startBgm("objection", { muted: mutedRef.current, volume: 0.2 });
    return () => {
      stopBgm();
      for (const link of links) {
        link.remove();
      }
    };
  }, []);

  const unlockJudgeAudio = useCallback(() => {
    if (typeof window === "undefined") return;
    if (!judgeAudioRef.current) {
      const el = new Audio();
      el.preload = "auto";
      judgeAudioRef.current = el;
    }
  }, []);

  const syncJudgeBgmDuck = useCallback((ducked: boolean) => {
    const p = phaseRef.current;
    const stayDucked =
      ducked || p === "objection" || p === "judging" || p === "gameover";
    setBgmVolume(stayDucked ? 0.07 : 0.2, stayDucked ? 180 : 420);
  }, []);

  const stopJudgeVoice = useCallback(() => {
    judgeTtsAbortRef.current?.abort();
    judgeTtsAbortRef.current = null;
    if (judgeAudioRef.current) {
      judgeAudioRef.current.pause();
      judgeAudioRef.current.removeAttribute("src");
      judgeAudioRef.current.load();
    }
    if (judgeAudioUrlRef.current) {
      URL.revokeObjectURL(judgeAudioUrlRef.current);
      judgeAudioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    syncJudgeBgmDuck(false);
  }, [syncJudgeBgmDuck]);

  /**
   * Memutar klip suara lokal ekspresif dari `public/audio/judge/*.mp3` (0 ms delay, Vercel-ready).
   * Mengembalikan `true` jika klip tersedia dan berhasil diputar.
   */
  const playLocalJudgeClip = useCallback(
    async (category: JudgeClipCategory): Promise<boolean> => {
      if (mutedRef.current || typeof window === "undefined") return false;
      const clipUrl = pickJudgeClip(category);
      if (missingClipsRef.current.has(clipUrl)) return false;

      try {
        stopJudgeVoice();
        syncJudgeBgmDuck(true);
        const el = judgeAudioRef.current;
        if (el) {
          el.src = clipUrl;
          el.currentTime = 0;
          el.volume = 1;
          judgeTalkingRef.current = true;
          el.onended = () => {
            judgeTalkingRef.current = false;
            syncJudgeBgmDuck(false);
          };
          el.onerror = () => {
            missingClipsRef.current.add(clipUrl);
            judgeTalkingRef.current = false;
            syncJudgeBgmDuck(false);
          };
          await el.play();
        } else {
          const fresh = new Audio(clipUrl);
          fresh.volume = 1;
          judgeAudioRef.current = fresh;
          judgeTalkingRef.current = true;
          fresh.onended = () => {
            judgeTalkingRef.current = false;
            syncJudgeBgmDuck(false);
          };
          fresh.onerror = () => {
            missingClipsRef.current.add(clipUrl);
            judgeTalkingRef.current = false;
            syncJudgeBgmDuck(false);
          };
          await fresh.play();
        }
        return true;
      } catch {
        missingClipsRef.current.add(clipUrl);
        judgeTalkingRef.current = false;
        syncJudgeBgmDuck(false);
        return false;
      }
    },
    [stopJudgeVoice, syncJudgeBgmDuck]
  );

  useEffect(() => {
    mutedRef.current = muted;
    setBgmMuted(muted);
    if (muted) {
      stopJudgeVoice();
    }
  }, [muted, stopJudgeVoice]);

  useEffect(() => {
    phaseRef.current = phase;
    if (phase === "objection" || phase === "judging" || phase === "gameover") {
      setBgmVolume(0.07, 220);
    } else if (!judgeTalkingRef.current) {
      setBgmVolume(0.2, 420);
    }
  }, [phase]);

  const p1PulseRef = useRef(0);
  const p2PulseRef = useRef(0);
  const triggerJudgeKnockRef = useRef<(() => void) | null>(null);
  const triggerCourtVfxRef = useRef<
    ((mood: "objection" | "accepted" | "rejected" | "gameover") => void) | null
  >(null);
  const courtMoodRef = useRef<"normal" | "objection" | "accepted" | "rejected">("normal");
  const judgingEnteredAtRef = useRef(0);

  const handleRollTopic = useCallback(async () => {
    if (isRolling) return;
    setIsRolling(true);
    setWinner(null);
    setVerdict(null);
    setActiveCard(null);
    setP1Trust(MAX_TRUST);
    setP2Trust(MAX_TRUST);
    setDebateLog([]);
    setHistoryOpen(false);
    setTurn(1);
    setRoundsPlayed(0);
    setP1ValidCount(0);
    setP2ValidCount(0);
    judgeFullRef.current = false;
    courtMoodRef.current = "normal";
    playSfx("topic_roll", mutedRef.current, 0.72);
    unlockJudgeAudio();

    // Animasi slot acak topik
    let tick = 0;
    const interval = setInterval(() => {
      const sample = OBJECTION_TOPICS[tick % OBJECTION_TOPICS.length];
      setRollingPreview(sample.title);
      tick++;
    }, 110);

    try {
      const res = await fetch("/api/objection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "roll",
          excludeId: topic.id,
          previousTitle: topic.title,
        }),
      });

      const data = res.ok ? await res.json() : null;
      await new Promise((r) => setTimeout(r, 850));
      clearInterval(interval);

      if (data?.topic && data?.p1Hand && data?.p2Hand) {
        setTopic(data.topic);
        setP1Hand(data.p1Hand);
        setP2Hand(data.p2Hand);
        setAiSource(data.source === "ai" ? "ai" : "local");
        setAiProvider(
          data.provider === "groq" || data.provider === "gemini"
            ? data.provider
            : null
        );
        setDiscussionText(data.topic.openingStatement);
      } else {
        const picked = pickRandomTopic(topic.id);
        const hands = dealInitialHands(picked);
        setTopic(picked);
        setP1Hand(hands.p1Hand);
        setP2Hand(hands.p2Hand);
        setAiSource("local");
        setDiscussionText(picked.openingStatement);
      }
      playSfx("ui_confirm", mutedRef.current, 0.65);
      void playLocalJudgeClip("opening");
      setPhase("playing");
    } catch {
      clearInterval(interval);
      const picked = pickRandomTopic(topic.id);
      const hands = dealInitialHands(picked);
      setTopic(picked);
      setP1Hand(hands.p1Hand);
      setP2Hand(hands.p2Hand);
      setAiSource("local");
      setDiscussionText(picked.openingStatement);
      playSfx("ui_confirm", mutedRef.current, 0.65);
      void playLocalJudgeClip("opening");
      setPhase("playing");
    } finally {
      setIsRolling(false);
    }
  }, [isRolling, playLocalJudgeClip, topic.id, topic.title, unlockJudgeAudio]);

  const handlePlayCard = useCallback(
    async (player: 1 | 2, card: ObjectionCard, cardIndex: number) => {
      if (phase !== "playing" || turn !== player || isJudgingBusy) return;
      setIsJudgingBusy(true);
      setActiveCard({ player, card });
      setPhase("objection");
      unlockJudgeAudio();
      playSfx("objection_slam", mutedRef.current, 0.85);

      // Putar klip "thinking" hakim & tunggu selesai (maks 3.2 dtk) agar kalimat tidak terpotong
      const thinkingDone = new Promise<void>((resolve) => {
        if (mutedRef.current || typeof window === "undefined") {
          window.setTimeout(resolve, 750);
          return;
        }
        const clipUrl = pickJudgeClip("thinking");
        if (missingClipsRef.current.has(clipUrl)) {
          window.setTimeout(resolve, 750);
          return;
        }
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(capTimer);
          resolve();
        };
        const capTimer = setTimeout(finish, 3200);
        try {
          stopJudgeVoice();
          const el = judgeAudioRef.current ?? new Audio();
          judgeAudioRef.current = el;
          el.src = clipUrl;
          el.currentTime = 0;
          el.volume = 1;
          judgeTalkingRef.current = true;
          el.onended = () => {
            judgeTalkingRef.current = false;
            finish();
          };
          el.onerror = () => {
            missingClipsRef.current.add(clipUrl);
            judgeTalkingRef.current = false;
            finish();
          };
          void el.play().catch(() => {
            missingClipsRef.current.add(clipUrl);
            judgeTalkingRef.current = false;
            finish();
          });
        } catch {
          judgeTalkingRef.current = false;
          finish();
        }
      });

      // Alihkan ke 1 layar penuh (bukan split-screen) yang mengarah langsung ke Hakim + efek Three.js
      judgeFullRef.current = true;
      courtMoodRef.current = "objection";
      triggerCourtVfxRef.current?.("objection");

      // Animasi hentakan tangan 3D + ketok palu hakim
      if (player === 1) {
        p1PulseRef.current = 1;
        setP1Flash(true);
        setTimeout(() => setP1Flash(false), 950);
      } else {
        p2PulseRef.current = 1;
        setP2Flash(true);
        setTimeout(() => setP2Flash(false), 950);
      }
      setTimeout(() => {
        playSfx("gavel_knock", mutedRef.current, 0.85);
        triggerJudgeKnockRef.current?.();
      }, 280);

      const currentHand = player === 1 ? p1Hand : p2Hand;
      const existingTitles = currentHand
        .filter((_, idx) => idx !== cardIndex)
        .map((c) => c.title);
      const playerName = player === 1 ? p1Name : p2Name;
      const opponentName = player === 1 ? p2Name : p1Name;

      const judgePromise = (async (): Promise<JudgeVerdict> => {
        try {
          const res = await fetch("/api/objection", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "judge",
              topicId: topic.id,
              topic,
              card,
              existingTitles,
              playerName,
              opponentName,
              currentDiscussion: discussionText,
              debateHistory: debateLog.slice(-5),
            }),
          });
          const data = res.ok ? await res.json() : null;
          if (data?.provider === "groq" || data?.provider === "gemini") {
            setAiProvider(data.provider);
          }
          return (
            data?.verdict ??
            evaluateCardLocally(topic, card, existingTitles, {
              playerName,
              opponentName,
              debateHistory: debateLog,
            })
          );
        } catch {
          return evaluateCardLocally(topic, card, existingTitles, {
            playerName,
            opponentName,
            debateHistory: debateLog,
          });
        }
      })();

      // Tunggu penilaian AI + klip "thinking" hakim selesai dengan rapi
      const [result] = await Promise.all([judgePromise, thinkingDone]);

      if (result.source === "ai") {
        setAiSource("ai");
      }

      let nextP1 = p1Trust;
      let nextP2 = p2Trust;
      const ble = getSharedPipoBle();
      const attackerSlot = player === 1 ? "PIPO-1" : "PIPO-2";
      const opponentSlot = player === 1 ? "PIPO-2" : "PIPO-1";

      if (result.isValid) {
        playSfx("verdict_accept", mutedRef.current, 0.8);
        courtMoodRef.current = "accepted";
        triggerCourtVfxRef.current?.("accepted");
        void ble.sendCommand(attackerSlot, "HAPTIC:ms:100");
        void ble.sendCommand(opponentSlot, "HAPTIC:ms:240");
        if (player === 1) {
          nextP2 = Math.max(0, p2Trust - result.pointsDelta);
          setP1ValidCount((v) => v + 1);
        } else {
          nextP1 = Math.max(0, p1Trust - result.pointsDelta);
          setP2ValidCount((v) => v + 1);
        }
      } else {
        playSfx("verdict_reject", mutedRef.current, 0.8);
        courtMoodRef.current = "rejected";
        triggerCourtVfxRef.current?.("rejected");
        void ble.sendCommand(attackerSlot, "HAPTIC:ms:240");
        if (player === 1) {
          nextP1 = Math.max(0, p1Trust - result.pointsDelta);
        } else {
          nextP2 = Math.max(0, p2Trust - result.pointsDelta);
        }
      }

      const nextRound = roundsPlayed + 1;
      setP1Trust(nextP1);
      setP2Trust(nextP2);
      setRoundsPlayed(nextRound);
      setVerdict(result);
      setDiscussionText(result.nextDiscussion);
      setDebateLog((prev) => [
        ...prev,
        {
          round: nextRound,
          player,
          playerName,
          cardTitle: card.title,
          cardArgument: card.argument,
          points: result.pointsDelta,
          isValid: result.isValid,
          judgeComment: result.comment,
          nextDiscussion: result.nextDiscussion,
        },
      ]);

      // Ganti kartu yang dipakai dengan kartu baru (nyambung dengan lanjutan diskusi)
      if (player === 1) {
        setP1Hand((prev) =>
          prev.map((c, i) => (i === cardIndex ? result.replacementCard : c))
        );
      } else {
        setP2Hand((prev) =>
          prev.map((c, i) => (i === cardIndex ? result.replacementCard : c))
        );
      }

      if (nextP1 <= 0) {
        playSfx("victory", mutedRef.current, 0.78);
        triggerCourtVfxRef.current?.("gameover");
        void playLocalJudgeClip("gameover");
        setWinner(2);
        setPhase("gameover");
      } else if (nextP2 <= 0) {
        playSfx("victory", mutedRef.current, 0.78);
        triggerCourtVfxRef.current?.("gameover");
        void playLocalJudgeClip("gameover");
        setWinner(1);
        setPhase("gameover");
      } else {
        setTypedLen(0);
        judgingEnteredAtRef.current = Date.now();
        setPhase("judging");
      }

      setIsJudgingBusy(false);
    },
    [
      debateLog,
      discussionText,
      isJudgingBusy,
      p1Hand,
      p1Name,
      p1Trust,
      p2Hand,
      p2Name,
      p2Trust,
      phase,
      playLocalJudgeClip,
      roundsPlayed,
      stopJudgeVoice,
      topic,
      turn,
      unlockJudgeAudio,
    ]
  );

  const handleNextTurn = useCallback(() => {
    stopJudgeVoice();
    setVerdict(null);
    setActiveCard(null);
    setTypedLen(0);
    judgeTalkingRef.current = false;
    judgeFullRef.current = false;
    courtMoodRef.current = "normal";
    setTurn((t) => (t === 1 ? 2 : 1));
    playSfx("ui_select", mutedRef.current, 0.65);
    setPhase("playing");
  }, [stopJudgeVoice]);

  // Efek ketik & suara bapak-bapak Hakim (Gemini TTS via /api/objection/tts + fallback speechSynthesis pitch rendah)
  useEffect(() => {
    if (phase !== "judging" || !verdict) {
      judgeTalkingRef.current = phase === "objection";
      return;
    }

    const text = verdict.comment;
    const spokenText = `${verdict.comment} ${verdict.nextDiscussion}`;
    judgeTalkingRef.current = true;
    stopJudgeVoice();

    const speakFallbackBrowser = () => {
      if (
        mutedRef.current ||
        typeof window === "undefined" ||
        !("speechSynthesis" in window)
      ) {
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(spokenText);
        utter.lang = "id-ID";
        // Turunkan pitch agar terdengar lebih berat seperti bapak-bapak hakim
        utter.pitch = 0.78;
        utter.rate = 0.96;

        const voices = window.speechSynthesis.getVoices();
        const preferredVoice =
          voices.find(
            (v) =>
              v.lang.toLowerCase().startsWith("id") &&
              /ardi|male|pria|bapak|andika/i.test(v.name) &&
              !/gadis|female|perempuan|damayanti/i.test(v.name)
          ) ??
          voices.find(
            (v) =>
              v.lang.toLowerCase().startsWith("id") &&
              !/gadis|female|perempuan/i.test(v.name)
          ) ??
          voices.find((v) => v.lang.toLowerCase().startsWith("id"));

        if (preferredVoice) {
          utter.voice = preferredVoice;
        }
        utter.onend = () => {
          judgeTalkingRef.current = false;
        };
        utter.onerror = () => {
          judgeTalkingRef.current = false;
        };
        window.speechSynthesis.speak(utter);
      } catch {
        // Abaikan jika browser tidak mendukung TTS
      }
    };

    if (!mutedRef.current) {
      const controller = new AbortController();
      judgeTtsAbortRef.current = controller;

      void (async () => {
        // Prioritas 1: klip suara lokal ekspresif di `public/audio/judge/` (0 ms, 100% gratis & Vercel-ready)
        const playedLocal = await playLocalJudgeClip(
          verdict.isValid ? "accepted" : "rejected"
        );
        if (playedLocal || controller.signal.aborted || mutedRef.current) return;

        // Prioritas 2: endpoint `/api/objection/tts` bila klip lokal belum diisi
        try {
          const res = await fetch("/api/objection/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: spokenText }),
            signal: controller.signal,
          });
          if (controller.signal.aborted || mutedRef.current) return;

          if (res.status === 200) {
            const blob = await res.blob();
            if (controller.signal.aborted || mutedRef.current) return;
            if (blob.size === 0) {
              speakFallbackBrowser();
              return;
            }
            const url = URL.createObjectURL(blob);
            judgeAudioUrlRef.current = url;
            const audio = judgeAudioRef.current ?? new Audio();
            judgeAudioRef.current = audio;
            audio.src = url;
            audio.currentTime = 0;
            audio.volume = 1;
            audio.onended = () => {
              judgeTalkingRef.current = false;
              stopJudgeVoice();
            };
            audio.onerror = () => {
              stopJudgeVoice();
              speakFallbackBrowser();
            };
            await audio.play();
            return;
          }
          speakFallbackBrowser();
        } catch {
          if (!controller.signal.aborted) {
            speakFallbackBrowser();
          }
        }
      })();
    }

    const id = window.setInterval(() => {
      setTypedLen((prev) => {
        if (prev >= text.length) {
          if (mutedRef.current) judgeTalkingRef.current = false;
          window.clearInterval(id);
          return text.length;
        }
        const next = Math.min(text.length, prev + 2);
        if (next >= text.length) {
          if (mutedRef.current) judgeTalkingRef.current = false;
          window.clearInterval(id);
        }
        return next;
      });
    }, 28);

    return () => {
      window.clearInterval(id);
      stopJudgeVoice();
      judgeTalkingRef.current = false;
    };
  }, [phase, verdict, playLocalJudgeClip, stopJudgeVoice]);

  // Bersihkan suara TTS saat keluar dari layar game
  useEffect(() => {
    return () => {
      stopJudgeVoice();
    };
  }, [stopJudgeVoice]);

  // Shortcut keyboard untuk kedua pemain
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onBack();
        return;
      }
      if (phase === "judging" && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        if (Date.now() - judgingEnteredAtRef.current < 550) return;
        handleNextTurn();
        return;
      }
      if (phase !== "playing") return;
      if (turn === 1 && ["1", "2", "3"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (p1Hand[idx]) void handlePlayCard(1, p1Hand[idx], idx);
      } else if (turn === 2 && ["8", "9", "0"].includes(e.key)) {
        const idx = e.key === "0" ? 2 : Number(e.key) - 8;
        if (p2Hand[idx]) void handlePlayCard(2, p2Hand[idx], idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleNextTurn, handlePlayCard, onBack, p1Hand, p2Hand, phase, turn]);

  // Motion controller (PIPO-1 = Player 1, PIPO-2 = Player 2)
  // - 2x Tap (< 360ms) atau putar/ayun kiri-kanan = ganti kartu yang disorot
  // - 1x Tap atau ayunan OBJECTION (dynamicAccel > 1.05g) = mainkan kartu / roll / lanjut giliran
  const [motionSelectedCard, setMotionSelectedCard] = useState<{ 1: number; 2: number }>({
    1: 0,
    2: 0,
  });
  const motionSelectionRef = useRef<{ 1: number; 2: number }>({ 1: 0, 2: 0 });
  const phaseChangedAtRef = useRef(0);
  const gameStateRef = useRef({
    phase,
    turn,
    p1Hand,
    p2Hand,
    handleRollTopic,
    handlePlayCard,
    handleNextTurn,
    onBack,
  });
  useEffect(() => {
    if (gameStateRef.current.phase !== phase) {
      phaseChangedAtRef.current = Date.now();
    }
    gameStateRef.current = {
      phase,
      turn,
      p1Hand,
      p2Hand,
      handleRollTopic,
      handlePlayCard,
      handleNextTurn,
      onBack,
    };
  }, [phase, turn, p1Hand, p2Hand, handleRollTopic, handlePlayCard, handleNextTurn, onBack]);

  useEffect(() => {
    const ble = getSharedPipoBle();
    const threshold = loadCalibrationData()?.threshold ?? 1.45;
    const mountedAt = Date.now();
    const lastAction: Record<"PIPO-1" | "PIPO-2", number> = {
      "PIPO-1": 0,
      "PIPO-2": 0,
    };
    const lastNav: Record<"PIPO-1" | "PIPO-2", number> = {
      "PIPO-1": 0,
      "PIPO-2": 0,
    };
    const lastTapAt: Record<"PIPO-1" | "PIPO-2", number> = {
      "PIPO-1": 0,
      "PIPO-2": 0,
    };
    const singleTapTimer: Record<"PIPO-1" | "PIPO-2", number | null> = {
      "PIPO-1": null,
      "PIPO-2": null,
    };
    const prevTouch: Record<"PIPO-1" | "PIPO-2", boolean> = {
      "PIPO-1": false,
      "PIPO-2": false,
    };
    const navArmed: Record<"PIPO-1" | "PIPO-2", boolean> = {
      "PIPO-1": true,
      "PIPO-2": true,
    };
    const swooshArmed: Record<"PIPO-1" | "PIPO-2", boolean> = {
      "PIPO-1": true,
      "PIPO-2": true,
    };

    const triggerConfirm = (slot: "PIPO-1" | "PIPO-2", playerNum: 1 | 2) => {
      const gs = gameStateRef.current;
      if (gs.phase === "rolling") {
        void ble.sendCommand(slot, "HAPTIC:ms:120");
        void gs.handleRollTopic();
        return;
      }
      if (gs.phase === "judging") {
        if (Date.now() - judgingEnteredAtRef.current < 550) return;
        void ble.sendCommand(slot, "HAPTIC:ms:80");
        gs.handleNextTurn();
        return;
      }
      if (gs.phase === "gameover") {
        if (Date.now() - phaseChangedAtRef.current < 550) return;
        void ble.sendCommand(slot, "HAPTIC:ms:140");
        void gs.handleRollTopic();
        return;
      }
      if (gs.phase !== "playing" || gs.turn !== playerNum) return;
      const hand = playerNum === 1 ? gs.p1Hand : gs.p2Hand;
      if (hand.length === 0) return;
      const idx = motionSelectionRef.current[playerNum] % hand.length;
      const card = hand[idx];
      if (card) {
        void ble.sendCommand(slot, "HAPTIC:ms:160");
        void gs.handlePlayCard(playerNum, card, idx);
      }
    };

    const stepCard = (slot: "PIPO-1" | "PIPO-2", playerNum: 1 | 2, delta: number) => {
      const gs = gameStateRef.current;
      if (gs.phase !== "playing" || gs.turn !== playerNum) return;
      const hand = playerNum === 1 ? gs.p1Hand : gs.p2Hand;
      if (hand.length === 0) return;
      const next =
        (motionSelectionRef.current[playerNum] + delta + hand.length) % hand.length;
      motionSelectionRef.current[playerNum] = next;
      setMotionSelectedCard((prev) => ({ ...prev, [playerNum]: next }));
      playSfx("ui_select", mutedRef.current, 0.6);
      void ble.sendCommand(slot, "HAPTIC:ms:60");
    };

    const unsub = ble.subscribeData((slot, sample) => {
      const now = Date.now();
      const playerNum: 1 | 2 = slot === "PIPO-1" ? 1 : 2;
      const touchEdge = sample.touch && !prevTouch[slot];
      prevTouch[slot] = sample.touch;

      if (now - mountedAt < 600) return;

      // 1) TTP223 Touch: 2x tap (< 360ms) = ganti kartu, 1x tap = mainkan kartu / roll / lanjut
      if (touchEdge) {
        if (now - lastTapAt[slot] < 360 && singleTapTimer[slot] !== null) {
          window.clearTimeout(singleTapTimer[slot]!);
          singleTapTimer[slot] = null;
          lastTapAt[slot] = 0;
          if (gameStateRef.current.phase === "gameover") {
            if (now - phaseChangedAtRef.current < 550) return;
            void ble.sendCommand(slot, "HAPTIC:ms:140");
            gameStateRef.current.onBack();
            return;
          }
          stepCard(slot, playerNum, 1);
          return;
        } else {
          lastTapAt[slot] = now;
          singleTapTimer[slot] = window.setTimeout(() => {
            singleTapTimer[slot] = null;
            triggerConfirm(slot, playerNum);
          }, 370);
          return;
        }
      }

      // 2) Ayunan OBJECTION! (bebas-kemiringan + anti-spam re-arm)
      const totalAccel = Math.sqrt(
        sample.ax * sample.ax + sample.ay * sample.ay + sample.az * sample.az
      );
      const dynamicAccel = Math.abs(totalAccel - 1.0);
      if (dynamicAccel < 0.28) {
        swooshArmed[slot] = true;
      }
      const swooshThreshold = Math.max(1.05, Math.min(threshold, 1.6));
      if (
        swooshArmed[slot] &&
        dynamicAccel > swooshThreshold &&
        now - lastAction[slot] > 750
      ) {
        lastAction[slot] = now;
        swooshArmed[slot] = false;
        triggerConfirm(slot, playerNum);
        return;
      }

      // 3) Putar pergelangan kiri-kanan untuk geser kartu (gyro + re-arm)
      const turnRate =
        Math.abs(sample.gz) >= Math.abs(sample.gy) ? sample.gz : sample.gy;
      if (Math.abs(turnRate) < 22) {
        navArmed[slot] = true;
      }
      if (navArmed[slot] && now - lastNav[slot] > 320) {
        if (turnRate < -55) {
          lastNav[slot] = now;
          navArmed[slot] = false;
          stepCard(slot, playerNum, 1);
        } else if (turnRate > 55) {
          lastNav[slot] = now;
          navArmed[slot] = false;
          stepCard(slot, playerNum, -1);
        }
      }
    });

    return () => {
      if (singleTapTimer["PIPO-1"] !== null) window.clearTimeout(singleTapTimer["PIPO-1"]);
      if (singleTapTimer["PIPO-2"] !== null) window.clearTimeout(singleTapTimer["PIPO-2"]);
      unsub();
    };
  }, []);

  // === THREE.JS SPLIT-SCREEN COURTROOM ===
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xfff2d8, 1);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const sun = new THREE.DirectionalLight(0xffe6cc, 2.2);
    sun.position.set(-3.0, 4.2, 3.5);
    scene.add(sun);

    const hemi = new THREE.HemisphereLight(0xfff1e3, 0xcab0b3, 0.9);
    scene.add(hemi);

    const halfH = Math.max(height / 2, 1);
    const camP1 = new THREE.PerspectiveCamera(62, width / halfH, 0.1, 100);
    camP1.position.set(-2.55, 1.98, 2.85);
    camP1.lookAt(0.65, 1.48, -2.0);
    scene.add(camP1);

    const camP2 = new THREE.PerspectiveCamera(62, width / halfH, 0.1, 100);
    camP2.position.set(2.55, 1.98, 2.85);
    camP2.lookAt(-0.65, 1.48, -2.0);
    scene.add(camP2);

    // Kamera tunggal layar penuh (1 scene) khusus saat Hakim berbicara menilai OBJECTION!
    const camJudge = new THREE.PerspectiveCamera(44, width / height, 0.1, 100);
    const judgeStartPos = new THREE.Vector3(0.0, 2.38, 1.55);
    const judgeRestPos = new THREE.Vector3(0.0, 2.06, 0.05);
    const judgeTargetZ = -3.02;
    const judgeLook = new THREE.Vector3(1.06, 1.94, judgeTargetZ);
    camJudge.position.copy(judgeStartPos);
    camJudge.lookAt(judgeLook);
    scene.add(camJudge);
    let wasJudgeFull = false;

    const p1HandAnchor = new THREE.Group();
    camP1.add(p1HandAnchor);

    const p2HandAnchor = new THREE.Group();
    camP2.add(p2HandAnchor);

    // === 3D VFX COURTROOM (Dust Motes, Gavel Shockwave Ring, Sparks/Confetti, Camera Shake & Mood Light) ===
    // 1. Ambient floating golden dust motes in sunbeams
    const DUST_COUNT = 72;
    const dustPositions = new Float32Array(DUST_COUNT * 3);
    const dustSeeds = new Float32Array(DUST_COUNT);
    for (let i = 0; i < DUST_COUNT; i++) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 9;
      dustPositions[i * 3 + 1] = 0.8 + Math.random() * 3.8;
      dustPositions[i * 3 + 2] = -3.8 + Math.random() * 7.2;
      dustSeeds[i] = Math.random() * Math.PI * 2;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xffe4a3,
      size: 0.065,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    // 2. Expanding 3D shockwave ring on gavel impact
    const shockwaveGeo = new THREE.TorusGeometry(0.45, 0.055, 10, 40);
    const shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xff8c00,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const shockwaveRing = new THREE.Mesh(shockwaveGeo, shockwaveMat);
    shockwaveRing.rotation.x = Math.PI / 2;
    shockwaveRing.position.set(0, 1.58, -2.55);
    shockwaveRing.visible = false;
    scene.add(shockwaveRing);
    let shockwaveProgress = 1;

    // 3. 3D Toon spark / confetti burst particles
    interface VfxParticle {
      mesh: THREE.Mesh;
      vel: THREE.Vector3;
      rotVel: THREE.Vector3;
      life: number;
      maxLife: number;
      gravity: number;
    }
    const BURST_COUNT = 36;
    const burstGeo = new THREE.OctahedronGeometry(0.085, 0);
    const burstParticles: VfxParticle[] = [];
    for (let i = 0; i < BURST_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffcc4d,
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(burstGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      burstParticles.push({
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        gravity: 4.5,
      });
    }

    let camShake = 0;
    let fovPunch = 0;
    const targetSunColor = new THREE.Color(0xffe6cc);
    const targetHemiSky = new THREE.Color(0xfff1e3);

    triggerCourtVfxRef.current = (mood) => {
      shockwaveProgress = 0;
      shockwaveRing.visible = true;
      shockwaveRing.scale.setScalar(0.25);

      const palette =
        mood === "accepted" || mood === "gameover"
          ? [0x4caf50, 0xffcc4d, 0xfff8eb, 0x81c784]
          : mood === "rejected"
          ? [0xe53935, 0xff7043, 0xffcc4d, 0x5b2b2c]
          : [0xff8c00, 0xffcc4d, 0xffffff, 0xf58250];

      shockwaveMat.color.setHex(
        mood === "accepted"
          ? 0x4caf50
          : mood === "rejected"
          ? 0xe53935
          : mood === "gameover"
          ? 0xffcc4d
          : 0xff8c00
      );

      camShake = mood === "rejected" ? 0.16 : mood === "objection" ? 0.12 : 0.08;
      fovPunch = mood === "objection" ? 4.2 : mood === "rejected" ? 3.2 : 2.2;

      const count = mood === "gameover" ? BURST_COUNT : 26;
      for (let i = 0; i < count; i++) {
        const p = burstParticles[i];
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(palette[i % palette.length]);
        mat.opacity = 1;
        p.mesh.visible = true;
        const spreadX = mood === "gameover" ? 2.4 : 0.55;
        p.mesh.position.set(
          (Math.random() - 0.5) * spreadX,
          mood === "gameover" ? 1.85 : 1.72,
          mood === "gameover" ? -2.2 + (Math.random() - 0.5) : -2.55
        );
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
        const speed =
          mood === "gameover"
            ? 2.2 + Math.random() * 2.5
            : mood === "rejected"
            ? 2.6 + Math.random() * 2.2
            : 1.8 + Math.random() * 1.9;
        p.vel.set(
          Math.cos(angle) * speed * 0.85,
          mood === "accepted" || mood === "gameover"
            ? 2.4 + Math.random() * 2.8
            : 1.2 + Math.random() * 2.0,
          Math.sin(angle) * speed * 0.45 + 0.6
        );
        p.rotVel.set(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9
        );
        p.maxLife = mood === "gameover" ? 1.8 + Math.random() * 0.7 : 0.95 + Math.random() * 0.45;
        p.life = p.maxLife;
        p.gravity = mood === "accepted" || mood === "gameover" ? 3.2 : 5.4;
        p.mesh.scale.setScalar(0.8 + Math.random() * 0.75);
      }
    };

    let judgeMixer: THREE.AnimationMixer | null = null;
    let judgeIdleAction: THREE.AnimationAction | null = null;
    let judgeTalkAction: THREE.AnimationAction | null = null;
    let judgeKnockAction: THREE.AnimationAction | null = null;
    let judgeAnimState: "idle" | "talk" | "knock" = "idle";
    let p1CharRoot: THREE.Object3D | null = null;
    let p2CharRoot: THREE.Object3D | null = null;
    let p1CharBaseY = 0;
    let p2CharBaseY = 0;
    let p1BaseRotY = Math.PI / 2;
    let p2BaseRotY = Math.PI / 2;

    const loader = new GLTFLoader();
    Promise.all([
      loader.loadAsync("/courtroom/courtroom.glb"),
      loader.loadAsync("/tiny_magistrate/judge.glb").catch(() => null),
      loader.loadAsync("/tiny_magistrate/gavel.glb").catch(() => null),
      loader.loadAsync("/tiny_magistrate/law_book.glb").catch(() => null),
      loader.loadAsync("/pipocharandhand/hand_right.glb").catch(() => null),
      loader.loadAsync("/pipocharandhand/hand_left.glb").catch(() => null),
      loadChibiGltf(p1Character).catch(() => null),
      loadChibiGltf(p2Character).catch(() => null),
    ])
      .then(
        ([
          courtGltf,
          judgeGltf,
          gavelGltf,
          lawBookGltf,
          handRightGltf,
          handLeftGltf,
          p1Gltf,
          p2Gltf,
        ]) => {
          if (disposed) return;

          const courtroom = courtGltf.scene;
          styleCourtroom(courtroom);
          scene.add(courtroom);

          const magGradient = createCourtGradient();
          if (lawBookGltf) {
            const book = lawBookGltf.scene;
            applyMagistrateToon(book, magGradient);
            book.position.set(0.65, 1.52, -2.55);
            scene.add(book);
          }

          if (judgeGltf) {
            const judge = judgeGltf.scene;
            applyMagistrateToon(judge, magGradient);
            judge.scale.setScalar(1.12);
            judge.position.set(0, 1.62, -3.02);
            scene.add(judge);

            if (gavelGltf) {
              const gavel = gavelGltf.scene;
              applyMagistrateToon(gavel, magGradient);
              const socket = judge.getObjectByName("gavel_socket");
              if (socket) {
                socket.add(gavel);
              } else {
                gavel.position.set(-0.48, 1.44, -2.52);
                gavel.rotation.z = Math.PI / 2;
                scene.add(gavel);
              }
            }

            if (judgeGltf.animations && judgeGltf.animations.length > 0) {
              judgeMixer = new THREE.AnimationMixer(judge);
              const actions: Record<string, THREE.AnimationAction> = {};
              for (const clip of judgeGltf.animations) {
                actions[clip.name] = judgeMixer.clipAction(clip);
              }
              judgeIdleAction =
                actions["idle"] ?? actions[judgeGltf.animations[0].name] ?? null;
              judgeTalkAction = actions["talk_nod"] ?? null;
              judgeKnockAction = actions["gavel_knock"] ?? null;

              if (judgeIdleAction) {
                judgeIdleAction.setLoop(THREE.LoopRepeat, Infinity);
                judgeIdleAction.play();
              }
              if (judgeTalkAction) {
                judgeTalkAction.setLoop(THREE.LoopRepeat, Infinity);
              }
              if (judgeKnockAction) {
                judgeKnockAction.setLoop(THREE.LoopOnce, 1);
                judgeKnockAction.clampWhenFinished = false;
                judgeMixer.addEventListener("finished", (ev) => {
                  if (ev.action === judgeKnockAction) {
                    judgeKnockAction.fadeOut(0.18);
                    if (judgeTalkingRef.current && judgeTalkAction) {
                      judgeTalkAction.reset().fadeIn(0.18).play();
                      judgeAnimState = "talk";
                    } else if (judgeIdleAction) {
                      judgeIdleAction.reset().fadeIn(0.2).play();
                      judgeAnimState = "idle";
                    }
                  }
                });
                triggerJudgeKnockRef.current = () => {
                  judgeAnimState = "knock";
                  judgeIdleAction?.fadeOut(0.12);
                  judgeTalkAction?.fadeOut(0.12);
                  judgeKnockAction?.reset().fadeIn(0.1).play();
                };
              }
            }
          }

          if (handRightGltf) {
            const hand1 = handRightGltf.scene;
            applyChibiStyle(hand1, {
              outlineThickness: 0.008,
              outlineColor: 0x5b2b2c,
            });
            hand1.scale.setScalar(0.46);
            hand1.rotation.set(-0.22, 0.42, Math.PI + 0.18);
            p1HandAnchor.add(hand1);
          }

          if (handLeftGltf) {
            const hand2 = handLeftGltf.scene;
            applyChibiStyle(hand2, {
              outlineThickness: 0.008,
              outlineColor: 0x5b2b2c,
            });
            hand2.scale.setScalar(0.46);
            hand2.rotation.set(-0.22, -0.42, Math.PI - 0.18);
            p2HandAnchor.add(hand2);
          }

          // 5. Karakter 3D lawan tepat di belakang meja sidang pendakwa, menghadap ke Hakim
          courtroom.updateMatrixWorld(true);
          const judgeTarget = new THREE.Vector3(0, 1.62, -3.02);

          const computeDeskSeat = (
            side: "L" | "R",
            fallbackX: number
          ): { pos: THREE.Vector3; rotY: number } => {
            let deskObj: THREE.Object3D | null = null;
            let chairObj: THREE.Object3D | null = null;
            courtroom.traverse((o) => {
              if (!deskObj && o.name.startsWith(`Counsel_Desk_${side}`)) {
                deskObj = o;
              }
              if (!chairObj && o.name.startsWith(`Counsel_Chair_${side}`)) {
                chairObj = o;
              }
            });

            let seatX = fallbackX;
            let seatZ = 1.85;

            if (deskObj && chairObj) {
              const db = new THREE.Box3().setFromObject(deskObj);
              const cb = new THREE.Box3().setFromObject(chairObj);
              const dc = new THREE.Vector3();
              const cc = new THREE.Vector3();
              db.getCenter(dc);
              cb.getCenter(cc);
              // Tepat di tengah antara meja pendakwa dan kursi!
              seatX = dc.x * 0.45 + cc.x * 0.55;
              seatZ = dc.z * 0.4 + cc.z * 0.6;
            } else if (deskObj) {
              const db = new THREE.Box3().setFromObject(deskObj);
              const dc = new THREE.Vector3();
              db.getCenter(dc);
              seatX = dc.x;
              seatZ = db.max.z + 0.25;
            }

            // Arah hadap tepat ke Hakim (model GLB menghadap +X secara default)
            const dx = judgeTarget.x - seatX;
            const dz = judgeTarget.z - seatZ;
            const rotY = Math.atan2(-dz, dx);

            return { pos: new THREE.Vector3(seatX, 0.72, seatZ), rotY };
          };

          const leftSeat = computeDeskSeat("L", -2.55);
          const rightSeat = computeDeskSeat("R", 2.55);

          if (p1Gltf) {
            p1CharRoot = p1Gltf.scene;
            if (p1CharRoot.parent && p1CharRoot.parent !== scene) {
              p1CharRoot.parent.remove(p1CharRoot);
            }
            const st1 = getOrApplyChibiStyle(p1Gltf, () =>
              applyChibiStyle(p1Gltf.scene, {
                outlineThickness: 0.007,
                outlineColor: 0x5b2b2c,
              })
            );
            st1.setDimmed(false);
            p1CharRoot.scale.setScalar(0.76);
            p1CharRoot.position.set(leftSeat.pos.x, 0.72, leftSeat.pos.z);
            p1BaseRotY = leftSeat.rotY;
            p1CharRoot.rotation.set(0, p1BaseRotY, 0);
            p1CharBaseY = p1CharRoot.position.y;
            scene.add(p1CharRoot);
          }

          if (p2Gltf) {
            p2CharRoot = p2Gltf.scene;
            if (p2CharRoot.parent && p2CharRoot.parent !== scene) {
              p2CharRoot.parent.remove(p2CharRoot);
            }
            const st2 = getOrApplyChibiStyle(p2Gltf, () =>
              applyChibiStyle(p2Gltf.scene, {
                outlineThickness: 0.007,
                outlineColor: 0x5b2b2c,
              })
            );
            st2.setDimmed(false);
            p2CharRoot.scale.setScalar(0.76);
            p2CharRoot.position.set(rightSeat.pos.x, 0.72, rightSeat.pos.z);
            p2BaseRotY = rightSeat.rotY;
            p2CharRoot.rotation.set(0, p2BaseRotY, 0);
            p2CharBaseY = p2CharRoot.position.y;
            scene.add(p2CharRoot);
          }

          setLoaded(true);
        }
      )
      .catch(() => {
        if (!disposed) setLoaded(true);
      });

    const handleResize = () => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const hh = Math.max(h / 2, 1);
      renderer.setSize(w, h);
      camP1.aspect = w / hh;
      camP1.updateProjectionMatrix();
      camP2.aspect = w / hh;
      camP2.updateProjectionMatrix();
      camJudge.aspect = w / h;
      camJudge.updateProjectionMatrix();
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    let lastFrameMs = performance.now();
    let elapsed = 0;

    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      const nowMs = performance.now();
      const dt = Math.min((nowMs - lastFrameMs) / 1000, 0.05);
      lastFrameMs = nowMs;
      elapsed += dt;

      if (judgeMixer) judgeMixer.update(dt);

      // Update ambient floating dust motes
      const dAttr = dustGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < DUST_COUNT; i++) {
        const seed = dustSeeds[i];
        let y = dAttr.getY(i) + dt * 0.14;
        if (y > 4.6) y = 0.8;
        const x = dAttr.getX(i) + Math.sin(elapsed * 0.7 + seed) * dt * 0.08;
        dAttr.setXY(i, x, y);
      }
      dAttr.needsUpdate = true;

      // Update 3D gavel shockwave ring
      if (shockwaveProgress < 1) {
        shockwaveProgress = Math.min(1, shockwaveProgress + dt * 1.9);
        const s = 0.25 + shockwaveProgress * 2.65;
        shockwaveRing.scale.setScalar(s);
        shockwaveMat.opacity = (1 - shockwaveProgress) * 0.85;
        if (shockwaveProgress >= 1) shockwaveRing.visible = false;
      }

      // Update 3D spark/confetti burst particles
      for (const p of burstParticles) {
        if (p.life > 0) {
          p.life -= dt;
          p.vel.y -= p.gravity * dt;
          p.mesh.position.addScaledVector(p.vel, dt);
          p.mesh.rotation.x += p.rotVel.x * dt;
          p.mesh.rotation.y += p.rotVel.y * dt;
          p.mesh.rotation.z += p.rotVel.z * dt;
          const t = Math.max(0, p.life / p.maxLife);
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = t;
          if (p.life <= 0) p.mesh.visible = false;
        }
      }

      // Smoothly tint courtroom lighting to match verdict mood
      const mood = courtMoodRef.current;
      if (mood === "accepted") {
        targetSunColor.setHex(0xd8ffd2);
        targetHemiSky.setHex(0xeaffea);
      } else if (mood === "rejected") {
        targetSunColor.setHex(0xffb8a8);
        targetHemiSky.setHex(0xffd5cc);
      } else if (mood === "objection") {
        targetSunColor.setHex(0xffd088);
        targetHemiSky.setHex(0xffe6bd);
      } else {
        targetSunColor.setHex(0xffe6cc);
        targetHemiSky.setHex(0xfff1e3);
      }
      sun.color.lerp(targetSunColor, Math.min(1, dt * 4));
      hemi.color.lerp(targetHemiSky, Math.min(1, dt * 4));

      // Decay camera shake & dynamic FOV punch
      camShake = Math.max(0, camShake - dt * 0.55);
      fovPunch = Math.max(0, fovPunch - dt * 11);
      const shakeX = camShake > 0 ? Math.sin(elapsed * 62) * camShake : 0;
      const shakeY = camShake > 0 ? Math.cos(elapsed * 55) * camShake * 0.7 : 0;

      // Transisi otomatis animasi skeletal asli judge.glb: idle <-> talk_nod (di luar gavel_knock)
      if (judgeAnimState !== "knock" && judgeTalkAction && judgeIdleAction) {
        if (judgeTalkingRef.current && judgeAnimState !== "talk") {
          judgeAnimState = "talk";
          judgeIdleAction.fadeOut(0.18);
          judgeTalkAction.reset().fadeIn(0.18).play();
        } else if (!judgeTalkingRef.current && judgeAnimState === "talk") {
          judgeAnimState = "idle";
          judgeTalkAction.fadeOut(0.22);
          judgeIdleAction.reset().fadeIn(0.22).play();
        }
      }

      const isJudgeFull = judgeFullRef.current;

      p1PulseRef.current = Math.max(0, p1PulseRef.current - dt * 2.4);
      p2PulseRef.current = Math.max(0, p2PulseRef.current - dt * 2.4);

      const p1Punch = Math.sin(p1PulseRef.current * Math.PI);
      const p2Punch = Math.sin(p2PulseRef.current * Math.PI);

      p1HandAnchor.position.set(
        -0.58 + p1Punch * 0.2,
        -0.14 + Math.sin(elapsed * 2.4) * 0.025 + p1Punch * 0.16,
        -0.82 - p1Punch * 0.24
      );
      p1HandAnchor.rotation.z = Math.sin(elapsed * 2.1) * 0.055 - p1Punch * 0.24;

      p2HandAnchor.position.set(
        0.58 - p2Punch * 0.2,
        -0.14 + Math.sin(elapsed * 2.6 + 1.1) * 0.025 + p2Punch * 0.16,
        -0.82 - p2Punch * 0.24
      );
      p2HandAnchor.rotation.z =
        Math.sin(elapsed * 2.2 + 1.1) * 0.055 + p2Punch * 0.24;

      // Animasi karakter 3D lawan di belakang meja pendakwa (menghadap hakim)
      if (p1CharRoot) {
        p1CharRoot.rotation.y = p1BaseRotY + Math.sin(elapsed * 2.1) * 0.08;
        p1CharRoot.position.y =
          p1CharBaseY +
          Math.abs(Math.sin(elapsed * 2.1)) * 0.045 +
          p1Punch * 0.2;
      }
      if (p2CharRoot) {
        p2CharRoot.rotation.y = p2BaseRotY + Math.sin(elapsed * 2.3 + 0.8) * 0.08;
        p2CharRoot.position.y =
          p2CharBaseY +
          Math.abs(Math.sin(elapsed * 2.3 + 0.8)) * 0.045 +
          p2Punch * 0.2;
      }

      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);

      if (isJudgeFull) {
        // 1 SCENE LAYAR PENUH mengarah ke Hakim (tidak split-screen)
        if (!wasJudgeFull) {
          camJudge.position.copy(judgeStartPos);
          wasJudgeFull = true;
        }
        const camLerp = Math.min(1, dt * 5.0);
        camJudge.position.lerp(judgeRestPos, camLerp);

        const distToJudge = Math.abs(judgeTargetZ - camJudge.position.z);
        const halfScreenW =
          distToJudge *
          Math.tan(THREE.MathUtils.degToRad(camJudge.fov / 2)) *
          camJudge.aspect;
        // Letakkan Hakim tepat di ~27% dari tepi kiri layar penuh + shake & FOV punch
        camJudge.fov = 44 - fovPunch;
        camJudge.updateProjectionMatrix();
        judgeLook.set(halfScreenW * 0.46 + shakeX, 1.94 + shakeY, judgeTargetZ);
        camJudge.lookAt(judgeLook);

        p1HandAnchor.visible = false;
        p2HandAnchor.visible = false;
        if (p1CharRoot) p1CharRoot.visible = true;
        if (p2CharRoot) p2CharRoot.visible = true;

        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, w, h);
        renderer.render(scene, camJudge);
      } else {
        wasJudgeFull = false;
        const hh = Math.floor(h / 2);

        renderer.setScissorTest(true);

        // Layar atas (P1): tampilkan tangan P1 + karakter lawan P2 (sembunyikan tubuh P1 sendiri)
        p1HandAnchor.visible = true;
        p2HandAnchor.visible = false;
        if (p1CharRoot) p1CharRoot.visible = false;
        if (p2CharRoot) p2CharRoot.visible = true;
        renderer.setViewport(0, h - hh, w, hh);
        renderer.setScissor(0, h - hh, w, hh);
        renderer.render(scene, camP1);

        // Layar bawah (P2): tampilkan tangan P2 + karakter lawan P1 (sembunyikan tubuh P2 sendiri)
        p1HandAnchor.visible = false;
        p2HandAnchor.visible = true;
        if (p1CharRoot) p1CharRoot.visible = true;
        if (p2CharRoot) p2CharRoot.visible = false;
        renderer.setViewport(0, 0, w, h - hh);
        renderer.setScissor(0, 0, w, h - hh);
        renderer.render(scene, camP2);

        renderer.setScissorTest(false);
      }
    };

    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      triggerJudgeKnockRef.current = null;
      triggerCourtVfxRef.current = null;
      if (p1CharRoot && p1CharRoot.parent === scene) scene.remove(p1CharRoot);
      if (p2CharRoot && p2CharRoot.parent === scene) scene.remove(p2CharRoot);
      renderer.dispose();
    };
  }, [p1Character, p2Character]);

  return (
    <main
      className="relative select-none overflow-hidden"
      style={{
        width: "100vw",
        height: "100vh",
        backgroundColor: "#FFF2D8",
      }}
    >
      {/* Split-screen 3D WebGL Canvas */}
      <div
        ref={containerRef}
        className="w-full h-full"
        style={{ position: "absolute", inset: 0 }}
      />

      {/* Loading overlay 3D */}
      {!loaded && (
        <div
          className="flex flex-col items-center justify-center gap-3"
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 60,
            backgroundColor: "#FFF2D8",
          }}
        >
          <Loader2
            className="w-10 h-10 animate-spin"
            style={{ color: "#FF8C00" }}
          />
          <span
            className="font-display font-extrabold text-lg"
            style={{ color: "#FF8C00" }}
          >
            Menyiapkan Ruang Sidang &amp; Hakim...
          </span>
        </div>
      )}

      {/* Garis pemisah horizontal (disembunyikan saat mode 1 layar penuh ke Hakim) */}
      {phase !== "objection" && phase !== "judging" && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: "50%",
            left: 0,
            right: 0,
            height: 4,
            transform: "translateY(-50%)",
            backgroundColor: "#5B2B2C",
            zIndex: 20,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Banner topik aktif / strip komik hakim di garis tengah */}
      {phase === "playing" && (
        <div
          className="font-display text-center"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            zIndex: 28,
            maxWidth: "min(88vw, 700px)",
            padding: "6px 18px",
            borderRadius: 18,
            backgroundColor: "#FFFDF5",
            border: "3.5px solid #5B2B2C",
            boxShadow: "4px 4px 0 #5B2B2C",
          }}
        >
          <div
            className="font-extrabold uppercase tracking-wider"
            style={{ fontSize: 10, color: "#FF8C00" }}
          >
            {topic.category} · {topic.title}
          </div>
          {discussionText && (
            <div
              className="font-bold leading-tight mt-0.5"
              style={{ fontSize: 12, color: "#5B2B2C" }}
            >
              ⚖️ Hakim: “{discussionText}”
            </div>
          )}
        </div>
      )}

      {/* === LAYAR ATAS: PLAYER 1 === */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "50%",
          zIndex: 15,
          pointerEvents: "none",
        }}
      >
        {/* 3 Kartu Sanggahan P1 di sisi KIRI (hanya tampil saat split-screen playing) */}
        {phase === "playing" && (
          <div
            className="flex items-end gap-2"
            style={{
              position: "absolute",
              bottom: 20,
              left: 16,
              pointerEvents: "auto",
            }}
          >
            {p1Hand.map((card, idx) => (
              <CardTemplate
                key={card.id}
                card={card}
                index={idx}
                hotkey={String(idx + 1)}
                active={phase === "playing" && turn === 1}
                selected={motionSelectedCard[1] === idx}
                disabled={isJudgingBusy}
                onPlay={(c, i) => void handlePlayCard(1, c, i)}
              />
            ))}
          </div>
        )}

        {p1Flash && (
          <div
            className="animate-pop-in font-display font-extrabold"
            style={{
              position: "absolute",
              top: 18,
              right: 26,
              padding: "6px 20px",
              borderRadius: 16,
              backgroundColor: "#FF8C00",
              border: "3px solid #FFFFFF",
              color: "#FFFFFF",
              fontSize: 22,
              boxShadow: "0 8px 20px rgba(91, 43, 44, 0.35)",
            }}
          >
            OBJECTION!
          </div>
        )}
      </div>

      {/* === LAYAR BAWAH: PLAYER 2 === */}
      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: "50%",
          zIndex: 15,
          pointerEvents: "none",
        }}
      >
        {/* 3 Kartu Sanggahan P2 di sisi KANAN (hanya tampil saat split-screen playing) */}
        {phase === "playing" && (
          <div
            className="flex items-end gap-2"
            style={{
              position: "absolute",
              bottom: 14,
              right: 16,
              pointerEvents: "auto",
            }}
          >
            {p2Hand.map((card, idx) => (
              <CardTemplate
                key={card.id}
                card={card}
                index={idx}
                hotkey={idx === 2 ? "0" : String(idx + 8)}
                active={phase === "playing" && turn === 2}
                selected={motionSelectedCard[2] === idx}
                disabled={isJudgingBusy}
                onPlay={(c, i) => void handlePlayCard(2, c, i)}
              />
            ))}
          </div>
        )}

        {p2Flash && (
          <div
            className="animate-pop-in font-display font-extrabold"
            style={{
              position: "absolute",
              top: 26,
              left: 26,
              padding: "6px 20px",
              borderRadius: 16,
              backgroundColor: "#FF8C00",
              border: "3px solid #FFFFFF",
              color: "#FFFFFF",
              fontSize: 22,
              boxShadow: "0 8px 20px rgba(91, 43, 44, 0.35)",
            }}
          >
            OBJECTION!
          </div>
        )}
      </div>

      {/* === OVERLAY: ROLLING TOPIK === */}
      {loaded && phase === "rolling" && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 45,
            backgroundColor: "rgba(62, 39, 18, 0.45)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            className="animate-pop-in flex flex-col items-center text-center"
            style={{
              width: "100%",
              maxWidth: 460,
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px solid #5B2B2C",
              padding: "28px 26px",
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.3)",
            }}
          >
            <div
              className="inline-flex items-center gap-1.5 font-display font-extrabold rounded-full px-3 py-1 mb-3"
              style={{
                backgroundColor: "#FFEED2",
                color: "#FF8C00",
                fontSize: 12,
              }}
            >
              <Sparkles className="w-3.5 h-3.5" /> AI Topik &amp; Kartu
            </div>

            <h2
              className="font-display font-extrabold"
              style={{ fontSize: 30, color: "#FF8C00", lineHeight: 1.1 }}
            >
              Rolling Topik Sidang!
            </h2>

            <div
              className="w-full mt-4 rounded-2xl flex items-center justify-center font-display font-bold"
              style={{
                minHeight: 86,
                padding: "14px 18px",
                backgroundColor: "#FFFFFF",
                border: "3px dashed #FF8C00",
                color: "#5B2B2C",
                fontSize: 17,
              }}
            >
              {isRolling ? rollingPreview : "Klik tombol di bawah untuk mengacak topik dan membagikan 3 kartu sanggahan!"}
            </div>

            <button
              type="button"
              disabled={isRolling}
              onClick={() => void handleRollTopic()}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 font-display font-extrabold cursor-pointer transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-65"
              style={{
                height: 54,
                borderRadius: 18,
                backgroundColor: "#FF8C00",
                border: "3px solid #5B2B2C",
                color: "#FFFFFF",
                fontSize: 20,
                boxShadow: "0 5px 0 rgba(91, 43, 44, 0.25)",
              }}
            >
              {isRolling ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" /> Mengacak Topik...
                </>
              ) : (
                <>
                  <Dices className="w-5 h-5" /> ROLL TOPIK!
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Trust Bar P1 (di luar stacking context layar atas agar selalu di atas speedlines) */}
      <div
        style={{
          position: "fixed",
          top: 12,
          left: 68,
          pointerEvents: "auto",
          zIndex: 46,
        }}
      >
        <TrustBar
          name={p1Name}
          trust={p1Trust}
          isTurn={phase === "playing" && turn === 1}
        />
      </div>

      {/* Trust Bar P2 (berada di luar stacking context layar bawah agar selalu di atas speedlines) */}
      <div
        style={{
          position: "fixed",
          ...(phase === "objection" || phase === "judging"
            ? { top: 56, right: 16 }
            : { top: "calc(50% + 22px)", right: 20 }),
          pointerEvents: "auto",
          zIndex: 46,
        }}
      >
        <TrustBar
          name={p2Name}
          trust={p2Trust}
          isTurn={phase === "playing" && turn === 2}
          align="right"
        />
      </div>

      {/* === BALON KOMIK HAKIM 1 LAYAR PENUH (TANPA SPLIT-SCREEN / MODAL!) === */}
      {phase === "objection" && activeCard && (
        <JudgeComicBubble
          mode="thinking"
          cardTitle={activeCard.card.title}
          speakerName={activeCard.player === 1 ? p1Name : p2Name}
          opponentName={activeCard.player === 1 ? p2Name : p1Name}
          fullText="Tunggu sebentar! Hakim sedang menimbang sanggahanmu..."
          typedLength={999}
          isDoneTyping={false}
          onSkipTyping={() => {}}
          onNextTurn={() => {}}
        />
      )}

      {phase === "judging" && verdict && activeCard && (
        <JudgeComicBubble
          mode="verdict"
          cardTitle={activeCard.card.title}
          speakerName={activeCard.player === 1 ? p1Name : p2Name}
          opponentName={activeCard.player === 1 ? p2Name : p1Name}
          isValid={verdict.isValid}
          fullText={verdict.comment}
          followUpText={verdict.nextDiscussion}
          typedLength={typedLen}
          isDoneTyping={typedLen >= verdict.comment.length}
          onSkipTyping={() => {
            setTypedLen(verdict.comment.length);
            judgeTalkingRef.current = false;
          }}
          onNextTurn={handleNextTurn}
        />
      )}

      {/* === OVERLAY: HASIL MENANG / KALAH === */}
      {phase === "gameover" && winner && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 50,
            backgroundColor: "rgba(62, 39, 18, 0.5)",
            backdropFilter: "blur(5px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            className="animate-pop-in flex flex-col items-center text-center"
            style={{
              width: "100%",
              maxWidth: 430,
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px solid #FF8C00",
              padding: "28px 26px",
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.35)",
            }}
          >
            <div
              className="flex items-center justify-center rounded-full mb-3"
              style={{
                width: 68,
                height: 68,
                backgroundColor: "#FFCC4D",
                border: "3.5px solid #5B2B2C",
                color: "#5B2B2C",
              }}
            >
              <Trophy className="w-9 h-9" />
            </div>

            <h2
              className="font-display font-extrabold"
              style={{ fontSize: 32, color: "#FF8C00", lineHeight: 1.1 }}
            >
              {winner === 1 ? p1Name : p2Name} MENANG!
            </h2>
            <p
              className="font-display font-semibold mt-1"
              style={{ fontSize: 14, color: "#7E4133" }}
            >
              Tingkat kepercayaan {winner === 1 ? p2Name : p1Name} sudah habis
              sampai 0.
            </p>

            {verdict && activeCard && (
              <div
                className="w-full mt-3 rounded-2xl px-3.5 py-2.5 text-xs font-display font-semibold"
                style={{
                  backgroundColor: verdict.isValid ? "#E9F8E5" : "#FFEBEE",
                  border: verdict.isValid
                    ? "2px solid #4CAF50"
                    : "2px solid #E53935",
                  color: "#5B2B2C",
                }}
              >
                <div className="font-extrabold">
                  Sanggahan Penentu: “{activeCard.card.title}”
                </div>
                <div className="mt-0.5" style={{ color: "#7E4133" }}>
                  Hakim: {verdict.comment}
                </div>
              </div>
            )}

            <div className="w-full grid grid-cols-3 gap-2.5 my-5">
              <div
                className="rounded-2xl p-2.5"
                style={{ backgroundColor: "#FFEED2" }}
              >
                <div
                  className="font-display font-extrabold text-xl"
                  style={{ color: "#5B2B2C" }}
                >
                  {roundsPlayed}
                </div>
                <div
                  className="font-display font-bold text-[11px]"
                  style={{ color: "#8A4600" }}
                >
                  Ronde
                </div>
              </div>
              <div
                className="rounded-2xl p-2.5"
                style={{ backgroundColor: "#FFEED2" }}
              >
                <div
                  className="font-display font-extrabold text-xl"
                  style={{ color: "#4CAF50" }}
                >
                  {p1ValidCount}
                </div>
                <div
                  className="font-display font-bold text-[11px]"
                  style={{ color: "#8A4600" }}
                >
                  Benar P1
                </div>
              </div>
              <div
                className="rounded-2xl p-2.5"
                style={{ backgroundColor: "#FFEED2" }}
              >
                <div
                  className="font-display font-extrabold text-xl"
                  style={{ color: "#4CAF50" }}
                >
                  {p2ValidCount}
                </div>
                <div
                  className="font-display font-bold text-[11px]"
                  style={{ color: "#8A4600" }}
                >
                  Benar P2
                </div>
              </div>
            </div>

            <div className="w-full flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => void handleRollTopic()}
                className="w-full inline-flex items-center justify-center gap-2 font-display font-extrabold cursor-pointer"
                style={{
                  height: 50,
                  borderRadius: 16,
                  backgroundColor: "#FF8C00",
                  border: "3px solid #5B2B2C",
                  color: "#FFFFFF",
                  fontSize: 17,
                }}
              >
                <RotateCcw className="w-5 h-5" /> Main Lagi (1x Tap / Ayun)
              </button>
              <button
                type="button"
                onClick={onBack}
                className="w-full font-display font-bold cursor-pointer"
                style={{
                  height: 44,
                  borderRadius: 16,
                  backgroundColor: "#FFFFFF",
                  border: "2.5px solid #FF8C00",
                  color: "#FF8C00",
                  fontSize: 15,
                }}
              >
                Kembali ke Lobby (2x Tap)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tombol Kembali (kiri atas) */}
      <button
        type="button"
        onClick={onBack}
        aria-label="Kembali ke lobby Objection"
        className="cursor-pointer transition-transform hover:scale-105 active:scale-95 flex items-center justify-center"
        style={{
          position: "fixed",
          top: 12,
          left: 14,
          zIndex: 55,
          width: 44,
          height: 44,
          borderRadius: "9999px",
          backgroundColor: "#FFAD5C",
          border: "3px solid #7E4133",
          color: "#7E4133",
          boxShadow: "0 4px 0 rgba(126, 65, 51, 0.22)",
        }}
      >
        <ArrowLeft className="w-5 h-5 stroke-[2.8]" />
      </button>

      {/* Kontrol Pojok Kanan Atas: Sumber AI, Riwayat Debat, & Mute */}
      <div
        className="flex items-center gap-2"
        style={{
          position: "fixed",
          top: 12,
          right: 16,
          zIndex: 55,
        }}
      >
        {debateLog.length > 0 && (
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="cursor-pointer inline-flex items-center gap-1 font-display font-bold transition-transform hover:scale-105 active:scale-95"
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              backgroundColor: "rgba(255, 248, 235, 0.94)",
              border: "2px solid #5B2B2C",
              color: "#5B2B2C",
              fontSize: 11,
            }}
          >
            <History className="w-3.5 h-3.5" />
            Riwayat ({debateLog.length})
          </button>
        )}

        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? "Nyalakan suara" : "Matikan suara"}
          className="cursor-pointer flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            backgroundColor: "rgba(255, 248, 235, 0.94)",
            border: "2px solid #5B2B2C",
            color: "#5B2B2C",
          }}
        >
          {muted ? (
            <VolumeX className="w-3.5 h-3.5" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" />
          )}
        </button>

        <div
          className="font-display font-bold"
          style={{
            padding: "4px 10px",
            borderRadius: 999,
            backgroundColor: "rgba(255, 248, 235, 0.92)",
            border: "2px solid #5B2B2C",
            color: aiSource === "ai" ? "#15803D" : "#8A4600",
            fontSize: 11,
          }}
        >
          {aiSource === "ai"
            ? aiProvider === "groq"
              ? "✨ AI Groq Aktif"
              : "✨ AI Gemini Aktif"
            : "Bank Topik Lokal"}
        </div>
      </div>

      {/* Modal Riwayat Debat & Lanjutan Hakim */}
      {historyOpen && (
        <div
          onClick={() => setHistoryOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 65,
            backgroundColor: "rgba(62, 39, 18, 0.45)",
            backdropFilter: "blur(3px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-pop-in flex flex-col"
            style={{
              width: "100%",
              maxWidth: 500,
              maxHeight: "78vh",
              borderRadius: 24,
              backgroundColor: "#FFF8EB",
              border: "4px solid #5B2B2C",
              padding: 20,
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.35)",
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <h3
                className="font-display font-extrabold text-lg"
                style={{ color: "#FF8C00" }}
              >
                Riwayat Sidang · {topic.category}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Tutup riwayat"
                className="cursor-pointer rounded-full p-1"
                style={{ backgroundColor: "#FFEED2", color: "#5B2B2C" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              className="text-xs font-display font-bold rounded-xl px-3 py-2 mb-3"
              style={{ backgroundColor: "#FFEED2", color: "#5B2B2C" }}
            >
              Topik: {topic.title}
            </div>
            <div className="flex flex-col gap-2.5 overflow-y-auto pr-1">
              {debateLog.map((entry) => (
                <div
                  key={`${entry.round}-${entry.player}`}
                  className="rounded-xl p-3 text-xs font-display"
                  style={{
                    backgroundColor: "#FFFFFF",
                    border: entry.isValid
                      ? "2px solid #4CAF50"
                      : "2px solid #E53935",
                  }}
                >
                  <div className="flex items-center justify-between font-extrabold mb-1">
                    <span style={{ color: "#5B2B2C" }}>
                      Ronde {entry.round} · {entry.playerName}: “{entry.cardTitle}”
                    </span>
                    <span
                      style={{
                        color: entry.isValid ? "#15803D" : "#C62828",
                      }}
                    >
                      {entry.isValid
                        ? "Diterima!"
                        : "Ditolak!"}
                    </span>
                  </div>
                  <div style={{ color: "#7E4133" }}>
                    <strong>Argumen:</strong> {entry.cardArgument}
                  </div>
                  <div className="mt-1" style={{ color: "#5B2B2C" }}>
                    <strong>Hakim:</strong> {entry.judgeComment}
                  </div>
                  <div className="mt-1" style={{ color: "#B57128" }}>
                    <strong>Lanjutan:</strong> {entry.nextDiscussion}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
