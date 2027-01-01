"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Bluetooth, BluetoothConnected, Check, Play } from "lucide-react";
import { ChibiCharacterCanvas } from "./ChibiCharacterCanvas";
import { SelectedCharacterId } from "./CharacterSelectScreen";
import {
  BandSlot,
  getSharedPipoBle,
  isWebBluetoothSupported,
} from "@/lib/pipo-ble";

interface ObjectionSetupScreenProps {
  gameTitle?: string;
  playerName?: string;
  playerCharacter?: SelectedCharacterId;
  onBack: () => void;
  onStartGame: (players: {
    p1Ready: boolean;
    p2Ready: boolean;
    p1Character: SelectedCharacterId;
    p2Character: SelectedCharacterId;
  }) => void;
}

function OutlinedStatus({ ready }: { ready: boolean }) {
  return (
    <span
      className="font-display font-extrabold leading-none select-none block tracking-tight transition-all duration-200"
      style={{
        fontSize: "clamp(26px, 3vw, 38px)",
        color: ready ? "#4CAF50" : "#FF9F43",
        WebkitTextStroke: ready ? "6px #255D28" : "6px #7E4133",
        paintOrder: "stroke fill",
      }}
    >
      {ready ? "Ready!" : "Unready"}
    </span>
  );
}

export function ObjectionSetupScreen({
  gameTitle = "Objection!",
  playerName = "Player 1",
  playerCharacter = "dirga",
  onBack,
  onStartGame,
}: ObjectionSetupScreenProps) {
  const [p1Ready, setP1Ready] = useState(false);
  const [p2Ready, setP2Ready] = useState(false);
  const [bleConn, setBleConn] = useState({ leftConnected: false, rightConnected: false });
  const [connectingSlot, setConnectingSlot] = useState<BandSlot | null>(null);

  const p1Character: SelectedCharacterId = playerCharacter;
  const p2Character: SelectedCharacterId =
    playerCharacter === "dirga" ? "nita" : "dirga";

  const bothReady = p1Ready && p2Ready;
  const readyRef = useRef({ p1Ready, p2Ready });
  readyRef.current = { p1Ready, p2Ready };

  // Motion controller support (PIPO-1 = Player 1, PIPO-2 = Player 2)
  useEffect(() => {
    const ble = getSharedPipoBle();
    setBleConn(ble.getConnectionState());

    const mountedAt = Date.now();
    const lastTrigger: Record<BandSlot, number> = {
      "PIPO-1": 0,
      "PIPO-2": 0,
    };
    const lastTouchAt: Record<BandSlot, number> = {
      "PIPO-1": 0,
      "PIPO-2": 0,
    };
    const prevTouch: Record<BandSlot, boolean> = {
      "PIPO-1": false,
      "PIPO-2": false,
    };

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

      // Abaikan paket awal 600ms setelah masuk lobby agar tidak langsung auto-ready
      if (now - mountedAt < 600) return;

      // 2x tap cepat (< 450ms) pada salah satu gelang = langsung START saat keduanya Ready!
      if (touchEdge) {
        if (now - lastTouchAt[slot] < 450) {
          lastTouchAt[slot] = 0;
          const cur = readyRef.current;
          if (cur.p1Ready && cur.p2Ready) {
            void ble.sendCommand(slot, "HAPTIC:ms:160");
            onStartGame({
              p1Ready: true,
              p2Ready: true,
              p1Character,
              p2Character,
            });
            return;
          }
        } else {
          lastTouchAt[slot] = now;
        }
      }

      if (now - lastTrigger[slot] < 700) return;

      // Hitung percepatan dinamis murni (selalu ~0g saat diam di sudut miring apa pun)
      const totalAccel = Math.sqrt(
        sample.ax * sample.ax + sample.ay * sample.ay + sample.az * sample.az
      );
      const dynamicAccel = Math.abs(totalAccel - 1.0);

      // Hanya trigger saat sensor sentuh TTP223 disentuh ATAU ayunan/ketukan nyata (> 0.95g)
      if (!touchEdge && dynamicAccel < 0.95) return;

      lastTrigger[slot] = now;
      void ble.sendCommand(slot, "HAPTIC:ms:120");

      if (slot === "PIPO-1") {
        setP1Ready((v) => !v);
      } else {
        setP2Ready((v) => !v);
      }
    });

    return () => {
      unsubConn();
      unsubData();
    };
  }, [onStartGame, p1Character, p2Character]);

  const handleQuickConnect = async (slot: BandSlot) => {
    if (!isWebBluetoothSupported() || connectingSlot) return;
    setConnectingSlot(slot);
    try {
      await getSharedPipoBle().connect(slot);
    } catch {
      // User cancelled or BLE unavailable
    } finally {
      setConnectingSlot(null);
    }
  };

  // Shortcut keyboard untuk demo cepat (1/A = P1, 2/L = P2, Enter = Mulai saat keduanya siap)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "1" || k === "a") {
        setP1Ready((v) => !v);
      } else if (k === "2" || k === "l") {
        setP2Ready((v) => !v);
      } else if (k === "enter" && p1Ready && p2Ready) {
        onStartGame({ p1Ready, p2Ready, p1Character, p2Character });
      } else if (k === "escape") {
        onBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, onStartGame, p1Character, p1Ready, p2Character, p2Ready]);

  const renderSlot = (opts: {
    label: string;
    subName: string;
    character: SelectedCharacterId;
    ready: boolean;
    onToggle: () => void;
    hotkey: string;
  }) => {
    const { label, subName, character, ready, onToggle, hotkey } = opts;

    return (
      <div className="flex flex-col items-center justify-center flex-1 max-w-[360px]">
        {/* Area 3D Character + Label Status Unready/Ready */}
        <div
          className="relative flex items-center justify-center"
          style={{
            width: "clamp(200px, 24vw, 290px)",
            height: "clamp(210px, 34vh, 310px)",
          }}
        >
          <ChibiCharacterCanvas character={character} ready={ready} />

          {/* Badge Unready / Ready! menimpa tepi bawah karakter */}
          <div
            style={{
              position: "absolute",
              bottom: -6,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 20,
              whiteSpace: "nowrap",
            }}
          >
            <OutlinedStatus ready={ready} />
          </div>
        </div>

        {/* Kotak Dashed "Tap Ur Swoosh!" */}
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={ready}
          aria-label={`${label} ${ready ? "batal siap" : "siap bermain"}`}
          className="group cursor-pointer transition-all duration-200 hover:scale-[1.04] active:scale-[0.97] flex flex-col items-center justify-center"
          style={{
            marginTop: 22,
            width: "clamp(165px, 16vw, 210px)",
            height: "clamp(108px, 16vh, 132px)",
            borderRadius: 24,
            border: ready
              ? "3.5px solid #4CAF50"
              : "3.5px dashed #FF9933",
            backgroundColor: ready ? "#E9F8E5" : "#FFF8EC",
            boxShadow: ready
              ? "0 8px 20px rgba(76, 175, 80, 0.2)"
              : "0 4px 12px rgba(255, 140, 0, 0.08)",
          }}
        >
          {ready ? (
            <div className="flex flex-col items-center gap-1">
              <div
                className="flex items-center justify-center rounded-full"
                style={{
                  width: 34,
                  height: 34,
                  backgroundColor: "#4CAF50",
                  color: "#FFFFFF",
                }}
              >
                <Check className="w-5 h-5 stroke-[3]" />
              </div>
              <span
                className="font-display font-extrabold"
                style={{ fontSize: 20, color: "#2E7D32", lineHeight: 1.1 }}
              >
                Siap!
              </span>
            </div>
          ) : (
            <span
              className="font-display font-extrabold text-center leading-[1.12]"
              style={{
                fontSize: "clamp(20px, 2vw, 26px)",
                color: "#FFA142",
              }}
            >
              Tap Ur
              <br />
              Swoosh!
            </span>
          )}
        </button>

        {/* Label Player 1 / Player 2 */}
        <div
          className="font-display font-extrabold mt-4 tracking-tight text-center"
          style={{
            fontSize: "clamp(22px, 2.2vw, 30px)",
            color: ready ? "#4CAF50" : "#FFA84C",
          }}
        >
          {label}
        </div>
        <div
          className="font-display font-semibold text-xs mt-0.5"
          style={{ color: "#B87C44", opacity: 0.85 }}
        >
          {subName} · Tekan tombol {hotkey} / klik kotak
        </div>
      </div>
    );
  };

  return (
    <main
      className="relative select-none overflow-hidden flex flex-col justify-between"
      style={{
        width: "100vw",
        height: "100vh",
        backgroundColor: "#FFF2D8",
        padding: "20px 28px 26px 28px",
      }}
    >
      {/* Tombol Kembali (kiri atas sesuai referensi UI) */}
      <header className="w-full flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Kembali ke menu game"
          className="cursor-pointer transition-transform hover:scale-105 active:scale-95 flex items-center justify-center"
          style={{
            width: 48,
            height: 48,
            borderRadius: "9999px",
            backgroundColor: "#FFAD5C",
            border: "3px solid #7E4133",
            color: "#7E4133",
            boxShadow: "0 4px 0 rgba(126, 65, 51, 0.18)",
          }}
        >
          <ArrowLeft className="w-6 h-6 stroke-[2.8]" />
        </button>

        <div
          className="font-display font-extrabold tracking-tight"
          style={{ fontSize: "clamp(18px, 2vw, 24px)", color: "#FF8C00" }}
        >
          {gameTitle}
        </div>

        {/* Spacer agar judul tetap di tengah */}
        <div style={{ width: 48 }} />
      </header>

      {/* Area Tengah: Player 1 vs Player 2 */}
      <section className="flex-1 min-h-0 w-full max-w-[1040px] mx-auto flex flex-col sm:flex-row items-center justify-around gap-8 sm:gap-12">
        {renderSlot({
          label: "Player 1",
          subName: playerName,
          character: p1Character,
          ready: p1Ready,
          onToggle: () => setP1Ready((v) => !v),
          hotkey: "1",
        })}

        {renderSlot({
          label: "Player 2",
          subName: p2Character === "dirga" ? "Dirga" : "Nita",
          character: p2Character,
          ready: p2Ready,
          onToggle: () => setP2Ready((v) => !v),
          hotkey: "2",
        })}
      </section>

      {/* Tombol Mulai + status koneksi BLE PIPO-1 & PIPO-2 */}
      <footer className="w-full flex flex-col items-center justify-center gap-2 shrink-0" style={{ minHeight: 74 }}>
        {bothReady ? (
          <button
            type="button"
            onClick={() =>
              onStartGame({ p1Ready, p2Ready, p1Character, p2Character })
            }
            className="animate-pop-in cursor-pointer transition-transform hover:scale-[1.04] active:scale-[0.97] inline-flex items-center gap-2.5 font-display font-extrabold text-white shadow-md"
            style={{
              height: 54,
              paddingLeft: 34,
              paddingRight: 34,
              borderRadius: 20,
              backgroundColor: "#FF8C00",
              border: "3px solid #7E4133",
              fontSize: 21,
              boxShadow: "0 5px 0 rgba(126, 65, 51, 0.28)",
            }}
          >
            <Play className="w-5 h-5 fill-white" /> MULAI {gameTitle.toUpperCase()}
          </button>
        ) : (
          <p
            className="font-display font-semibold text-sm text-center"
            style={{ color: "#C48445" }}
          >
            Sentuh logo / ayun gelang <strong>PIPO-1</strong> &amp; <strong>PIPO-2</strong> atau klik <strong>Tap Ur Swoosh!</strong> untuk bersiap
          </p>
        )}

        {isWebBluetoothSupported() && (
          <div className="flex items-center gap-2">
            {(["PIPO-1", "PIPO-2"] as BandSlot[]).map((slot) => {
              const connected =
                slot === "PIPO-1" ? bleConn.leftConnected : bleConn.rightConnected;
              const busy = connectingSlot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleQuickConnect(slot)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-display text-xs font-bold cursor-pointer transition-colors"
                  style={{
                    backgroundColor: connected ? "#E9F8E5" : "#FFF8EC",
                    color: connected ? "#15803D" : "#FF8C00",
                    border: connected
                      ? "1.5px solid #22C55E"
                      : "1.5px solid rgba(255,140,0,0.6)",
                  }}
                >
                  {connected ? (
                    <>
                      <BluetoothConnected className="w-3.5 h-3.5" /> {slot}: Terhubung
                    </>
                  ) : (
                    <>
                      <Bluetooth className="w-3.5 h-3.5" />{" "}
                      {busy ? `Menghubungkan ${slot}...` : `Hubungkan ${slot}`}
                    </>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </footer>
    </main>
  );
}
