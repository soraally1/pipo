"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BluetoothConnected,
  LogOut,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { SelectedCharacterId } from "./CharacterSelectScreen";
import {
  BandSlot,
  CalibrationResult,
  getSharedPipoBle,
} from "@/lib/pipo-ble";
import { preloadChibiCharacters } from "@/lib/chibi-loader";

export interface GameMenuItem {
  id: string;
  title: string;
  image: string;
  titleImage: string;
  playerBadge: string;
  desc: string;
}

const GAME_ITEMS: GameMenuItem[] = [
  {
    id: "aksara-wizard",
    title: "AksaraWizard",
    image: "/assets/gamecover/Chibi Temple Magic Duel 1.png",
    titleImage: "/assets/gamecover/Wizard.png",
    playerBadge: "/assets/gamecover/1P.png",
    desc: "Tebak dan susun aksara Nusantara dengan kekuatan sihir gerakan tanganmu!",
  },
  {
    id: "pile-trash",
    title: "PileTrash",
    image: "/assets/gamecover/Group 11.png",
    titleImage: "/assets/gamecover/PileTrash.png",
    playerBadge: "/assets/gamecover/2P.png",
    desc: "Pilah sampah organik, anorganik, dan daur ulang ke tempat yang tepat!",
  },
  {
    id: "objection",
    title: "Objection!",
    image: "/assets/gamecover/Chibi Indonesian School Debate 1.png",
    titleImage: "/assets/gamecover/Objection.png",
    playerBadge: "/assets/gamecover/2P.png",
    desc: "Uji pengetahuan Pancasila dan kewarganegaraan lewat debat seru!",
  },
  {
    id: "dance",
    title: "Dance",
    image: "/assets/gamecover/Festive Chibi Dance Celebration 1.png",
    titleImage: "/assets/gamecover/PipoDance.png",
    playerBadge: "/assets/gamecover/1P.png",
    desc: "Ikuti irama musik dan gerakkan gelang sensor Pipo bersama temanmu!",
  },
];

interface GameMenuScreenProps {
  playerName: string;
  playerClass?: string;
  character: SelectedCharacterId;
  calibration?: CalibrationResult | null;
  onRecalibrate?: () => void;
  onChangeCharacter: () => void;
  onSelectGame?: (game: GameMenuItem) => void;
  onLogout: () => void;
}

export function GameMenuScreen({
  playerName,
  playerClass,
  character,
  calibration,
  onRecalibrate,
  onChangeCharacter,
  onSelectGame,
  onLogout,
}: GameMenuScreenProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const targetScrollRef = useRef(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [selectedGame, setSelectedGame] = useState<GameMenuItem | null>(null);
  const [focusedIdx, setFocusedIdx] = useState<number>(0);
  const [bleConn, setBleConn] = useState<{
    leftConnected: boolean;
    rightConnected: boolean;
  }>(() => getSharedPipoBle().getConnectionState());
  const [connectingSlot, setConnectingSlot] = useState<BandSlot | null>(null);
  const [autoBle, setAutoBle] = useState<boolean>(() =>
    getSharedPipoBle().getAutoConnectEnabled()
  );
  const bleActive = bleConn.leftConnected || bleConn.rightConnected;
  const focusedIdxRef = useRef(0);
  useEffect(() => {
    focusedIdxRef.current = focusedIdx;
  }, [focusedIdx]);

  const openGame = useCallback(
    (game: GameMenuItem) => {
      if (onSelectGame) {
        onSelectGame(game);
      } else {
        setSelectedGame(game);
      }
    },
    [onSelectGame]
  );

  // Preload model 3D karakter di background agar lobby Objection langsung tampil 3D tanpa jeda
  useEffect(() => {
    preloadChibiCharacters();
  }, []);

  // Scroll focused card into center smoothly when changed via motion controller or keyboard
  const scrollToCard = useCallback((idx: number) => {
    const el = scrollRef.current;
    const card = cardRefs.current[idx];
    if (!el || !card) return;
    const desired =
      card.offsetLeft - el.clientWidth / 2 + card.clientWidth / 2;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    targetScrollRef.current = Math.max(0, Math.min(maxScroll, desired));
  }, []);

  // Motion controller navigation (PIPO-1 / PIPO-2):
  // - 2x Tap (< 360ms) = pindah ke game berikutnya
  // - 1x Tap = klik / buka game yang sedang disorot
  // - Ayun/putar kiri-kanan = geser pilihan game
  useEffect(() => {
    const ble = getSharedPipoBle();
    const mountedAt = Date.now();
    const prevTouch: Record<BandSlot, boolean> = { "PIPO-1": false, "PIPO-2": false };
    const lastTapAt: Record<BandSlot, number> = { "PIPO-1": 0, "PIPO-2": 0 };
    const singleTapTimer: Record<BandSlot, number | null> = {
      "PIPO-1": null,
      "PIPO-2": null,
    };
    const lastNavAt: Record<BandSlot, number> = { "PIPO-1": 0, "PIPO-2": 0 };
    const navArmed: Record<BandSlot, boolean> = { "PIPO-1": true, "PIPO-2": true };

    const unsubConn = ble.subscribeConnection((st) => {
      setBleConn({
        leftConnected: st.leftConnected,
        rightConnected: st.rightConnected,
      });
    });

    const unsubData = ble.subscribeData((slot, sample) => {
      const now = Date.now();
      const touchEdge = sample.touch && !prevTouch[slot];
      prevTouch[slot] = sample.touch;

      if (now - mountedAt < 500) return;

      if (touchEdge) {
        if (now - lastTapAt[slot] < 360 && singleTapTimer[slot] !== null) {
          // 2x Tap -> pindah ke game berikutnya
          window.clearTimeout(singleTapTimer[slot]!);
          singleTapTimer[slot] = null;
          lastTapAt[slot] = 0;
          const next = (focusedIdxRef.current + 1) % GAME_ITEMS.length;
          focusedIdxRef.current = next;
          setFocusedIdx(next);
          scrollToCard(next);
          void ble.sendCommand(slot, "HAPTIC:ms:60");
          return;
        } else {
          // 1x Tap -> tunggu 370ms, jika bukan double tap maka klik / buka game
          lastTapAt[slot] = now;
          singleTapTimer[slot] = window.setTimeout(() => {
            singleTapTimer[slot] = null;
            const game = GAME_ITEMS[focusedIdxRef.current];
            if (game) {
              void ble.sendCommand(slot, "HAPTIC:ms:140");
              openGame(game);
            }
          }, 370);
          return;
        }
      }

      // Bonus: ayun / putar pergelangan kiri-kanan juga bisa geser pilihan game
      const turnRate =
        Math.abs(sample.gz) >= Math.abs(sample.gy) ? sample.gz : sample.gy;
      if (Math.abs(turnRate) < 22) {
        navArmed[slot] = true;
      }
      if (navArmed[slot] && now - lastNavAt[slot] > 360) {
        if (turnRate < -60) {
          lastNavAt[slot] = now;
          navArmed[slot] = false;
          const next = Math.min(GAME_ITEMS.length - 1, focusedIdxRef.current + 1);
          focusedIdxRef.current = next;
          setFocusedIdx(next);
          scrollToCard(next);
          void ble.sendCommand(slot, "HAPTIC:ms:60");
        } else if (turnRate > 60) {
          lastNavAt[slot] = now;
          navArmed[slot] = false;
          const next = Math.max(0, focusedIdxRef.current - 1);
          focusedIdxRef.current = next;
          setFocusedIdx(next);
          scrollToCard(next);
          void ble.sendCommand(slot, "HAPTIC:ms:60");
        }
      }
    });

    return () => {
      if (singleTapTimer["PIPO-1"] !== null) window.clearTimeout(singleTapTimer["PIPO-1"]);
      if (singleTapTimer["PIPO-2"] !== null) window.clearTimeout(singleTapTimer["PIPO-2"]);
      unsubConn();
      unsubData();
    };
  }, [openGame, scrollToCard]);

  // Keyboard navigation fallback (ArrowLeft / ArrowRight / Enter)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (selectedGame || profileOpen) return;
      if (e.key === "ArrowRight") {
        const next = Math.min(GAME_ITEMS.length - 1, focusedIdxRef.current + 1);
        setFocusedIdx(next);
        scrollToCard(next);
      } else if (e.key === "ArrowLeft") {
        const next = Math.max(0, focusedIdxRef.current - 1);
        setFocusedIdx(next);
        scrollToCard(next);
      } else if (e.key === "Enter") {
        const game = GAME_ITEMS[focusedIdxRef.current];
        if (game) openGame(game);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openGame, profileOpen, scrollToCard, selectedGame]);

  // Smooth horizontal scroll mengikuti posisi kursor
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let rafId = 0;
    const animate = () => {
      const current = el.scrollLeft;
      const target = targetScrollRef.current;
      const diff = target - current;
      if (Math.abs(diff) > 0.5) {
        el.scrollLeft = current + diff * 0.1;
      }
      rafId = requestAnimationFrame(animate);
    };
    rafId = requestAnimationFrame(animate);

    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    if (selectedGame || profileOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;

    // Area nyaman 12%..88% agar mudah mencapai kartu paling kiri & paling kanan
    const ratio = (e.clientX / window.innerWidth - 0.12) / 0.76;
    const clamped = Math.max(0, Math.min(1, ratio));
    targetScrollRef.current = clamped * maxScroll;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      targetScrollRef.current = Math.max(
        0,
        Math.min(maxScroll, targetScrollRef.current + e.deltaY)
      );
    }
  };

  return (
    <main
      onMouseMove={handleMouseMove}
      className="relative select-none overflow-hidden flex flex-col"
      style={{
        width: "100vw",
        height: "100vh",
        backgroundColor: "#FFF2D8",
      }}
    >
      {/* Top Bar: Logo PiPo (kiri) + Lingkaran profil oranye (kanan) */}
      <header
        className="w-full flex items-center justify-between shrink-0"
        style={{ padding: "22px 34px 10px 34px" }}
      >
        <img
          src="/assets/logo-pipo.webp"
          alt="Logo PiPo"
          style={{ width: 155, height: "auto" }}
          className="select-none"
        />

        <div className="relative flex items-center gap-3">
          {bleActive && (
            <div
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-display text-xs font-bold"
              style={{
                backgroundColor: "#E9F8E5",
                color: "#15803D",
                border: "2px solid #22C55E",
              }}
            >
              <BluetoothConnected className="w-3.5 h-3.5" />
              PIPO Aktif · 2x Tap Pindah · 1x Tap Pilih
            </div>
          )}

          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            aria-label="Profil pemain"
            className="cursor-pointer transition-transform hover:scale-[1.03] active:scale-95 flex items-center gap-2.5 pl-3.5 pr-1.5 py-1.5 shadow-sm"
            style={{
              borderRadius: "9999px",
              backgroundColor: "#FFFFFF",
              border: "3px solid #FF8C00",
            }}
          >
            <div className="text-right leading-tight hidden sm:block">
              <div
                className="font-display font-extrabold truncate max-w-[130px]"
                style={{ color: "#FF8C00", fontSize: 15 }}
              >
                {playerName}
              </div>
              <div
                className="font-display font-semibold truncate max-w-[130px]"
                style={{ color: "#B57128", fontSize: 11 }}
              >
                {character === "dirga" ? "Dirga" : "Nita"}
                {playerClass ? ` · ${playerClass}` : ""}
              </div>
            </div>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: "9999px",
                backgroundColor: "#FF8C00",
                border: "2.5px solid #FF8C00",
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <img
                src={
                  character === "dirga"
                    ? "/assets/boychara-1.webp"
                    : "/assets/girlchara-1.webp"
                }
                alt={playerName}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: "scale(1.25)",
                }}
              />
            </div>
          </button>

          {profileOpen && (
            <div
              className="animate-pop-in"
              style={{
                position: "absolute",
                top: 72,
                right: 0,
                width: 240,
                borderRadius: 22,
                backgroundColor: "#FFFFFF",
                border: "3px solid #FF8C00",
                padding: 16,
                zIndex: 50,
                boxShadow: "0 12px 28px rgba(255, 140, 0, 0.16)",
              }}
            >
              <div className="flex items-center gap-3 mb-3">
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 14,
                    backgroundColor: "#FFEED2",
                    overflow: "hidden",
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={
                      character === "dirga"
                        ? "/assets/boychara-1.webp"
                        : "/assets/girlchara-1.webp"
                    }
                    alt={character}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      transform: "scale(1.25)",
                    }}
                  />
                </div>
                <div className="min-w-0">
                  <div
                    className="font-display font-extrabold truncate"
                    style={{ color: "#FF8C00", fontSize: 17 }}
                  >
                    {playerName}
                  </div>
                  <div
                    className="font-display font-semibold truncate"
                    style={{ color: "#B57128", fontSize: 12 }}
                  >
                    {character === "dirga" ? "Dirga" : "Nita"}
                    {playerClass ? ` · ${playerClass}` : ""}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div
                  className="rounded-xl p-2 flex flex-col gap-1.5"
                  style={{
                    backgroundColor: "#FFF8EB",
                    border: "2px solid #F6D8AE",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="font-display font-extrabold"
                      style={{ fontSize: 11, color: "#B57128" }}
                    >
                      Gelang BLE
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !autoBle;
                        setAutoBle(next);
                        getSharedPipoBle().setAutoConnectEnabled(next);
                      }}
                      className="font-display font-bold cursor-pointer rounded-full px-2 py-0.5"
                      style={{
                        fontSize: 10,
                        backgroundColor: autoBle ? "#E9F8E5" : "#EFECE9",
                        color: autoBle ? "#15803D" : "#5B2B2C",
                        border: `1.5px solid ${autoBle ? "#22C55E" : "#C9B9AD"}`,
                      }}
                    >
                      Auto: {autoBle ? "ON" : "OFF"}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["PIPO-1", "PIPO-2"] as const).map((slot) => {
                      const connected =
                        slot === "PIPO-1"
                          ? bleConn.leftConnected
                          : bleConn.rightConnected;
                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={connectingSlot === slot}
                          onClick={async () => {
                            const ble = getSharedPipoBle();
                            if (connected) {
                              ble.disconnect(slot);
                              return;
                            }
                            setConnectingSlot(slot);
                            try {
                              await ble.connect(slot);
                            } catch {
                              // User cancelled or BLE unavailable
                            } finally {
                              setConnectingSlot(null);
                            }
                          }}
                          className="font-display font-bold cursor-pointer rounded-lg px-2 py-1 text-center disabled:opacity-60"
                          style={{
                            fontSize: 11,
                            backgroundColor: connected ? "#E9F8E5" : "#FFFFFF",
                            color: connected ? "#15803D" : "#FF8C00",
                            border: `1.5px solid ${connected ? "#22C55E" : "#FF8C00"}`,
                          }}
                        >
                          {connectingSlot === slot
                            ? "..."
                            : connected
                            ? `${slot} OK`
                            : slot}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {onRecalibrate && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onRecalibrate();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 font-display font-bold cursor-pointer transition-colors hover:bg-[#FFF3DC]"
                    style={{
                      borderRadius: 12,
                      border: "2px solid #FF8C00",
                      padding: "8px 12px",
                      fontSize: 13,
                      color: "#FF8C00",
                      backgroundColor: "#FFFFFF",
                    }}
                  >
                    <SlidersHorizontal className="w-4 h-4" /> Kalibrasi Ulang
                    {calibration ? ` (${calibration.threshold}g)` : ""}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onChangeCharacter();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 font-display font-bold cursor-pointer transition-colors hover:bg-[#FFF3DC]"
                  style={{
                    borderRadius: 12,
                    border: "2px solid #FF8C00",
                    padding: "8px 12px",
                    fontSize: 13,
                    color: "#FF8C00",
                    backgroundColor: "#FFFFFF",
                  }}
                >
                  <RefreshCw className="w-4 h-4" /> Ganti Karakter
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onLogout();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 font-display font-bold cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    borderRadius: 12,
                    padding: "8px 12px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    backgroundColor: "#FF8C00",
                  }}
                >
                  <LogOut className="w-4 h-4" /> Keluar
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Area Carousel Kartu Game Horizontal (scroll mengikuti kursor) */}
      <section className="relative flex-1 flex items-center w-full min-h-0">
        <div
          ref={scrollRef}
          onWheel={handleWheel}
          className="no-scrollbar flex items-center w-full overflow-x-auto"
          style={{
            gap: "clamp(44px, 5vw, 72px)",
            paddingLeft: "clamp(48px, 7vw, 110px)",
            paddingRight: "clamp(72px, 9vw, 140px)",
            paddingTop: 54,
            paddingBottom: 96,
          }}
        >
          {GAME_ITEMS.map((game, idx) => {
            const isFocused = focusedIdx === idx;
            return (
              <button
                key={game.id}
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                type="button"
                onMouseEnter={() => setFocusedIdx(idx)}
                onClick={() => openGame(game)}
                aria-label={game.title}
                className="relative shrink-0 cursor-pointer transition-transform duration-300 ease-out hover:-translate-y-2 hover:scale-[1.03] active:scale-[0.98] focus:outline-none"
                style={{
                  height: "clamp(370px, 60vh, 510px)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  transform: isFocused ? "translateY(-8px) scale(1.04)" : undefined,
                }}
              >
                <div
                  style={{
                    height: "100%",
                    aspectRatio: "3 / 4.2",
                    borderRadius: 28,
                    border: "6px solid #FF8C00",
                    overflow: "hidden",
                    backgroundColor: "#FFEED2",
                    boxShadow: isFocused
                      ? "0 16px 32px rgba(255, 140, 0, 0.34)"
                      : "0 10px 22px rgba(173, 102, 24, 0.16)",
                  }}
                >
                  <img
                    src={game.image}
                    alt={game.title}
                    draggable={false}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                </div>

                {/* Badge 1P / 2P menimpa sudut kanan atas border */}
                <img
                  src={game.playerBadge}
                  alt=""
                  draggable={false}
                  className="pointer-events-none select-none absolute z-20"
                  style={{
                    top: "-4%",
                    right: "-4%",
                    height: "clamp(38px, 5.5vh, 52px)",
                    width: "auto",
                    maxWidth: "none",
                  }}
                />

                {/* Teks Judul Game menimpa sudut kanan bawah border persis seperti Figma */}
                <img
                  src={game.titleImage}
                  alt={game.title}
                  draggable={false}
                  className="pointer-events-none select-none absolute z-20"
                  style={{
                    bottom: "-25%",
                    right: "-25%",
                    width: "74%",
                    height: "auto",
                    maxWidth: "none",
                  }}
                />
              </button>
            );
          })}
        </div>
      </section>

      {/* Modal preview saat kartu game diklik */}
      {selectedGame && (
        <div
          onClick={() => setSelectedGame(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            backgroundColor: "rgba(62, 39, 18, 0.42)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-pop-in flex flex-col items-center text-center"
            style={{
              width: "100%",
              maxWidth: 420,
              borderRadius: 28,
              backgroundColor: "#FFF8EB",
              border: "4px solid #FF8C00",
              padding: 24,
              position: "relative",
              boxShadow: "0 20px 44px rgba(62, 39, 18, 0.25)",
            }}
          >
            <button
              type="button"
              onClick={() => setSelectedGame(null)}
              aria-label="Tutup"
              className="cursor-pointer flex items-center justify-center"
              style={{
                position: "absolute",
                top: 14,
                right: 14,
                width: 36,
                height: 36,
                borderRadius: 12,
                backgroundColor: "#FFEED2",
                color: "#FF8C00",
              }}
            >
              <X className="w-5 h-5" />
            </button>

            <img
              src={selectedGame.image}
              alt={selectedGame.title}
              style={{
                height: 260,
                width: "auto",
                display: "block",
                marginBottom: 14,
              }}
            />

            <p
              className="font-display font-medium"
              style={{ fontSize: 15, color: "#8A4600", lineHeight: 1.4 }}
            >
              {selectedGame.desc}
            </p>

            <button
              type="button"
              onClick={() => setSelectedGame(null)}
              className="mt-5 w-full font-display font-extrabold cursor-pointer transition-opacity hover:opacity-90"
              style={{
                height: 50,
                borderRadius: 16,
                backgroundColor: "#FF8C00",
                color: "#FFFFFF",
                fontSize: 18,
              }}
            >
              Segera Hadir!
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
