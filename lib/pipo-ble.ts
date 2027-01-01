"use client";

export type BandSlot = "PIPO-1" | "PIPO-2";
export type PipoBleEvent = "CAL_DONE" | "CAL_ERR";

export interface SensorSample {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
  touch: boolean;
  timestamp: number;
}

export interface CalibrationResult {
  threshold: number;
  peakAccel: number;
  sensitivityLabel: string;
  mode: "ble" | "simulation";
  calibratedAt: number;
  offsets: {
    "PIPO-1": { ax: number; ay: number; az: number; gx: number; gy: number; gz: number };
    "PIPO-2": { ax: number; ay: number; az: number; gx: number; gy: number; gz: number };
  };
}

// Nordic UART Service (NUS) UUIDs for ESP32-C3 SuperMini
const NUS_SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX_CHAR_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // Write to ESP32
const NUS_TX_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // Notify from ESP32

const STORAGE_KEY = "pipo_calibration_v1";

export function createZeroSample(): SensorSample {
  return {
    ax: 0,
    ay: 0,
    az: 1,
    gx: 0,
    gy: 0,
    gz: 0,
    touch: false,
    timestamp: Date.now(),
  };
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

export function saveCalibrationData(data: CalibrationResult): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(data);
    window.sessionStorage.setItem(STORAGE_KEY, serialized);
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCalibrationData(): CalibrationResult | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      window.sessionStorage.getItem(STORAGE_KEY) ??
      window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CalibrationResult;
  } catch {
    return null;
  }
}

/**
 * Parses a little-endian binary sensor packet from ESP32-C3 MPU6050 + TTP223:
 * - 13-byte (legacy v1): ±2g (/ 16384.0) & ±250°/s (/ 131.0)
 * - 14-byte (v2, offset 13 === 2): ±8g (/ 4096.0) & ±1000°/s (/ 32.8)
 */
function parseBinarySensorPacket(view: DataView): SensorSample {
  const isV2 = view.byteLength === 14 && view.getUint8(13) === 2;
  const accelDiv = isV2 ? 4096.0 : 16384.0;
  const gyroDiv = isV2 ? 32.8 : 131.0;
  return {
    ax: view.getInt16(0, true) / accelDiv,
    ay: view.getInt16(2, true) / accelDiv,
    az: view.getInt16(4, true) / accelDiv,
    gx: view.getInt16(6, true) / gyroDiv,
    gy: view.getInt16(8, true) / gyroDiv,
    gz: view.getInt16(10, true) / gyroDiv,
    touch: view.getUint8(12) === 1,
    timestamp: Date.now(),
  };
}

interface BleCharacteristic {
  value?: DataView;
  startNotifications: () => Promise<BleCharacteristic>;
  writeValue: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  addEventListener: (type: string, listener: EventListener) => void;
}

interface BleService {
  getCharacteristic: (uuid: string) => Promise<BleCharacteristic>;
}

interface BleGattServer {
  connected: boolean;
  connect: () => Promise<BleGattServer>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BleService>;
}

interface BleDevice {
  name?: string;
  gatt?: BleGattServer;
  addEventListener: (type: string, listener: EventListener) => void;
  watchAdvertisements?: (options?: { signal?: AbortSignal }) => Promise<void>;
}

interface BleNavigator extends Navigator {
  bluetooth: {
    requestDevice: (options: {
      filters?: Array<{ namePrefix?: string; services?: string[] }>;
      optionalServices?: string[];
    }) => Promise<BleDevice>;
    getDevices?: () => Promise<BleDevice[]>;
  };
}

interface ConnectedBand {
  device: BleDevice;
  rxChar: BleCharacteristic | null;
  txChar: BleCharacteristic | null;
  buffer: string;
}

export type BleDataListener = (slot: BandSlot, sample: SensorSample) => void;
export type BleEventListener = (
  slot: BandSlot,
  event: PipoBleEvent,
  rawText: string
) => void;
export type BleConnectionListener = (state: {
  leftConnected: boolean;
  rightConnected: boolean;
  disconnectedSlot?: BandSlot;
}) => void;

export class PipoBleManager {
  private bands: Partial<Record<BandSlot, ConnectedBand>> = {};
  private rememberedDevices: Partial<Record<BandSlot, BleDevice>> = {};
  private manualDisconnect = new Set<BandSlot>();
  private reconnecting = new Set<BandSlot>();
  private connectingSlots = new Set<BandSlot>();
  private boundDisconnectDevices = new WeakSet<BleDevice>();
  private boundTxChars = new WeakSet<BleCharacteristic>();
  private watchedDevices = new WeakSet<BleDevice>();
  private autoConnectEnabled = true;
  private autoRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private autoReconnectInFlight = false;
  private onData?: BleDataListener;
  private onEvent?: BleEventListener;
  private onDisconnect?: (slot: BandSlot) => void;

  private dataListeners = new Set<BleDataListener>();
  private eventListeners = new Set<BleEventListener>();
  private connectionListeners = new Set<BleConnectionListener>();

  constructor(callbacks?: {
    onData?: BleDataListener;
    onEvent?: BleEventListener;
    onDisconnect?: (slot: BandSlot) => void;
  }) {
    this.onData = callbacks?.onData;
    this.onEvent = callbacks?.onEvent;
    this.onDisconnect = callbacks?.onDisconnect;
  }

  isConnected(slot: BandSlot): boolean {
    return Boolean(this.bands[slot]?.device.gatt?.connected);
  }

  getConnectionState(): { leftConnected: boolean; rightConnected: boolean } {
    return {
      leftConnected: this.isConnected("PIPO-1"),
      rightConnected: this.isConnected("PIPO-2"),
    };
  }

  subscribeData(listener: BleDataListener): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  subscribeEvent(listener: BleEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  subscribeConnection(listener: BleConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  private emitConnection(disconnectedSlot?: BandSlot): void {
    const state = {
      ...this.getConnectionState(),
      disconnectedSlot,
    };
    this.connectionListeners.forEach((cb) => cb(state));
  }

  getAutoConnectEnabled(): boolean {
    return this.autoConnectEnabled;
  }

  setAutoConnectEnabled(enabled: boolean): void {
    this.autoConnectEnabled = enabled;
    if (enabled) {
      this.manualDisconnect.clear();
      void this.autoReconnect();
    } else if (this.autoRetryTimer !== null) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
  }

  async connect(slot: BandSlot): Promise<string> {
    if (!isWebBluetoothSupported()) {
      throw new Error(
        "Browser ini belum mendukung Web Bluetooth. Gunakan Google Chrome atau Microsoft Edge (HTTPS / localhost), atau aktifkan Mode Simulasi."
      );
    }

    const nav = navigator as BleNavigator;
    const device = await nav.bluetooth.requestDevice({
      filters: [{ namePrefix: "PIPO" }],
      optionalServices: [NUS_SERVICE_UUID],
    });

    return this.attachDevice(slot, device);
  }

  private scheduleAutoRetry(delayMs = 3500): void {
    if (typeof window === "undefined" || !this.autoConnectEnabled) return;
    if (this.isConnected("PIPO-1") && this.isConnected("PIPO-2")) return;
    if (this.autoRetryTimer !== null) return;
    this.autoRetryTimer = setTimeout(() => {
      this.autoRetryTimer = null;
      if (typeof document !== "undefined" && document.hidden) {
        this.scheduleAutoRetry(4500);
        return;
      }
      void this.autoReconnect();
    }, delayMs);
  }

  private watchDeviceIfSupported(slot: BandSlot, device: BleDevice): void {
    if (
      this.watchedDevices.has(device) ||
      typeof device.watchAdvertisements !== "function"
    ) {
      return;
    }
    this.watchedDevices.add(device);
    device.addEventListener("advertisementreceived", () => {
      if (
        !this.autoConnectEnabled ||
        this.manualDisconnect.has(slot) ||
        this.isConnected(slot) ||
        this.connectingSlots.has(slot)
      ) {
        return;
      }
      void this.attachDevice(slot, device).catch(() => {});
    });
    void device.watchAdvertisements().catch(() => {
      this.watchedDevices.delete(device);
    });
  }

  /**
   * Automatically connects to previously permitted PIPO-1 / PIPO-2 devices
   * via Chrome's navigator.bluetooth.getDevices() API (no popup).
   * Watches advertisements when supported and keeps a light background retry
   * loop running while any permitted band is still offline.
   */
  async autoReconnect(): Promise<void> {
    if (!this.autoConnectEnabled || !isWebBluetoothSupported()) return;
    if (this.autoReconnectInFlight) return;

    const nav = navigator as BleNavigator;
    if (!nav.bluetooth.getDevices) return;

    this.autoReconnectInFlight = true;
    try {
      const devices = await nav.bluetooth.getDevices();
      const pipoDevices = devices.filter((d) =>
        (d.name ?? "").toUpperCase().startsWith("PIPO")
      );
      if (pipoDevices.length === 0) return;

      let pending = false;
      for (const device of pipoDevices) {
        const name = (device.name ?? "").toUpperCase();
        const slot: BandSlot = name.includes("2") ? "PIPO-2" : "PIPO-1";
        this.rememberedDevices[slot] = device;
        if (this.manualDisconnect.has(slot) || this.isConnected(slot)) {
          continue;
        }
        this.watchDeviceIfSupported(slot, device);
        try {
          await this.attachDevice(slot, device);
        } catch {
          pending = true;
        }
      }

      if (pending) {
        this.scheduleAutoRetry(3500);
      }
    } catch {
      this.scheduleAutoRetry(4500);
    } finally {
      this.autoReconnectInFlight = false;
    }
  }

  private async attachDevice(slot: BandSlot, device: BleDevice): Promise<string> {
    this.manualDisconnect.delete(slot);
    this.rememberedDevices[slot] = device;

    // Avoid re-attaching if this exact device is already connected on this slot
    if (this.bands[slot]?.device === device && device.gatt?.connected) {
      this.emitConnection();
      return device.name ?? slot;
    }

    if (this.connectingSlots.has(slot)) {
      throw new Error(`Sedang menghubungkan ${slot}...`);
    }

    this.connectingSlots.add(slot);
    try {
      const server = await device.gatt?.connect();
      if (!server) {
        throw new Error(`Gagal membuka koneksi GATT ke ${slot}.`);
      }

      const service = await server.getPrimaryService(NUS_SERVICE_UUID);
      const txChar = await service.getCharacteristic(NUS_TX_CHAR_UUID);
      let rxChar: BleCharacteristic | null = null;
      try {
        rxChar = await service.getCharacteristic(NUS_RX_CHAR_UUID);
      } catch {
        rxChar = null;
      }

      const entry: ConnectedBand = {
        device,
        rxChar,
        txChar,
        buffer: "",
      };
      this.bands[slot] = entry;

      if (!this.boundTxChars.has(txChar)) {
        this.boundTxChars.add(txChar);
        const decoder = new TextDecoder();
        txChar.addEventListener("characteristicvaluechanged", (event: Event) => {
          const target = event.target as unknown as BleCharacteristic;
          const view = target?.value;
          if (!view) return;

          // 13-byte (v1: ±2g/±250°/s) or 14-byte (v2: ±8g/±1000°/s) binary packet (~66 Hz)
          if (view.byteLength === 13 || view.byteLength === 14) {
            const sample = parseBinarySensorPacket(view);
            this.onData?.(slot, sample);
            this.dataListeners.forEach((cb) => cb(slot, sample));
            return;
          }

          // Short text event messages (e.g. "CAL_DONE", "CAL_ERR")
          const text = decoder.decode(view).trim();
          if (!text) return;
          if (text.includes("CAL_DONE")) {
            this.onEvent?.(slot, "CAL_DONE", text);
            this.eventListeners.forEach((cb) => cb(slot, "CAL_DONE", text));
          } else if (text.includes("CAL_ERR")) {
            this.onEvent?.(slot, "CAL_ERR", text);
            this.eventListeners.forEach((cb) => cb(slot, "CAL_ERR", text));
          }
        });
      }

      await txChar.startNotifications();

      if (!this.boundDisconnectDevices.has(device)) {
        this.boundDisconnectDevices.add(device);
        device.addEventListener("gattserverdisconnected", () => {
          delete this.bands[slot];
          this.onDisconnect?.(slot);
          this.emitConnection(slot);

          // Auto-reconnect in the background if it wasn't an explicit manual disconnect
          if (
            this.autoConnectEnabled &&
            !this.manualDisconnect.has(slot) &&
            !this.reconnecting.has(slot)
          ) {
            this.reconnecting.add(slot);
            const tryReconnect = async (attempt: number) => {
              if (
                !this.autoConnectEnabled ||
                this.manualDisconnect.has(slot) ||
                this.isConnected(slot)
              ) {
                this.reconnecting.delete(slot);
                return;
              }
              const remembered = this.rememberedDevices[slot];
              if (!remembered) {
                this.reconnecting.delete(slot);
                this.scheduleAutoRetry(3000);
                return;
              }
              try {
                await this.attachDevice(slot, remembered);
                this.reconnecting.delete(slot);
              } catch {
                if (attempt < 5) {
                  setTimeout(() => void tryReconnect(attempt + 1), 800 * (attempt + 1));
                } else {
                  this.reconnecting.delete(slot);
                  this.scheduleAutoRetry(3500);
                }
              }
            };
            setTimeout(() => void tryReconnect(0), 600);
          }
        });
      }

      this.emitConnection();

      // Short haptic confirmation on connect
      await this.sendCommand(slot, "HAPTIC:ms:120");

      return device.name ?? slot;
    } finally {
      this.connectingSlots.delete(slot);
    }
  }

  async sendCommand(slot: BandSlot, command: string): Promise<void> {
    const entry = this.bands[slot];
    if (!entry?.rxChar) return;
    try {
      const payload = new TextEncoder().encode(command);
      if (entry.rxChar.writeValueWithoutResponse) {
        await entry.rxChar.writeValueWithoutResponse(payload);
      } else {
        await entry.rxChar.writeValue(payload);
      }
    } catch {
      // Ignore transient write errors
    }
  }

  async sendCommandAll(command: string): Promise<void> {
    await Promise.all([
      this.sendCommand("PIPO-1", command),
      this.sendCommand("PIPO-2", command),
    ]);
  }

  disconnect(slot: BandSlot): void {
    this.manualDisconnect.add(slot);
    const entry = this.bands[slot];
    if (entry?.device.gatt?.connected) {
      entry.device.gatt.disconnect();
    }
    delete this.bands[slot];
    delete this.rememberedDevices[slot];
    this.emitConnection(slot);
  }

  disconnectAll(): void {
    this.disconnect("PIPO-1");
    this.disconnect("PIPO-2");
  }
}

const globalForPipoBle = globalThis as typeof globalThis & {
  __pipoSharedBle?: PipoBleManager;
};

/**
 * Returns the app-wide persistent BLE manager singleton (survives HMR & page transitions)
 * so PIPO-1 & PIPO-2 stay connected across Calibration, Character Select, Lobby, and Mini-Games.
 */
export function getSharedPipoBle(): PipoBleManager {
  if (!globalForPipoBle.__pipoSharedBle) {
    globalForPipoBle.__pipoSharedBle = new PipoBleManager();
  }
  return globalForPipoBle.__pipoSharedBle;
}
