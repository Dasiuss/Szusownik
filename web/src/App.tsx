import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Icon } from "./components/Icon.tsx";
import { ensureLocalData, ensureRouteMatchingBackfill } from "./lib/data.ts";
import { loadSkiData } from "./lib/mapData.ts";
import { DeviceProvider } from "./lib/device.tsx";

const MapView = lazy(() => import("./routes/MapView.tsx"));

export default function App() {
  const location = useLocation();
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  // Mapa powstaje przy pierwszym wejściu i zostaje w pamięci (ukryta) po
  // przejściu na inną zakładkę. Nieudane wczytanie zwalniamy przy wyjściu,
  // żeby powrót spróbował od nowa.
  const onMap = location.pathname === "/mapa";
  const [mapVisited, setMapVisited] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const handleMapFailed = useCallback(() => setMapFailed(true), []);
  useEffect(() => {
    if (onMap) {
      setMapVisited(true);
    } else if (mapFailed) {
      setMapVisited(false);
      setMapFailed(false);
    }
  }, [onMap, mapFailed]);

  async function boot() {
    setBootError(null);
    try {
      // Lokalny snapshot tras — potrzebny do dopasowania zjazdów przy
      // materializacji. Best-effort: jego brak nie może zablokować startu.
      await loadSkiData().catch(() => undefined);
      await ensureLocalData();
      setReady(true);
      // Dorabia dopasowanie zjazdom zmaterializowanym przed wczytaniem tras.
      await ensureRouteMatchingBackfill().catch(() => undefined);
    } catch (caught) {
      setBootError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  useEffect(() => {
    void boot();
  }, []);

  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-mark"><Icon name="mountain" size={28} /></div>
        {bootError ? (
          <div className="boot-error">
            <strong>Nie udało się przygotować danych</strong>
            <span>{bootError}</span>
            <button className="button button-primary" onClick={() => void boot()}>Spróbuj ponownie</button>
          </div>
        ) : (
          <span className="boot-label">Przygotowuję Twoje przejazdy…</span>
        )}
      </div>
    );
  }

  return (
    <DeviceProvider>
      <div className="app-shell">
        <main className={`app-main${onMap ? " app-main-map" : ""}`}>
          {(onMap || (mapVisited && !mapFailed)) && (
            <div className={onMap ? undefined : "map-keepalive-hidden"}>
              <Suspense fallback={<div className="loading-card"><span className="spinner" /> Wczytuję moduł mapy…</div>}>
                <MapView active={onMap} onLoadFailed={handleMapFailed} />
              </Suspense>
            </div>
          )}
          <div className="page-container">
            <Outlet />
          </div>
        </main>
        <nav className="bottom-nav" aria-label="Główna nawigacja">
          <NavItem to="/" end icon="activity" label="Dzisiaj" />
          <NavItem to="/historia" icon="archive" label="Historia" />
          <NavItem to="/mapa" icon="map" label="Mapa" />
          <NavItem to="/urzadzenie" icon="settings" label="Urządzenie" />
        </nav>
      </div>
    </DeviceProvider>
  );
}

function NavItem({ to, end, icon, label }: { to: string; end?: boolean; icon: "activity" | "archive" | "map" | "settings"; label: string }) {
  return (
    <NavLink className={({ isActive }) => `nav-item${isActive ? " nav-item-active" : ""}`} end={end} to={to}>
      <Icon name={icon} size={21} />
      <span>{label}</span>
    </NavLink>
  );
}
