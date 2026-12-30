// Symulator urządzenia wstrzykiwany do przeglądarki w testach e2e.
//
// W przeciwieństwie do wersji z Vitest (`test/device-emulator.ts`) ta wersja
// działa w kontekście strony i nie może używać `node:zlib`. Dlatego ramki
// protokołu (zlib/DEFLATE, seq, end marker) są wyliczane w Node i przekazywane
// jako base64; strona tylko je odtwarza. Semantykę protokołu pilnują testy
// integracyjne w Node — tutaj chodzi o przepływ UI.

import { deflateSync } from "node:zlib";
import {
  SZ_BLE_PAYLOAD_SIZE,
  SZ_CMD_LIST,
  SZ_CMD_ROTATE,
  SZ_CMD_START_FILE,
  SZ_CMD_STOP,
  SZ_VOL_HIGH_DEFAULT,
  SZ_VOL_LOW_DEFAULT,
  SZ_FREQ_LONG_DEFAULT,
  SZ_FREQ_SHORT_DEFAULT,
  SZ_BEEP_GAP_DEFAULT_MS,
  SZ_BEEP_INTERVAL_DEFAULT_MS,
  SZ_BEEP_LONG_DEFAULT_MS,
  SZ_BEEP_MIN_KMH_DEFAULT,
  SZ_BEEP_SHORT_DEFAULT_MS,
  SZ_WIRE_PROTO,
} from "../src/lib/protocol.ts";
import { crc32 } from "../test/crc32.ts";

export interface E2eTransfer {
  frames: string[]; // base64 ramek danych + end marker
  raw: number;
  comp: number;
  framesCount: number;
  crc: string;
}

export interface E2eDeviceConfig {
  info: Record<string, number | string>;
  list: { name: string; size: number }[];
  transfers: Record<string, E2eTransfer>;
  /** Po ilu ms urządzenie wykonuje komendę; do tego czasu STATUS jest stary. */
  answerDelayMs?: number;
  /** Urządzenie odrzuca każdą trasę (`route err`), jak przy złym CRC. */
  rejectRoute?: boolean;
  /** Odpowiedź na PAIR (parowanie HUD). */
  pairStatus?: string;
  /** Łącze pada po tylu ramkach pierwszego transferu. */
  dropLinkAfterFrames?: number;
  /** Transfer stoi przed pierwszą ramką do `window.__szReleaseTransfer()`. */
  holdTransfer?: boolean;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** Buduje config urządzenia z surowej treści CSV (jednego pliku). */
export function buildDeviceConfig(name: string, csv: string): E2eDeviceConfig {
  const raw = new TextEncoder().encode(csv);
  const comp = new Uint8Array(deflateSync(Buffer.from(raw)));
  const totalFrames = comp.length === 0 ? 0 : Math.ceil(comp.length / SZ_BLE_PAYLOAD_SIZE);
  const frames: string[] = [];
  for (let seq = 0; seq <= totalFrames; seq++) {
    const header = new Uint8Array([
      seq & 0xff,
      (seq >>> 8) & 0xff,
      (seq >>> 16) & 0xff,
      (seq >>> 24) & 0xff,
    ]);
    const payload =
      seq < totalFrames ? comp.slice(seq * SZ_BLE_PAYLOAD_SIZE, (seq + 1) * SZ_BLE_PAYLOAD_SIZE) : new Uint8Array(0);
    const frame = new Uint8Array(header.length + payload.length);
    frame.set(header, 0);
    frame.set(payload, header.length);
    frames.push(toBase64(frame));
  }
  const crc = crc32(raw).toString(16).toUpperCase().padStart(8, "0");
  return {
    info: {
      proto: SZ_WIRE_PROTO,
      fw: "e2e",
      fileCount: 1,
      routeCrc: 0,
      routePoints: 0,
      volLow: SZ_VOL_LOW_DEFAULT,
      volHigh: SZ_VOL_HIGH_DEFAULT,
      freqShort: SZ_FREQ_SHORT_DEFAULT,
      freqLong: SZ_FREQ_LONG_DEFAULT,
      beepShortMs: SZ_BEEP_SHORT_DEFAULT_MS,
      beepLongMs: SZ_BEEP_LONG_DEFAULT_MS,
      beepGapMs: SZ_BEEP_GAP_DEFAULT_MS,
      signalGapMs: SZ_BEEP_INTERVAL_DEFAULT_MS,
      minBeepKmh: SZ_BEEP_MIN_KMH_DEFAULT,
    },
    list: [{ name, size: raw.length }],
    transfers: {
      [name]: { frames, raw: raw.length, comp: comp.length, framesCount: totalFrames, crc },
    },
  };
}

/**
 * Uruchamiane w przeglądarce przez `page.addInitScript`. Podmienia
 * `navigator.bluetooth` na symulator. Musi być samodzielne (bez importów).
 */
export function deviceInitScript(config: E2eDeviceConfig): void {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const toDV = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const b64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  const recordSyncs: string[] = [];
  Object.defineProperty(window, "__szRecordSyncs", { value: recordSyncs, configurable: true });
  // Kolejność zdarzeń widziana przez urządzenie: komendy, trasy, koniec transferu.
  const events: string[] = [];
  Object.defineProperty(window, "__szEvents", { value: events, configurable: true });
  const info = config.info;
  let routeBytes = new Uint8Array(0);
  let dropAfter = config.dropLinkAfterFrames ?? -1;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

  let status = "ok";
  let streaming = false;
  let linked = true;

  const released = new Promise<void>((resolve) => {
    Object.defineProperty(window, "__szReleaseTransfer", { value: resolve, configurable: true });
    if (!config.holdTransfer) resolve();
  });
  const later = (run: () => void) => {
    if (config.answerDelayMs) setTimeout(run, config.answerDelayMs);
    else run();
  };
  const volume = () => `vol low=${info.volLow} high=${info.volHigh}`;
  const freq = () => `freq short=${info.freqShort} long=${info.freqLong}`;
  const timing = () =>
    `timing short=${info.beepShortMs} long=${info.beepLongMs} gap=${info.beepGapMs} interval=${info.signalGapMs}`;
  const settings = [
    { prefix: "SETVOL:LOW:", key: "volLow", min: 0, max: 100, status: volume },
    { prefix: "SETVOL:HIGH:", key: "volHigh", min: 0, max: 100, status: volume },
    { prefix: "SETFREQ:SHORT:", key: "freqShort", min: 600, max: 1500, status: freq },
    { prefix: "SETFREQ:LONG:", key: "freqLong", min: 600, max: 1500, status: freq },
    { prefix: "SETTIMING:SHORT:", key: "beepShortMs", min: 20, max: 200, status: timing },
    { prefix: "SETTIMING:LONG:", key: "beepLongMs", min: 40, max: 500, status: timing },
    { prefix: "SETTIMING:GAP:", key: "beepGapMs", min: 0, max: 500, status: timing },
    { prefix: "SETTIMING:INTERVAL:", key: "signalGapMs", min: 100, max: 5000, status: timing },
    { prefix: "SETMINBEEP:", key: "minBeepKmh", min: 60, max: 120, status: () => `beep min=${info.minBeepKmh}` },
  ];

  const disconnected = () => {
    throw new Error("GATT Server is disconnected. Cannot perform GATT operations.");
  };

  class Characteristic {
    value: DataView | null = null;
    listeners = new Set<(event: { target: Characteristic }) => void>();
    constructor(readonly uuid: string) {}
    async startNotifications() {}
    async readValue(): Promise<DataView> {
      if (!linked) disconnected();
      if (this.uuid === "3f9a0002-7c4e-4b2a-9e11-000000000002") {
        return toDV(encoder.encode(JSON.stringify(info)));
      }
      if (this.uuid === "3f9a0005-7c4e-4b2a-9e11-000000000005") {
        return toDV(encoder.encode(status));
      }
      return toDV(this.value ? new Uint8Array(this.value.buffer, this.value.byteOffset, this.value.byteLength) : new Uint8Array(0));
    }
    async writeValueWithResponse(bytes: Uint8Array): Promise<void> {
      if (!linked) disconnected();
      if (this.uuid === "3f9a0006-7c4e-4b2a-9e11-000000000006") {
        // Porcja: offset u16 LE, długość całości u16 LE, dane.
        const view = toDV(bytes);
        const offset = view.getUint16(0, true);
        const total = view.getUint16(2, true);
        if (offset === 0) routeBytes = new Uint8Array(total);
        routeBytes.set(bytes.slice(4), offset);
        if (offset + bytes.length - 4 < total) return;
        // Ostatnie 4 bajty bloba to jego CRC, czyli tożsamość trasy.
        const crc = toDV(routeBytes).getUint32(total - 4, true);
        const points = toDV(routeBytes).getUint16(10, true);
        const hex = crc.toString(16).toUpperCase().padStart(8, "0");
        events.push(`route points=${points}`);
        later(() => {
          if (config.rejectRoute) {
            status = `route err crc=${hex}`;
            return;
          }
          info.routeCrc = crc;
          info.routePoints = points;
          status = `route ok crc=${hex} points=${points}`;
        });
        return;
      }
      const command = decoder.decode(bytes);
      events.push(command);
      later(() => this.execute(command));
    }
    execute(command: string) {
      const setting = settings.find((entry) => command.startsWith(entry.prefix));
      if (setting) {
        info[setting.key] = clamp(Number(command.slice(setting.prefix.length)), setting.min, setting.max);
        status = setting.status();
      } else if (command === "PAIR") {
        status = "pair wait";
        setTimeout(() => {
          status = config.pairStatus ?? "err:pair-none";
          info.peerMac = status.startsWith("paired ") ? status.slice("paired ".length) : "";
        }, 200);
      } else if (command.startsWith("ROTATE") || command.startsWith("STOP")) {
        streaming = false;
        status = "ok";
      } else if (command.startsWith("SETRECORD:")) {
        recordSyncs.push(command);
        const payload = command.slice("SETRECORD:".length);
        const separator = payload.indexOf(":");
        const tenths = separator < 0 ? payload : payload.slice(0, separator);
        const through = separator < 0 ? "-" : payload.slice(separator + 1);
        status = `record ok ${tenths} ${through}`;
      } else if (command.startsWith("LIST:")) {
        const since = command.slice(5);
        const echo = since || "0";
        let message = `list ${echo}`;
        for (const entry of config.list.filter((entry) => entry.name > since)) {
          message += ` ${entry.name} ${entry.size}`;
        }
        status = message;
      } else if (command.startsWith("START_FILE:")) {
        const name = command.slice("START_FILE:".length);
        const transfer = config.transfers[name];
        if (!transfer) {
          status = `err:open ${name}`;
          return;
        }
        status = `streaming ${name}`;
        streaming = true;
        void (async () => {
          const data = characteristics.get("3f9a0004-7c4e-4b2a-9e11-000000000004")!;
          await released;
          for (const frame of transfer.frames) {
            if (!streaming) return;
            if (dropAfter >= 0 && dropAfter-- === 0) {
              streaming = false;
              dropLink();
              return;
            }
            data.push(frame);
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          events.push(`sent ${name}`);
          status = `done ${name} raw=${transfer.raw} comp=${transfer.comp} frames=${transfer.framesCount} crc=${transfer.crc}`;
          streaming = false;
        })();
      }
    }
    addEventListener(_type: string, listener: (event: { target: Characteristic }) => void) {
      this.listeners.add(listener);
    }
    removeEventListener(_type: string, listener: (event: { target: Characteristic }) => void) {
      this.listeners.delete(listener);
    }
    push(base64Frame: string) {
      const bytes = b64(base64Frame);
      this.value = toDV(bytes);
      for (const listener of [...this.listeners]) listener({ target: this });
    }
  }

  const characteristics = new Map<string, Characteristic>([
    ["3f9a0002-7c4e-4b2a-9e11-000000000002", new Characteristic("3f9a0002-7c4e-4b2a-9e11-000000000002")],
    ["3f9a0003-7c4e-4b2a-9e11-000000000003", new Characteristic("3f9a0003-7c4e-4b2a-9e11-000000000003")],
    ["3f9a0004-7c4e-4b2a-9e11-000000000004", new Characteristic("3f9a0004-7c4e-4b2a-9e11-000000000004")],
    ["3f9a0005-7c4e-4b2a-9e11-000000000005", new Characteristic("3f9a0005-7c4e-4b2a-9e11-000000000005")],
    ["3f9a0006-7c4e-4b2a-9e11-000000000006", new Characteristic("3f9a0006-7c4e-4b2a-9e11-000000000006")],
  ]);

  const service = {
    getCharacteristic: async (uuid: string) => characteristics.get(uuid)!,
  };
  const server = {
    connected: true,
    getPrimaryService: async () => service,
    disconnect: () => {
      linked = false;
      server.connected = false;
    },
  };
  const disconnectListeners = new Set<() => void>();
  const device = {
    gatt: {
      connect: async () => {
        linked = true;
        server.connected = true;
        return server;
      },
      disconnect: () => server.disconnect(),
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === "gattserverdisconnected") disconnectListeners.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type === "gattserverdisconnected") disconnectListeners.delete(listener);
    },
  };

  // Ciche zerwanie łącza (urządzenie wyłączone/poza zasięgiem): PWA dowiaduje
  // się o nim wyłącznie z tego zdarzenia. `disconnect()` z PWA go nie wysyła.
  const dropLink = () => {
    linked = false;
    server.connected = false;
    for (const listener of [...disconnectListeners]) listener();
  };
  Object.defineProperty(window, "__szDisconnectGatt", { value: dropLink, configurable: true });

  Object.defineProperty(navigator, "bluetooth", {
    value: { requestDevice: async () => device, getDevices: async () => [] },
    configurable: true,
  });
}
