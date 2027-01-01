"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  ArrowLeft,
  Loader2,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { applyChibiStyle } from "@/lib/chibi-shader";
import {
  CalibrationResult,
  PipoBleManager,
  SensorSample,
  getSharedPipoBle,
  loadCalibrationData,
} from "@/lib/pipo-ble";
import {
  playSfx,
  preloadSfx,
  setBgmMuted,
  setBgmVolume,
  startBgm,
  stopBgm,
} from "@/lib/sound";
import { SelectedCharacterId } from "./CharacterSelectScreen";

export type TrashCategory = "B3" | "Anorganik" | "Residu" | "Organik";

interface TrashManifestItem {
  name: string;
  category: TrashCategory;
  file: string;
}

interface TrashManifest {
  items: TrashManifestItem[];
}

interface BinConfig {
  category: TrashCategory;
  binKey: "bin_b3" | "bin_anorganik" | "bin_residu" | "bin_organik";
  glbUrl: string;
  label: string;
  accent: string;
  bgTint: string;
  xOffset: number;
  yOffset: number;
}

// Urutan kiri -> kanan dirapatkan di tengah agar area bidik & lempar tidak terlalu lebar
const BIN_CONFIGS: BinConfig[] = [
  {
    category: "B3",
    binKey: "bin_b3",
    glbUrl: "/assets/trash_bins/bin_b3.glb",
    label: "B3",
    accent: "#E5534B",
    bgTint: "#FFE3E0",
    xOffset: -1.02,
    yOffset: -0.02,
  },
  {
    category: "Anorganik",
    binKey: "bin_anorganik",
    glbUrl: "/assets/trash_bins/bin_anorganik.glb",
    label: "Anorganik",
    accent: "#F2A900",
    bgTint: "#FFF3CC",
    xOffset: -0.34,
    yOffset: 0.04,
  },
  {
    category: "Residu",
    binKey: "bin_residu",
    glbUrl: "/assets/trash_bins/bin_residu.glb",
    label: "Residu",
    accent: "#7C7876",
    bgTint: "#EFECE9",
    xOffset: 0.34,
    yOffset: 0.04,
  },
  {
    category: "Organik",
    binKey: "bin_organik",
    glbUrl: "/assets/trash_bins/bin_organik.glb",
    label: "Organik",
    accent: "#5AA44E",
    bgTint: "#E5F5E1",
    xOffset: 1.02,
    yOffset: -0.05,
  },
];

const NO_OUTLINE_CLASSROOM_PREFIXES = [
  "floor",
  "ceiling",
  "wall_",
  "outside_sky",
  "cobweb_",
  "chalkboard_surface",
  "clock_dial",
  "note_",
  "floor_paper_",
];

const TRASH_LABELS_ID: Record<string, string> = {
  apple_core: "Sisa Apel",
  autumn_leaves: "Daun Kering",
  banana_peel: "Kulit Pisang",
  crumpled_paper: "Kertas Kusut",
  plastic_bag: "Kantong Plastik",
  plastic_bottle: "Botol Plastik",
  soda_can: "Kaleng Soda",
  broken_mug: "Cangkir Pecah",
  cigarette: "Puntung Rokok",
  battery: "Baterai Bekas",
  lightbulb: "Bohlam Lampu",
  spray_can: "Kaleng Semprot",
};

const ROUND_DURATION_SEC = 60;
const INITIAL_TRASH_QUOTA = 10;

// Proyeksi horizontal pusat 4 tong (z = -1.25) ke bidang tangan (z = 1.55) dari kamera (z = 3.5)
const HAND_PLANE_RATIO = (3.5 - 1.55) / (3.5 - -1.25); // ~0.4105
const BIN_HAND_X = BIN_CONFIGS.map((b) => b.xOffset * HAND_PLANE_RATIO);
const BIN_MID_X = [
  (BIN_HAND_X[0] + BIN_HAND_X[1]) / 2,
  (BIN_HAND_X[1] + BIN_HAND_X[2]) / 2,
  (BIN_HAND_X[2] + BIN_HAND_X[3]) / 2,
];
const HAND_YAW_TO_X = 1.0;
// Batas X dirapatkan mengikuti klaster 4 tong di tengah agar tangan selalu terlihat penuh & dekat ke tong
const HAND_MAX_X = 0.46;
const BIN_HYSTERESIS_X = 0.02;
const TILT_FULL_SCALE_RAD = 0.3; // ~17° miring kiri/kanan = langsung menjangkau tong ujung
const MOTION_MAP_STORAGE_KEY = "pipo_motion_map_v1";

interface MotionAxisMap {
  origin: [number, number, number];
  dir: [number, number, number];
  halfSpan: number;
}

function loadMotionMaps(): Partial<Record<"p1" | "p2", MotionAxisMap>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MOTION_MAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<"p1" | "p2", MotionAxisMap>>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveMotionMaps(maps: Partial<Record<"p1" | "p2", MotionAxisMap>>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MOTION_MAP_STORAGE_KEY, JSON.stringify(maps));
  } catch {
    // Ignore storage quota errors
  }
}

function resolveBinWithHysteresis(smoothX: number, curBin: number): number {
  if (curBin === 0) {
    if (smoothX > BIN_MID_X[2] + BIN_HYSTERESIS_X) return 3;
    if (smoothX > BIN_MID_X[1] + BIN_HYSTERESIS_X) return 2;
    if (smoothX > BIN_MID_X[0] + BIN_HYSTERESIS_X) return 1;
    return 0;
  }
  if (curBin === 1) {
    if (smoothX < BIN_MID_X[0] - BIN_HYSTERESIS_X) return 0;
    if (smoothX > BIN_MID_X[2] + BIN_HYSTERESIS_X) return 3;
    if (smoothX > BIN_MID_X[1] + BIN_HYSTERESIS_X) return 2;
    return 1;
  }
  if (curBin === 2) {
    if (smoothX < BIN_MID_X[0] - BIN_HYSTERESIS_X) return 0;
    if (smoothX < BIN_MID_X[1] - BIN_HYSTERESIS_X) return 1;
    if (smoothX > BIN_MID_X[2] + BIN_HYSTERESIS_X) return 3;
    return 2;
  }
  if (smoothX < BIN_MID_X[0] - BIN_HYSTERESIS_X) return 0;
  if (smoothX < BIN_MID_X[1] - BIN_HYSTERESIS_X) return 1;
  if (smoothX < BIN_MID_X[2] - BIN_HYSTERESIS_X) return 2;
  return 3;
}

type ActionCardId = "fast-up" | "add-trash" | "slow-motion" | "swap-bins";

interface ActionCardDef {
  id: ActionCardId;
  title: string;
  image: string;
  desc: string;
  accent: string;
}

const ACTION_CARDS: ActionCardDef[] = [
  {
    id: "fast-up",
    title: "5 Detik Fast Up",
    image: "/assets/mempercepat-waktu.webp",
    desc: "Mempercepat waktu lawan 2x selama 5 detik!",
    accent: "#FF8C00",
  },
  {
    id: "add-trash",
    title: "Tambah 2 Sampah",
    image: "/assets/tambah-sampah.webp",
    desc: "Tambah 2 sampah ekstra ke antrean lawan!",
    accent: "#E5534B",
  },
  {
    id: "slow-motion",
    title: "3 Detik Slow Motion",
    image: "/assets/memperlambat-waktu.webp",
    desc: "Memperlambat waktumu selama 3 detik!",
    accent: "#3B82F6",
  },
  {
    id: "swap-bins",
    title: "Tukar Posisi",
    image: "/assets/tukar-posisi.webp",
    desc: "Menukar posisi tempat sampah lawan!",
    accent: "#5AA44E",
  },
];

type GamePhase = "guide" | "shuffling" | "dealing" | "centering" | "playing" | "gameover";

interface PileTrashGameScreenProps {
  p1Name?: string;
  p2Name?: string;
  p1Character?: SelectedCharacterId;
  p2Character?: SelectedCharacterId;
  onBack: () => void;
}

interface PlayerHudState {
  score: number;
  correct: number;
  wrong: number;
  combo: number;
  selectedBin: number; // index into binOrder
  binOrder: number[]; // maps visual slot 0..3 -> BIN_CONFIGS index
  trashQueue: TrashManifestItem[];
  currentItem: TrashManifestItem | null;
  useCards: Array<ActionCardDef & { uid: string; used: boolean }>;
  selectedCardIdx: number; // 0 or 1, toggled by 2x tap
  timeLeft: number;
  fastUpRemaining: number; // >0 means opponent sped up this player's clock
  slowMoRemaining: number; // >0 means this player slowed their own clock
  extraTrashAlert: number;
  feedback: { text: string; ok: boolean; key: string } | null;
}

interface BinRuntime {
  config: BinConfig;
  group: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  isOpen: boolean;
  scalePulse: number;
}

interface HandRuntime {
  pivot: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  play: (name: string, fade?: number) => void;
  throwAnim: number;
}

interface FlyingTrash {
  mesh: THREE.Object3D;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  progress: number;
  duration: number;
  onArrive: () => void;
}

interface CardFx3D {
  mesh: THREE.Object3D;
  kind: ActionCardId;
  progress: number;
  duration: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
}

interface Player3DRuntime {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  bins: BinRuntime[];
  hand: HandRuntime;
  heldSlot: THREE.Group;
  heldTrashObj: THREE.Object3D | null;
  flying: FlyingTrash[];
  cardFx: CardFx3D[];
  binSwapAnim: number;
  baseBinY: number;
}

function normalizeAndScale(obj: THREE.Object3D, targetMaxDim: number) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetMaxDim / maxDim;
  obj.scale.multiplyScalar(scale);
  obj.position.sub(center.multiplyScalar(scale));
}

function createTrashPlaceholder(): THREE.Object3D {
  const geo = new THREE.IcosahedronGeometry(0.22, 1);
  const mat = new THREE.MeshToonMaterial({ color: 0xffb74d });
  return new THREE.Mesh(geo, mat);
}

export function PileTrashGameScreen({
  p1Name = "Player 1",
  p2Name = "Player 2",
  p1Character = "dirga",
  p2Character = "nita",
  onBack,
}: PileTrashGameScreenProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    preloadSfx([
      "ui_select",
      "ui_confirm",
      "victory",
      "countdown_tick",
      "countdown_go",
      "card_shuffle",
      "trash_throw",
      "trash_correct",
      "trash_wrong",
      "card_fast_up",
      "card_slow_mo",
      "card_add_trash",
      "card_swap_bins",
    ]);
  }, []);
  const [phase, setPhase] = useState<GamePhase>("guide");
  const [centerCountdown, setCenterCountdown] = useState<number>(3);
  const [cardShowcase, setCardShowcase] = useState<{
    card: ActionCardDef;
    actorName: string;
    actorKey: "p1" | "p2";
    targetKey: "p1" | "p2";
    isAttack: boolean;
    id: number;
  } | null>(null);
  const [opponentHitFx, setOpponentHitFx] = useState<{
    targetKey: "p1" | "p2";
    color: string;
    label: string;
    id: number;
  } | null>(null);
  const [roundNumber, setRoundNumber] = useState(1);
  const [wins, setWins] = useState<{ p1: number; p2: number }>({ p1: 0, p2: 0 });
  const [calibrationData] = useState<CalibrationResult | null>(() =>
    loadCalibrationData()
  );
  const [bleConnected, setBleConnected] = useState<{ p1: boolean; p2: boolean }>(() => {
    const st = getSharedPipoBle().getConnectionState();
    return { p1: st.leftConnected, p2: st.rightConnected };
  });
  const uidCounterRef = useRef(0);
  const nextUniqueKey = useCallback((prefix: string) => {
    uidCounterRef.current += 1;
    return `${prefix}-${Date.now()}-${uidCounterRef.current}`;
  }, []);
  const shuffleTimerRef = useRef<number[]>([]);
  const bleRef = useRef<PipoBleManager | null>(null);
  const liveSensorRef = useRef<{
    p1: SensorSample | null;
    p2: SensorSample | null;
  }>({ p1: null, p2: null });
  const gestureGuardRef = useRef<{
    prevTouch: Record<"p1" | "p2", boolean>;
    lastTapAt: Record<"p1" | "p2", number>;
    lastThrowAt: Record<"p1" | "p2", number>;
    throwArmed: Record<"p1" | "p2", boolean>;
    throwLockUntil: Record<"p1" | "p2", number>;
    manualOverrideUntil: Record<"p1" | "p2", number>;
    lastPacketAt: Record<"p1" | "p2", number>;
  }>({
    prevTouch: { p1: false, p2: false },
    lastTapAt: { p1: 0, p2: 0 },
    lastThrowAt: { p1: 0, p2: 0 },
    throwArmed: { p1: true, p2: true },
    throwLockUntil: { p1: 0, p2: 0 },
    manualOverrideUntil: { p1: 0, p2: 0 },
    lastPacketAt: { p1: 0, p2: 0 },
  });
  const handPoseRef = useRef<{
    p1: { pitch: number; roll: number; yaw: number; tiltDeg: number };
    p2: { pitch: number; roll: number; yaw: number; tiltDeg: number };
  }>({
    p1: { pitch: 0, roll: 0, yaw: 0, tiltDeg: 0 },
    p2: { pitch: 0, roll: 0, yaw: 0, tiltDeg: 0 },
  });
  const baseTiltRef = useRef<{
    p1: { roll: number; pitch: number; samples: number; sumR: number; sumP: number };
    p2: { roll: number; pitch: number; samples: number; sumR: number; sumP: number };
  }>({
    p1: { roll: 0, pitch: 0, samples: 0, sumR: 0, sumP: 0 },
    p2: { roll: 0, pitch: 0, samples: 0, sumR: 0, sumP: 0 },
  });
  const phaseChangedAtRef = useRef<number>(0);
  const roundNumberRef = useRef<number>(1);
  const onBackRef = useRef(onBack);
  const startShuffleRef = useRef<() => void>(() => {});
  const setupNewRoundRef = useRef<(round: number, showGuide?: boolean) => void>(
    () => {}
  );
  const gyroBiasRef = useRef<{
    p1: { gx: number; gy: number; gz: number };
    p2: { gx: number; gy: number; gz: number };
  }>({
    p1: { gx: 0, gy: 0, gz: 0 },
    p2: { gx: 0, gy: 0, gz: 0 },
  });
  const motionConfigRef = useRef<{
    p1: { axis: "x" | "y"; invert: boolean };
    p2: { axis: "x" | "y"; invert: boolean };
  }>({
    p1: { axis: "x", invert: false },
    p2: { axis: "x", invert: false },
  });
  const [sensorPanelOpen, setSensorPanelOpen] = useState(false);
  const [sensorDebug, setSensorDebug] = useState<{
    p1: (SensorSample & { tiltDeg: number }) | null;
    p2: (SensorSample & { tiltDeg: number }) | null;
  }>({ p1: null, p2: null });
  const [motionCfgUi, setMotionCfgUi] = useState<{
    p1: { axis: "x" | "y"; invert: boolean };
    p2: { axis: "x" | "y"; invert: boolean };
  }>({
    p1: { axis: "x", invert: false },
    p2: { axis: "x", invert: false },
  });
  const customMapRef = useRef<Partial<Record<"p1" | "p2", MotionAxisMap>>>({});
  const smoothVecRef = useRef<{
    p1: [number, number, number] | null;
    p2: [number, number, number] | null;
  }>({ p1: null, p2: null });
  const [savedMapsUi, setSavedMapsUi] = useState<{ p1: boolean; p2: boolean }>({
    p1: false,
    p2: false,
  });
  const [mapWizard, setMapWizard] = useState<{
    pk: "p1" | "p2";
    step: "center" | "left" | "right";
    progress: number;
  } | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const mapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const loaded = loadMotionMaps();
    customMapRef.current = loaded;
    Promise.resolve().then(() => {
      setSavedMapsUi({
        p1: Boolean(loaded.p1),
        p2: Boolean(loaded.p2),
      });
    });
    return () => {
      if (mapTimerRef.current !== null) {
        window.clearInterval(mapTimerRef.current);
      }
    };
  }, []);

  const showMapNotice = useCallback((msg: string) => {
    setMapNotice(msg);
    window.setTimeout(() => {
      setMapNotice((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  const startAutoMap = useCallback(
    (pk: "p1" | "p2") => {
      const slot: "PIPO-1" | "PIPO-2" = pk === "p1" ? "PIPO-1" : "PIPO-2";
      if (!liveSensorRef.current[pk]) {
        showMapNotice(`${slot} belum mengirim data sensor. Hubungkan dulu!`);
        return;
      }
      if (mapTimerRef.current !== null) {
        window.clearInterval(mapTimerRef.current);
        mapTimerRef.current = null;
      }

      const phases: Array<{ step: "center" | "left" | "right"; ms: number }> = [
        { step: "center", ms: 1100 },
        { step: "left", ms: 1500 },
        { step: "right", ms: 1500 },
      ];
      let phaseIdx = 0;
      let phaseStart = performance.now();
      const sums: Record<
        "center" | "left" | "right",
        { x: number; y: number; z: number; n: number }
      > = {
        center: { x: 0, y: 0, z: 0, n: 0 },
        left: { x: 0, y: 0, z: 0, n: 0 },
        right: { x: 0, y: 0, z: 0, n: 0 },
      };

      setMapWizard({ pk, step: "center", progress: 0 });
      void bleRef.current?.sendCommand(slot, "HAPTIC:ms:60");

      mapTimerRef.current = window.setInterval(() => {
        const curPhase = phases[phaseIdx];
        const elapsedMs = performance.now() - phaseStart;
        const s = liveSensorRef.current[pk];
        if (s) {
          const mag = Math.hypot(s.ax, s.ay, s.az);
          if (mag > 0.25) {
            // Gunakan arah gravitasi ternormalisasi (skip 250ms awal tiap step agar pemain sempat pindah tangan)
            if (elapsedMs >= 250) {
              const bucket = sums[curPhase.step];
              bucket.x += s.ax / mag;
              bucket.y += s.ay / mag;
              bucket.z += s.az / mag;
              bucket.n += 1;
            }
          }
        }

        const prog = Math.min(1, elapsedMs / curPhase.ms);
        setMapWizard({ pk, step: curPhase.step, progress: prog });

        if (elapsedMs >= curPhase.ms) {
          if (phaseIdx < phases.length - 1) {
            phaseIdx += 1;
            phaseStart = performance.now();
            void bleRef.current?.sendCommand(slot, "HAPTIC:ms:80");
            setMapWizard({ pk, step: phases[phaseIdx].step, progress: 0 });
          } else {
            if (mapTimerRef.current !== null) {
              window.clearInterval(mapTimerRef.current);
              mapTimerRef.current = null;
            }
            setMapWizard(null);

            const avg = (b: { x: number; y: number; z: number; n: number }): [number, number, number] | null => {
              if (b.n < 2) return null;
              const ax = b.x / b.n;
              const ay = b.y / b.n;
              const az = b.z / b.n;
              const m = Math.hypot(ax, ay, az) || 1;
              return [ax / m, ay / m, az / m];
            };

            const v0 = avg(sums.center);
            const vL = avg(sums.left);
            const vR = avg(sums.right);
            if (!v0 || !vL || !vR) {
              showMapNotice(`Gagal merekam ${slot}. Pastikan gelang menyala lalu ulangi.`);
              return;
            }

            const dx = vR[0] - vL[0];
            const dy = vR[1] - vL[1];
            const dz = vR[2] - vL[2];
            const len = Math.hypot(dx, dy, dz);
            if (len < 0.16) {
              showMapNotice(
                `Gerakan ${slot} kurang miring/jauh. Ulangi dengan memiringkan lebih jelas ke kiri & kanan!`
              );
              return;
            }

            const dir: [number, number, number] = [dx / len, dy / len, dz / len];
            const spanL =
              -((vL[0] - v0[0]) * dir[0] +
                (vL[1] - v0[1]) * dir[1] +
                (vL[2] - v0[2]) * dir[2]);
            const spanR =
              (vR[0] - v0[0]) * dir[0] +
              (vR[1] - v0[1]) * dir[1] +
              (vR[2] - v0[2]) * dir[2];
            const halfSpan = Math.max(
              0.12,
              ((Math.max(0.05, spanL) + Math.max(0.05, spanR)) / 2) * 0.85
            );

            const nextMap: MotionAxisMap = { origin: v0, dir, halfSpan };
            customMapRef.current = {
              ...customMapRef.current,
              [pk]: nextMap,
            };
            saveMotionMaps(customMapRef.current);
            motionConfigRef.current[pk].invert = false;
            setMotionCfgUi((prev) => ({
              ...prev,
              [pk]: { ...prev[pk], invert: false },
            }));
            setSavedMapsUi((prev) => ({ ...prev, [pk]: true }));
            smoothVecRef.current[pk] = v0;
            handPoseRef.current[pk].yaw = 0;
            void bleRef.current?.sendCommand(slot, "HAPTIC:ms:180");
            showMapNotice(`Arah ${slot} tersimpan otomatis!`);
          }
        }
      }, 50);
    },
    [showMapNotice]
  );

  const neutralPoseRef = useRef<{
    p1: { pitch: number; roll: number };
    p2: { pitch: number; roll: number };
  }>({
    p1: { pitch: 0, roll: 0 },
    p2: { pitch: 0, roll: 0 },
  });

  const resetHandPose = useCallback((target?: "p1" | "p2") => {
    const keys: Array<"p1" | "p2"> = target ? [target] : ["p1", "p2"];
    for (const pk of keys) {
      const sample = liveSensorRef.current[pk];
      const cfg = motionConfigRef.current[pk];
      let roll = 0;
      let pitch = 0;
      if (sample) {
        const mag = Math.hypot(sample.ax, sample.ay, sample.az);
        if (mag > 0.25) {
          const normVec: [number, number, number] = [
            sample.ax / mag,
            sample.ay / mag,
            sample.az / mag,
          ];
          smoothVecRef.current[pk] = normVec;
          // Bila sudah ada mapping arah 3D, reset tengah hanya memindahkan titik nol (origin)
          if (customMapRef.current[pk]) {
            customMapRef.current[pk] = {
              ...customMapRef.current[pk]!,
              origin: normVec,
            };
          }
        }
        const horizA = cfg.axis === "x" ? sample.ax : sample.ay;
        const otherA = cfg.axis === "x" ? sample.ay : sample.ax;
        roll = Math.atan2(
          horizA,
          Math.sqrt(otherA * otherA + sample.az * sample.az) + 0.001
        );
        pitch = Math.atan2(
          sample.ay,
          Math.sqrt(sample.ax * sample.ax + sample.az * sample.az) + 0.001
        );
      }
      baseTiltRef.current[pk] = { roll, pitch, samples: 0, sumR: 0, sumP: 0 };
      neutralPoseRef.current[pk] = { pitch, roll };
      handPoseRef.current[pk] = { pitch, roll, yaw: 0, tiltDeg: 0 };
      gestureGuardRef.current.lastPacketAt[pk] = 0;
      gestureGuardRef.current.throwLockUntil[pk] = 0;
      gestureGuardRef.current.manualOverrideUntil[pk] = 0;
    }
  }, []);

  useEffect(() => {
    if (!sensorPanelOpen) return;
    const id = window.setInterval(() => {
      const s1 = liveSensorRef.current.p1;
      const s2 = liveSensorRef.current.p2;
      setSensorDebug({
        p1: s1
          ? {
              ...s1,
              tiltDeg: handPoseRef.current.p1.tiltDeg,
            }
          : null,
        p2: s2
          ? {
              ...s2,
              tiltDeg: handPoseRef.current.p2.tiltDeg,
            }
          : null,
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [sensorPanelOpen]);

  const createInitialPlayerState = useCallback((): PlayerHudState => {
    return {
      score: 0,
      correct: 0,
      wrong: 0,
      combo: 0,
      selectedBin: 1,
      binOrder: [0, 1, 2, 3],
      trashQueue: [],
      currentItem: null,
      useCards: [],
      selectedCardIdx: 0,
      timeLeft: ROUND_DURATION_SEC,
      fastUpRemaining: 0,
      slowMoRemaining: 0,
      extraTrashAlert: 0,
      feedback: null,
    };
  }, []);

  const [p1State, setP1State] = useState<PlayerHudState>(createInitialPlayerState);
  const [p2State, setP2State] = useState<PlayerHudState>(createInitialPlayerState);

  const mutedRef = useRef(muted);
  const phaseRef = useRef(phase);
  const loadingRef = useRef(loading);

  const manifestRef = useRef<TrashManifestItem[]>([]);
  const trashTemplateCache = useRef<Map<string, THREE.Object3D>>(new Map());
  const playerStateRef = useRef<{ p1: PlayerHudState; p2: PlayerHudState }>({
    p1: p1State,
    p2: p2State,
  });

  useEffect(() => {
    if (phaseRef.current !== phase) {
      phaseChangedAtRef.current = Date.now();
    }
    mutedRef.current = muted;
    phaseRef.current = phase;
    loadingRef.current = loading;
    playerStateRef.current = { p1: p1State, p2: p2State };
    roundNumberRef.current = roundNumber;
    onBackRef.current = onBack;
  }, [muted, phase, loading, p1State, p2State, roundNumber, onBack]);

  useEffect(() => {
    startBgm("piletrash", { muted: mutedRef.current, volume: 0.16 });
    return () => {
      stopBgm();
    };
  }, []);

  useEffect(() => {
    setBgmMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (phase === "playing") {
      setBgmVolume(0.24, 300);
    } else if (phase === "gameover") {
      setBgmVolume(0.1, 450);
    } else {
      setBgmVolume(0.16, 300);
    }
  }, [phase]);

  const runtimeRef = useRef<{
    p1: Player3DRuntime | null;
    p2: Player3DRuntime | null;
  }>({ p1: null, p2: null });

  const pickRandomItem = useCallback(
    (excludeName?: string): TrashManifestItem | null => {
      const items = manifestRef.current;
      if (!items.length) return null;
      const pool =
        items.length > 1 && excludeName
          ? items.filter((it) => it.name !== excludeName)
          : items;
      return pool[Math.floor(Math.random() * pool.length)] ?? items[0];
    },
    []
  );

  const dealThreeCategoryTrash = useCallback((): TrashManifestItem[] => {
    const items = manifestRef.current;
    if (!items.length) return [];
    const cats: TrashCategory[] = ["B3", "Anorganik", "Residu", "Organik"];
    const shuffledCats = [...cats].sort(() => Math.random() - 0.5).slice(0, 3);
    return shuffledCats.map((cat) => {
      const matching = items.filter((it) => it.category === cat);
      const pool = matching.length ? matching : items;
      return pool[Math.floor(Math.random() * pool.length)];
    });
  }, []);

  const dealTwoUseCards = useCallback(
    (prefix: string): Array<ActionCardDef & { uid: string; used: boolean }> => {
      const shuffled = [...ACTION_CARDS].sort(() => Math.random() - 0.5);
      return shuffled.slice(0, 2).map((card, i) => ({
        ...card,
        uid: `${prefix}-${Date.now()}-${i}-${Math.random()}`,
        used: false,
      }));
    },
    []
  );

  const attachHeldTrash = useCallback(
    (playerKey: "p1" | "p2", item: TrashManifestItem | null) => {
      const rt = runtimeRef.current[playerKey];
      if (!rt) return;

      if (rt.heldTrashObj) {
        rt.heldSlot.remove(rt.heldTrashObj);
        rt.heldTrashObj = null;
      }
      if (!item) return;

      const template = trashTemplateCache.current.get(item.file);
      const clone = template
        ? SkeletonUtils.clone(template)
        : createTrashPlaceholder();
      clone.position.set(0, 0, 0);
      clone.rotation.set(0.25, 0.35, 0);
      rt.heldSlot.add(clone);
      rt.heldTrashObj = clone;
      rt.hand.play("right_grab", 0.12);
    },
    []
  );

  const playBinAnim = useCallback(
    (bin: BinRuntime, animType: "open_lid" | "close_lid" | "shake_insert") => {
      const targetName = `${bin.config.binKey}_${animType}`;
      const next = bin.actions[targetName];
      if (!next) return;
      for (const [name, act] of Object.entries(bin.actions)) {
        if (name !== targetName && act.isRunning()) {
          act.fadeOut(0.08);
        }
      }
      next.reset().fadeIn(0.08).play();
      if (animType === "open_lid") bin.isOpen = true;
      if (animType === "close_lid") bin.isOpen = false;
    },
    []
  );

  const selectBinForPlayer = useCallback(
    (
      playerKey: "p1" | "p2",
      nextSlot: number,
      source: "ble" | "manual" = "manual"
    ) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const clampedSlot = (nextSlot + BIN_CONFIGS.length) % BIN_CONFIGS.length;
      const rt = runtimeRef.current[playerKey];
      const binOrder = playerStateRef.current[playerKey].binOrder;
      const targetBinIdx = binOrder[clampedSlot] ?? clampedSlot;

      if (source === "manual") {
        // Sinkronkan posisi visual tangan ke tong yang dipilih manual tanpa mengganggu baseline gravitasi
        const targetHandX = BIN_HAND_X[clampedSlot] ?? 0;
        handPoseRef.current[playerKey].yaw = targetHandX / HAND_YAW_TO_X;
        gestureGuardRef.current.manualOverrideUntil[playerKey] = Date.now() + 650;
      }

      if (rt) {
        rt.bins.forEach((bin, idx) => {
          if (idx === targetBinIdx && !bin.isOpen) {
            playBinAnim(bin, "open_lid");
          } else if (idx !== targetBinIdx && bin.isOpen) {
            playBinAnim(bin, "close_lid");
          }
        });
      }

      playSfx("ui_select", mutedRef.current, 0.45);

      const setter = playerKey === "p1" ? setP1State : setP2State;
      setter((prev) => ({ ...prev, selectedBin: clampedSlot }));
    },
    [playBinAnim]
  );

  const selectBinForPlayerRef = useRef(selectBinForPlayer);
  useEffect(() => {
    selectBinForPlayerRef.current = selectBinForPlayer;
  }, [selectBinForPlayer]);

  const throwTrashForPlayer = useCallback(
    (playerKey: "p1" | "p2", explicitSlotIdx?: number) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const rt = runtimeRef.current[playerKey];
      const curState = playerStateRef.current[playerKey];
      const item = curState.currentItem;
      if (!rt || !item || curState.timeLeft <= 0 || curState.trashQueue.length === 0) return;

      const targetSlot =
        explicitSlotIdx !== undefined ? explicitSlotIdx : curState.selectedBin;
      const targetBinIdx = curState.binOrder[targetSlot] ?? targetSlot;
      const targetBin = rt.bins[targetBinIdx];
      if (!targetBin) return;

      rt.bins.forEach((bin, idx) => {
        if (idx === targetBinIdx && !bin.isOpen) {
          playBinAnim(bin, "open_lid");
        } else if (idx !== targetBinIdx && bin.isOpen) {
          playBinAnim(bin, "close_lid");
        }
      });

      const isCorrect = item.category === targetBin.config.category;
      const remainingQueue = curState.trashQueue.slice(1);
      const finishedQuota = remainingQueue.length === 0;
      const nextItem = remainingQueue[0] ?? null;
      const nextQueue = remainingQueue;

      rt.hand.play("right_release", 0.08);
      rt.hand.throwAnim = 1.0;
      playSfx("trash_throw", mutedRef.current, 0.72);

      const startWorld = new THREE.Vector3();
      rt.heldSlot.getWorldPosition(startWorld);

      const endWorld = new THREE.Vector3();
      targetBin.group.getWorldPosition(endWorld);
      endWorld.y += 0.55;

      const template = trashTemplateCache.current.get(item.file);
      const projectile = template
        ? SkeletonUtils.clone(template)
        : createTrashPlaceholder();
      projectile.position.copy(startWorld);
      rt.scene.add(projectile);

      rt.flying.push({
        mesh: projectile,
        startPos: startWorld,
        endPos: endWorld,
        progress: 0,
        duration: 0.34,
        onArrive: () => {
          rt.scene.remove(projectile);
          playBinAnim(targetBin, "shake_insert");
          targetBin.scalePulse = isCorrect ? 1.16 : 0.9;
          setTimeout(() => {
            if (targetBin.isOpen) {
              playBinAnim(targetBin, "open_lid");
            }
          }, 520);
        },
      });

      const setter = playerKey === "p1" ? setP1State : setP2State;
      setter((prev) => {
        const nextCombo = isCorrect ? prev.combo + 1 : 0;
        const gained = isCorrect ? 10 + Math.min(nextCombo - 1, 5) * 2 : 0;
        const finishBonus = finishedQuota ? 25 : 0;
        return {
          ...prev,
          selectedBin: targetSlot,
          score: isCorrect
            ? prev.score + gained + finishBonus
            : Math.max(0, prev.score - 3) + finishBonus,
          correct: isCorrect ? prev.correct + 1 : prev.correct,
          wrong: isCorrect ? prev.wrong : prev.wrong + 1,
          combo: nextCombo,
          trashQueue: nextQueue,
          currentItem: nextItem,
          feedback: {
            text: finishedQuota
              ? `Selesai! Bonus +25 poin!`
              : isCorrect
              ? `+${gained} Tepat! (${targetBin.config.label})`
              : `Salah! Seharusnya ${item.category}`,
            ok: finishedQuota || isCorrect,
            key: nextUniqueKey("fb"),
          },
        };
      });

      if (finishedQuota) {
        const otherKey: "p1" | "p2" = playerKey === "p1" ? "p2" : "p1";
        const otherState = playerStateRef.current[otherKey];
        if (otherState.trashQueue.length === 0 || otherState.timeLeft <= 0) {
          const selfBonus = 25;
          const selfScore =
            (isCorrect
              ? curState.score + 10 + Math.min(curState.combo, 5) * 2
              : Math.max(0, curState.score - 3)) + selfBonus;
          setPhase("gameover");
          playSfx("victory", mutedRef.current, 0.78);
          if (selfScore > otherState.score) {
            setWins((w) => ({ ...w, [playerKey]: w[playerKey] + 1 }));
          } else if (otherState.score > selfScore) {
            setWins((w) => ({ ...w, [otherKey]: w[otherKey] + 1 }));
          }
        }
      }

      playSfx(isCorrect ? "trash_correct" : "trash_wrong", mutedRef.current, 0.8);

      setTimeout(() => {
        if (phaseRef.current === "playing") {
          attachHeldTrash(playerKey, nextItem);
        }
      }, 160);
    },
    [attachHeldTrash, nextUniqueKey, playBinAnim]
  );

  const toggleSelectedCard = useCallback((playerKey: "p1" | "p2") => {
    if (loadingRef.current || phaseRef.current !== "playing") return;
    playSfx("ui_select", mutedRef.current, 0.55);
    const setter = playerKey === "p1" ? setP1State : setP2State;
    setter((prev) => ({
      ...prev,
      selectedCardIdx: prev.selectedCardIdx === 0 ? 1 : 0,
    }));
  }, []);

  const spawnCard3DEffect = useCallback(
    (targetPlayer: "p1" | "p2", kind: ActionCardId) => {
      const rt = runtimeRef.current[targetPlayer];
      if (!rt) return;

      const colorMap: Record<ActionCardId, number> = {
        "fast-up": 0xff8c00,
        "add-trash": 0xe5534b,
        "slow-motion": 0x3b82f6,
        "swap-bins": 0x5aa44e,
      };
      const color = colorMap[kind];

      const group = new THREE.Group();
      if (kind === "fast-up" || kind === "slow-motion") {
        const ringGeo = new THREE.TorusGeometry(0.95, 0.08, 12, 32);
        const ringMat = new THREE.MeshToonMaterial({
          color,
          transparent: true,
          opacity: 0.92,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI / 2;
        group.add(ring);

        const gemGeo = new THREE.OctahedronGeometry(0.28, 0);
        const gemMat = new THREE.MeshToonMaterial({ color: 0xfff8eb });
        const gem = new THREE.Mesh(gemGeo, gemMat);
        gem.position.y = 0.25;
        group.add(gem);
      } else if (kind === "add-trash") {
        for (let i = 0; i < 2; i++) {
          const cubeGeo = new THREE.DodecahedronGeometry(0.22, 0);
          const cubeMat = new THREE.MeshToonMaterial({ color });
          const cube = new THREE.Mesh(cubeGeo, cubeMat);
          cube.position.set(i === 0 ? -0.35 : 0.35, i * 0.25, 0);
          group.add(cube);
        }
      } else if (kind === "swap-bins") {
        const torusGeo = new THREE.TorusGeometry(1.15, 0.07, 10, 28);
        const torusMat = new THREE.MeshToonMaterial({ color });
        const torus = new THREE.Mesh(torusGeo, torusMat);
        torus.rotation.x = Math.PI / 2.2;
        group.add(torus);
        rt.binSwapAnim = 1.0;
      }

      const startPos = new THREE.Vector3(0, 2.3, 0.5);
      const endPos =
        kind === "add-trash"
          ? new THREE.Vector3(0, 0.9, 1.45)
          : new THREE.Vector3(0, 1.15, -0.3);

      group.position.copy(startPos);
      rt.scene.add(group);

      rt.cardFx.push({
        mesh: group,
        kind,
        progress: 0,
        duration: 0.95,
        startPos,
        endPos,
      });
    },
    []
  );

  const activateUseCard = useCallback(
    (playerKey: "p1" | "p2", explicitIdx?: number) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const opponentKey: "p1" | "p2" = playerKey === "p1" ? "p2" : "p1";
      const selfState = playerStateRef.current[playerKey];
      const cardIndex =
        explicitIdx !== undefined ? explicitIdx : selfState.selectedCardIdx;
      const card = selfState.useCards[cardIndex];
      if (!card || card.used) return;

      const setSelf = playerKey === "p1" ? setP1State : setP2State;
      const setOpp = opponentKey === "p1" ? setP1State : setP2State;

      setSelf((prev) => ({
        ...prev,
        selectedCardIdx: cardIndex === 0 ? 1 : 0,
        useCards: prev.useCards.map((c, idx) =>
          idx === cardIndex ? { ...c, used: true } : c
        ),
      }));

      const selfRt = runtimeRef.current[playerKey];
      if (selfRt) {
        selfRt.hand.play("right_point", 0.08);
        setTimeout(() => {
          if (phaseRef.current === "playing") {
            selfRt.hand.play("right_grab", 0.14);
          }
        }, 420);
      }
      bleRef.current?.sendCommand(
        playerKey === "p1" ? "PIPO-1" : "PIPO-2",
        "HAPTIC:ms:140"
      );

      const cardSfx =
        card.id === "fast-up"
          ? "card_fast_up"
          : card.id === "slow-motion"
          ? "card_slow_mo"
          : card.id === "add-trash"
          ? "card_add_trash"
          : "card_swap_bins";
      playSfx(cardSfx, mutedRef.current, 0.85);

      const isAttack = card.id !== "slow-motion";
      const targetKey: "p1" | "p2" = isAttack ? opponentKey : playerKey;
      const showcaseId = uidCounterRef.current + 1;
      uidCounterRef.current = showcaseId;
      setCardShowcase({
        card,
        actorName: playerKey === "p1" ? p1Name : p2Name,
        actorKey: playerKey,
        targetKey,
        isAttack,
        id: showcaseId,
      });
      window.setTimeout(() => {
        setCardShowcase((cur) => (cur?.id === showcaseId ? null : cur));
      }, 1250);

      if (isAttack) {
        bleRef.current?.sendCommand(
          opponentKey === "p1" ? "PIPO-1" : "PIPO-2",
          "HAPTIC:ms:220"
        );
        setOpponentHitFx({
          targetKey: opponentKey,
          color: card.accent,
          label: card.title,
          id: showcaseId,
        });
        window.setTimeout(() => {
          setOpponentHitFx((cur) => (cur?.id === showcaseId ? null : cur));
        }, 1250);
      }

      if (card.id === "fast-up") {
        spawnCard3DEffect(opponentKey, "fast-up");
        setOpp((prev) => ({
          ...prev,
          fastUpRemaining: prev.fastUpRemaining + 5,
          feedback: {
            text: "Waktu dipercepat 2x (5 detik)!",
            ok: false,
            key: nextUniqueKey("fb"),
          },
        }));
      } else if (card.id === "slow-motion") {
        spawnCard3DEffect(playerKey, "slow-motion");
        setSelf((prev) => ({
          ...prev,
          slowMoRemaining: prev.slowMoRemaining + 3,
          feedback: {
            text: "Slow Motion aktif (3 detik)!",
            ok: true,
            key: nextUniqueKey("fb"),
          },
        }));
      } else if (card.id === "add-trash") {
        spawnCard3DEffect(opponentKey, "add-trash");
        const extra1 = pickRandomItem();
        const extra2 = pickRandomItem(extra1?.name);
        const extras = [extra1, extra2].filter(
          (x): x is TrashManifestItem => Boolean(x)
        );
        setOpp((prev) => ({
          ...prev,
          trashQueue: [...prev.trashQueue, ...extras],
          currentItem: prev.currentItem ?? extras[0] ?? null,
          extraTrashAlert: prev.extraTrashAlert + extras.length,
          feedback: {
            text: "+2 Sampah ekstra masuk antrean!",
            ok: false,
            key: nextUniqueKey("fb"),
          },
        }));
        if (!playerStateRef.current[opponentKey].currentItem && extras[0]) {
          attachHeldTrash(opponentKey, extras[0]);
        }
      } else if (card.id === "swap-bins") {
        spawnCard3DEffect(opponentKey, "swap-bins");
        setOpp((prev) => {
          const swapped = [...prev.binOrder];
          for (let i = swapped.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
          }
          if (swapped.every((v, idx) => v === prev.binOrder[idx])) {
            [swapped[0], swapped[3]] = [swapped[3], swapped[0]];
            [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
          }
          return {
            ...prev,
            binOrder: swapped,
            feedback: {
              text: "Posisi tong sampah ditukar!",
              ok: false,
              key: nextUniqueKey("fb"),
            },
          };
        });
      }
    },
    [attachHeldTrash, nextUniqueKey, p1Name, p2Name, pickRandomItem, spawnCard3DEffect]
  );

  const startShuffleSequence = useCallback(() => {
    shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
    shuffleTimerRef.current = [];
    setPhase("shuffling");
    playSfx("card_shuffle", mutedRef.current, 0.75);

    const t1 = window.setTimeout(() => {
      playSfx("card_shuffle", mutedRef.current, 0.65);
      setPhase("dealing");
    }, 1150);

    const t2 = window.setTimeout(() => {
      playSfx("ui_select", mutedRef.current, 0.55);
      resetHandPose();
      setCenterCountdown(3);
      setPhase("centering");
    }, 2250);

    shuffleTimerRef.current = [t1, t2];
  }, [resetHandPose]);

  const setupNewRound = useCallback(
    (nextRoundNum: number, showGuideFirst = false) => {
      shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
      shuffleTimerRef.current = [];

      const buildQuotaQueue = () => {
        const list = dealThreeCategoryTrash();
        while (list.length < INITIAL_TRASH_QUOTA) {
          const next = pickRandomItem(list[list.length - 1]?.name);
          if (!next) break;
          list.push(next);
        }
        return list;
      };
      const q1 = buildQuotaQueue();
      const q2 = buildQuotaQueue();
      const c1 = dealTwoUseCards("p1");
      const c2 = dealTwoUseCards("p2");

      setRoundNumber(nextRoundNum);
      setPhase(showGuideFirst ? "guide" : "shuffling");

      setP1State({
        score: 0,
        correct: 0,
        wrong: 0,
        combo: 0,
        selectedBin: 1,
        binOrder: [0, 1, 2, 3],
        trashQueue: q1,
        currentItem: q1[0] ?? null,
        useCards: c1,
        selectedCardIdx: 0,
        timeLeft: ROUND_DURATION_SEC,
        fastUpRemaining: 0,
        slowMoRemaining: 0,
        extraTrashAlert: 0,
        feedback: null,
      });

      setP2State({
        score: 0,
        correct: 0,
        wrong: 0,
        combo: 0,
        selectedBin: 1,
        binOrder: [0, 1, 2, 3],
        trashQueue: q2,
        currentItem: q2[0] ?? null,
        useCards: c2,
        selectedCardIdx: 0,
        timeLeft: ROUND_DURATION_SEC,
        fastUpRemaining: 0,
        slowMoRemaining: 0,
        extraTrashAlert: 0,
        feedback: null,
      });

      (["p1", "p2"] as const).forEach((pk) => {
        const rt = runtimeRef.current[pk];
        if (rt) {
          rt.bins.forEach((bin, idx) => {
            playBinAnim(bin, idx === 1 ? "open_lid" : "close_lid");
          });
        }
        attachHeldTrash(pk, pk === "p1" ? q1[0] ?? null : q2[0] ?? null);
      });

      if (!showGuideFirst) {
        startShuffleSequence();
      }
    },
    [
      attachHeldTrash,
      dealThreeCategoryTrash,
      dealTwoUseCards,
      pickRandomItem,
      playBinAnim,
      startShuffleSequence,
    ]
  );

  useEffect(() => {
    startShuffleRef.current = startShuffleSequence;
    setupNewRoundRef.current = setupNewRound;
  }, [startShuffleSequence, setupNewRound]);

  useEffect(() => {
    return () => {
      shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Connect to PiPo IoT calibration & Web Bluetooth sensor stream (1x tap = use card, 2x tap = select card, swing/tilt = bin & throw)
  useEffect(() => {
    const threshold = calibrationData?.threshold ?? 1.8;
    const singleTapTimer: Record<"p1" | "p2", number | null> = {
      p1: null,
      p2: null,
    };

    const handleSensorSample = (playerKey: "p1" | "p2", sample: SensorSample) => {
      const now = Date.now();
      const perfNow = performance.now();
      const guard = gestureGuardRef.current;

      // Hitung dt asli per paket BLE dengan rentang lebar (4-80ms) agar burst/jeda paket tidak memotong sudut sapuan
      const prevTs = guard.lastPacketAt[playerKey];
      const dt =
        prevTs > 0
          ? THREE.MathUtils.clamp((perfNow - prevTs) / 1000, 0.004, 0.08)
          : 0.015;
      guard.lastPacketAt[playerKey] = perfNow;

      // Pelajari drift gyro kecil otomatis saat tangan benar-benar diam (mencegah bias satu arah)
      const totalAccel = Math.sqrt(
        sample.ax * sample.ax + sample.ay * sample.ay + sample.az * sample.az
      );
      const dynamicAccel = Math.abs(totalAccel - 1.0);
      const bias = gyroBiasRef.current[playerKey];
      if (
        dynamicAccel < 0.12 &&
        Math.abs(sample.gx) < 10 &&
        Math.abs(sample.gy) < 10 &&
        Math.abs(sample.gz) < 10
      ) {
        bias.gx += (sample.gx - bias.gx) * 0.04;
        bias.gy += (sample.gy - bias.gy) * 0.04;
        bias.gz += (sample.gz - bias.gz) * 0.04;
      }

      if (loadingRef.current) {
        guard.prevTouch[playerKey] = sample.touch;
        return;
      }

      const curPhase = phaseRef.current;

      // Full motion control di layar Guide & Game Over (selain fase bermain)
      if (curPhase === "guide" || curPhase === "gameover") {
        const touchEdge = sample.touch && !guard.prevTouch[playerKey];
        guard.prevTouch[playerKey] = sample.touch;
        if (now - phaseChangedAtRef.current < 550) return;

        if (touchEdge) {
          if (
            now - guard.lastTapAt[playerKey] < 380 &&
            singleTapTimer[playerKey] !== null
          ) {
            window.clearTimeout(singleTapTimer[playerKey]!);
            singleTapTimer[playerKey] = null;
            guard.lastTapAt[playerKey] = 0;
            const slot: "PIPO-1" | "PIPO-2" =
              playerKey === "p1" ? "PIPO-1" : "PIPO-2";
            void bleRef.current?.sendCommand(slot, "HAPTIC:ms:140");
            playSfx("ui_confirm", mutedRef.current, 0.7);
            if (curPhase === "guide") {
              startShuffleRef.current();
            } else {
              onBackRef.current();
            }
          } else {
            guard.lastTapAt[playerKey] = now;
            singleTapTimer[playerKey] = window.setTimeout(() => {
              singleTapTimer[playerKey] = null;
              if (phaseRef.current === "gameover") {
                const slot: "PIPO-1" | "PIPO-2" =
                  playerKey === "p1" ? "PIPO-1" : "PIPO-2";
                void bleRef.current?.sendCommand(slot, "HAPTIC:ms:120");
                playSfx("ui_confirm", mutedRef.current, 0.7);
                setupNewRoundRef.current(roundNumberRef.current + 1, false);
              }
            }, 400);
          }
        }
        return;
      }

      if (curPhase !== "playing") {
        // Selama hitung mundur 3 detik "centering", rata-ratakan sudut istirahat alami pemain (menghilangkan offset ~-0.32g)
        if (curPhase === "centering" && dynamicAccel < 0.3) {
          const cfg = motionConfigRef.current[playerKey];
          const horizA = cfg.axis === "x" ? sample.ax : sample.ay;
          const otherA = cfg.axis === "x" ? sample.ay : sample.ax;
          const r = Math.atan2(
            horizA,
            Math.sqrt(otherA * otherA + sample.az * sample.az) + 0.001
          );
          const p = Math.atan2(
            sample.ay,
            Math.sqrt(sample.ax * sample.ax + sample.az * sample.az) + 0.001
          );
          const bt = baseTiltRef.current[playerKey];
          bt.sumR += r;
          bt.sumP += p;
          bt.samples += 1;
          bt.roll = bt.sumR / bt.samples;
          bt.pitch = bt.sumP / bt.samples;
          neutralPoseRef.current[playerKey] = { pitch: bt.pitch, roll: bt.roll };
          handPoseRef.current[playerKey] = {
            pitch: bt.pitch,
            roll: bt.roll,
            yaw: 0,
            tiltDeg: 0,
          };
        }
        guard.prevTouch[playerKey] = sample.touch;
        return;
      }

      // 1) TTP223 Touch sensor: 1x tap = pakai kartu terpilih, 2x tap (<340ms) = pilih/ganti kartu
      if (sample.touch && !guard.prevTouch[playerKey]) {
        if (
          now - guard.lastTapAt[playerKey] < 340 &&
          singleTapTimer[playerKey] !== null
        ) {
          window.clearTimeout(singleTapTimer[playerKey]!);
          singleTapTimer[playerKey] = null;
          guard.lastTapAt[playerKey] = 0;
          toggleSelectedCard(playerKey);
        } else {
          guard.lastTapAt[playerKey] = now;
          singleTapTimer[playerKey] = window.setTimeout(() => {
            singleTapTimer[playerKey] = null;
            activateUseCard(playerKey);
          }, 350);
        }
      }
      guard.prevTouch[playerKey] = sample.touch;

      // 2) Lempar sampah hanya dengan ayunan lempar nyata ke depan (menolak miring/geser kiri-kanan)
      const corrGx = sample.gx - bias.gx;
      const corrGy = sample.gy - bias.gy;

      if (dynamicAccel < 0.32 && Math.abs(corrGx) < 65) {
        guard.throwArmed[playerKey] = true;
      }

      const isLateralTiltOnly = Math.abs(sample.ax) > Math.abs(sample.ay) + 0.9;
      const throwThreshold = Math.max(1.45, Math.min(threshold, 2.3));
      const isThrowSwing =
        !isLateralTiltOnly &&
        (dynamicAccel > throwThreshold ||
          (Math.abs(corrGx) > 210 && dynamicAccel > 0.85));

      if (
        guard.throwArmed[playerKey] &&
        isThrowSwing &&
        now - guard.lastThrowAt[playerKey] > 900
      ) {
        guard.lastThrowAt[playerKey] = now;
        guard.throwArmed[playerKey] = false;
        guard.throwLockUntil[playerKey] = now + 260;
        throwTrashForPlayer(playerKey);
      }

      // 3) 3D Auto-Mapped Gravity Projection (bila sudah Atur Arah) atau fallback tilt absolut
      const cfg = motionConfigRef.current[playerKey];
      const pose = handPoseRef.current[playerKey];
      const customMap = customMapRef.current[playerKey];

      if (customMap && totalAccel > 0.25) {
        const nx = sample.ax / totalAccel;
        const ny = sample.ay / totalAccel;
        const nz = sample.az / totalAccel;
        const vecAlpha = dynamicAccel < 0.55 ? 0.35 : 0.08;
        const prevV = smoothVecRef.current[playerKey];
        const sv: [number, number, number] = prevV
          ? [
              prevV[0] + (nx - prevV[0]) * vecAlpha,
              prevV[1] + (ny - prevV[1]) * vecAlpha,
              prevV[2] + (nz - prevV[2]) * vecAlpha,
            ]
          : [nx, ny, nz];
        smoothVecRef.current[playerKey] = sv;

        const proj =
          (sv[0] - customMap.origin[0]) * customMap.dir[0] +
          (sv[1] - customMap.origin[1]) * customMap.dir[1] +
          (sv[2] - customMap.origin[2]) * customMap.dir[2];
        const rawNorm =
          (cfg.invert ? -proj : proj) / (customMap.halfSpan * 0.72);
        const clampedNorm = Math.abs(rawNorm) < 0.06 ? 0 : THREE.MathUtils.clamp(rawNorm, -1, 1);
        pose.tiltDeg = clampedNorm * 100;

        if (now >= guard.manualOverrideUntil[playerKey]) {
          const targetX = clampedNorm * HAND_MAX_X;
          pose.yaw = THREE.MathUtils.lerp(
            pose.yaw,
            targetX,
            dynamicAccel < 0.55 ? 0.45 : 0.1
          );
          if (now >= guard.throwLockUntil[playerKey]) {
            const curBin = playerStateRef.current[playerKey].selectedBin;
            const targetBin = resolveBinWithHysteresis(pose.yaw, curBin);
            if (targetBin !== curBin) {
              selectBinForPlayerRef.current(playerKey, targetBin, "ble");
            }
          }
        }
      } else {
        const dz = (v: number) => (Math.abs(v) < 2.2 ? 0 : v);
        const gxRad = THREE.MathUtils.degToRad(dz(corrGx));
        const gyRad = THREE.MathUtils.degToRad(dz(corrGy));

        const horizA = cfg.axis === "x" ? sample.ax : sample.ay;
        const otherA = cfg.axis === "x" ? sample.ay : sample.ax;
        const rawTilt = Math.atan2(
          horizA,
          Math.sqrt(otherA * otherA + sample.az * sample.az) + 0.001
        );
        const rawPitch = Math.atan2(
          sample.ay,
          Math.sqrt(sample.ax * sample.ax + sample.az * sample.az) + 0.001
        );

        const gravTrust = dynamicAccel < 0.55 ? 0.22 : 0.06;
        const gyroTrust = 1.0 - gravTrust;
        const bt = baseTiltRef.current[playerKey];

        pose.roll = THREE.MathUtils.clamp(
          gyroTrust * (pose.roll + (cfg.axis === "x" ? gyRad : gxRad) * dt * 0.35) +
            gravTrust * rawTilt,
          -1.15,
          1.15
        );
        pose.pitch = THREE.MathUtils.clamp(
          gyroTrust * (pose.pitch + gxRad * dt * 0.35) + gravTrust * rawPitch,
          -1.0,
          1.0
        );

        const relRoll = pose.roll - bt.roll;
        const signedTilt = cfg.invert ? relRoll : -relRoll;
        pose.tiltDeg = THREE.MathUtils.radToDeg(signedTilt);

        if (now >= guard.manualOverrideUntil[playerKey]) {
          const norm = Math.abs(signedTilt) < 0.044 ? 0 : signedTilt / TILT_FULL_SCALE_RAD;
          const targetX = THREE.MathUtils.clamp(
            norm * HAND_MAX_X,
            -HAND_MAX_X,
            HAND_MAX_X
          );
          const filterAlpha = dynamicAccel < 0.55 ? 0.42 : 0.1;
          pose.yaw = THREE.MathUtils.lerp(pose.yaw, targetX, filterAlpha);

          if (now >= guard.throwLockUntil[playerKey]) {
            const curBin = playerStateRef.current[playerKey].selectedBin;
            const targetBin = resolveBinWithHysteresis(pose.yaw, curBin);
            if (targetBin !== curBin) {
              selectBinForPlayerRef.current(playerKey, targetBin, "ble");
            }
          }
        }
      }
    };

    const manager = getSharedPipoBle();
    bleRef.current = manager;

    const unsubData = manager.subscribeData((slot, sample) => {
      const pk: "p1" | "p2" = slot === "PIPO-1" ? "p1" : "p2";
      liveSensorRef.current[pk] = sample;
      setBleConnected((prev) => (prev[pk] ? prev : { ...prev, [pk]: true }));
      handleSensorSample(pk, sample);
    });

    const unsubEvent = manager.subscribeEvent((slot, evt) => {
      if (evt === "CAL_DONE") {
        const pk: "p1" | "p2" = slot === "PIPO-1" ? "p1" : "p2";
        resetHandPose(pk);
      }
    });

    const unsubConn = manager.subscribeConnection((conn) => {
      if (!conn.leftConnected) {
        liveSensorRef.current.p1 = null;
        gestureGuardRef.current.lastPacketAt.p1 = 0;
      }
      if (!conn.rightConnected) {
        liveSensorRef.current.p2 = null;
        gestureGuardRef.current.lastPacketAt.p2 = 0;
      }
      setBleConnected({
        p1: conn.leftConnected,
        p2: conn.rightConnected,
      });
    });

    return () => {
      if (singleTapTimer.p1 !== null) window.clearTimeout(singleTapTimer.p1);
      if (singleTapTimer.p2 !== null) window.clearTimeout(singleTapTimer.p2);
      unsubData();
      unsubEvent();
      unsubConn();
    };
  }, [
    activateUseCard,
    calibrationData,
    resetHandPose,
    throwTrashForPlayer,
    toggleSelectedCard,
  ]);

  // 3-second pre-game hand-centering countdown before round starts
  useEffect(() => {
    if (phase !== "centering") return;
    const id = window.setTimeout(() => {
      if (centerCountdown <= 1) {
        (["p1", "p2"] as const).forEach((pk) => {
          if (baseTiltRef.current[pk].samples < 5) {
            resetHandPose(pk);
          } else {
            handPoseRef.current[pk].yaw = 0;
            gestureGuardRef.current.throwLockUntil[pk] = 0;
            gestureGuardRef.current.manualOverrideUntil[pk] = 0;
          }
        });
        playSfx("countdown_go", mutedRef.current, 0.85);
        void bleRef.current?.sendCommandAll("HAPTIC:ms:140");
        setPhase("playing");
        return;
      }
      playSfx("countdown_tick", mutedRef.current, 0.72);
      setCenterCountdown((c) => c - 1);
    }, 1000);
    return () => window.clearTimeout(id);
  }, [phase, centerCountdown, resetHandPose]);

  // Per-player independent countdown timer (supports Fast Up 2x & Slow Motion 0.5x)
  useEffect(() => {
    if (loading || phase !== "playing") return;
    const TICK_MS = 250;
    const id = window.setInterval(() => {
      const tickPlayer = (prev: PlayerHudState): PlayerHudState => {
        if (prev.timeLeft <= 0 || prev.trashQueue.length === 0) return prev;
        let speed = 1.0;
        if (prev.fastUpRemaining > 0) speed *= 2.0;
        if (prev.slowMoRemaining > 0) speed *= 0.5;
        const nextTime = Math.max(0, prev.timeLeft - (TICK_MS / 1000) * speed);
        return {
          ...prev,
          timeLeft: nextTime,
          fastUpRemaining: Math.max(0, prev.fastUpRemaining - TICK_MS / 1000),
          slowMoRemaining: Math.max(0, prev.slowMoRemaining - TICK_MS / 1000),
        };
      };

      const nextP1 = tickPlayer(playerStateRef.current.p1);
      const nextP2 = tickPlayer(playerStateRef.current.p2);
      setP1State(nextP1);
      setP2State(nextP2);

      const p1Done = nextP1.timeLeft <= 0 || nextP1.trashQueue.length === 0;
      const p2Done = nextP2.timeLeft <= 0 || nextP2.trashQueue.length === 0;
      if (p1Done && p2Done) {
        setPhase("gameover");
        playSfx("victory", mutedRef.current, 0.78);
        if (nextP1.score > nextP2.score) {
          setWins((w) => ({ ...w, p1: w.p1 + 1 }));
        } else if (nextP2.score > nextP1.score) {
          setWins((w) => ({ ...w, p2: w.p2 + 1 }));
        }
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [loading, phase]);

  // Keyboard controls (simulasi)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onBack();
        return;
      }
      if (loadingRef.current || phaseRef.current !== "playing") return;

      const k = e.key.toLowerCase();
      if (k === "c") {
        resetHandPose();
      } else if (k === "a") {
        selectBinForPlayer("p1", playerStateRef.current.p1.selectedBin - 1);
      } else if (k === "d") {
        selectBinForPlayer("p1", playerStateRef.current.p1.selectedBin + 1);
      } else if (k === "w" || e.code === "Space") {
        e.preventDefault();
        throwTrashForPlayer("p1");
      } else if (k === "q") {
        activateUseCard("p1", 0);
      } else if (k === "e") {
        activateUseCard("p1", 1);
      } else if (k === "1" || k === "2" || k === "3" || k === "4") {
        selectBinForPlayer("p1", Number(k) - 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        selectBinForPlayer("p2", playerStateRef.current.p2.selectedBin - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        selectBinForPlayer("p2", playerStateRef.current.p2.selectedBin + 1);
      } else if (e.key === "ArrowUp" || e.key === "Enter") {
        e.preventDefault();
        throwTrashForPlayer("p2");
      } else if (k === "o" || k === "[" || k === ",") {
        activateUseCard("p2", 0);
      } else if (k === "p" || k === "]" || k === ".") {
        activateUseCard("p2", 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activateUseCard, onBack, resetHandPose, selectBinForPlayer, throwTrashForPlayer]);

  // Dual-viewport Three.js renderer: kiri = classroom + bins + hand P1, kanan = classroom + bins + hand P2
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setScissorTest(true);
    container.appendChild(renderer.domElement);

    const loader = new GLTFLoader();
    const initialHalfAspect =
      container.clientWidth / 2 / Math.max(1, container.clientHeight);

    async function loadAssets() {
      const manifestRes = await fetch("/assets/trash/trash_manifest.json");
      if (!manifestRes.ok) throw new Error("Gagal membaca trash_manifest.json");
      const manifest = (await manifestRes.json()) as TrashManifest;
      manifestRef.current = manifest.items;

      const [classroomGltf, binGltfs, handLeftGltf, handRightGltf, ...trashGltfs] =
        await Promise.all([
          loader.loadAsync("/assets/class/classroom.glb"),
          Promise.all(BIN_CONFIGS.map((cfg) => loader.loadAsync(cfg.glbUrl))),
          loader.loadAsync("/pipocharandhand/hand_left.glb"),
          loader.loadAsync("/pipocharandhand/hand_right.glb"),
          ...manifest.items.map((item) =>
            loader.loadAsync(`/assets/trash/${item.file}`).then((gltf) => ({
              file: item.file,
              gltf,
            }))
          ),
        ]);

      if (disposed) return;

      // Apply MeshBasicMaterial + espresso outline to classroom template per CLASSROOM_THREEJS_GUIDE.md
      const classroomTemplate = classroomGltf.scene;
      const outlineMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        uniforms: {
          uThickness: { value: 0.009 },
          uColor: { value: new THREE.Color(0x5b2b2c) },
        },
        vertexShader: /* glsl */ `
          uniform float uThickness;
          void main() {
            vec3 pos = position + normal * uThickness;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          void main() {
            gl_FragColor = vec4(uColor, 1.0);
            #include <colorspace_fragment>
          }
        `,
      });

      const classroomOutlines: Array<[THREE.Object3D, THREE.Mesh]> = [];
      classroomTemplate.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mat = obj.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
        const map = mat?.map ?? null;
        if (map) {
          map.flipY = false;
          map.colorSpace = THREE.SRGBColorSpace;
        }
        obj.material = new THREE.MeshBasicMaterial({
          map,
          color: map ? 0xffffff : mat?.color ?? 0xffffff,
        });
        const skipOutline = NO_OUTLINE_CLASSROOM_PREFIXES.some((p) =>
          obj.name.startsWith(p)
        );
        if (!skipOutline && obj.parent) {
          const outMesh = new THREE.Mesh(obj.geometry, outlineMat);
          outMesh.position.copy(obj.position);
          outMesh.rotation.copy(obj.rotation);
          outMesh.scale.copy(obj.scale);
          classroomOutlines.push([obj.parent, outMesh]);
        }
      });
      for (const [parent, outMesh] of classroomOutlines) {
        parent.add(outMesh);
      }

      // Prepare trash templates with chibi toon style
      for (const entry of trashGltfs) {
        const root = entry.gltf.scene;
        applyChibiStyle(root, { outlineThickness: 0.0045 });
        normalizeAndScale(root, 0.32);
        trashTemplateCache.current.set(entry.file, root);
      }

      const halfAspect = initialHalfAspect;

      function buildPlayerScene(side: "p1" | "p2"): Player3DRuntime {
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x2e2424);

        const camera = new THREE.PerspectiveCamera(48, halfAspect, 0.1, 100);
        camera.position.set(0.0, 1.48, 3.5);
        camera.lookAt(0.0, 1.38, -2.2);

        const amb = new THREE.AmbientLight(0xffffff, 1.15);
        const dir = new THREE.DirectionalLight(0xfff4e0, 0.9);
        dir.position.set(2, 5, 4);
        scene.add(amb, dir);

        const room = classroomTemplate.clone(true);
        scene.add(room);

        // Floor is at Y=0, back wall at Z=-2.4. Place bins inside classroom matching mockup stagger
        const baseBinY = side === "p1" ? 0.56 : 0.42;
        const binZ = -1.25;

        const bins: BinRuntime[] = BIN_CONFIGS.map((cfg, idx) => {
          const sourceGltf = binGltfs[idx];
          const clonedScene = SkeletonUtils.clone(sourceGltf.scene);
          applyChibiStyle(clonedScene, { outlineThickness: 0.0042 });
          normalizeAndScale(clonedScene, 0.78);

          const group = new THREE.Group();
          group.position.set(cfg.xOffset, baseBinY + cfg.yOffset, binZ);
          group.add(clonedScene);
          scene.add(group);

          const mixer = new THREE.AnimationMixer(clonedScene);
          const actions: Record<string, THREE.AnimationAction> = {};
          for (const clip of sourceGltf.animations) {
            const action = mixer.clipAction(clip);
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
            actions[clip.name] = action;
          }

          const openClip = actions[`${cfg.binKey}_open_lid`];
          if (openClip) {
            openClip.reset().play();
          }

          return {
            config: cfg,
            group,
            mixer,
            actions,
            isOpen: true,
            scalePulse: 1,
          };
        });

        // Build 3D Chibi Hand: P1 (PIPO-1) uses left hand, P2 (PIPO-2) uses right hand
        const activeHandGltf = side === "p1" ? handLeftGltf : handRightGltf;
        const handRoot = SkeletonUtils.clone(activeHandGltf.scene);
        applyChibiStyle(handRoot, { outlineThickness: 0.008 });
        normalizeAndScale(handRoot, 0.95);

        const rollGroup = new THREE.Group();
        rollGroup.rotation.y = Math.PI / 2;
        rollGroup.add(handRoot);

        const orientGroup = new THREE.Group();
        orientGroup.rotation.order = "XYZ";
        orientGroup.rotation.set(-Math.PI / 2.25, 0, Math.PI);
        orientGroup.add(rollGroup);

        const pivot = new THREE.Group();
        pivot.position.set(side === "p1" ? -0.06 : 0.06, 0.68, 1.55);
        pivot.add(orientGroup);
        scene.add(pivot);

        const heldSlot = new THREE.Group();
        heldSlot.position.set(0, 0.34, -0.18);
        pivot.add(heldSlot);

        const handMixer = new THREE.AnimationMixer(handRoot);
        const handActions: Record<string, THREE.AnimationAction> = {};
        for (const clip of activeHandGltf.animations) {
          const action = handMixer.clipAction(clip);
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          handActions[clip.name] = action;
        }

        const playHand = (name: string, fade = 0.14) => {
          const resolvedName =
            side === "p1" ? name.replace(/^right_/, "left_") : name;
          const next = handActions[resolvedName] ?? handActions[name];
          if (!next) return;
          Object.values(handActions).forEach((a) => {
            if (a !== next && a.isRunning()) a.fadeOut(fade);
          });
          next.reset().fadeIn(fade).play();
        };

        playHand(side === "p1" ? "left_grab" : "right_grab", 0.01);

        return {
          scene,
          camera,
          bins,
          hand: {
            pivot,
            mixer: handMixer,
            actions: handActions,
            play: playHand,
            throwAnim: 0,
          },
          heldSlot,
          heldTrashObj: null,
          flying: [],
          cardFx: [],
          binSwapAnim: 0,
          baseBinY,
        };
      }

      runtimeRef.current.p1 = buildPlayerScene("p1");
      runtimeRef.current.p2 = buildPlayerScene("p2");

      setupNewRound(1, true);
      setLoading(false);
    }

    loadAssets().catch((err) => {
      if (disposed) return;
      console.error("Gagal memuat asset PileTrash:", err);
      setLoadError("Asset 3D PileTrash / Classroom gagal dimuat.");
      setLoading(false);
    });

    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      renderer.setSize(w, h);
      const halfAspect = w / 2 / h;
      if (runtimeRef.current.p1) {
        runtimeRef.current.p1.camera.aspect = halfAspect;
        runtimeRef.current.p1.camera.updateProjectionMatrix();
      }
      if (runtimeRef.current.p2) {
        runtimeRef.current.p2.camera.aspect = halfAspect;
        runtimeRef.current.p2.camera.updateProjectionMatrix();
      }
    });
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

      const updatePlayerRuntime = (
        playerKey: "p1" | "p2",
        rt: Player3DRuntime | null,
        hudState: PlayerHudState,
        phaseOffset: number
      ) => {
        if (!rt) return;

        const selectedBinIdx =
          hudState.binOrder[hudState.selectedBin] ?? hudState.selectedBin;

        hudState.binOrder.forEach((binIdx, slotIdx) => {
          const bin = rt.bins[binIdx];
          const slotCfg = BIN_CONFIGS[slotIdx];
          if (!bin || !slotCfg) return;
          bin.mixer.update(dt);

          const isSelected = slotIdx === hudState.selectedBin;
          const targetScale = isSelected ? 1.13 : 0.96;
          bin.scalePulse = THREE.MathUtils.lerp(bin.scalePulse, targetScale, 0.14);
          bin.group.scale.setScalar(bin.scalePulse);

          bin.group.position.x = THREE.MathUtils.lerp(
            bin.group.position.x,
            slotCfg.xOffset,
            0.16
          );
          const targetY =
            rt.baseBinY +
            slotCfg.yOffset +
            (isSelected ? 0.09 + Math.sin(elapsed * 4.5 + slotIdx) * 0.025 : 0);
          bin.group.position.y = THREE.MathUtils.lerp(
            bin.group.position.y,
            targetY,
            0.14
          );
        });

        rt.hand.mixer.update(dt);
        const liveSample = liveSensorRef.current[playerKey];
        const smoothAlpha = 1 - Math.exp(-dt * 32);
        if (liveSample) {
          // Pose sudah diintegrasikan akurat per paket BLE di subscribeData;
          // loop render cukup melakukan smoothing frame-rate independent ke objek tangan 3D.
          const isPlaying = phaseRef.current === "playing";
          const pose = handPoseRef.current[playerKey];
          const base = neutralPoseRef.current[playerKey];
          const relPitch = isPlaying
            ? THREE.MathUtils.clamp(pose.pitch - base.pitch, -0.7, 0.7)
            : 0;
          const smoothX = isPlaying
            ? THREE.MathUtils.clamp(pose.yaw, -HAND_MAX_X, HAND_MAX_X)
            : 0;
          const smoothY = isPlaying
            ? THREE.MathUtils.clamp(0.68 + relPitch * 0.22, 0.54, 0.92)
            : 0.66 + Math.sin(elapsed * 2.4 + phaseOffset) * 0.025;

          rt.hand.pivot.position.x = THREE.MathUtils.lerp(
            rt.hand.pivot.position.x,
            smoothX,
            smoothAlpha
          );
          rt.hand.pivot.rotation.y = THREE.MathUtils.lerp(
            rt.hand.pivot.rotation.y,
            isPlaying ? -smoothX * 0.5 : 0,
            smoothAlpha
          );
          rt.hand.pivot.rotation.z = THREE.MathUtils.lerp(
            rt.hand.pivot.rotation.z,
            isPlaying ? -smoothX * 0.72 : 0,
            smoothAlpha
          );

          if (rt.hand.throwAnim > 0.01) {
            rt.hand.throwAnim = Math.max(0, rt.hand.throwAnim - dt * 4.2);
            rt.hand.pivot.position.y =
              smoothY + Math.sin(rt.hand.throwAnim * Math.PI) * 0.22;
            rt.hand.pivot.rotation.x = relPitch * 0.6 - rt.hand.throwAnim * 0.32;
          } else {
            rt.hand.pivot.position.y = THREE.MathUtils.lerp(
              rt.hand.pivot.position.y,
              smoothY,
              smoothAlpha
            );
            rt.hand.pivot.rotation.x = THREE.MathUtils.lerp(
              rt.hand.pivot.rotation.x,
              relPitch * 0.6,
              smoothAlpha
            );
          }
        } else {
          // Keyboard fallback: hand smoothly aims at selectedBin
          const selectedBin = rt.bins[selectedBinIdx];
          if (selectedBin) {
            const targetHandX = selectedBin.group.position.x * 0.36;
            rt.hand.pivot.position.x = THREE.MathUtils.lerp(
              rt.hand.pivot.position.x,
              targetHandX,
              0.15
            );
            const aimYaw = -selectedBin.group.position.x * 0.22;
            rt.hand.pivot.rotation.y = THREE.MathUtils.lerp(
              rt.hand.pivot.rotation.y,
              aimYaw,
              0.15
            );
          }
          rt.hand.pivot.rotation.z = THREE.MathUtils.lerp(
            rt.hand.pivot.rotation.z,
            0,
            0.12
          );

          if (rt.hand.throwAnim > 0.01) {
            rt.hand.throwAnim = Math.max(0, rt.hand.throwAnim - dt * 4.2);
            rt.hand.pivot.position.y =
              0.56 + Math.sin(rt.hand.throwAnim * Math.PI) * 0.24;
            rt.hand.pivot.rotation.x = -rt.hand.throwAnim * 0.32;
          } else {
            rt.hand.pivot.position.y =
              0.56 + Math.sin(elapsed * 2.4 + phaseOffset) * 0.025;
            rt.hand.pivot.rotation.x = THREE.MathUtils.lerp(
              rt.hand.pivot.rotation.x,
              0,
              0.12
            );
          }
        }

        if (rt.heldTrashObj) {
          rt.heldTrashObj.rotation.y += dt * 1.4;
        }

        // Update flying trash arcs
        for (let i = rt.flying.length - 1; i >= 0; i--) {
          const f = rt.flying[i];
          f.progress += dt / f.duration;
          const t = Math.min(1, f.progress);
          f.mesh.position.lerpVectors(f.startPos, f.endPos, t);
          f.mesh.position.y += Math.sin(t * Math.PI) * 0.85;
          f.mesh.rotation.x += dt * 8;
          f.mesh.rotation.z += dt * 6;
          f.mesh.scale.setScalar(1 - t * 0.35);
          if (t >= 1) {
            f.onArrive();
            rt.flying.splice(i, 1);
          }
        }

        // Update 3D card effect animations
        for (let i = rt.cardFx.length - 1; i >= 0; i--) {
          const fx = rt.cardFx[i];
          fx.progress += dt / fx.duration;
          const t = Math.min(1, fx.progress);
          fx.mesh.position.lerpVectors(fx.startPos, fx.endPos, t);
          fx.mesh.rotation.y += dt * 5;
          const sc = t < 0.75 ? 1 + Math.sin(t * Math.PI) * 0.25 : (1 - t) * 4;
          fx.mesh.scale.setScalar(Math.max(0.01, sc));
          if (t >= 1) {
            rt.scene.remove(fx.mesh);
            rt.cardFx.splice(i, 1);
          }
        }

        if (rt.binSwapAnim > 0) {
          rt.binSwapAnim = Math.max(0, rt.binSwapAnim - dt * 1.5);
        }
      };

      updatePlayerRuntime("p1", runtimeRef.current.p1, playerStateRef.current.p1, 0);
      updatePlayerRuntime("p2", runtimeRef.current.p2, playerStateRef.current.p2, 1.2);

      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      const halfW = Math.floor(w / 2);

      if (runtimeRef.current.p1) {
        renderer.setScissor(0, 0, halfW, h);
        renderer.setViewport(0, 0, halfW, h);
        renderer.render(runtimeRef.current.p1.scene, runtimeRef.current.p1.camera);
      }
      if (runtimeRef.current.p2) {
        renderer.setScissor(halfW, 0, w - halfW, h);
        renderer.setViewport(halfW, 0, w - halfW, h);
        renderer.render(runtimeRef.current.p2.scene, runtimeRef.current.p2.camera);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      runtimeRef.current = { p1: null, p2: null };
    };
  }, [setupNewRound]);

  const renderPanelHud = (
    playerKey: "p1" | "p2",
    name: string,
    character: SelectedCharacterId,
    state: PlayerHudState,
    controlsHint: string
  ) => {
    const itemName = state.currentItem
      ? TRASH_LABELS_ID[state.currentItem.name] ?? state.currentItem.name
      : "Memuat...";

    return (
      <div
        className={`relative flex-1 h-full flex flex-col justify-between pointer-events-none py-3 ${
          playerKey === "p1" ? "pl-[68px] pr-4 sm:pr-7" : "pr-[68px] pl-4 sm:pl-7"
        }`}
      >
        {/* Top Player Header */}
        <div
          className={`flex items-start ${
            playerKey === "p2" ? "justify-end" : "justify-start"
          }`}
        >
          <div
            className="pointer-events-auto flex items-center gap-2.5 rounded-2xl px-3.5 py-2"
            style={{
              backgroundColor: "#FFF8EB",
              border: "3px solid #5B2B2C",
              boxShadow: "0 4px 0 #5B2B2C",
            }}
          >
            <img
              src={
                character === "dirga"
                  ? "/assets/boychara-1.webp"
                  : "/assets/girlchara-1.webp"
              }
              alt={name}
              className="w-9 h-9 rounded-xl object-cover"
              style={{ backgroundColor: "#FFEED2" }}
            />
            <div className="min-w-0">
              <div
                className="font-display font-extrabold text-sm leading-tight truncate max-w-[130px]"
                style={{ color: "#5B2B2C" }}
              >
                {name}
              </div>
              <div
                className="font-display font-bold text-xs"
                style={{ color: "#FF8C00" }}
              >
                Skor: {state.score}
                {state.combo >= 2 ? ` · x${state.combo}` : ""}
              </div>
            </div>
          </div>
        </div>

        {/* Fixed-position feedback banner: stays in place without shifting timer or layout */}
        {state.feedback && (
          <div
            key={state.feedback.key}
            className="animate-pop-in pointer-events-none absolute left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-2 rounded-2xl"
            style={{
              top: 72,
              backgroundColor: state.feedback.ok ? "#F4FCEF" : "#FFF1EF",
              border: "3px solid #5B2B2C",
              boxShadow: "0 4px 0 #5B2B2C",
              maxWidth: "min(320px, 88%)",
            }}
          >
            <span
              className="flex items-center justify-center shrink-0 w-6 h-6 rounded-lg font-display font-extrabold text-xs text-white"
              style={{
                backgroundColor: state.feedback.ok ? "#5AA44E" : "#E5534B",
                border: "2px solid #5B2B2C",
              }}
            >
              {state.feedback.ok ? "✓" : "!"}
            </span>
            <span
              className="font-display font-extrabold text-xs sm:text-sm leading-tight whitespace-nowrap"
              style={{ color: "#5B2B2C" }}
            >
              {state.feedback.text}
            </span>
          </div>
        )}

        {/* Middle-Right/Left: 2 Enlarged Use Cards sliding in from outer left/right edges */}
        <div
          className={`flex items-center gap-2 my-auto ${
            playerKey === "p1" ? "justify-start" : "justify-end"
          }`}
        >
          <div
            className="pointer-events-auto flex flex-col gap-3 transition-all duration-500 ease-out"
            style={{
              opacity: phase === "guide" || phase === "shuffling" ? 0 : 1,
              transform:
                phase === "guide" || phase === "shuffling"
                  ? `translate(${playerKey === "p1" ? "-180px" : "180px"}, 0px) scale(0.7) rotate(${
                      playerKey === "p1" ? "-10deg" : "10deg"
                    })`
                  : phase === "dealing"
                  ? "translate(0px, 0px) scale(1.06)"
                  : "translate(0px, 0px) scale(1)",
            }}
          >
            {state.useCards.map((card, idx) => {
              const isSelected = state.selectedCardIdx === idx && !card.used;
              return (
                <button
                  key={card.uid}
                  type="button"
                  disabled={card.used || phase !== "playing"}
                  onClick={() => activateUseCard(playerKey, idx)}
                  title={`${card.title}: ${card.desc}`}
                  className="cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-transform hover:scale-105 active:scale-95 flex flex-col items-center bg-transparent border-0 p-0"
                  style={{
                    transform: isSelected ? "scale(1.1)" : "scale(0.96)",
                    filter: isSelected
                      ? "drop-shadow(0 8px 0 rgba(91, 43, 44, 0.35))"
                      : "drop-shadow(0 4px 0 rgba(91, 43, 44, 0.2))",
                  }}
                >
                  <img
                    src={card.image}
                    alt={card.title}
                    className="w-28 h-40 sm:w-32 sm:h-44 object-contain"
                  />
                  <span
                    className="font-display font-extrabold text-[11px] leading-tight mt-0.5 px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: isSelected ? "#FF8C00" : "#FFF8EB",
                      color: isSelected ? "#FFFFFF" : "#5B2B2C",
                      border: "2px solid #5B2B2C",
                    }}
                  >
                    {card.used
                      ? "Terpakai"
                      : isSelected
                      ? "1x Tap: Pakai"
                      : "2x Tap: Pilih"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sisa Jatah Sampah Pill + Interactive Bin Quick-Click Pills */}
        <div className="flex flex-col items-center gap-2 mb-1">
          <div
            className="font-display font-extrabold text-xs sm:text-sm px-3.5 py-1 rounded-full shadow-sm"
            style={{
              backgroundColor:
                state.trashQueue.length === 0 ? "#E9F8E5" : "#FFF8EB",
              color: state.trashQueue.length === 0 ? "#15803D" : "#5B2B2C",
              border: "2.5px solid #FF8C00",
            }}
          >
            {state.trashQueue.length === 0
              ? "Semua Sampah Selesai!"
              : `Sisa Sampah: ${state.trashQueue.length}`}
          </div>
          <div className="pointer-events-auto flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap">
            {state.binOrder.map((binIdx, slotIdx) => {
              const bin = BIN_CONFIGS[binIdx];
              if (!bin) return null;
              const active = state.selectedBin === slotIdx;
              return (
                <button
                  key={`${bin.category}-${slotIdx}`}
                  type="button"
                  onClick={() => throwTrashForPlayer(playerKey, slotIdx)}
                  className="cursor-pointer transition-transform hover:scale-105 active:scale-95 font-display font-extrabold text-xs sm:text-sm px-3 py-1.5 rounded-xl"
                  style={{
                    backgroundColor: active ? bin.accent : bin.bgTint,
                    color: active ? "#FFFFFF" : "#5B2B2C",
                    border: `2.5px solid ${active ? "#5B2B2C" : bin.accent}`,
                    boxShadow: active
                      ? "0 3px 0 rgba(91, 43, 44, 0.25)"
                      : "none",
                  }}
                >
                  {bin.label}
                </button>
              );
            })}
          </div>

          <div
            className="pointer-events-auto flex flex-col items-center justify-end pb-2.5 pt-2 px-5"
            style={{
              width: "min(340px, 86%)",
              minHeight: 72,
              borderTopLeftRadius: 26,
              borderTopRightRadius: 26,
              borderBottomLeftRadius: 16,
              borderBottomRightRadius: 16,
              background:
                "linear-gradient(180deg, rgba(226,226,226,0.92) 0%, rgba(196,196,196,0.95) 100%)",
              border: "3px solid #5B2B2C",
              boxShadow: "0 6px 0 rgba(91, 43, 44, 0.16)",
            }}
          >
            <div className="flex items-center gap-2">
              <span
                className="font-display font-extrabold text-base sm:text-lg leading-tight"
                style={{ color: "#1E1E1E" }}
              >
                {itemName}
              </span>
              {state.trashQueue.length > 1 && (
                <span
                  className="font-display font-bold text-[11px] px-2 py-0.5 rounded-full"
                  style={{ backgroundColor: "#FFEED2", color: "#8A4600" }}
                >
                  Antrean: {state.trashQueue.length}
                </span>
              )}
            </div>
            <div
              className="font-display font-semibold text-[11px] mt-0.5 text-center"
              style={{ color: "#4A4A4A" }}
            >
              {controlsHint}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const winnerText =
    p1State.score > p2State.score
      ? `${p1Name} Menang!`
      : p2State.score > p1State.score
      ? `${p2Name} Menang!`
      : "Seri!";

  return (
    <main
      className="relative w-screen h-screen overflow-hidden select-none"
      style={{ backgroundColor: "#FFF2D8" }}
    >
      <div ref={containerRef} className="absolute inset-0 z-10" />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 z-20"
        style={{
          width: 4,
          backgroundColor: "#FF8C00",
        }}
      />

      <div className="relative z-30 w-full h-full flex">
        {renderPanelHud(
          "p1",
          p1Name,
          p1Character,
          p1State,
          "A/D pilih tong · Spasi/W lempar · klik tong"
        )}
        {renderPanelHud(
          "p2",
          p2Name,
          p2Character,
          p2State,
          "◀/▶ pilih tong · ▲/Enter lempar · klik tong"
        )}
      </div>

      <button
        type="button"
        onClick={onBack}
        aria-label="Kembali ke lobby"
        className="cursor-pointer transition-transform hover:scale-105 active:scale-95 flex items-center justify-center"
        style={{
          position: "fixed",
          top: 14,
          left: 14,
          zIndex: 45,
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

      {/* Center Top Bar: P1 Timer · Ronde · P2 Timer */}
      <div
        className="pointer-events-none flex items-center gap-2.5"
        style={{
          position: "fixed",
          top: 14,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 45,
        }}
      >
        {[
          { key: "p1", st: p1State },
          null,
          { key: "p2", st: p2State },
        ].map((slot) => {
          if (!slot) {
            return (
              <div
                key="round-pill"
                className="font-display font-extrabold flex items-center gap-2 whitespace-nowrap"
                style={{
                  padding: "7px 18px",
                  borderRadius: 999,
                  backgroundColor: "#FFF8EB",
                  border: "3px solid #FF8C00",
                  color: "#5B2B2C",
                  fontSize: 15,
                  boxShadow: "0 4px 0 rgba(91, 43, 44, 0.16)",
                }}
              >
                <Sparkles className="w-4 h-4 shrink-0" style={{ color: "#FF8C00" }} />
                <span>
                  Ronde {roundNumber} · {wins.p1} - {wins.p2}
                </span>
              </div>
            );
          }

          const secs = Math.ceil(slot.st.timeLeft);
          const isFast = slot.st.fastUpRemaining > 0;
          const isSlow = slot.st.slowMoRemaining > 0;
          const isLow = secs <= 10;

          return (
            <div
              key={`timer-${slot.key}`}
              className="font-display font-extrabold text-sm sm:text-base px-3.5 py-1.5 rounded-full flex items-center gap-1.5 whitespace-nowrap"
              style={{
                backgroundColor: isFast
                  ? "#FFE3E0"
                  : isSlow
                  ? "#E0F2FE"
                  : isLow
                  ? "#FFE3E0"
                  : "#FFF8EB",
                border: `3px solid ${
                  isFast
                    ? "#E53935"
                    : isSlow
                    ? "#3B82F6"
                    : isLow
                    ? "#E53935"
                    : "#5B2B2C"
                }`,
                color: "#5B2B2C",
                boxShadow: "0 4px 0 rgba(91, 43, 44, 0.16)",
              }}
            >
              <span>{secs}s</span>
              {isFast && (
                <span className="text-xs font-extrabold text-[#C62828]">
                  2x!
                </span>
              )}
              {isSlow && (
                <span className="text-xs font-extrabold text-[#1D4ED8]">
                  0.5x
                </span>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setSensorPanelOpen((v) => !v)}
        aria-label="Pengaturan & data sensor"
        className="cursor-pointer transition-transform hover:scale-105 active:scale-95 flex items-center justify-center font-display font-extrabold text-[11px] px-3"
        style={{
          position: "fixed",
          top: 64,
          right: 14,
          zIndex: 45,
          height: 30,
          borderRadius: "9999px",
          backgroundColor: sensorPanelOpen ? "#FF8C00" : "#FFF8EB",
          border: "2.5px solid #5B2B2C",
          color: sensorPanelOpen ? "#FFFFFF" : "#5B2B2C",
          boxShadow: "0 3px 0 rgba(91, 43, 44, 0.18)",
        }}
      >
        Sensor
      </button>

      {sensorPanelOpen && (
        <div
          className="fixed z-50 rounded-2xl p-3 font-display text-xs"
          style={{
            top: 100,
            right: 14,
            width: 280,
            backgroundColor: "rgba(255, 248, 235, 0.96)",
            border: "3px solid #5B2B2C",
            color: "#5B2B2C",
            boxShadow: "0 10px 24px rgba(91, 43, 44, 0.25)",
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="font-extrabold">Kalibrasi Gerak</span>
            <button
              type="button"
              onClick={() => resetHandPose()}
              className="cursor-pointer font-bold px-2 py-0.5 rounded-lg"
              style={{
                backgroundColor: "#FF8C00",
                color: "#FFFFFF",
                border: "2px solid #5B2B2C",
              }}
            >
              Reset Tengah (C)
            </button>
          </div>
          {(["p1", "p2"] as const).map((pk) => {
            const d = sensorDebug[pk];
            const cfg = motionCfgUi[pk];
            const label = pk === "p1" ? "PIPO-1 (Kiri)" : "PIPO-2 (Kanan)";
            return (
              <div
                key={pk}
                className="rounded-xl p-2 mb-1.5 last:mb-0"
                style={{
                  backgroundColor: "#FFFFFF",
                  border: "2px solid #E5D4C0",
                }}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-extrabold">{label}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startAutoMap(pk)}
                      className="cursor-pointer font-bold px-1.5 py-0.5 rounded"
                      style={{
                        backgroundColor: savedMapsUi[pk] ? "#E5F5E1" : "#FF8C00",
                        color: savedMapsUi[pk] ? "#15803D" : "#FFFFFF",
                        border: `1.5px solid ${savedMapsUi[pk] ? "#5AA44E" : "#5B2B2C"}`,
                        fontSize: 10,
                      }}
                    >
                      {savedMapsUi[pk] ? "Arah OK" : "Atur Arah"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextInv = !cfg.invert;
                        motionConfigRef.current[pk].invert = nextInv;
                        setMotionCfgUi((prev) => ({
                          ...prev,
                          [pk]: { ...prev[pk], invert: nextInv },
                        }));
                      }}
                      className="cursor-pointer font-bold px-1.5 py-0.5 rounded"
                      style={{
                        backgroundColor: cfg.invert ? "#FF8C00" : "#F5F5F5",
                        color: cfg.invert ? "#FFFFFF" : "#5B2B2C",
                        border: "1.5px solid #5B2B2C",
                        fontSize: 10,
                      }}
                    >
                      {cfg.invert ? "Terbalik" : "Normal"}
                    </button>
                  </div>
                </div>
                {d ? (
                  <div className="font-mono text-[10px] text-[#7C5A48] leading-snug">
                    {savedMapsUi[pk] ? `pos: ${d.tiltDeg.toFixed(0)}%` : `${d.tiltDeg.toFixed(0)}°`} | g: {d.gx.toFixed(0)}, {d.gy.toFixed(0)}, {d.gz.toFixed(0)}
                    <br />
                    a: {d.ax.toFixed(2)}, {d.ay.toFixed(2)}, {d.az.toFixed(2)}
                  </div>
                ) : (
                  <div className="text-[10px] text-[#9A8A80]">Belum ada data sensor</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => setMuted((v) => !v)}
        aria-label={muted ? "Nyalakan suara" : "Matikan suara"}
        className="cursor-pointer transition-transform hover:scale-105 active:scale-95 flex items-center justify-center"
        style={{
          position: "fixed",
          top: 14,
          right: 14,
          zIndex: 45,
          width: 44,
          height: 44,
          borderRadius: "9999px",
          backgroundColor: "#FFF8EB",
          border: "3px solid #5B2B2C",
          color: "#5B2B2C",
          boxShadow: "0 4px 0 rgba(91, 43, 44, 0.18)",
        }}
      >
        {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
      </button>

      {loading && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3"
          style={{ backgroundColor: "rgba(255, 242, 216, 0.9)" }}
        >
          <Loader2
            className="w-10 h-10 animate-spin"
            style={{ color: "#FF8C00" }}
          />
          <div
            className="font-display font-extrabold text-lg"
            style={{ color: "#5B2B2C" }}
          >
            Menyiapkan Kelas, Tong & Sampah 3D...
          </div>
        </div>
      )}

      {loadError && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-6 text-center"
          style={{ backgroundColor: "rgba(255, 242, 216, 0.96)" }}
        >
          <div
            className="font-display font-extrabold text-xl"
            style={{ color: "#9E1C1C" }}
          >
            {loadError}
          </div>
          <button
            type="button"
            onClick={onBack}
            className="font-display font-extrabold px-6 py-3 rounded-2xl cursor-pointer"
            style={{
              backgroundColor: "#FF8C00",
              color: "#FFFFFF",
              border: "3px solid #5B2B2C",
            }}
          >
            Kembali ke Lobby
          </button>
        </div>
      )}

      {/* Panduan Gelang IoT + Animasi Tangan 2D SVG sebelum kartu dikocok */}
      {!loading && !loadError && phase === "guide" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{
            backgroundColor: "rgba(62, 39, 18, 0.45)",
            backdropFilter: "blur(4px)",
          }}
        >
          <style>{`
            @keyframes handTiltDemo {
              0%, 100% { transform: rotate(0deg) translateY(0px); }
              20% { transform: rotate(-16deg) translateX(-10px); }
              40% { transform: rotate(16deg) translateX(10px); }
              65% { transform: rotate(-6deg) translateY(-16px) scale(1.04); }
              80% { transform: rotate(0deg) translateY(2px); }
            }
            @keyframes tapPulse {
              0%, 55%, 100% { transform: scale(0.75); opacity: 0; }
              65% { transform: scale(1.1); opacity: 0.9; }
              78% { transform: scale(0.85); opacity: 0.4; }
              88% { transform: scale(1.18); opacity: 0.95; }
            }
            @keyframes swingArc {
              0%, 50%, 100% { opacity: 0.15; transform: scale(0.95); }
              65% { opacity: 0.95; transform: scale(1.06); }
            }
          `}</style>
          <div
            className="animate-pop-in flex flex-col items-center text-center w-full max-w-lg p-5 sm:p-6"
            style={{
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px solid #FF8C00",
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.28)",
            }}
          >
            <h2
              className="font-display font-extrabold text-2xl mb-1"
              style={{ color: "#5B2B2C" }}
            >
              Panduan Gelang IoT PileTrash
            </h2>
            <p
              className="font-display font-semibold text-xs sm:text-sm mb-4"
              style={{ color: "#8A4600" }}
            >
              {calibrationData
                ? `Kalibrasi IoT aktif (${calibrationData.sensitivityLabel} · ${
                    calibrationData.mode === "ble" ? "BLE" : "Simulasi"
                  })`
                : "Pegang & gunakan Gelang IoT PIPO-1 & PIPO-2 untuk bermain"}
            </p>

            {/* Animasi ilustrasi tangan memegang alat gelang IoT + daftar kontrol alat */}
            <div
              className="w-full rounded-2xl p-4 mb-4 flex flex-col sm:flex-row items-center gap-4 text-left"
              style={{
                backgroundColor: "#FFEED2",
                border: "2.5px solid #FF8C00",
              }}
            >
              {/* Animated Hand + PiPo IoT Band SVG */}
              <div
                className="relative shrink-0 flex items-center justify-center rounded-2xl"
                style={{
                  width: 148,
                  height: 148,
                  backgroundColor: "#FFF8EB",
                  border: "2.5px solid #5B2B2C",
                }}
              >
                <svg
                  viewBox="0 0 140 140"
                  className="w-32 h-32 overflow-visible"
                  aria-hidden="true"
                >
                  {/* Motion arc behind hand */}
                  <path
                    d="M 24 44 Q 70 14 116 44"
                    fill="none"
                    stroke="#FF8C00"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray="6 6"
                    style={{
                      transformOrigin: "70px 90px",
                      animation: "swingArc 2.8s ease-in-out infinite",
                    }}
                  />

                  <g
                    style={{
                      transformOrigin: "70px 108px",
                      animation: "handTiltDemo 2.8s ease-in-out infinite",
                    }}
                  >
                    {/* Forearm & Hand gripping IoT device */}
                    <rect
                      x="54"
                      y="76"
                      width="32"
                      height="48"
                      rx="14"
                      fill="#FAD2B4"
                      stroke="#5B2B2C"
                      strokeWidth="3.5"
                    />
                    {/* Fingers wrapped */}
                    <rect
                      x="46"
                      y="38"
                      width="48"
                      height="44"
                      rx="16"
                      fill="#FAD2B4"
                      stroke="#5B2B2C"
                      strokeWidth="3.5"
                    />
                    <path
                      d="M 58 38 L 58 60 M 70 36 L 70 60 M 82 38 L 82 60"
                      stroke="#5B2B2C"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                    />
                    {/* Thumb */}
                    <rect
                      x="38"
                      y="54"
                      width="18"
                      height="24"
                      rx="9"
                      fill="#FAD2B4"
                      stroke="#5B2B2C"
                      strokeWidth="3.5"
                    />

                    {/* Gelang/Alat IoT PIPO terpasang di pergelangan/tangan */}
                    <rect
                      x="49"
                      y="82"
                      width="42"
                      height="20"
                      rx="7"
                      fill="#FF8C00"
                      stroke="#5B2B2C"
                      strokeWidth="3.2"
                    />
                    {/* Sensor TTP223 Touch Pad */}
                    <circle
                      cx="70"
                      cy="92"
                      r="6"
                      fill="#FFF8EB"
                      stroke="#5B2B2C"
                      strokeWidth="2.2"
                    />
                    {/* Tap indicator ring */}
                    <circle
                      cx="70"
                      cy="92"
                      r="12"
                      fill="none"
                      stroke="#E5534B"
                      strokeWidth="2.5"
                      style={{
                        transformOrigin: "70px 92px",
                        animation: "tapPulse 2.8s ease-in-out infinite",
                      }}
                    />
                  </g>
                </svg>
                <span
                  className="absolute bottom-1.5 font-display font-extrabold text-[10px] px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: "#FF8C00",
                    color: "#FFFFFF",
                    border: "1.5px solid #5B2B2C",
                  }}
                >
                  PIPO Band
                </span>
              </div>

              <div className="flex-1">
                <div
                  className="font-display font-extrabold text-sm mb-2"
                  style={{ color: "#5B2B2C" }}
                >
                  Cara Pakai Alat:
                </div>
                <ul
                  className="font-display font-semibold text-xs sm:text-[13px] space-y-2"
                  style={{ color: "#5B2B2C" }}
                >
                  <li className="flex items-start gap-2">
                    <span className="font-extrabold text-[#FF8C00]">1.</span>
                    <span>
                      <strong>Miringkan tangan</strong> kiri / kanan untuk memilih tong sampah
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-extrabold text-[#FF8C00]">2.</span>
                    <span>
                      <strong>Ayunkan tangan</strong> ke depan untuk melempar sampah
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-extrabold text-[#FF8C00]">3.</span>
                    <span>
                      <strong>2 kali tap</strong> sensor sentuh untuk pilih kartu Use
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-extrabold text-[#FF8C00]">4.</span>
                    <span>
                      <strong>1 kali tap</strong> sensor sentuh untuk gunakan kartu terpilih
                    </span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
              {(["PIPO-1", "PIPO-2"] as const).map((slot) => {
                const pk: "p1" | "p2" = slot === "PIPO-1" ? "p1" : "p2";
                const isConn = bleConnected[pk];
                const isMapped = savedMapsUi[pk];
                if (!isConn) {
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => {
                        bleRef.current
                          ?.connect(slot)
                          .then(() => {
                            setBleConnected((prev) => ({ ...prev, [pk]: true }));
                          })
                          .catch(() => {});
                      }}
                      className="cursor-pointer font-display font-bold text-xs px-3.5 py-1.5 rounded-xl"
                      style={{
                        backgroundColor: "#FFFFFF",
                        border: "2px solid #5B2B2C",
                        color: "#5B2B2C",
                      }}
                    >
                      Hubungkan {slot} (BLE)
                    </button>
                  );
                }
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => startAutoMap(pk)}
                    className="cursor-pointer font-display font-bold text-xs px-3.5 py-1.5 rounded-xl"
                    style={{
                      backgroundColor: isMapped ? "#E5F5E1" : "#FFEED2",
                      border: `2px solid ${isMapped ? "#5AA44E" : "#FF8C00"}`,
                      color: isMapped ? "#15803D" : "#8A4600",
                    }}
                  >
                    {isMapped
                      ? `${slot}: Arah OK (Ulang)`
                      : `Atur Arah ${slot} (3s)`}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                playSfx("ui_confirm", muted, 0.7);
                startShuffleSequence();
              }}
              className="cursor-pointer transition-transform hover:scale-105 active:scale-95 font-display font-extrabold px-8 py-3 rounded-2xl text-white text-lg"
              style={{
                backgroundColor: "#FF8C00",
                border: "3px solid #5B2B2C",
                boxShadow: "0 5px 0 rgba(91, 43, 44, 0.25)",
              }}
            >
              Kocok Kartu & Mulai! (2x Tap Gelang)
            </button>
          </div>
        </div>
      )}

      {/* In-scene center card shuffle & deal animation */}
      {!loading && !loadError && (phase === "shuffling" || phase === "dealing") && (
        <div className="pointer-events-none fixed inset-0 z-40 flex flex-col items-center justify-center">
          <style>{`
            @keyframes cardShuffleLeft {
              0%, 100% { transform: translateX(0px) rotate(-6deg) scale(1); }
              35% { transform: translateX(-34px) rotate(-14deg) scale(1.04); }
              70% { transform: translateX(18px) rotate(4deg) scale(0.98); }
            }
            @keyframes cardShuffleRight {
              0%, 100% { transform: translateX(0px) rotate(6deg) scale(1); }
              35% { transform: translateX(34px) rotate(14deg) scale(1.04); }
              70% { transform: translateX(-18px) rotate(-4deg) scale(0.98); }
            }
            @keyframes cardShuffleCenter {
              0%, 100% { transform: translateY(0px) scale(1); }
              50% { transform: translateY(-16px) scale(1.06); }
            }
          `}</style>

          {phase === "shuffling" && (
            <div
              className="relative flex items-center justify-center mb-5"
              style={{ width: 140, height: 140 }}
            >
              {ACTION_CARDS.slice(0, 3).map((card, i) => (
                <div
                  key={card.id}
                  className="absolute"
                  style={{
                    width: 82,
                    filter: "drop-shadow(0 5px 0 rgba(91, 43, 44, 0.35))",
                    animation:
                      i === 0
                        ? "cardShuffleLeft 0.55s ease-in-out infinite"
                        : i === 1
                        ? "cardShuffleRight 0.55s ease-in-out infinite"
                        : "cardShuffleCenter 0.55s ease-in-out infinite",
                  }}
                >
                  <img
                    src={card.image}
                    alt={card.title}
                    className="w-full h-28 object-contain"
                  />
                </div>
              ))}
            </div>
          )}

          <div
            className="animate-pop-in font-display font-extrabold text-sm sm:text-base px-5 py-2 rounded-full"
            style={{
              backgroundColor: "#FFF8EB",
              border: "3px solid #5B2B2C",
              color: "#5B2B2C",
              boxShadow: "0 4px 0 #5B2B2C",
            }}
          >
            {phase === "shuffling"
              ? "Mengocok Kartu..."
              : "Kartu Dibagikan! Mulai Duel 1 Menit!"}
          </div>
        </div>
      )}

      {phase === "gameover" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{
            backgroundColor: "rgba(62, 39, 18, 0.45)",
            backdropFilter: "blur(4px)",
          }}
        >
          <div
            className="animate-pop-in flex flex-col items-center text-center w-full max-w-md p-6"
            style={{
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px solid #FF8C00",
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.28)",
            }}
          >
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center mb-3"
              style={{
                backgroundColor: "#FFEED2",
                border: "3px solid #FF8C00",
              }}
            >
              <Trophy className="w-9 h-9" style={{ color: "#FF8C00" }} />
            </div>

            <h2
              className="font-display font-extrabold text-2xl mb-1"
              style={{ color: "#5B2B2C" }}
            >
              Ronde {roundNumber} Selesai!
            </h2>
            <p
              className="font-display font-extrabold text-xl mb-4"
              style={{ color: "#FF8C00" }}
            >
              {winnerText}
            </p>

            <div className="w-full grid grid-cols-2 gap-3 mb-5">
              <div
                className="rounded-2xl p-3"
                style={{
                  backgroundColor: "#FFEED2",
                  border: "2px solid #FF8C00",
                }}
              >
                <div
                  className="font-display font-extrabold text-sm truncate"
                  style={{ color: "#5B2B2C" }}
                >
                  {p1Name}
                </div>
                <div
                  className="font-display font-extrabold text-2xl"
                  style={{ color: "#FF8C00" }}
                >
                  {p1State.score}
                </div>
                <div
                  className="font-display font-semibold text-xs"
                  style={{ color: "#8A4600" }}
                >
                  ✓ {p1State.correct} · ✕ {p1State.wrong} · Menang: {wins.p1}
                </div>
              </div>

              <div
                className="rounded-2xl p-3"
                style={{
                  backgroundColor: "#FFEED2",
                  border: "2px solid #FF8C00",
                }}
              >
                <div
                  className="font-display font-extrabold text-sm truncate"
                  style={{ color: "#5B2B2C" }}
                >
                  {p2Name}
                </div>
                <div
                  className="font-display font-extrabold text-2xl"
                  style={{ color: "#FF8C00" }}
                >
                  {p2State.score}
                </div>
                <div
                  className="font-display font-semibold text-xs"
                  style={{ color: "#8A4600" }}
                >
                  ✓ {p2State.correct} · ✕ {p2State.wrong} · Menang: {wins.p2}
                </div>
              </div>
            </div>

            <div className="w-full flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setupNewRound(roundNumber + 1)}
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
                <RotateCcw className="w-5 h-5" /> Ronde Berikutnya (1x Tap)
              </button>
              <button
                type="button"
                onClick={onBack}
                className="w-full inline-flex items-center justify-center font-display font-bold cursor-pointer"
                style={{
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: "#FFEED2",
                  border: "2.5px solid #FF8C00",
                  color: "#5B2B2C",
                  fontSize: 15,
                }}
              >
                Kembali ke Lobby (2x Tap)
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Opponent Attack Effect Overlay (flashes on target player's half of the screen) */}
      {opponentHitFx && (
        <div
          key={`hitfx-${opponentHitFx.id}`}
          className="pointer-events-none fixed top-0 bottom-0 z-40 flex items-start justify-center pt-20 animate-pop-in"
          style={{
            left: opponentHitFx.targetKey === "p1" ? 0 : "50%",
            width: "50%",
            boxShadow: `inset 0 0 0 8px ${opponentHitFx.color}, inset 0 0 48px ${opponentHitFx.color}66`,
          }}
        >
          <span
            className="font-display font-extrabold text-sm sm:text-base px-4 py-1.5 rounded-full text-white shadow-lg"
            style={{
              backgroundColor: opponentHitFx.color,
              border: "3px solid #5B2B2C",
            }}
          >
            TERKENA: {opponentHitFx.label}!
          </span>
        </div>
      )}

      {/* Center Card Showcase Overlay when a player activates a card */}
      {cardShowcase && (
        <div
          key={`showcase-${cardShowcase.id}`}
          className="pointer-events-none fixed left-0 right-0 z-50 flex items-center justify-center"
          style={{ top: "13%" }}
        >
          <div
            className="animate-pop-in flex flex-col items-center text-center px-5 py-3 shadow-2xl"
            style={{
              borderRadius: 24,
              backgroundColor: "#FFF8EB",
              border: `4px solid ${cardShowcase.card.accent}`,
              boxShadow: "0 14px 32px rgba(91, 43, 44, 0.35)",
              maxWidth: 260,
            }}
          >
            <span
              className="font-display text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full text-white mb-1.5"
              style={{ backgroundColor: cardShowcase.card.accent }}
            >
              {cardShowcase.actorName} Pakai Kartu!
            </span>
            <img
              src={cardShowcase.card.image}
              alt={cardShowcase.card.title}
              className="w-24 h-32 object-contain drop-shadow-md"
            />
            <h3 className="font-display text-base font-extrabold text-[#5B2B2C] mt-1">
              {cardShowcase.card.title}
            </h3>
            <p className="font-display text-xs font-bold text-[#8A4600] mt-0.5">
              {cardShowcase.card.desc}
            </p>
          </div>
        </div>
      )}

      {/* 3-Step Auto-Map Overlay (Tengah -> Kiri -> Kanan) */}
      {mapWizard && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="animate-pop-in flex flex-col items-center text-center px-7 py-5 shadow-2xl"
            style={{
              borderRadius: 26,
              backgroundColor: "#FFF8EB",
              border: "4px solid #FF8C00",
              maxWidth: 380,
              width: "100%",
            }}
          >
            <span className="font-display text-xs font-extrabold uppercase tracking-wider text-[#B57128]">
              Atur Arah {mapWizard.pk === "p1" ? "PIPO-1 (Kiri)" : "PIPO-2 (Kanan)"}
            </span>
            <h3 className="font-display text-2xl font-extrabold text-[#FF8C00] mt-1">
              {mapWizard.step === "center"
                ? "1/3: Tahan di TENGAH"
                : mapWizard.step === "left"
                ? "2/3: Miringkan ke KIRI"
                : "3/3: Miringkan ke KANAN"}
            </h3>
            <p className="font-display text-xs font-semibold text-[#8A4600] mt-1">
              Tahan posisi gelang sampai bar penuh...
            </p>
            <div
              className="w-full h-3 rounded-full overflow-hidden mt-4"
              style={{ backgroundColor: "#FFEED2", border: "2px solid #5B2B2C" }}
            >
              <div
                className="h-full transition-all duration-75"
                style={{
                  width: `${Math.round(mapWizard.progress * 100)}%`,
                  backgroundColor: "#FF8C00",
                }}
              />
            </div>
          </div>
        </div>
      )}

      {mapNotice && !mapWizard && (
        <div className="pointer-events-none fixed top-20 left-0 right-0 z-[60] flex justify-center px-4">
          <div
            className="animate-pop-in font-display font-extrabold text-xs sm:text-sm px-4 py-2 rounded-full shadow-lg"
            style={{
              backgroundColor: "#FFF8EB",
              border: "3px solid #FF8C00",
              color: "#5B2B2C",
            }}
          >
            {mapNotice}
          </div>
        </div>
      )}

      {/* 3-Second Hand Centering Overlay before gameplay starts */}
      {phase === "centering" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none"
          style={{ backgroundColor: "rgba(91, 43, 44, 0.35)", backdropFilter: "blur(3px)" }}
        >
          <div
            className="animate-pop-in flex flex-col items-center text-center px-8 py-6 shadow-xl"
            style={{
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px dashed #FF8C00",
              maxWidth: 420,
            }}
          >
            <span className="font-display text-sm font-extrabold uppercase tracking-wider text-[#B57128]">
              Persiapan Tangan
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#FF8C00] mt-1">
              Posisikan Tangan di Tengah!
            </h2>
            <p className="font-display text-sm font-semibold text-[#8A4600] mt-1">
              Luruskan tangan ke depan, posisi netral dikunci otomatis...
            </p>
            <div className="font-display text-6xl font-extrabold text-[#FF8C00] mt-3 leading-none">
              {centerCountdown}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
