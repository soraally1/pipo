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
  loadCalibrationData,
} from "@/lib/pipo-ble";
import { playTone } from "@/lib/sound";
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

// Urutan kiri -> kanan sesuai mockup Figma: Merah (B3), Kuning (Anorganik), Abu (Residu), Hijau (Organik)
const BIN_CONFIGS: BinConfig[] = [
  {
    category: "B3",
    binKey: "bin_b3",
    glbUrl: "/assets/trash_bins/bin_b3.glb",
    label: "B3",
    accent: "#E5534B",
    bgTint: "#FFE3E0",
    xOffset: -1.45,
    yOffset: -0.02,
  },
  {
    category: "Anorganik",
    binKey: "bin_anorganik",
    glbUrl: "/assets/trash_bins/bin_anorganik.glb",
    label: "Anorganik",
    accent: "#F2A900",
    bgTint: "#FFF3CC",
    xOffset: -0.48,
    yOffset: 0.04,
  },
  {
    category: "Residu",
    binKey: "bin_residu",
    glbUrl: "/assets/trash_bins/bin_residu.glb",
    label: "Residu",
    accent: "#7C7876",
    bgTint: "#EFECE9",
    xOffset: 0.48,
    yOffset: 0.04,
  },
  {
    category: "Organik",
    binKey: "bin_organik",
    glbUrl: "/assets/trash_bins/bin_organik.glb",
    label: "Organik",
    accent: "#5AA44E",
    bgTint: "#E5F5E1",
    xOffset: 1.45,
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

type GamePhase = "guide" | "shuffling" | "dealing" | "playing" | "gameover";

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
  feedback: { text: string; ok: boolean; key: number } | null;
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
  const [phase, setPhase] = useState<GamePhase>("guide");
  const [roundNumber, setRoundNumber] = useState(1);
  const [wins, setWins] = useState<{ p1: number; p2: number }>({ p1: 0, p2: 0 });
  const [calibrationData] = useState<CalibrationResult | null>(() =>
    loadCalibrationData()
  );
  const [bleConnected, setBleConnected] = useState<{ p1: boolean; p2: boolean }>({
    p1: false,
    p2: false,
  });
  const shuffleTimerRef = useRef<number[]>([]);
  const bleRef = useRef<PipoBleManager | null>(null);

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
    mutedRef.current = muted;
    phaseRef.current = phase;
    loadingRef.current = loading;
    playerStateRef.current = { p1: p1State, p2: p2State };
  }, [muted, phase, loading, p1State, p2State]);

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
    (playerKey: "p1" | "p2", nextSlot: number) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const clampedSlot = (nextSlot + BIN_CONFIGS.length) % BIN_CONFIGS.length;
      const rt = runtimeRef.current[playerKey];
      const binOrder = playerStateRef.current[playerKey].binOrder;
      const targetBinIdx = binOrder[clampedSlot] ?? clampedSlot;

      if (rt) {
        rt.bins.forEach((bin, idx) => {
          if (idx === targetBinIdx && !bin.isOpen) {
            playBinAnim(bin, "open_lid");
          } else if (idx !== targetBinIdx && bin.isOpen) {
            playBinAnim(bin, "close_lid");
          }
        });
      }

      playTone("select", mutedRef.current);

      const setter = playerKey === "p1" ? setP1State : setP2State;
      setter((prev) => ({ ...prev, selectedBin: clampedSlot }));
    },
    [playBinAnim]
  );

  const throwTrashForPlayer = useCallback(
    (playerKey: "p1" | "p2", explicitSlotIdx?: number) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const rt = runtimeRef.current[playerKey];
      const curState = playerStateRef.current[playerKey];
      const item = curState.currentItem;
      if (!rt || !item) return;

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
      const nextItem = remainingQueue[0] ?? pickRandomItem(item.name);
      const nextQueue =
        remainingQueue.length > 0
          ? remainingQueue
          : nextItem
          ? [nextItem]
          : [];

      rt.hand.play("right_release", 0.08);
      rt.hand.throwAnim = 1.0;
      playTone("swoosh", mutedRef.current);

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
        return {
          ...prev,
          selectedBin: targetSlot,
          score: isCorrect ? prev.score + gained : Math.max(0, prev.score - 3),
          correct: isCorrect ? prev.correct + 1 : prev.correct,
          wrong: isCorrect ? prev.wrong : prev.wrong + 1,
          combo: nextCombo,
          trashQueue: nextQueue,
          currentItem: nextItem,
          feedback: {
            text: isCorrect
              ? `+${gained} Tepat! (${targetBin.config.label})`
              : `Salah! Seharusnya ${item.category}`,
            ok: isCorrect,
            key: Date.now() + Math.random(),
          },
        };
      });

      playTone(isCorrect ? "correct" : "wrong", mutedRef.current);

      setTimeout(() => {
        if (phaseRef.current === "playing") {
          attachHeldTrash(playerKey, nextItem);
        }
      }, 160);
    },
    [attachHeldTrash, pickRandomItem, playBinAnim]
  );

  const toggleSelectedCard = useCallback((playerKey: "p1" | "p2") => {
    if (loadingRef.current || phaseRef.current !== "playing") return;
    playTone("select", mutedRef.current);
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

      playTone("confirm", mutedRef.current);

      if (card.id === "fast-up") {
        spawnCard3DEffect(opponentKey, "fast-up");
        setOpp((prev) => ({
          ...prev,
          fastUpRemaining: prev.fastUpRemaining + 5,
          feedback: {
            text: "Waktu dipercepat 2x (5 detik)!",
            ok: false,
            key: Date.now() + Math.random(),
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
            key: Date.now() + Math.random(),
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
          extraTrashAlert: prev.extraTrashAlert + extras.length,
          feedback: {
            text: "+2 Sampah ekstra masuk antrean!",
            ok: false,
            key: Date.now() + Math.random(),
          },
        }));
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
              key: Date.now() + Math.random(),
            },
          };
        });
      }
    },
    [pickRandomItem, spawnCard3DEffect]
  );

  const startShuffleSequence = useCallback(() => {
    shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
    shuffleTimerRef.current = [];
    setPhase("shuffling");

    const t1 = window.setTimeout(() => {
      playTone("select", mutedRef.current);
      setPhase("dealing");
    }, 1150);

    const t2 = window.setTimeout(() => {
      playTone("confirm", mutedRef.current);
      setPhase("playing");
    }, 2250);

    shuffleTimerRef.current = [t1, t2];
  }, []);

  const setupNewRound = useCallback(
    (nextRoundNum: number, showGuideFirst = false) => {
      shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
      shuffleTimerRef.current = [];

      const q1 = dealThreeCategoryTrash();
      const q2 = dealThreeCategoryTrash();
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
      playBinAnim,
      startShuffleSequence,
    ]
  );

  useEffect(() => {
    return () => {
      shuffleTimerRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Connect to PiPo IoT calibration & Web Bluetooth sensor stream (1x tap = use card, 2x tap = select card, swing/tilt = bin & throw)
  useEffect(() => {
    const threshold = calibrationData?.threshold ?? 1.8;
    const prevTouch: Record<"p1" | "p2", boolean> = { p1: false, p2: false };
    const singleTapTimer: Record<"p1" | "p2", number | null> = {
      p1: null,
      p2: null,
    };
    const lastTapAt: Record<"p1" | "p2", number> = { p1: 0, p2: 0 };
    const lastThrowAt: Record<"p1" | "p2", number> = { p1: 0, p2: 0 };
    const lastTiltAt: Record<"p1" | "p2", number> = { p1: 0, p2: 0 };

    const handleSensorSample = (playerKey: "p1" | "p2", sample: SensorSample) => {
      if (loadingRef.current || phaseRef.current !== "playing") return;
      const now = Date.now();

      // 1) TTP223 Touch sensor: 1x tap = pakai kartu terpilih, 2x tap (<320ms) = pilih/ganti kartu
      if (sample.touch && !prevTouch[playerKey]) {
        if (
          now - lastTapAt[playerKey] < 320 &&
          singleTapTimer[playerKey] !== null
        ) {
          window.clearTimeout(singleTapTimer[playerKey]!);
          singleTapTimer[playerKey] = null;
          lastTapAt[playerKey] = 0;
          toggleSelectedCard(playerKey);
        } else {
          lastTapAt[playerKey] = now;
          singleTapTimer[playerKey] = window.setTimeout(() => {
            singleTapTimer[playerKey] = null;
            activateUseCard(playerKey);
          }, 330);
        }
      }
      prevTouch[playerKey] = sample.touch;

      // 2) MPU6050 Tilt left/right -> pilih tong sampah
      if (now - lastTiltAt[playerKey] > 320) {
        if (sample.ax > 0.45 || sample.gy > 48) {
          lastTiltAt[playerKey] = now;
          selectBinForPlayer(
            playerKey,
            playerStateRef.current[playerKey].selectedBin + 1
          );
        } else if (sample.ax < -0.45 || sample.gy < -48) {
          lastTiltAt[playerKey] = now;
          selectBinForPlayer(
            playerKey,
            playerStateRef.current[playerKey].selectedBin - 1
          );
        }
      }

      // 3) MPU6050 Throw swing using calibrated threshold
      const mag = Math.sqrt(
        sample.ax * sample.ax +
          sample.ay * sample.ay +
          (sample.az - 1) * (sample.az - 1)
      );
      if (mag > threshold && now - lastThrowAt[playerKey] > 420) {
        lastThrowAt[playerKey] = now;
        throwTrashForPlayer(playerKey);
      }
    };

    const manager = new PipoBleManager({
      onData: (slot, sample) => {
        const pk: "p1" | "p2" = slot === "PIPO-1" ? "p1" : "p2";
        setBleConnected((prev) => (prev[pk] ? prev : { ...prev, [pk]: true }));
        handleSensorSample(pk, sample);
      },
      onDisconnect: (slot) => {
        const pk: "p1" | "p2" = slot === "PIPO-1" ? "p1" : "p2";
        setBleConnected((prev) => ({ ...prev, [pk]: false }));
      },
    });
    bleRef.current = manager;

    return () => {
      if (singleTapTimer.p1 !== null) window.clearTimeout(singleTapTimer.p1);
      if (singleTapTimer.p2 !== null) window.clearTimeout(singleTapTimer.p2);
      manager.disconnectAll();
    };
  }, [
    activateUseCard,
    calibrationData,
    selectBinForPlayer,
    throwTrashForPlayer,
    toggleSelectedCard,
  ]);

  // Per-player independent countdown timer (supports Fast Up 2x & Slow Motion 0.5x)
  useEffect(() => {
    if (loading || phase !== "playing") return;
    const TICK_MS = 250;
    const id = window.setInterval(() => {
      const tickPlayer = (prev: PlayerHudState): PlayerHudState => {
        if (prev.timeLeft <= 0) return prev;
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

      if (nextP1.timeLeft <= 0 && nextP2.timeLeft <= 0) {
        setPhase("gameover");
        playTone("finish", mutedRef.current);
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
      if (k === "a") {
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
  }, [activateUseCard, onBack, selectBinForPlayer, throwTrashForPlayer]);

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

      const [classroomGltf, binGltfs, handGltf, ...trashGltfs] = await Promise.all([
        loader.loadAsync("/assets/class/classroom.glb"),
        Promise.all(BIN_CONFIGS.map((cfg) => loader.loadAsync(cfg.glbUrl))),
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
        normalizeAndScale(root, 0.42);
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
          normalizeAndScale(clonedScene, 0.86);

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

        // Build 3D Chibi Hand anchored at bottom center of camera view
        const handRoot = SkeletonUtils.clone(handGltf.scene);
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
        pivot.position.set(side === "p1" ? -0.08 : 0.08, 0.56, 1.55);
        pivot.add(orientGroup);
        scene.add(pivot);

        const heldSlot = new THREE.Group();
        heldSlot.position.set(0, 0.4, -0.24);
        pivot.add(heldSlot);

        const handMixer = new THREE.AnimationMixer(handRoot);
        const handActions: Record<string, THREE.AnimationAction> = {};
        for (const clip of handGltf.animations) {
          const action = handMixer.clipAction(clip);
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          handActions[clip.name] = action;
        }

        const playHand = (name: string, fade = 0.14) => {
          const next = handActions[name];
          if (!next) return;
          Object.values(handActions).forEach((a) => {
            if (a !== next && a.isRunning()) a.fadeOut(fade);
          });
          next.reset().fadeIn(fade).play();
        };

        playHand("right_grab", 0.01);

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

    const clock = new THREE.Clock();
    let elapsed = 0;

    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);

      const dt = Math.min(clock.getDelta(), 0.05);
      elapsed += dt;

      const updatePlayerRuntime = (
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

      updatePlayerRuntime(runtimeRef.current.p1, playerStateRef.current.p1, 0);
      updatePlayerRuntime(runtimeRef.current.p2, playerStateRef.current.p2, 1.2);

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

        {/* Middle-Right/Left: 2 Use Cards directly in game scene */}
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
                  ? `translate(${playerKey === "p1" ? "120px" : "-120px"}, -24px) scale(0.55) rotate(${
                      playerKey === "p1" ? "12deg" : "-12deg"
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
                    transform: isSelected ? "scale(1.08)" : "scale(0.95)",
                    filter: isSelected
                      ? "drop-shadow(0 6px 0 rgba(91, 43, 44, 0.35))"
                      : "drop-shadow(0 3px 0 rgba(91, 43, 44, 0.2))",
                  }}
                >
                  <img
                    src={card.image}
                    alt={card.title}
                    className="w-20 h-28 object-contain"
                  />
                  <span
                    className="font-display font-extrabold text-[10px] leading-tight mt-0.5 px-1.5 py-0.5 rounded-full"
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

        {/* Interactive Bin Quick-Click Pills + Held Item Label */}
        <div className="flex flex-col items-center gap-2.5 mb-1">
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

            {(!bleConnected.p1 || !bleConnected.p2) && (
              <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
                {(["PIPO-1", "PIPO-2"] as const).map((slot) => {
                  const isConn =
                    slot === "PIPO-1" ? bleConnected.p1 : bleConnected.p2;
                  return (
                    <button
                      key={slot}
                      type="button"
                      disabled={isConn}
                      onClick={() => {
                        bleRef.current
                          ?.connect(slot)
                          .then(() => {
                            setBleConnected((prev) => ({
                              ...prev,
                              [slot === "PIPO-1" ? "p1" : "p2"]: true,
                            }));
                          })
                          .catch(() => {});
                      }}
                      className="cursor-pointer disabled:opacity-60 font-display font-bold text-xs px-3.5 py-1.5 rounded-xl"
                      style={{
                        backgroundColor: isConn ? "#E5F5E1" : "#FFFFFF",
                        border: `2px solid ${isConn ? "#5AA44E" : "#5B2B2C"}`,
                        color: "#5B2B2C",
                      }}
                    >
                      {isConn ? `${slot} Terhubung` : `Hubungkan ${slot} (BLE)`}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                playTone("confirm", muted);
                startShuffleSequence();
              }}
              className="cursor-pointer transition-transform hover:scale-105 active:scale-95 font-display font-extrabold px-8 py-3 rounded-2xl text-white text-lg"
              style={{
                backgroundColor: "#FF8C00",
                border: "3px solid #5B2B2C",
                boxShadow: "0 5px 0 rgba(91, 43, 44, 0.25)",
              }}
            >
              Kocok Kartu & Mulai!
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
                <RotateCcw className="w-5 h-5" /> Ronde Berikutnya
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
                Kembali ke Lobby
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
