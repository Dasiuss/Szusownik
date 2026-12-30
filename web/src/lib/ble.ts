import { db } from "./db.ts";
import { DEVICE_CSV_V2_HEADER } from "./csv.ts";
import { GattQueue } from "./gattQueue.ts";
import { isUtcSampleTimestamp } from "./globalRecord.ts";
import { ROUTE_BLE_CHUNK, ROUTE_BLE_HEADER_SIZE, SZ_UUID_ROUTE } from "./routeProtocol.ts";
import {
  SZ_BEEP_GAP_MAX_MS,
  SZ_BEEP_GAP_MIN_MS,
  SZ_BEEP_INTERVAL_MAX_MS,
  SZ_BEEP_INTERVAL_MIN_MS,
  SZ_BEEP_LONG_MAX_MS,
  SZ_BEEP_LONG_MIN_MS,
  SZ_BEEP_MIN_KMH_MAX,
  SZ_BEEP_MIN_KMH_MIN,
  SZ_BEEP_SHORT_MAX_MS,
  SZ_BEEP_SHORT_MIN_MS,
  SZ_BLE_ACK_BLOCK,
  SZ_BLE_HEADER_SIZE,
  SZ_BLE_LIST_MAX,
  SZ_CMD_ACK,
  SZ_CMD_LIST,
  SZ_CMD_NACK,
  SZ_CMD_PAIR,
  SZ_CMD_ROTATE,
  SZ_CMD_SETFREQ_LONG,
  SZ_CMD_SETFREQ_SHORT,
  SZ_CMD_SETMINBEEP,
  SZ_CMD_SETRECORD,
  SZ_CMD_SETTIMING_GAP,
  SZ_CMD_SETTIMING_INTERVAL,
  SZ_CMD_SETTIMING_LONG,
  SZ_CMD_SETTIMING_SHORT,
  SZ_CMD_SETVOL_HIGH,
  SZ_CMD_SETVOL_LOW,
  SZ_CMD_START_FILE,
  SZ_CMD_STOP,
  SZ_ERR_OPEN,
  SZ_FREQ_MAX_HZ,
  SZ_FREQ_MIN_HZ,
  SZ_ST_ERR,
  SZ_ST_RECORD_OK,
  SZ_UUID_CTRL,
  SZ_UUID_DATA,
  SZ_UUID_INFO,
  SZ_UUID_STAT,
  SZ_UUID_SVC,
} from "./protocol.ts";

// BLE v1 Szusownika — transfer plików (faza C).
// Kontrakt z firmware/src/config/protocol.h i docs/ble-transfer.md:
// zlib/DEFLATE strumieniowo, ramki 244 B (seq LE32 + 240 B payload),
// skumulowany ACK co 32, NACK z pierwszą brakującą, end marker (sam nagłówek),
// STATUS "done <nazwa> raw=.. comp=.. frames=.. crc=..", walidacja end-to-end.
// Stałe protokołu pochodzą z GENEROWANEGO ./protocol.ts (SSOT:
// protocol/ble-file-v1.json), więc nie duplikuj ich tutaj.

const TRANSFER_TIMEOUT_MS = 120000;
// Postęp do UI: nie ma sensu raportować każdej ramki (~250/s) — pierwsza ramka
// leci od razu, potem najwyżej co tyle, a na końcu wymuszenie pełnej liczby.
const PROGRESS_INTERVAL_MS = 500;
// Strumień uznajemy za ucichnięty, gdy nie przyszła żadna ramka przez tyle.
// Dopiero wtedy sięgamy po STATUS (wykrycie przerwania np. err:read bez end
// markera w ~1 s), żeby w zdrowym transferze nie zabierać pasma na odczyt STATUS
// i nie nakładać go na zapisy potwierdzeń.
const STREAM_STALL_MS = 1000;
// Ile nieudanych zapisów kontrolnych (ACK/NACK) pod rząd przerywa transfer.
// Zastój GATT sam mija (urządzenie ma własny bezpiecznik ~10 s i wtedy kończy
// transfer statusem err:), więc limit jest wysoki, a nie 3 — inaczej PWA poddawała
// się przed urządzeniem.
const CONTROL_WRITE_FAIL_LIMIT = 40;
// Start/lista mają zapas ponad czas skanu SD i otwarcia pliku: na urządzeniu
// pętla główna bywa zajęta (zapis GNSS, fsync), a timeout liczony jest od
// wysłania komendy. Za krótki próg = fałszywy błąd przy sprawnej karcie.
const TRANSFER_START_TIMEOUT_MS = 6000;
const TRANSFER_DONE_TIMEOUT_MS = 5000;
const SETTINGS_TIMEOUT_MS = 2000;
const SETTINGS_POLL_MS = 50;
// Listowanie skanuje katalog SD na urządzeniu; dajemy mu większy zapas niż
// ustawieniom i ponawiamy przy braku echa (patrz listSince).
const LIST_TIMEOUT_MS = 6000;
// Parowanie HUD: Szusownik zbiera odpowiedzi Huda przez HUD_PAIR_COLLECT_MS
// (0,6 s) plus zapas na BLE/INFO.
const PAIR_TIMEOUT_MS = 5000;

export interface FileMeta {
  name: string;
  size: number;
}

export interface DeviceInfo {
  fw: string;
  fileCount: number;
  routeCrc: number;
  routePoints: number;
  /** MAC sparowanego HudRekaw ("" gdy nie sparowano). */
  peerMac: string;
  volLow: number;
  volHigh: number;
  freqShort: number;
  freqLong: number;
  beepShortMs: number;
  beepLongMs: number;
  beepGapMs: number;
  signalGapMs: number;
  minBeepKmh: number;
}

export interface Volume {
  low: number;
  high: number;
}

export interface Freq {
  short: number;
  long: number;
}

export interface Timing {
  short: number;
  long: number;
  gap: number;
  interval: number;
}

// Zakresy i wartości domyślne ustawień dźwięku są w GENEROWANYM ./protocol.ts
// (SSOT: protocol/ble-file-v1.json) — wspólne z firmware/src/config/protocol.h.

export interface SyncProgress {
  file: string;
  receivedFrames: number;
  fileIndex: number;
  fileCount: number;
}

export interface SyncedFile {
  name: string;
  size: number;
  samples: number;
}

/** Uszkodzony na karcie plik z danymi zjazdu — nie da się go już odzyskać przez BLE. */
export interface CorruptFile {
  meta: FileMeta;
  reason: string;
}

export interface DownloadResult {
  done: SyncedFile[];
  /** Błędy przejściowe (timeout, rozłączenie) — warte ponowienia. */
  transient: FileMeta[];
  /** Trwałe uszkodzenie danych — zapis do ignoredFiles, zero ponowień. */
  corrupt: CorruptFile[];
}

/**
 * Trwałe, nieodwracalne uszkodzenie pliku na karcie (rozmiar/CRC/nagłówek/brak
 * próbek). Powtórki z definicji nic nie dadzą — taki plik jest pomijany.
 * Błędy przejściowe rzucamy zwykłym Error.
 */
export class PermanentDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentDownloadError";
  }
}

/**
 * Plik zniknął z karty (STATUS `err:open`) — np. skasowany przez FIFO, gdy
 * leżał w kolejce ponowień. Trwale nierozwiązywalny: ląduje w ignoredFiles.
 */
export class FileGoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileGoneError";
  }
}

/**
 * Łącze GATT padło (urządzenie wyłączone, poza zasięgiem, zerwane przez
 * system). Operacje Web Bluetooth rzucają wtedy DOMException-em o surowym
 * brzmieniu — opakowujemy to we własny typ, żeby warstwa UI mogła pokazać
 * podpowiedź offline zamiast technicznego komunikatu.
 */
export class DeviceDisconnectedError extends Error {
  constructor(message = "Urządzenie jest rozłączone") {
    super(message);
    this.name = "DeviceDisconnectedError";
  }
}

/** Musi zgadzać się z firmware (protokół). */
const LIST_PAGE_MAX = SZ_BLE_LIST_MAX;
/** Zabezpieczenie przed zapętleniem listowania przy błędnym firmware. */
const LIST_PAGE_LIMIT = 10000;
const CURSOR_KEY = "syncCursor";

function bareName(name: string): string {
  return name.replace(/^\//, "");
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Pusty kursor firmware echo-uje jako "0" (mniejsze od każdej nazwy YYYYMMDD_). */
function listEcho(since: string): string {
  return since || "0";
}

/**
 * Parsuje STATUS odpowiedzi na LIST:<since> z echem kursora:
 * "list <echo> <nazwa> <rozmiar> ..." albo "list <echo>" (pusta lista).
 * Echo pozwala odróżnić odpowiedź na bieżące żądanie od poprzedniej (oba mają
 * prefiks `list`) — bez tego pollStatus łapie stale i kursor nie rośnie.
 * Rzuca przy odpowiedzi niezgodnej z formatem (zabezpieczenie przed cichym
 * pominięciem).
 */
export function parseListStatus(status: string, echo: string): FileMeta[] {
  if (!status.startsWith("list ")) throw new Error(`Zła odpowiedź listy plików: ${status}`);
  const parts = status.slice(5).split(/\s+/);
  if (parts[0] !== echo) throw new Error(`Zła odpowiedź listy plików: ${status}`);
  const rest = parts.slice(1);
  if (rest.length % 2 !== 0 || rest.length / 2 > LIST_PAGE_MAX) {
    throw new Error(`Zła odpowiedź listy plików: ${status}`);
  }
  const out: FileMeta[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const size = Number(rest[i + 1]);
    if (!Number.isFinite(size)) throw new Error(`Zły rozmiar w liście: ${status}`);
    out.push({ name: rest[i], size });
  }
  return out;
}

/**
 * Scala trwałą kolejkę ponowień z nowo wylistowanymi plikami: dedup po nazwie
 * (bez wiodącego ukośnika), odrzucenie już znanych, sort rosnąco (chronologicznie).
 */
export function buildQueue(pending: FileMeta[], listed: FileMeta[], known: Set<string>): FileMeta[] {
  const merged = new Map<string, FileMeta>();
  for (const meta of [...pending, ...listed]) {
    const bare = bareName(meta.name);
    if (known.has(bare) || merged.has(bare)) continue;
    merged.set(bare, { name: bare, size: meta.size });
  }
  return [...merged.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

let crcTable: Uint32Array | null = null;
function crc32Update(crc: number, data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  for (let i = 0; i < data.length; i++) {
    crc = (crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return crc >>> 0;
}

function dvBytes(v: DataView): Uint8Array {
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
}

/** CRC trasy (ostatnie 4 bajty bloba) w zapisie, którego firmware używa w STATUS. */
function routeCrcHex(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(bytes.length - 4, true).toString(16).toUpperCase().padStart(8, "0");
}

export class SzusownikBle {
  /** Wołane, gdy łącze padnie samo (np. urządzenie zostanie wyłączone). */
  onDisconnected: (() => void) | null = null;

  private device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private ctrl: BluetoothRemoteGATTCharacteristic | null = null;
  private route: BluetoothRemoteGATTCharacteristic | null = null;
  private info: BluetoothRemoteGATTCharacteristic | null = null;
  private data: BluetoothRemoteGATTCharacteristic | null = null;
  private stat: BluetoothRemoteGATTCharacteristic | null = null;
  // Jedna kolejka na WSZYSTKIE operacje GATT tego urządzenia (INFO/STATUS/CTRL/
  // ROUTE). Chrome/Android potrafi odrzucić operację (`NotSupportedError: GATT
  // operation failed for unknown reason`), gdy odczyt i zapis są w locie razem.
  private readonly gatt = new GattQueue();
  private settingsLock: Promise<unknown> = Promise.resolve();
  private detached = false;
  // Limit nieudanych zapisów kontrolnych pod rząd (parametr dla testów).
  private readonly controlWriteFailLimit: number;

  constructor(controlWriteFailLimit: number = CONTROL_WRITE_FAIL_LIMIT) {
    this.controlWriteFailLimit = controlWriteFailLimit;
  }

  /** Czy łącze GATT jest aktywne. `false` po cichym zerwaniu (gattserverdisconnected). */
  get connected(): boolean {
    return !this.detached && this.server?.connected !== false && this.route !== null;
  }

  private readonly handleGattDisconnected = () => {
    this.detached = true;
    this.server = null;
    this.route = null;
    this.info = null;
    this.ctrl = null;
    this.data = null;
    this.stat = null;
    this.onDisconnected?.();
  };

  async connect(): Promise<DeviceInfo> {
    if (!navigator.bluetooth) {
      throw new Error("Brak Web Bluetooth — użyj Chrome na Androidzie (HTTPS)");
    }
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SZ_UUID_SVC] }],
      optionalServices: [SZ_UUID_SVC],
    });
    return this.connectToDevice(device);
  }

  private async connectToDevice(device: BluetoothDevice): Promise<DeviceInfo> {
    this.detached = false;
    this.device = device;
    device.addEventListener("gattserverdisconnected", this.handleGattDisconnected);
    this.server = (await device.gatt?.connect()) ?? null;
    if (!this.server) throw new Error("Brak połączenia GATT");
    const svc = await this.server.getPrimaryService(SZ_UUID_SVC);
    this.info = await svc.getCharacteristic(SZ_UUID_INFO);
    this.ctrl = await svc.getCharacteristic(SZ_UUID_CTRL);
    this.route = await svc.getCharacteristic(SZ_UUID_ROUTE);
    this.data = await svc.getCharacteristic(SZ_UUID_DATA);
    this.stat = await svc.getCharacteristic(SZ_UUID_STAT);
    await this.data.startNotifications();
    await this.stat.startNotifications();
    return this.readInfo();
  }

  async reconnect(): Promise<DeviceInfo | null> {
    if (!navigator.bluetooth) return null;
    const bluetooth = navigator.bluetooth as Bluetooth & {
      getDevices?: () => Promise<BluetoothDevice[]>;
    };
    if (!bluetooth.getDevices) return null;
    const devices = await bluetooth.getDevices();
    const device = devices.find((candidate) => candidate.gatt);
    return device ? this.connectToDevice(device) : null;
  }

  disconnect() {
    this.detached = true;
    this.device?.removeEventListener("gattserverdisconnected", this.handleGattDisconnected);
    try {
      this.server?.disconnect();
    } catch {
      /* ignoruj */
    }
    this.server = null;
    this.device = null;
    this.route = null;
  }

  /** Twarda bariera przed dotknięciem GATT po zerwaniu łącza. */
  private requireLink(): void {
    if (!this.connected) throw new DeviceDisconnectedError();
  }

  private async writeCtrl(cmd: string): Promise<void> {
    const bytes = new TextEncoder().encode(cmd);
    await this.gatt.run(async () => {
      this.requireLink();
      await this.ctrl!.writeValueWithResponse(bytes);
    });
  }

  private static readonly INFO_NUMBER_FIELDS = [
    "routeCrc",
    "routePoints",
    "volLow",
    "volHigh",
    "freqShort",
    "freqLong",
    "beepShortMs",
    "beepLongMs",
    "beepGapMs",
    "signalGapMs",
    "minBeepKmh",
  ] as const;

  async readInfo(): Promise<DeviceInfo> {
    const v = await this.gatt.run(async () => {
      this.requireLink();
      return this.info!.readValue();
    });
    const bytes = dvBytes(v);
    const text = new TextDecoder().decode(bytes);
    let info: DeviceInfo;
    try {
      info = JSON.parse(text) as DeviceInfo;
    } catch {
      console.error(`INFO z urządzenia nieparsowalne (${bytes.length} B):`, text);
      throw new Error(
        `Zły JSON INFO z urządzenia (${bytes.length} B): ${text.slice(0, 160)}${text.length > 160 ? "…" : ""}`,
      );
    }
    if (typeof info.fileCount !== "number") throw new Error("Zły format INFO z urządzenia");
    for (const field of SzusownikBle.INFO_NUMBER_FIELDS) {
      if (typeof info[field] !== "number") {
        throw new Error(`Brak pola ${field} w INFO urządzenia`);
      }
    }
    if (typeof info.peerMac !== "string") info.peerMac = "";
    return info;
  }

  private async readStatus(): Promise<string> {
    const v = await this.gatt.run(async () => {
      this.requireLink();
      return this.stat!.readValue();
    });
    return new TextDecoder().decode(dvBytes(v));
  }

  /**
   * Wysyła binarny blob trasy na dedykowaną charakterystykę WRITE.
   * Każdy zapis to ramka [offset u16 LE, totalLen u16 LE, payload...].
   * `writeValueWithResponse` daje potwierdzenie na poziomie GATT, więc nie
   * potrzebujemy ACK na każdą porcję; urządzenie składa porcje i waliduje CRC
   * całości. Przy zbyt dużym zapisie (mniejszy MTU) zmniejszamy porcję i
   * ponawiamy od tego samego offsetu. Zwraca STATUS urządzenia
   * ("route ok ..." / "route err ...").
   */
  async sendRoute(bytes: Uint8Array): Promise<string> {
    this.requireLink();
    if (!this.route) throw new Error("Brak charakterystyki trasy w urządzeniu");
    const baseline = await this.readStatus();
    const total = bytes.length;
    let chunk = ROUTE_BLE_CHUNK;
    let offset = 0;
    while (offset < total) {
      const take = Math.min(chunk, total - offset);
      const frame = new Uint8Array(ROUTE_BLE_HEADER_SIZE + take);
      const view = new DataView(frame.buffer);
      view.setUint16(0, offset, true);
      view.setUint16(2, total, true);
      frame.set(bytes.subarray(offset, offset + take), ROUTE_BLE_HEADER_SIZE);
      try {
        await this.gatt.run(async () => {
          this.requireLink();
          await this.route!.writeValueWithResponse(frame);
        });
        offset += take;
      } catch (error) {
        // Zerwane łącze nie jest "za dużym zapisem" — nie ma czego zmniejszać.
        if (error instanceof DeviceDisconnectedError || take <= 16) throw error;
        chunk = Math.max(16, Math.floor(take / 2));
      }
    }
    const crc = routeCrcHex(bytes);
    return this.pollStatus(new RegExp(`^route (ok|err) crc=${crc}\\b`), SETTINGS_TIMEOUT_MS, baseline);
  }

  // Firmware konsumuje komendy w poll() w głównej pętli i dopiero wtedy
  // nadpisuje STATUS, więc odczyt zaraz po writeCtrl może zwrócić odpowiedź
  // poprzedniej komendy. Wzorzec musi więc zawierać to, o co prosimy (wartość
  // ustawienia, CRC trasy), a błąd identyczny ze STATUS sprzed komendy
  // (`baseline`) jest stary, dopóki nie minie limit czasu.
  private async pollStatus(
    pattern: RegExp,
    timeoutMs: number = SETTINGS_TIMEOUT_MS,
    baseline = "",
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let status = "";
    for (;;) {
      status = await this.readStatus();
      const isError = status.startsWith(SZ_ST_ERR) || status.startsWith("route err ");
      const stale = isError && status === baseline;
      if (!stale && (pattern.test(status) || status.startsWith(SZ_ST_ERR))) return status;
      if (Date.now() >= deadline) return status;
      await new Promise((resolve) => setTimeout(resolve, SETTINGS_POLL_MS));
    }
  }

  // Jak pollStatus, ale ignoruje STATUS sprzed wysłania komendy: liczy się
  // dopiero odpowiedź, która różni się od `baseline` (firmware najpierw
  // sygnalizuje początek operacji). Bez tego powtórne parowanie zwracałoby
  // poprzedni wynik, bo stary "paired ..."/"err:pair-*" też pasuje do wzorca.
  private async pollStatusChanged(
    pattern: RegExp,
    timeoutMs: number,
    baseline: string,
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let status = baseline;
    let started = false;
    for (;;) {
      status = await this.readStatus();
      if (!started && status !== baseline) started = true;
      if (started && (pattern.test(status) || status.startsWith(SZ_ST_ERR))) return status;
      if (Date.now() >= deadline) return status;
      await new Promise((resolve) => setTimeout(resolve, SETTINGS_POLL_MS));
    }
  }

  // Serializuje komendy ustawień: STATUS jest na urządzeniu jeden, więc
  // równoległe operacje nadpisywałyby sobie wynik.
  private queued<T>(run: () => Promise<T>): Promise<T> {
    const result = this.settingsLock.then(run, run);
    this.settingsLock = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private settingStatus(cmd: string, pattern: RegExp): Promise<string> {
    return this.queued(async () => {
      const baseline = await this.readStatus();
      await this.writeCtrl(cmd);
      return this.pollStatus(pattern, SETTINGS_TIMEOUT_MS, baseline);
    });
  }

  // Statusy transferu niosą nazwę pliku (`streaming <nazwa>`, `done <nazwa> ...`,
  // `err:... <nazwa>`). Czekamy wyłącznie na status dotyczący TEGO pliku — bez
  // tego przy dwóch kolejnych błędach startu odczytalibyśmy stary `err:`.
  private async pollTransfer(name: string, accept: RegExp, timeoutMs: number): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let status = "";
    for (;;) {
      status = await this.readStatus();
      if (status.includes(name) && (accept.test(status) || status.startsWith(SZ_ST_ERR))) return status;
      if (Date.now() >= deadline) return status;
      await new Promise((resolve) => setTimeout(resolve, SETTINGS_POLL_MS));
    }
  }

  private classifyTransferError(status: string): Error {
    if (status.startsWith(SZ_ERR_OPEN)) return new FileGoneError(`Plik zniknął z karty (${status})`);
    // err:read = urządzenie nie potrafi odczytać pliku (np. zła karta/nośnik).
    // Błąd przejściowy: plik zostaje na karcie, ponawiamy przy następnym sync.
    return new Error(`Urządzenie przerwało transfer (${status})`);
  }

  /**
   * Parowanie HUD: PWA → Szusownik (PAIR; czyści zapisany MAC i nadaje prośbę
   * o parowanie po ESP-NOW) → HudRekaw odpowiada. Parowanie trwa ~0,6 s, więc
   * dajemy większy timeout niż ustawieniom. Zwraca STATUS urządzenia
   * ("paired <MAC>" / "err:pair-none" / "err:pair-multi" / "err:busy").
   *
   * Wchodzi w settingsLock (STATUS jest jeden) i czeka na odpowiedź INNĄ niż
   * status sprzed parowania — firmware sygnalizuje początek statusem "pair wait".
   */
  async pairHud(): Promise<string> {
    this.requireLink();
    return this.queued(async () => {
      const baseline = await this.readStatus();
      await this.writeCtrl(SZ_CMD_PAIR);
      return this.pollStatusChanged(/^paired |^err:pair/, PAIR_TIMEOUT_MS, baseline);
    });
  }

  private static parseVolume(status: string): Volume {
    const m = /vol low=(\d+) high=(\d+)/.exec(status);
    if (!m) throw new Error(`Zła odpowiedź głośności: ${status}`);
    return { low: Number(m[1]), high: Number(m[2]) };
  }

  /**
   * Głośność buzzera (firmware 1.1+): kotwice 60 km/h (low) i 120 km/h (high),
   * 0..100, pomiędzy liniowo. Każde SETVOL gra feedback na urządzeniu
   * (low → sygnał 60, high → sygnał 120).
   */
  async setVolume(which: "low" | "high", value: number): Promise<Volume> {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    const status = await this.settingStatus(
      which === "low" ? `${SZ_CMD_SETVOL_LOW}${v}` : `${SZ_CMD_SETVOL_HIGH}${v}`,
      which === "low" ? new RegExp(`^vol low=${v} `) : new RegExp(`^vol low=\\d+ high=${v}$`),
    );
    return SzusownikBle.parseVolume(status);
  }

  private static parseFreq(status: string): Freq {
    const m = /freq short=(\d+) long=(\d+)/.exec(status);
    if (!m) throw new Error(`Zła odpowiedź częstotliwości: ${status}`);
    return { short: Number(m[1]), long: Number(m[2]) };
  }

  private static parseTiming(status: string): Timing {
    const m = /timing short=(\d+) long=(\d+) gap=(\d+) interval=(\d+)/.exec(status);
    if (!m) throw new Error(`Zła odpowiedź czasów sygnału: ${status}`);
    return { short: Number(m[1]), long: Number(m[2]), gap: Number(m[3]), interval: Number(m[4]) };
  }

  private static parseMinBeep(status: string): number {
    const m = /beep min=(\d+)/.exec(status);
    if (!m) throw new Error(`Zła odpowiedź minimalnej prędkości pikania: ${status}`);
    return Number(m[1]);
  }

  /**
   * Częstotliwość buzzera (firmware 1.2+): niezależne tony krótki/długi,
   * 600..1500 Hz. Każdy SETFREQ gra podgląd na urządzeniu
   * (1× długi + 2× krótkie nowymi częstotliwościami).
   */
  async setFrequency(which: "short" | "long", value: number): Promise<Freq> {
    const v = Math.max(SZ_FREQ_MIN_HZ, Math.min(SZ_FREQ_MAX_HZ, Math.round(value)));
    const status = await this.settingStatus(
      which === "short" ? `${SZ_CMD_SETFREQ_SHORT}${v}` : `${SZ_CMD_SETFREQ_LONG}${v}`,
      which === "short" ? new RegExp(`^freq short=${v} `) : new RegExp(`^freq short=\\d+ long=${v}$`),
    );
    return SzusownikBle.parseFreq(status);
  }

  /**
   * Czasy buzzera (firmware 1.3+): długość krótkiego/długiego tonu, przerwa
   * między tonami jednego wzoru oraz przerwa między pełnymi wzorami 120 km/h.
   * Każde SETTIMING zapisuje wartość w NVS i odtwarza trzy wzory testowe.
   */
  async setTiming(which: keyof Timing, value: number): Promise<Timing> {
    const limits = {
      short: [SZ_BEEP_SHORT_MIN_MS, SZ_BEEP_SHORT_MAX_MS],
      long: [SZ_BEEP_LONG_MIN_MS, SZ_BEEP_LONG_MAX_MS],
      gap: [SZ_BEEP_GAP_MIN_MS, SZ_BEEP_GAP_MAX_MS],
      interval: [SZ_BEEP_INTERVAL_MIN_MS, SZ_BEEP_INTERVAL_MAX_MS],
    } as const;
    const [min, max] = limits[which];
    const v = Math.max(min, Math.min(max, Math.round(value)));
    const command = {
      short: SZ_CMD_SETTIMING_SHORT,
      long: SZ_CMD_SETTIMING_LONG,
      gap: SZ_CMD_SETTIMING_GAP,
      interval: SZ_CMD_SETTIMING_INTERVAL,
    }[which];
    const status = await this.settingStatus(
      `${command}${v}`,
      new RegExp(`^timing .*\\b${which}=${v}\\b`),
    );
    return SzusownikBle.parseTiming(status);
  }

  /** Minimalna prędkość pikania (firmware 1.4+); wzór dla danej prędkości pozostaje bez zmian. */
  async setMinBeepKmh(value: number): Promise<number> {
    const v = Math.max(SZ_BEEP_MIN_KMH_MIN, Math.min(SZ_BEEP_MIN_KMH_MAX, Math.round(value)));
    const status = await this.settingStatus(`${SZ_CMD_SETMINBEEP}${v}`, new RegExp(`^beep min=${v}$`));
    return SzusownikBle.parseMinBeep(status);
  }

  /** Synchronizuje globalny, potwierdzony rekord PWA oraz watermark jej analizy. */
  async setGlobalRecord(confirmedMaxKmh: number, analyzedThrough: string): Promise<void> {
    if (!Number.isFinite(confirmedMaxKmh)) throw new Error("Nieprawidłowy globalny rekord PWA");
    const tenths = Math.max(500, Math.min(65535, Math.round(confirmedMaxKmh * 10)));
    const through = analyzedThrough || "-";
    if (through !== "-" && !isUtcSampleTimestamp(through)) {
      throw new Error("Nieprawidłowy watermark analizy rekordu");
    }
    const expected = `${SZ_ST_RECORD_OK}${tenths} ${through}`;
    const status = await this.settingStatus(
      `${SZ_CMD_SETRECORD}${tenths}:${through}`,
      new RegExp(`^${escapeRegex(expected)}$`),
    );
    if (status !== expected) throw new Error(`Urządzenie nie zsynchronizowało rekordu (${status})`);
  }

  /**
   * Pobiera JEDEN plik: START_FILE → ramki → end marker → walidacja.
   * Zwraca surowy tekst CSV (do zapisania w IndexedDB przed analizą).
   */
  async downloadFile(meta: FileMeta, onFrames: (n: number) => void): Promise<string> {
    const decomp = new DecompressionStream("deflate");
    const writer = decomp.writable.getWriter();
    const reader = decomp.readable.getReader();
    const outChunks: Uint8Array[] = [];
    let outLen = 0;
    let crc = 0xffffffff;
    let lines = 0;
    let readerDone = false;

    // Ssij dekompresora na bieżąco (inaczej backpressure zablokuje writer).
    const drain = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        outChunks.push(value);
        outLen += value.length;
        crc = crc32Update(crc, value);
        for (let i = 0; i < value.length; i++) if (value[i] === 10) lines++;
      }
      readerDone = true;
    })();
    drain.catch(() => {
      readerDone = true;
    });

    let expected = 0;
    let finished = false;
    let finalAck = 0;
    let nackSentFor = -1;
    let gaps = 0; // ile razy poprosiliśmy o retransmisję (diagnostyka gubienia)
    // Zapis kontrolny (ACK/NACK) może się nie powieść (np. NotSupportedError).
    // Tolerujemy pojedyncze hiccupy: ramki doszły, a urządzenie replayuje po
    // własnym timeoucie ACK. Dopiero seria niepowodzeń przerywa plik.
    let controlWriteFails = 0;
    const safeWriteCtrl = async (cmd: string) => {
      try {
        await this.writeCtrl(cmd);
        controlWriteFails = 0;
      } catch (err) {
        if (err instanceof DeviceDisconnectedError) throw err; // zerwane łącze = koniec
        controlWriteFails++;
        console.warn(
          `[ble] ${meta.name} zapis kontrolny "${cmd}" nieudany ` +
            `(${controlWriteFails}/${this.controlWriteFailLimit})`,
          err,
        );
        if (controlWriteFails >= this.controlWriteFailLimit) {
          throw err instanceof Error
            ? err
            : new Error(`Zapis kontrolny nie powiódł się ${controlWriteFails} raz(y)`);
        }
      }
    };
    let failed: unknown = null;
    let chain: Promise<void> = Promise.resolve();
    // Czas ostatniego odebranego NOTIFY — po nim poznajemy, że strumień ucichł
    // (patrz pętla niżej: STATUS czytamy dopiero po ciszy, nie co 250 ms).
    let lastFrameAt = Date.now();
    // Postęp do UI: pierwsza ramka od razu, potem najwyżej co PROGRESS_INTERVAL_MS,
    // a na końcu wymuszenie (żeby licznik domknął się na pełnej wartości).
    let lastProgressAt = 0;
    const reportProgress = (frames: number, force = false) => {
      const now = Date.now();
      if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
      lastProgressAt = now;
      console.log(`[ble] ${meta.name} ramki=${frames}`);
      onFrames(frames);
    };

    const finish = () => {
      finished = true;
    };

    const handleFrame = async (bytes: Uint8Array) => {
      if (bytes.length < SZ_BLE_HEADER_SIZE) return;
      const seq =
        bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] * 0x1000000);
      const payload = bytes.slice(SZ_BLE_HEADER_SIZE);
      if (bytes.length === SZ_BLE_HEADER_SIZE) {
        // End marker. Duplikat po zakończeniu też ACK-ujemy (znany problem §11).
        if (seq === expected && !finished) {
          await writer.close();
          await drain;
          finalAck = seq + 1;
          await safeWriteCtrl(`${SZ_CMD_ACK}${finalAck}`);
          finish();
          reportProgress(expected, true); // domknięcie licznika na pełnej wartości
        } else if (finished && seq === finalAck - 1) {
          await safeWriteCtrl(`${SZ_CMD_ACK}${finalAck}`);
        }
        return;
      }
      if (finished) return;
      if (seq < expected) return; // duplikat — nie pchaj drugi raz do dekompresora
      if (seq > expected) {
        // Luka: prosimy o retransmisję TYLKO RAZ na daną dziurę. Każdy NACK to
        // zapis CTRL z potwierdzeniem (kilkadziesiąt ms), a pojedyncza zgubiona
        // ramka pociąga za sobą wiele ramek poza kolejnością — lawina NACK-ów
        // blokuje odbiór, pogłębia gubienie i kończy się błędem GATT
        // (NotSupportedError). Retransmisję odzyskuje też timeout ACK firmware.
        if (nackSentFor !== expected) {
          nackSentFor = expected;
          gaps++;
          console.log(`[ble] ${meta.name} NACK n=${expected} (dziura ${gaps})`);
          await safeWriteCtrl(`${SZ_CMD_NACK}${expected}`);
        }
        return;
      }
      try {
        await writer.write(payload);
      } catch (err) {
        console.error(`[ble] ${meta.name} write fail seq=${seq} len=${payload.length}`, err);
        // `writer.write()` przy zepsutym strumieniu potrafi odrzucić z `undefined`
        // (np. gdy DecompressionStream zgłosi błąd). Normalizujemy do Error, żeby
        // błąd nie zniknął w `if (failed)` i żeby PWA ponowiła plik zamiast wisieć.
        throw err instanceof Error ? err : new Error(`Błąd dekompresora (ramka ${seq})`);
      }
      expected++;
      reportProgress(expected);
      if (expected % SZ_BLE_ACK_BLOCK === 0) {
        await safeWriteCtrl(`${SZ_CMD_ACK}${expected}`);
      }
    };

    const onNotify = (e: Event) => {
      const v = (e.target as BluetoothRemoteGATTCharacteristic).value;
      if (!v) return;
      lastFrameAt = Date.now();
      // Kopiujemy synchronicznie: bufor DataView może być współdzielony między
      // notyfikacjami, a handleFrame wykonuje się asynchronicznie (kolejka chain).
      const bytes = dvBytes(v);
      chain = chain.then(() => handleFrame(bytes)).catch((err) => {
        failed = err;
      });
    };
    this.data!.addEventListener("characteristicvaluechanged", onNotify);

    const timeout = setTimeout(() => {
      failed = failed ?? new Error(`Timeout transferu (${TRANSFER_TIMEOUT_MS / 1000} s)`);
    }, TRANSFER_TIMEOUT_MS);

    try {
      await this.writeCtrl(`${SZ_CMD_START_FILE}${meta.name}`);
      // Krótkie okno na start albo natychmiastowy błąd (otwarcie/odczyt SD).
      // Dopuszczamy też `done` — bardzo mały plik może się skończyć, zanim
      // odczytamy `streaming`.
      const started = await this.pollTransfer(meta.name, /^(streaming|done) /, TRANSFER_START_TIMEOUT_MS);
      if (started.startsWith(SZ_ST_ERR)) throw this.classifyTransferError(started);
      if (!started.startsWith("streaming") && !started.startsWith("done")) {
        throw new Error(`Brak startu transferu (${started || "brak statusu"})`);
      }
      console.log(`[ble] start ${meta.name} (${meta.size} B)`);
      lastFrameAt = Date.now();
      let lastStallCheck = 0;
      for (;;) {
        await chain;
        if (failed !== null) throw failed;
        if (finished && readerDone) break;
        this.requireLink(); // zerwane łącze nie przyśle już ramek — nie czekaj na limit
        // Firmware może przerwać transfer (np. err:read) BEZ end markera. Zamiast
        // odpytywać STATUS bez przerwy (zabiera pasmo i nakłada się na zapisy
        // potwierdzeń), sięgamy po STATUS dopiero, gdy strumień ramek ucichł — w
        // zdrowym transferze nie ma tu ani jednego odczytu, a błąd i tak
        // wykryjemy w ~1 s.
        const now = Date.now();
        if (now - lastFrameAt >= STREAM_STALL_MS && now - lastStallCheck >= STREAM_STALL_MS) {
          lastStallCheck = now;
          let current = "";
          try {
            current = await this.readStatus();
          } catch {
            current = ""; // chwilowy błąd odczytu STATUS nie może psuć transferu
          }
          if (current.includes(meta.name) && current.startsWith(SZ_ST_ERR)) {
            console.warn(`[ble] ${meta.name} STATUS ${current}`);
            throw this.classifyTransferError(current);
          }
        }
        await new Promise((r) => setTimeout(r, 20));
        if (failed !== null) throw failed;
      }
      // Walidacja end-to-end: rozmiar (STATUS done raw=), CRC, schemat CSV.
      const status = await this.pollTransfer(meta.name, /^done /, TRANSFER_DONE_TIMEOUT_MS);
      if (status.startsWith(SZ_ST_ERR)) throw this.classifyTransferError(status);
      if (!status.startsWith("done ")) {
        throw new Error(`Brak potwierdzenia transferu (${status || "brak statusu"})`);
      }
      const mCrc = /crc=([0-9A-Fa-f]{8})/.exec(status);
      if (!mCrc) {
        // Brak potwierdzenia CRC — traktujemy jako przejściowe, nie jako śmieć.
        throw new Error(`Brak statusu CRC z urządzenia (STATUS: ${status})`);
      }
      const mRaw = /raw=(\d+)/.exec(status);
      if (!mRaw) throw new Error(`Brak rozmiaru raw w STATUS urządzenia (STATUS: ${status})`);
      const gotCrc = (crc ^ 0xffffffff) >>> 0;
      if (parseInt(mCrc[1], 16) >>> 0 !== gotCrc) {
        throw new PermanentDownloadError(`Niezgodne CRC (STATUS: ${status})`);
      }
      // Rozmiar autorytatywny bierze się z urządzenia (raw=), nie z listy —
      // dzięki temu ponowienie po nazwie nie potrzebuje metadanych.
      if (outLen !== Number(mRaw[1])) {
        throw new PermanentDownloadError(`Niezgodny rozmiar: ${outLen} vs raw=${mRaw[1]}`);
      }
      const flat = new Uint8Array(outLen);
      let off = 0;
      for (const c of outChunks) {
        flat.set(c, off);
        off += c.length;
      }
      const text = new TextDecoder().decode(flat);
      const header = text.slice(0, text.indexOf("\n")).trim();
      if (header !== DEVICE_CSV_V2_HEADER) {
        throw new PermanentDownloadError(`Zły nagłówek CSV: ${header}`);
      }
      if (lines < 2) throw new PermanentDownloadError("Plik bez próbek");
      console.log(`[ble] done ${meta.name} ramki=${finalAck - 1} dziury=${gaps} bajty=${outLen} linie=${lines}`);
      return text;
    } finally {
      clearTimeout(timeout);
      this.data!.removeEventListener("characteristicvaluechanged", onNotify);
      try {
        await writer.abort();
      } catch {
        /* już zamknięty */
      }
      try {
        await reader.cancel();
      } catch {
        /* jw. */
      }
      if (!finished) {
        // Transfer nie doszedł do końca — zatrzymaj firmware, żeby nie replayował.
        try {
          await this.writeCtrl(SZ_CMD_STOP);
        } catch {
          /* połączenie mogło już paść */
        }
      }
    }
  }

  private async readCursor(): Promise<string> {
    const row = await db.meta.get(CURSOR_KEY);
    return row?.value ?? "";
  }

  /** Kursor = największa ROZWIĄZANA nazwa; nigdy nie cofa się. */
  private async advanceCursor(name: string): Promise<void> {
    const current = await this.readCursor();
    if (name > current) await db.meta.put({ key: CURSOR_KEY, value: name });
  }

  /**
   * Stronicowane LIST:<since>. Firmware zwraca do LIST_PAGE_MAX najstarszych
   * nazw > since; pusta lista = koniec. Pytamy dalej z since = ostatnia nazwa.
   */
  private async listSince(since: string): Promise<FileMeta[]> {
    const out: FileMeta[] = [];
    let cursor = since;
    for (let page = 0; page < LIST_PAGE_LIMIT; page++) {
      const echo = listEcho(cursor);
      const want = new RegExp(`^list ${escapeRegex(echo)}( |$)`);
      let status = "";
      let entries: FileMeta[] | null = null;
      // Firmware odpowiada na LIST po skanie katalogu SD (setki ms) i pod presją
      // może odpowiedzieć po naszym timeoucie — wtedy pollStatus zwraca STARY
      // status (inny kursor). Ponawiamy żądanie, zamiast rzucać fałszywy błąd
      // formatu. Trwałe błędy firmware (err:) i tak przerywają od razu.
      const LIST_ATTEMPTS = 4;
      for (let attempt = 0; attempt < LIST_ATTEMPTS; attempt++) {
        await this.writeCtrl(`${SZ_CMD_LIST}${cursor}`);
        status = await this.pollStatus(want, LIST_TIMEOUT_MS);
        if (status.startsWith(SZ_ST_ERR)) throw new Error(`Błąd listowania plików: ${status}`);
        if (!want.test(status)) continue;
        // Zła odpowiedź formatu nie musi być trwała (np. STATUS nadpisany w
        // połowie skanu) — ponawiamy zamiast wywalać cały sync.
        try {
          entries = parseListStatus(status, echo);
          break;
        } catch {
          /* spróbuj ponownie */
        }
      }
      if (entries === null) {
        throw new Error(`Brak odpowiedzi na LIST:${cursor} (ostatni status: ${status})`);
      }
      if (entries.length === 0) return out; // pusta lista = nic nowego
      for (const entry of entries) out.push(entry);
      // Nazwy są rosnące i muszą posuwać kursor, inaczej pętla nieskończona.
      const last = entries[entries.length - 1].name;
      if (last <= cursor) throw new Error(`Lista plików nie posuwa kursora: ${status}`);
      cursor = last;
    }
    throw new Error("Lista plików przekroczyła limit stron");
  }

  /**
   * Trwała kolejka ponowień (bez listowania karty). Fallback, gdy LIST padnie:
   * pozwala pobrać to, co już wiemy, zamiast wywalać cały sync. Sprząta wpisy,
   * które zdążyły się rozwiązać (znane w files/ignoredFiles).
   */
  async pendingQueue(): Promise<FileMeta[]> {
    const known = new Set<string>(
      [
        ...((await db.files.toCollection().primaryKeys()) as string[]),
        ...((await db.ignoredFiles.toCollection().primaryKeys()) as string[]),
      ].map(bareName),
    );
    const pending = await db.pendingFiles.toArray();
    for (const entry of pending) {
      if (known.has(entry.name)) await db.pendingFiles.delete(entry.name);
    }
    return pending
      .filter((entry) => !known.has(entry.name))
      .map((entry) => ({ name: entry.name, size: entry.size }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /**
   * Odkrywa pliki do pobrania: ROTATE (domknięcie bieżącego pliku) → kolejka
   * ponowień po nazwie (bez listowania) ∪ nowe nazwy > kursor. Dedup i sort
   * rosnąco. Kursor = największa rozwiązana nazwa (files ∪ ignoredFiles).
   */
  async collectNewFiles(): Promise<FileMeta[]> {
    await this.writeCtrl(SZ_CMD_ROTATE);
    await this.pollStatus(/^ok$/);
    const alive = await this.pendingQueue();
    const known = new Set<string>(
      [
        ...((await db.files.toCollection().primaryKeys()) as string[]),
        ...((await db.ignoredFiles.toCollection().primaryKeys()) as string[]),
      ].map(bareName),
    );
    const listed = await this.listSince(await this.readCursor());
    return buildQueue(alive, listed, known);
  }

  async downloadFiles(
    queue: FileMeta[],
    onProgress: (p: SyncProgress) => void,
  ): Promise<DownloadResult> {
    const done: SyncedFile[] = [];
    const transient: FileMeta[] = [];
    const corrupt: CorruptFile[] = [];
    let fileIndex = 0;
    for (const meta of queue) {
      fileIndex++;
      const bare = bareName(meta.name);
      const name = `/${bare}`;
      try {
        const text = await this.downloadFile(meta, (receivedFrames) =>
          onProgress({
            file: name,
            receivedFrames,
            fileIndex,
            fileCount: queue.length,
          }),
        );
        await db.files.put({
          name,
          size: text.length,
          receivedAt: new Date().toISOString(),
          userId: "local",
          raw: text,
        });
        await db.pendingFiles.delete(bare);
        await this.advanceCursor(bare);
        done.push({ name, size: text.length, samples: text.split("\n").length - 1 });
      } catch (caught) {
        // Jeden uszkodzony plik nie może blokować pozostałych.
        console.error(`[ble] pobieranie ${name} nieudane`, caught);
        const reason = caught instanceof Error ? caught.message : String(caught);
        if (caught instanceof PermanentDownloadError || caught instanceof FileGoneError) {
          // Uszkodzony lub zniknięty z karty — nigdy nie ponawiamy.
          await db.ignoredFiles.put({ name: bare, reason, ignoredAt: new Date().toISOString() });
          await db.pendingFiles.delete(bare);
          await this.advanceCursor(bare);
          corrupt.push({ meta, reason });
        } else {
          // Błąd przejściowy — zostaje w kolejce ponowień (po nazwie).
          const previous = await db.pendingFiles.get(bare);
          await db.pendingFiles.put({
            name: bare,
            size: meta.size,
            attempts: (previous?.attempts ?? 0) + 1,
            lastError: reason,
            updatedAt: new Date().toISOString(),
          });
          transient.push(meta);
          if (caught instanceof DeviceDisconnectedError) {
            // Bez łącza reszta kolejki i tak by padła. Pliki pobrane wcześniej
            // są już zapisane; pozostałe wrócą przy następnym połączeniu.
            transient.push(...queue.slice(fileIndex));
            break;
          }
        }
      }
    }
    return { done, transient, corrupt };
  }

  /**
   * Sync: ROTATE → kolejka (ponowienia po nazwie ∪ nowe > kursor) → pobranie
   * po nazwie → zapis surowego CSV → IndexedDB. Kursor i pending są trwałe.
   */
  async syncNewFiles(onProgress: (p: SyncProgress) => void): Promise<DownloadResult> {
    try {
      await this.connect();
      const queue = await this.collectNewFiles();
      return this.downloadFiles(queue, onProgress);
    } finally {
      this.disconnect();
    }
  }
}
