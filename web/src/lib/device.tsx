import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getGlobalRecordSnapshot, materializeAll } from "./data.ts";
import { db } from "./db.ts";
import { emptyRouteBlob } from "./routeTransfer.ts";
import {
  DeviceDisconnectedError,
  SzusownikBle,
  type DeviceInfo,
  type FileMeta,
  type Freq,
  type SyncProgress,
  type Timing,
  type Volume,
} from "./ble.ts";

export type DeviceState = "disconnected" | "connecting" | "checking" | "connected" | "downloading" | "error";

/** Stan wysyłki trasy na urządzenie (panel trasy w PWA). */
export type RouteSyncState = "idle" | "offline" | "sending" | "sent" | "error";

interface RouteBlob {
  bytes: Uint8Array;
  crc: number;
}

interface DeviceContextValue {
  state: DeviceState;
  info: DeviceInfo | null;
  pendingFiles: FileMeta[];
  progress: SyncProgress | null;
  error: string | null;
  clearError: () => void;
  lastSyncAt: string | null;
  dataRevision: number;
  routeSync: RouteSyncState;
  routeSyncError: string | null;
  connectAndCheck: () => Promise<void>;
  downloadPending: () => Promise<void>;
  disconnect: () => void;
  setVolume: (which: "low" | "high", value: number) => Promise<Volume>;
  setFrequency: (which: "short" | "long", value: number) => Promise<Freq>;
  setTiming: (which: keyof Timing, value: number) => Promise<Timing>;
  setMinBeepKmh: (value: number) => Promise<number>;
  /** Paruje HUD (HudRekaw) z tym Szusownikiem. Zwraca STATUS urządzenia. */
  pairHud: () => Promise<string>;
  /** Żąda zsynchronizowania trasy na urządzeniu (null = wyślij CLEAR). */
  syncRoute: (encoded: RouteBlob | null) => void;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function DeviceProvider({ children }: { children: ReactNode }) {
  const bleRef = useRef<SzusownikBle | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttempted = useRef(false);
  /** Trwające pobieranie i klient, do którego należy (stary po zerwaniu łącza). */
  const downloadRef = useRef<{ client: SzusownikBle; task: Promise<void> } | null>(null);
  const infoRef = useRef<DeviceInfo | null>(null);
  const desiredRouteRef = useRef<RouteBlob | null>(null);
  const hasDesiredRouteRef = useRef(false);
  const routeSendingRef = useRef(false);
  const routeDirtyRef = useRef(false);
  /** Rozwiązuje się, gdy bieżąca wysyłka trasy się zakończy (bramka na transfer). */
  const routeIdleRef = useRef<Promise<void>>(Promise.resolve());
  const [state, setState] = useState<DeviceState>("disconnected");
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [pendingFiles, setPendingFiles] = useState<FileMeta[]>([]);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [dataRevision, setDataRevision] = useState(0);
  const [routeSync, setRouteSync] = useState<RouteSyncState>("idle");
  const [routeSyncError, setRouteSyncError] = useState<string | null>(null);

  function clearError() {
    setError(null);
  }

  function clearIdleTimer() {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }

  function disconnect() {
    bleRef.current?.disconnect();
    forgetConnection();
  }

  // Ciche zerwanie łącza: urządzenie zniknęło (wyłączone, poza zasięgiem) bez
  // „Rozłącz" z PWA. Stan wraca do rozłączonego, a panel trasy dostaje
  // podpowiedź offline zamiast surowego błędu GATT.
  function forgetConnection() {
    clearIdleTimer();
    bleRef.current = null;
    infoRef.current = null;
    setInfo(null);
    setPendingFiles([]);
    setProgress(null);
    setState("disconnected");
  }

  function handleDrop() {
    forgetConnection();
    void flushRoute();
  }

  /** Podpina nasłuch zerwania łącza, zanim klient zdąży się połączyć. */
  function newClient(): SzusownikBle {
    const client = new SzusownikBle();
    client.onDisconnected = handleDrop;
    return client;
  }

  function armIdleTimer() {
    clearIdleTimer();
    idleTimer.current = setTimeout(disconnect, IDLE_TIMEOUT_MS);
  }

  function touch() {
    if (bleRef.current) armIdleTimer();
  }

  async function finishConnection(client: SzusownikBle, connectedInfo: DeviceInfo) {
    bleRef.current = client;
    infoRef.current = connectedInfo;
    setInfo(connectedInfo);
    setState("checking");
    let discovered: FileMeta[] | null = null;
    try {
      const fresh = await client.collectNewFiles();
      discovered = fresh;
      setPendingFiles(fresh);
    } catch (caught) {
      // Łącze padło w trakcie sprawdzania — obsłuży to onDisconnected/handleDrop,
      // nie udajemy „połączone" z nieaktualną listą.
      if (caught instanceof DeviceDisconnectedError) throw caught;
      // Listowanie padło (np. karta zajęta) — nie gubimy kolejki ponowień z DB,
      // żeby dało się pobrać to, co już wiemy, bez ponownego łączenia.
      setPendingFiles(await client.pendingQueue());
      setError(
        `Nie udało się odczytać listy plików (${errorMessage(caught)}). ` +
          "Możesz pobrać to, co już wiemy, albo spróbować ponownie.",
      );
    }
    if (discovered?.length === 0) {
      try {
        await syncGlobalRecord(client);
      } catch (caught) {
        if (caught instanceof DeviceDisconnectedError) throw caught;
        setError(`Nie udało się zsynchronizować globalnego rekordu: ${errorMessage(caught)}`);
      }
    }
    setState("connected");
    armIdleTimer();
  }

  async function syncGlobalRecord(client: SzusownikBle): Promise<void> {
    const snapshot = await getGlobalRecordSnapshot();
    await client.setGlobalRecord(snapshot.confirmedMaxSpeed, snapshot.analyzedThrough);
  }

  // --- Synchronizacja trasy nawigacyjnej (PWA -> Szusownik) ---
  // Trasa jest wysyłana, gdy jej CRC (tożsamość) różni się od trzymanej przez
  // urządzenie. Po reconnect PWA dosyła aktywną trasę raz, więc restart
  // urządzenia (trasa w RAM) nie wymaga ponownego planowania w PWA.
  function syncRoute(encoded: RouteBlob | null) {
    if (encoded) {
      desiredRouteRef.current = encoded;
      hasDesiredRouteRef.current = true;
    } else if (hasDesiredRouteRef.current) {
      desiredRouteRef.current = null;
    } else {
      return; // PWA nigdy nie miała trasy — nie ruszamy trasy na urządzeniu
    }
    void flushRoute();
  }

  async function flushRoute() {
    if (!hasDesiredRouteRef.current) return;
    if (routeSendingRef.current) {
      routeDirtyRef.current = true;
      return;
    }
    // Trasa i transfer plików dzielą ten sam GATT i tę samą pętlę urządzenia
    // (commit trasy robi skan SD). Nie wysyłamy trasy równolegle z pobieraniem.
    const client = bleRef.current;
    if (client && downloadRef.current?.client === client) {
      routeDirtyRef.current = true;
      return;
    }
    if (!client) {
      setRouteSync("offline");
      return;
    }
    const target = desiredRouteRef.current ?? emptyRouteBlob();
    if (infoRef.current && infoRef.current.routeCrc === target.crc) {
      setRouteSyncError(null);
      setRouteSync("sent");
      return;
    }
    routeSendingRef.current = true;
    routeDirtyRef.current = false;
    setRouteSync("sending");
    const task = (async () => {
      try {
        const status = await client.sendRoute(target.bytes);
        const fresh = await client.readInfo();
        if (bleRef.current !== client) {
          routeDirtyRef.current = true; // łącze już inne albo żadne — oceń od nowa
          return;
        }
        infoRef.current = fresh;
        setInfo(fresh);
        // Sukces to wyłącznie `route ok` i ta trasa w INFO; `route err`, inny
        // błąd albo cisza oznaczają, że urządzenie jej nie ma.
        if (!status.startsWith("route ok ") || fresh.routeCrc !== target.crc) {
          setRouteSyncError(`Urządzenie odrzuciło trasę (${status})`);
          setRouteSync("error");
        } else {
          setRouteSyncError(null);
          setRouteSync("sent");
        }
      } catch (caught) {
        if (bleRef.current !== client) {
          routeDirtyRef.current = true;
          return;
        }
        if (caught instanceof DeviceDisconnectedError) {
          // Łącze padło w trakcie wysyłki (zdarzenie mogło jeszcze nie dojść).
          forgetConnection();
          setRouteSyncError(null);
          setRouteSync("offline");
        } else {
          setRouteSyncError(errorMessage(caught));
          setRouteSync("error");
        }
      } finally {
        routeSendingRef.current = false;
        if (routeDirtyRef.current) void flushRoute();
      }
    })();
    routeIdleRef.current = task;
    await task;
  }

  async function connectAndCheck() {
    disconnect();
    setError(null);
    setState("connecting");
    const client = newClient();
    try {
      const connectedInfo = await client.connect();
      await finishConnection(client, connectedInfo);
      void flushRoute();
    } catch (caught) {
      disconnect();
      setState("error");
      setError(errorMessage(caught));
    }
  }

  async function tryReconnect() {
    if (reconnectAttempted.current) return;
    reconnectAttempted.current = true;
    const client = newClient();
    try {
      const connectedInfo = await client.reconnect();
      if (!connectedInfo) return;
      setState("checking");
      await finishConnection(client, connectedInfo);
      void flushRoute();
    } catch {
      disconnect();
    }
  }

  async function downloadPending() {
    const client = bleRef.current;
    if (!client || pendingFiles.length === 0 || downloadRef.current?.client === client) return;
    // Pobieranie z poprzedniego, zerwanego połączenia może jeszcze zapisywać to,
    // co zdążyło odebrać.
    const previous = downloadRef.current?.task;
    const task = (async () => {
      await previous;
      await runDownload(client, pendingFiles);
    })();
    const current = { client, task };
    downloadRef.current = current;
    setError(null);
    setState("downloading");
    setProgress(null);
    await task;
    if (downloadRef.current === current) downloadRef.current = null;
    if (routeDirtyRef.current) void flushRoute();  // trasa odroczona na czas transferu
  }

  /** Nie rzuca. Stan połączenia zmienia tylko, gdy `client` jest nadal aktualny. */
  async function runDownload(client: SzusownikBle, files: FileMeta[]) {
    const isCurrent = () => bleRef.current === client;
    try {
      // Dokończ ewentualną wysyłkę trasy, zanim ruszy transfer plików.
      await routeIdleRef.current;
      const { done, transient, corrupt } = await client.downloadFiles(files, (update) => {
        if (isCurrent()) setProgress(update);
      });
      // Trwale uszkodzone pliki zapamiętujemy, żeby nie wracały w każdej synchronizacji.
      for (const { meta, reason } of corrupt) {
        await db.ignoredFiles.put({
          name: meta.name.replace(/^\//, ""),
          reason,
          ignoredAt: new Date().toISOString(),
        });
      }
      await materializeAll();
      // Pobrane zjazdy pokazujemy także wtedy, gdy łącze padło w połowie kolejki.
      if (done.length > 0) setDataRevision((revision) => revision + 1);
      if (!isCurrent()) return;
      let recordSyncError: string | null = null;
      try {
        await syncGlobalRecord(client);
      } catch (caught) {
        if (caught instanceof DeviceDisconnectedError) throw caught;
        recordSyncError = errorMessage(caught);
      }
      if (!isCurrent()) return;
      setPendingFiles(transient);
      setProgress(null);
      const notices: string[] = [];
      if (corrupt.length > 0) {
        const names = corrupt.map((entry) => entry.meta.name).join(", ");
        notices.push(
          `Pominięto plik z urządzenia: ${names}. ` +
            "Nie da się go pobrać — zostaje na karcie jako backup (możesz spróbować odzyskać na komputerze).",
        );
      }
      if (transient.length > 0) {
        notices.push(`Nie udało się pobrać ${transient.length} plików — spróbuj ponownie.`);
      }
      if (recordSyncError) {
        notices.push(`Nie udało się zsynchronizować globalnego rekordu: ${recordSyncError}`);
      }
      if (notices.length > 0) setError(notices.join(" "));
      setLastSyncAt(new Date().toISOString());
      setState("connected");
      armIdleTimer();
    } catch (caught) {
      if (!isCurrent()) return;
      if (caught instanceof DeviceDisconnectedError) {
        forgetConnection();
        return;
      }
      setProgress(null);
      setState("connected");
      setError(errorMessage(caught));
      armIdleTimer();
    }
  }

  function requireClient(): SzusownikBle {
    const client = bleRef.current;
    if (!client) throw new Error("Najpierw połącz urządzenie.");
    touch();
    return client;
  }

  async function setVolume(which: "low" | "high", value: number): Promise<Volume> {
    return requireClient().setVolume(which, value);
  }

  async function setFrequency(which: "short" | "long", value: number): Promise<Freq> {
    return requireClient().setFrequency(which, value);
  }

  async function setTiming(which: keyof Timing, value: number): Promise<Timing> {
    return requireClient().setTiming(which, value);
  }

  async function setMinBeepKmh(value: number): Promise<number> {
    return requireClient().setMinBeepKmh(value);
  }

  async function pairHud(): Promise<string> {
    const client = requireClient();
    try {
      const status = await client.pairHud();
      const fresh = await client.readInfo();  // sparowany MAC ląduje w INFO
      infoRef.current = fresh;
      setInfo(fresh);
      return status;
    } catch (caught) {
      if (caught instanceof DeviceDisconnectedError) forgetConnection();
      throw caught;
    }
  }

  useEffect(() => {
    void tryReconnect();
    return clearIdleTimer;
  }, []);

  return (
    <DeviceContext.Provider
      value={{
        state,
        info,
        pendingFiles,
        progress,
        error,
        clearError,
        lastSyncAt,
        dataRevision,
        routeSync,
        routeSyncError,
        connectAndCheck,
        downloadPending,
        disconnect,
        setVolume,
        setFrequency,
        setTiming,
        setMinBeepKmh,
        pairHud,
        syncRoute,
      }}
    >
      {children}
    </DeviceContext.Provider>
  );
}

export function useDevice(): DeviceContextValue {
  const context = useContext(DeviceContext);
  if (!context) throw new Error("useDevice musi być użyty wewnątrz DeviceProvider");
  return context;
}
