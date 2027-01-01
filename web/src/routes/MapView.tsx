import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Icon } from "../components/Icon.tsx";
import { LiftIcon, LIFT_EMPTY_IMAGE_ID, LIFT_ICON_IMAGE_EXPRESSION, LIFT_MAP_IMAGES } from "../components/LiftIcon.tsx";
import { getAllRuns, getAllStoredSamples } from "../lib/data.ts";
import { useDevice } from "../lib/device.tsx";
import { findRoute, snapToPiste, snapToRoute, trimRoute, type RouteResult } from "../lib/mapRouting.ts";
import { groupFeatureStats, referenceCoordinateForFeatures } from "../lib/mapSelection.ts";
import { routeCoverage } from "../lib/routeCoverage.ts";
import { encodeRoute } from "../lib/routeTransfer.ts";
import { routeSyncNotice } from "../lib/routeSyncNotice.ts";
import { gpsNotice } from "../lib/geolocationNotice.ts";
import { SupabaseAuthProvider } from "../lib/supabase/auth.tsx";
import { useLiveLocations } from "../lib/supabase/useLiveLocations.ts";
import type { GpsLocationFix, VisiblePeerLocation } from "../lib/supabase/locationPolicy.ts";
import type { StoredRun } from "../lib/db.ts";
import {
  AERIALWAY_LABELS,
  DEFAULT_NAVIGATION_START,
  DIFFICULTY_COLORS,
  ISCHGL_BOUNDS,
  ISCHGL_CENTER,
  PARKINGS,
  PARKING_SNAP_RADIUS_M,
  RESORT_SITE,
  loadSkiData,
  type Parking,
  type Position,
  type SkiData,
  type SkiFeature,
} from "../lib/mapData.ts";
import { buildMapStyle } from "../lib/basemapStyle.ts";
import { DEFAULT_MAP_BEARING, setMainMapBearing } from "../lib/mapOrientation.ts";
import { prepareBasemap } from "../lib/pmtilesSource.ts";
import { TEXT_CAP_PX, scaledTextPx } from "../lib/textScale.ts";
import type { Sample } from "../lib/csv.ts";

interface GeoJsonPointCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: { role: "current" };
    geometry: { type: "Point"; coordinates: Position };
  }>;
}

interface GeoJsonPeerCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: { label: string; color: string };
    geometry: { type: "Point"; coordinates: Position };
  }>;
}

interface GeoJsonLineCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, string>;
    geometry: { type: "LineString"; coordinates: Position[] };
  }>;
}

interface DevicePosition {
  coordinate: Position;
  accuracy: number;
}

interface SelectedFeature {
  source: "pistes" | "lifts" | "parking";
  ids: string[];
  uid: string;
  label: string;
  kind: "piste" | "lift" | "parking";
  difficulty: string;
  color: string;
  warning: boolean;
  grooming: string;
  aerialway: string;
  openingHours: string;
  lengthM: number | null;
  elevationDifferenceM: number | null;
  navigationCoordinate: Position | null;
}

interface MapItem {
  source: "pistes" | "lifts";
  ids: string[];
  label: string;
  displayLabel: string;
  aerialway: string;
  site: string | null;
  color: string;
  kind: "trasa" | "wyciąg";
  distanceM: number;
}

type RouteMode = "idle" | "start" | "end";

const NAVIGATION_REFRESH_MS = 5000;
const NAVIGATION_MOVE_THRESHOLD_M = 15;
const NAVIGATION_ON_ROUTE_M = 25;
const NAVIGATION_ARRIVAL_M = 30;
const NAVIGATION_MAX_ACCURACY_M = 50;
// Komunikaty informacyjne (brak GPS w przeglądarce, błąd mapy) znikają same.
const TRANSIENT_ALERT_MS = 2000;
const EMPTY_COLLECTION: GeoJsonLineCollection = { type: "FeatureCollection", features: [] };
const EMPTY_POINTS: GeoJsonPointCollection = { type: "FeatureCollection", features: [] };
const EMPTY_PEER_POINTS: GeoJsonPeerCollection = { type: "FeatureCollection", features: [] };
const LINE_GEOMETRY_FILTER = ["==", ["geometry-type"], "LineString"] as never;
const POLYGON_GEOMETRY_FILTER = ["==", ["geometry-type"], "Polygon"] as never;
// Base label filters so the route effect can rebuild them with exclusions.
const PISTES_LABEL_CONDITIONS: unknown[] = [LINE_GEOMETRY_FILTER, ["has", "label"]];
const LIFTS_ICON_CONDITIONS: unknown[] = [["has", "uid"]];
const LIFTS_LABEL_CONDITIONS: unknown[] = [["has", "name"], ["!=", ["get", "name"], ""]];
const WARNING_COLOR_EXPRESSION = [
  "match",
  ["get", "difficulty"],
  "advanced",
  "#e5e7eb",
  "expert",
  "#e5e7eb",
  "#374151",
] as never;

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const COLOR_EXPRESSION = [
  "match",
  ["get", "difficulty"],
  "novice",
  DIFFICULTY_COLORS.novice,
  "easy",
  DIFFICULTY_COLORS.easy,
  "intermediate",
  DIFFICULTY_COLORS.intermediate,
  "advanced",
  DIFFICULTY_COLORS.advanced,
  "expert",
  DIFFICULTY_COLORS.expert,
  DIFFICULTY_COLORS.unknown,
] as never;

function emptyMapData(): SkiData {
  return {
    pistes: { type: "FeatureCollection", features: [] },
    lifts: { type: "FeatureCollection", features: [] },
    lines: [],
  };
}

function sourceData(map: maplibregl.Map, id: string, data: unknown): void {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (source) source.setData(data as Parameters<GeoJSONSource["setData"]>[0]);
}

async function addLiftImages(map: maplibregl.Map, isCancelled: () => boolean = () => false): Promise<void> {
  if (isCancelled()) return;
  if (!map.hasImage(LIFT_EMPTY_IMAGE_ID)) {
    map.addImage(LIFT_EMPTY_IMAGE_ID, { width: 1, height: 1, data: new Uint8Array(4) });
  }
  await Promise.all(LIFT_MAP_IMAGES.map(async ({ imageId, url }) => {
    if (isCancelled() || map.hasImage(imageId)) return;

    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`Nie udało się wczytać ikonki ${imageId}.`));
      image.src = url;
    });
    if (isCancelled() || map.hasImage(imageId)) return;
    map.addImage(imageId, image, { pixelRatio: 2 });
  }));
}

function pointCollection(position: DevicePosition | null): GeoJsonPointCollection {
  const features: GeoJsonPointCollection["features"] = [];
  if (position) features.push({ type: "Feature", properties: { role: "current" }, geometry: { type: "Point", coordinates: position.coordinate } });
  return { type: "FeatureCollection", features };
}

function peerPointCollection(peers: VisiblePeerLocation[]): GeoJsonPeerCollection {
  return {
    type: "FeatureCollection",
    features: peers.map((peer) => ({
      type: "Feature",
      properties: {
        label: peer.ageLabel ? `${peer.displayName} · ${peer.ageLabel}` : peer.displayName,
        color: peer.color,
      },
      geometry: { type: "Point", coordinates: peer.coordinate },
    })),
  };
}

function recentTrace(samples: Sample[], now: number): GeoJsonLineCollection {
  const cutoff = now - 5 * 60 * 1000;
  const recent = samples
    .map((sample) => ({ sample, timestamp: Date.parse(sample.t) }))
    .filter(({ sample, timestamp }) => Number.isFinite(timestamp) && timestamp >= cutoff && timestamp <= now && Number.isFinite(sample.lat) && Number.isFinite(sample.lon))
    .sort((a, b) => a.timestamp - b.timestamp);
  if (recent.length < 2) return EMPTY_COLLECTION;
  return {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { label: "Ostatnie 5 minut" },
      geometry: { type: "LineString", coordinates: recent.map(({ sample }) => [sample.lon, sample.lat]) },
    }],
  };
}

function coordinateDistance(a: Position, b: Position): number {
  const latitude = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const longitudeScale = 111320 * Math.max(Math.cos(latitude), 0.1);
  return Math.hypot((b[0] - a[0]) * longitudeScale, (b[1] - a[1]) * 111320);
}

function featureCoordinates(feature: SkiFeature): Position[] {
  return feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] ?? [] : feature.geometry.coordinates;
}

function featureLengthM(feature: SkiFeature): number {
  const coordinates = featureCoordinates(feature);
  let lengthM = 0;
  for (let index = 1; index < coordinates.length; index += 1) lengthM += coordinateDistance(coordinates[index - 1], coordinates[index]);
  return lengthM;
}

function terrainElevationAt(map: maplibregl.Map | null, coordinate: Position): number | null {
  try {
    const elevation = map?.queryTerrainElevation({ lng: coordinate[0], lat: coordinate[1] });
    if (typeof elevation !== "number" || !Number.isFinite(elevation)) return null;
    // MapLibre 6 zwraca wysokość pomnożoną przez `exaggeration` terenu.
    // Dzielimy, żeby dostawać rzeczywiste metry (spadki i przewyższenia).
    const exaggeration = map?.getTerrain()?.exaggeration ?? 1;
    return exaggeration > 0 ? elevation / exaggeration : elevation;
  } catch {
    return null;
  }
}

function featureReferenceCoordinate(feature: SkiFeature): Position | null {
  return referenceCoordinateForFeatures([feature]);
}

function formatDistance(distanceM: number | null): string {
  if (distanceM === null) return "brak danych";
  if (distanceM >= 10000) return `${(distanceM / 1000).toFixed(0)} km`;
  return `${(distanceM / 1000).toFixed(1)} km`;
}

function formatElevationDifference(elevationM: number | null): string {
  return elevationM === null ? "brak DEM" : `${Math.round(elevationM)} m`;
}

function formatAverageSlope(lengthM: number | null, elevationDifferenceM: number | null): string {
  if (lengthM === null || elevationDifferenceM === null || lengthM <= 0) return "brak";
  return `${((elevationDifferenceM / lengthM) * 100).toFixed(1)}%`;
}

function groomingLabel(grooming: string): string {
  if (grooming === "backcountry") return "nieratrakowana (backcountry)";
  if (grooming === "mogul") return "muldy";
  if (grooming === "no") return "nieprzygotowana";
  if (!grooming || grooming === "classic") return "";
  return grooming;
}

function selectedFeatureFor(feature: SkiFeature, groupFeatures: SkiFeature[], source: "pistes" | "lifts", ids: string[], map: maplibregl.Map | null, navigationCoordinate: Position | null = null): SelectedFeature {
  const properties = feature.properties;
  const kind = source === "lifts" ? "lift" : "piste";
  const stats = groupFeatureStats(groupFeatures, (coordinate) => terrainElevationAt(map, coordinate));
  return {
    source,
    ids,
    uid: properties.uid,
    label: properties.label || properties.name || (kind === "lift" ? "Wyciąg" : "Bez nazwy"),
    kind,
    difficulty: properties.difficulty,
    color: source === "lifts" ? "#dc2626" : properties.difficultyColor,
    warning: properties.warning,
    grooming: properties.grooming,
    aerialway: properties.aerialway,
    openingHours: properties.openingHours,
    lengthM: stats.lengthM,
    elevationDifferenceM: stats.elevationDifferenceM,
    navigationCoordinate,
  };
}

function itemLabel(feature: SkiFeature): string {
  if (feature.properties.routeKind === "lift") return feature.properties.name || feature.properties.ref;
  return feature.properties.label || feature.properties.name;
}

function mapItemsFor(data: SkiData): MapItem[] {
  const groups = new Map<string, MapItem>();
  const add = (feature: SkiFeature, source: "pistes" | "lifts"): void => {
    const rawLabel = itemLabel(feature);
    const key = `${feature.properties.site ?? ""}\u0000${rawLabel || feature.properties.uid}`;
    const existing = groups.get(key);
    if (existing) {
      existing.ids.push(feature.properties.uid);
      existing.distanceM += featureLengthM(feature);
      return;
    }
    const isLift = source === "lifts";
    const label = rawLabel || (isLift ? "Wyciąg" : "Trasa (bez nazwy)");
    groups.set(key, {
      source,
      ids: [feature.properties.uid],
      label,
      displayLabel: label,
      aerialway: isLift ? feature.properties.aerialway : "",
      site: feature.properties.site,
      color: isLift ? "#7c3aed" : feature.properties.difficultyColor,
      kind: isLift ? "wyciąg" : "trasa",
      distanceM: featureLengthM(feature),
    });
  };
  for (const feature of data.pistes.features) add(feature, "pistes");
  for (const feature of data.lifts.features) add(feature, "lifts");
  const siteRank = (site: string | null): number => site === RESORT_SITE ? 0 : site ? 1 : 2;
  return [...groups.values()].sort((first, second) =>
    siteRank(first.site) - siteRank(second.site)
    || (first.site ?? "").localeCompare(second.site ?? "", "pl", { sensitivity: "base" })
    || (first.kind === second.kind ? 0 : first.kind === "trasa" ? -1 : 1)
    || first.label.localeCompare(second.label, "pl", { numeric: true, sensitivity: "base" }),
  );
}

function routeDistanceLabel(distanceM: number): string {
  if (distanceM >= 10000) return `${(distanceM / 1000).toFixed(0)} km`;
  return `${(distanceM / 1000).toFixed(1)} km`;
}

function withinBounds(position: Position): boolean {
  return position[0] >= ISCHGL_BOUNDS[0] && position[0] <= ISCHGL_BOUNDS[2] && position[1] >= ISCHGL_BOUNDS[1] && position[1] <= ISCHGL_BOUNDS[3];
}

/** Widok początkowy: wszystkie trasy, wyciągi i parkingi, południe u góry. */
function showInitialView(map: maplibregl.Map, data: SkiData, duration: number): void {
  const coordinates: Position[] = PARKINGS.map((parking) => parking.coordinates);
  for (const feature of [...data.pistes.features, ...data.lifts.features]) {
    const points = feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] : feature.geometry.coordinates;
    coordinates.push(...points);
  }
  const bounds = coordinates.reduce((result, coordinate) => result.extend(coordinate), new maplibregl.LngLatBounds(coordinates[0], coordinates[0]));
  const camera = map.cameraForBounds(bounds, { padding: 48, maxZoom: 14, bearing: DEFAULT_MAP_BEARING });
  if (!camera || camera.zoom === undefined) return;
  map.easeTo({ center: camera.center, zoom: camera.zoom + 1, bearing: DEFAULT_MAP_BEARING, pitch: 40, duration });
}

type LiveLocations = Pick<ReturnType<typeof useLiveLocations>, "peers" | "error">;
const NO_LIVE_LOCATIONS: LiveLocations = { peers: [], error: null };

/**
 * Pozycje grupy i wysyłka własnej. Osobny komponent, montowany tylko przy
 * otwartej mapie: ukryta mapa nie odpytuje sieci, a powrót czyta świeży profil
 * (np. po wyłączeniu udostępniania w ustawieniach).
 */
function LiveLocationsLink({ now, reportGpsFixRef, onChange }: {
  now: number;
  reportGpsFixRef: RefObject<((fix: GpsLocationFix) => void) | null>;
  onChange: (next: LiveLocations) => void;
}) {
  const { peers, error, reportGpsFix } = useLiveLocations(now);
  useEffect(() => {
    reportGpsFixRef.current = reportGpsFix;
    return () => { reportGpsFixRef.current = null; };
  }, [reportGpsFix, reportGpsFixRef]);
  useEffect(() => onChange({ peers, error }), [peers, error, onChange]);
  useEffect(() => () => onChange(NO_LIVE_LOCATIONS), [onChange]);
  return null;
}

/**
 * Mapa zostaje zamontowana po przejściu na inną zakładkę (`active = false`),
 * żeby powrót nie ładował jej od nowa. `onLoadFailed` zgłasza nieudane
 * wczytanie — takiej instancji nie warto trzymać.
 */
export default function MapView({ active, onLoadFailed }: { active: boolean; onLoadFailed: () => void }) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const highlightedRef = useRef<SelectedFeature | null>(null);
  const mapDataRef = useRef<SkiData>(emptyMapData());
  const itemIndexRef = useRef(new Map<string, MapItem>());
  const routePointsRef = useRef<{ start: Position | null; end: Position | null }>({ start: null, end: null });
  const routeMarkersRef = useRef<{ start: maplibregl.Marker | null; end: maplibregl.Marker | null }>({ start: null, end: null });
  const hasCenteredOnPosition = useRef(false);
  const hasFittedSlopes = useRef(false);
  const elevationCacheRef = useRef(new Map<string, number>());
  const routeModeRef = useRef<RouteMode>("idle");
  const autoRouteRef = useRef(false);
  const navigationFromGpsRef = useRef(false);
  const lastNavigationRefreshRef = useRef(0);
  const routeGenerationRef = useRef(0);
  const blinkRef = useRef(0);
  const reportGpsFixRef = useRef<((fix: GpsLocationFix) => void) | null>(null);
  const [liveLocations, setLiveLocations] = useState<LiveLocations>(NO_LIVE_LOCATIONS);
  const [mapData, setMapData] = useState<SkiData>(emptyMapData);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [basemapReady, setBasemapReady] = useState<boolean | null>(null);
  const [position, setPosition] = useState<DevicePosition | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [transientAlert, setTransientAlert] = useState<string | null>(null);
  const [routeMode, setRouteMode] = useState<RouteMode>("idle");
  const [manualStart, setManualStart] = useState<Position | null>(null);
  const [destination, setDestination] = useState<Position | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routing, setRouting] = useState(false);
  const [selected, setSelected] = useState<SelectedFeature | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [samples, setSamples] = useState<Sample[]>([]);
  const [runs, setRuns] = useState<StoredRun[]>([]);
  const [coverageOn, setCoverageOn] = useState(false);
  const device = useDevice();
  // Najświeższa funkcja syncRoute bez wywoływania efektu przy każdym renderze.
  const syncRouteRef = useRef(device.syncRoute);
  useEffect(() => {
    syncRouteRef.current = device.syncRoute;
  });

  const deviceStart = position && withinBounds(position.coordinate) ? position.coordinate : null;
  const start = manualStart ?? deviceStart;
  const trace = useMemo(() => recentTrace(samples, now), [samples, now]);
  const mapItems = useMemo(() => mapItemsFor(mapData), [mapData]);
  const filteredMapItems = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pl");
    if (!query) return mapItems;
    return mapItems.filter((item) => {
      const typeLabel = item.aerialway ? AERIALWAY_LABELS[item.aerialway] ?? item.aerialway : "";
      return `${item.displayLabel} ${typeLabel}`.toLocaleLowerCase("pl").includes(query);
    });
  }, [mapItems, search]);
  const featureIndex = useMemo(() => {
    const index = new Map<string, SkiFeature>();
    for (const feature of [...mapData.pistes.features, ...mapData.lifts.features]) index.set(feature.properties.uid, feature);
    return index;
  }, [mapData]);
  const routeSequence = useMemo(() => {
    if (!route) return [];
    const seen = new Set<string>();
    return route.sequence.filter((item) => {
      const key = `${item.kind}:${item.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [route]);

  // Pokrycie tras liczone na bieżąco z zjazdów (bez zmiany schematu). `Date.now()`
  // w memo jest ok: okno liczymy po lokalnym dniu, więc przeliczamy przy zmianie
  // zjazdów albo danych OSM, a nie co sekundę.
  const coverage = useMemo(() => routeCoverage(runs, mapData, Date.now()), [runs, mapData]);
  // Brak danych tras -> przycisk zablokowany (bez komunikatu).
  const coverageDisabled = coverage.total === 0;
  const coverageActive = coverageOn && !coverageDisabled;

  const syncNotice = routeSyncNotice({
    deviceState: device.state,
    routeSync: device.routeSync,
    routeSyncError: device.routeSyncError,
    deviceError: device.error,
  });

  useEffect(() => {
    mapDataRef.current = mapData;
    itemIndexRef.current = new Map(mapItems.flatMap((item) => item.ids.map((uid) => [uid, item] as const)));
  }, [mapData, mapItems]);

  useEffect(() => {
    routeModeRef.current = routeMode;
  }, [routeMode]);

  // Błędy wczytywania mapy i brak GPS to informacje jednorazowe — po chwili
  // znikają same, żeby nie zasłaniać mapy przy każdym wejściu.
  useEffect(() => {
    if (!mapError) return undefined;
    const timer = window.setTimeout(() => setMapError(null), TRANSIENT_ALERT_MS);
    return () => window.clearTimeout(timer);
  }, [mapError]);

  useEffect(() => {
    if (!transientAlert) return undefined;
    const timer = window.setTimeout(() => setTransientAlert(null), TRANSIENT_ALERT_MS);
    return () => window.clearTimeout(timer);
  }, [transientAlert]);

  useEffect(() => {
    let current = true;
    loadSkiData()
      .then((loaded) => {
        if (current) setMapData(loaded);
      })
      .catch((error: unknown) => {
        if (!current) return;
        setMapError(error instanceof Error ? error.message : String(error));
        onLoadFailed();
      });
    return () => {
      current = false;
    };
  }, [onLoadFailed]);

  // Ślad i pokrycie odświeżamy przy każdym wejściu na mapę: zjazd usunięty
  // w innej zakładce nie zmienia `dataRevision`.
  useEffect(() => {
    if (!active) return undefined;
    let current = true;
    getAllStoredSamples()
      .then((loaded) => {
        if (current) setSamples(loaded);
      })
      .catch(() => {
        if (current) setSamples([]);
      });
    return () => {
      current = false;
    };
  }, [active, device.dataRevision]);

  useEffect(() => {
    if (!active) return undefined;
    let current = true;
    getAllRuns()
      .then((loaded) => {
        if (current) setRuns(loaded);
      })
      .catch(() => {
        if (current) setRuns([]);
      });
    return () => {
      current = false;
    };
  }, [active, device.dataRevision]);

  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, [active]);

  // GPS tylko przy otwartej mapie. Po wyjściu zapominamy pozycję, żeby po
  // powrocie nie pokazywać ani nie nawigować ze starego miejsca.
  useEffect(() => {
    if (!active) return undefined;
    if (!navigator.geolocation) {
      setTransientAlert("Ta przeglądarka nie udostępnia GPS.");
      return undefined;
    }
    const watchId = navigator.geolocation.watchPosition(
      (next) => {
        setGpsError(null);
        setPosition({ coordinate: [next.coords.longitude, next.coords.latitude], accuracy: next.coords.accuracy });
        reportGpsFixRef.current?.({
          latitude: next.coords.latitude,
          longitude: next.coords.longitude,
          accuracyM: next.coords.accuracy,
          timestamp: next.timestamp,
        });
      },
      (error) => setGpsError(gpsNotice(error.code)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watchId);
      setPosition(null);
    };
  }, [active]);

  // Podkład wektorowy wczytujemy do pamięci PRZED utworzeniem mapy — dzięki
  // temu offline nie zależy od obsługi HTTP Range przez service worker.
  useEffect(() => {
    let current = true;
    void prepareBasemap().then((ready) => {
      if (!current) return;
      setBasemapReady(ready);
      if (!ready) onLoadFailed();
    });
    return () => {
      current = false;
    };
  }, [onLoadFailed]);

  useEffect(() => {
    if (basemapReady === null) return undefined;
    if (!mapContainer.current || mapRef.current) return undefined;
    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: buildMapStyle({ basemap: basemapReady }),
      center: ISCHGL_CENTER,
      zoom: window.matchMedia("(max-width: 768px)").matches ? 13 : 14,
      pitch: 40,
      bearing: DEFAULT_MAP_BEARING,
      maxPitch: 85,
      maxZoom: 19,
    });
    mapRef.current = map;
    // Mini-mapy śladu przejmują obrót dużej mapy.
    setMainMapBearing(map.getBearing());
    map.on("rotate", () => setMainMapBearing(map.getBearing()));
    map.addControl(new maplibregl.ScaleControl(), "bottom-left");
    const parkingMarkers = PARKINGS.map((parking) => {
      const element = document.createElement("div");
      element.className = "parking-marker";
      element.setAttribute("role", "img");
      element.setAttribute("aria-label", `Parking ${parking.name}`);
      element.title = parking.name;
      element.innerHTML = `
        <svg viewBox="0 0 32 42" aria-hidden="true">
          <path class="parking-marker-pin" d="M16 41S2 25.5 2 15C2 7.3 8.3 1 16 1s14 6.3 14 14c0 10.5-14 26-14 26Z" />
          <text class="parking-marker-letter" x="16" y="21" text-anchor="middle">P</text>
        </svg>`;
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        selectParking(parking);
      });
      return new maplibregl.Marker({ element, anchor: "bottom" }).setLngLat(parking.coordinates).addTo(map);
    });
    let cancelled = false;
    const installLayers = async () => {
      if (cancelled || map.getSource("pistes")) return;
      try {
        await addLiftImages(map, () => cancelled);
      } catch (error: unknown) {
        if (cancelled) return;
        setMapError(error instanceof Error ? error.message : String(error));
        onLoadFailed();
        return;
      }
      if (cancelled) return;
       map.addSource("pistes", { type: "geojson", data: mapData.pistes as never, promoteId: "uid" });
       map.addSource("lifts", { type: "geojson", data: mapData.lifts as never, promoteId: "uid" });
        map.addSource("recent-trace", { type: "geojson", data: EMPTY_COLLECTION as never });
        map.addSource("map-points", { type: "geojson", data: EMPTY_POINTS as never });
        map.addSource("peer-points", { type: "geojson", data: EMPTY_PEER_POINTS as never });
        map.addSource("route-result", { type: "geojson", data: EMPTY_COLLECTION as never });
       map.addLayer({ id: "pistes-area-fill", type: "fill", source: "pistes", filter: POLYGON_GEOMETRY_FILTER, paint: { "fill-color": COLOR_EXPRESSION, "fill-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.5, 0.26] as never } });
       map.addLayer({ id: "pistes-area-outline", type: "line", source: "pistes", filter: POLYGON_GEOMETRY_FILTER, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", COLOR_EXPRESSION] as never, "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 3, 1.5] as never } });
       map.addLayer({ id: "pistes-casing", type: "line", source: "pistes", filter: LINE_GEOMETRY_FILTER, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", "#ffffff"] as never, "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 10, 6] as never } });
       map.addLayer({ id: "pistes-line", type: "line", source: "pistes", filter: LINE_GEOMETRY_FILTER, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": COLOR_EXPRESSION, "line-width": 3, "line-opacity": 0.95 } });
       map.addLayer({ id: "pistes-warning-stripe", type: "line", source: "pistes", filter: ["all", LINE_GEOMETRY_FILTER, ["get", "warning"]] as never, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": WARNING_COLOR_EXPRESSION, "line-width": 3, "line-dasharray": [2, 10] } });
        map.addLayer({ id: "pistes-hit", type: "line", source: "pistes", filter: LINE_GEOMETRY_FILTER, paint: { "line-color": "rgba(0, 0, 0, 0)", "line-width": 18 } });
        map.addLayer({ id: "lifts-line", type: "line", source: "lifts", layout: { "line-cap": "round" }, paint: { "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", "#dc2626"] as never, "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 5, 2.5] as never, "line-dasharray": [2, 1.5] } });
        map.addLayer({ id: "lifts-hit", type: "line", source: "lifts", paint: { "line-color": "rgba(0, 0, 0, 0)", "line-width": 18 } });
      map.addLayer({ id: "recent-trace-casing", type: "line", source: "recent-trace", paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.8 } });
      map.addLayer({ id: "recent-trace-line", type: "line", source: "recent-trace", paint: { "line-color": "#ed7657", "line-width": 4, "line-dasharray": [1, 1.5] } });
      map.addLayer({ id: "route-casing", type: "line", source: "route-result", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 9 } });
      map.addLayer({ id: "route-piste", type: "line", source: "route-result", filter: ["!=", ["get", "kind"], "lift"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1557b0", "line-width": 6 } });
       map.addLayer({ id: "route-lift", type: "line", source: "route-result", filter: ["==", ["get", "kind"], "lift"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#7c3aed", "line-width": 6, "line-dasharray": [2, 1.5] } });
       // All labels sit above the route ribbon so it never paints over them.
       map.addLayer({ id: "pistes-labels", type: "symbol", source: "pistes", filter: ["all", ...PISTES_LABEL_CONDITIONS] as never, layout: { "symbol-placement": "line", "symbol-spacing": 150, "text-field": ["get", "label"], "text-size": scaledTextPx(11, TEXT_CAP_PX.tiny), "text-font": ["Noto Sans Bold"], "text-allow-overlap": false, "text-optional": true }, paint: { "text-color": "#ffffff", "text-halo-color": "#17363b", "text-halo-width": 1.5 } });
       // Tiled lift icons along the line (~2x denser than piste names). They always
       // render, so neighbours stay visible even where a name covers one of them.
       map.addLayer({ id: "lifts-icons-line", type: "symbol", source: "lifts", filter: ["all", ...LIFTS_ICON_CONDITIONS] as never, layout: { "symbol-placement": "line", "symbol-spacing": 75, "icon-image": LIFT_ICON_IMAGE_EXPRESSION as never, "icon-size": 0.62, "icon-keep-upright": true, "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: {} });
       map.addLayer({ id: "lifts-names", type: "symbol", source: "lifts", filter: ["all", ...LIFTS_LABEL_CONDITIONS] as never, layout: { "symbol-placement": "line-center", "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": scaledTextPx(11, TEXT_CAP_PX.tiny), "text-anchor": "left", "text-offset": [1.8, 0], "text-allow-overlap": false }, paint: { "text-color": "#7f1d1d", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
       map.addLayer({ id: "route-piste-labels", type: "symbol", source: "route-result", filter: ["all", ["==", ["get", "kind"], "piste"], ["has", "label"]], layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": scaledTextPx(16, TEXT_CAP_PX.medium), "text-letter-spacing": 0.05, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#1557b0", "text-halo-color": "#ffffff", "text-halo-width": 3, "text-halo-blur": 0.2 } });
       map.addLayer({ id: "route-lift-labels", type: "symbol", source: "route-result", filter: ["all", ["==", ["get", "kind"], "lift"], ["has", "label"]], layout: { "symbol-placement": "line-center", "icon-image": LIFT_ICON_IMAGE_EXPRESSION as never, "icon-size": 0.85, "icon-anchor": "right", "icon-offset": [-6, 0], "icon-keep-upright": true, "icon-allow-overlap": true, "icon-ignore-placement": true, "text-anchor": "left", "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": scaledTextPx(16, TEXT_CAP_PX.medium), "text-letter-spacing": 0.05, "text-offset": [1.8, 0], "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#5b21b6", "text-halo-color": "#ffffff", "text-halo-width": 3, "text-halo-blur": 0.2 } });
        map.addLayer({ id: "map-points", type: "circle", source: "map-points", paint: { "circle-color": "#1976d2", "circle-radius": 8, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
        map.addLayer({ id: "peer-points", type: "circle", source: "peer-points", paint: { "circle-color": ["get", "color"], "circle-radius": 9, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
        map.addLayer({ id: "peer-labels", type: "symbol", source: "peer-points", layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": scaledTextPx(12, TEXT_CAP_PX.small), "text-anchor": "top", "text-offset": [0, 1.45], "text-allow-overlap": false, "text-optional": true }, paint: { "text-color": "#17363b", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
      map.on("click", (event) => {
        const activeRouteMode = routeModeRef.current;
        const hit = map.queryRenderedFeatures(event.point, { layers: ["pistes-hit", "pistes-area-fill", "lifts-hit"] });
        if (activeRouteMode !== "idle") {
          const clicked: Position = [event.lngLat.lng, event.lngLat.lat];
          const liftHit = hit.find((feature) => feature.layer?.id === "lifts-hit");
          const liftUid = liftHit ? String(liftHit.properties?.uid ?? liftHit.id ?? "") : undefined;
          const snap = snapToPiste(mapDataRef.current.lines, clicked, liftUid);
           if (!snap) {
             setRouteError("Kliknij w liniową trasę, maksymalnie 100 m od niej.");
             return;
           }
           if (activeRouteMode === "start") {
             routePointsRef.current = { start: snap.coordinate, end: null };
             updateRouteMarkers(routePointsRef.current);
             setManualStart(snap.coordinate);
             setDestination(null);
             setRouteMode("end");
           } else {
             routePointsRef.current = { start: routePointsRef.current.start, end: snap.coordinate };
             updateRouteMarkers(routePointsRef.current);
             autoRouteRef.current = true;
             setDestination(snap.coordinate);
             setRouteMode("idle");
           }
           setRoute(null);
           setRouteError(null);
           return;
        }
        if (hit.length === 0) closeSelected();
      });
      const select = (event: maplibregl.MapLayerMouseEvent, source: "pistes" | "lifts") => {
        if (routeModeRef.current !== "idle") return;
        const feature = event.features?.[0];
        if (!feature) return;
        const uid = String(feature.properties?.uid ?? feature.id ?? "");
         const group = itemIndexRef.current.get(uid);
         const ids = group?.ids ?? [uid];
         const dataFeature = mapDataRef.current[source].features.find((candidate) => candidate.properties.uid === uid);
         if (!dataFeature) return;
         const groupFeatures = ids
           .map((id) => mapDataRef.current[source].features.find((candidate) => candidate.properties.uid === id))
           .filter((candidate): candidate is SkiFeature => Boolean(candidate));
         const next = selectedFeatureFor(dataFeature, groupFeatures.length > 0 ? groupFeatures : [dataFeature], source, ids, map, [event.lngLat.lng, event.lngLat.lat]);
         clearHighlightedFeature();
         for (const id of next.ids) map.setFeatureState({ source, id }, { selected: true });
        highlightedRef.current = next;
        setSelected(next);
      };
      map.on("click", "pistes-hit", (event) => select(event, "pistes"));
      map.on("click", "pistes-area-fill", (event) => select(event, "pistes"));
      map.on("click", "lifts-hit", (event) => select(event, "lifts"));
      map.on("mouseenter", "pistes-hit", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "pistes-hit", () => { map.getCanvas().style.cursor = ""; });
      map.on("mouseenter", "pistes-area-fill", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "pistes-area-fill", () => { map.getCanvas().style.cursor = ""; });
      map.on("mouseenter", "lifts-hit", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "lifts-hit", () => { map.getCanvas().style.cursor = ""; });
      setMapReady(true);
    };
    map.on("style.load", () => {
      void installLayers();
    });
    map.on("error", (event) => {
      const mapErrorEvent = event as typeof event & { sourceId?: string; tile?: unknown };
      const errorMessage = event.error?.message ?? "";
      if (mapErrorEvent.sourceId || mapErrorEvent.tile || errorMessage.includes(".png")) return;
      if (errorMessage) setMapError(errorMessage);
    });
    return () => {
      cancelled = true;
      for (const marker of Object.values(routeMarkersRef.current)) marker?.remove();
      map.remove();
      for (const marker of parkingMarkers) marker.remove();
      mapRef.current = null;
    };
    // The map is created once; source data is synchronized by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    sourceData(map, "pistes", mapData.pistes);
    sourceData(map, "lifts", mapData.lifts);
    if (hasFittedSlopes.current || hasCenteredOnPosition.current) return;
    if (mapData.pistes.features.length + mapData.lifts.features.length === 0) return;
    hasFittedSlopes.current = true;
    showInitialView(map, mapData, 0);
  }, [mapData, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    sourceData(map, "recent-trace", trace);
  }, [trace, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    sourceData(map, "map-points", pointCollection(position));
  }, [mapReady, position]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    sourceData(map, "peer-points", peerPointCollection(liveLocations.peers));
  }, [liveLocations.peers, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    sourceData(map, "route-result", route?.segments ?? EMPTY_COLLECTION);
    // Route labels (bigger, restyled) never exactly cover base labels, so the
    // routed features are excluded from base label layers while a route is shown.
    const routedUids = route ? Array.from(new Set(route.sequence.map((item) => item.uid))) : [];
    const withExclusion = (conditions: unknown[]): unknown =>
      (routedUids.length === 0
        ? ["all", ...conditions]
        : ["all", ...conditions, ["!", ["in", ["get", "uid"], ["literal", routedUids]]]]) as never;
    if (map.getLayer("pistes-labels")) map.setFilter("pistes-labels", withExclusion(PISTES_LABEL_CONDITIONS) as never);
    if (map.getLayer("lifts-icons-line")) map.setFilter("lifts-icons-line", withExclusion(LIFTS_ICON_CONDITIONS) as never);
    if (map.getLayer("lifts-names")) map.setFilter("lifts-names", withExclusion(LIFTS_LABEL_CONDITIONS) as never);
  }, [mapReady, route]);

  // Pokrycie tras: stan `traveled` na każdym elemencie trasy liniowej. MapLibre
  // scala stany, więc `selected` ustawiane przy kliknięciu zostaje.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    for (const [uid, key] of coverage.keyByUid) {
      map.setFeatureState({ source: "pistes", id: uid }, { traveled: coverage.visited.has(key) });
    }
  }, [coverage, mapReady]);

  // Tryb pokrycia: obwódka (casing) jasnozielona (przejechana) / jasnoczerwona
  // (nieodwiedzona, wyraźnie jaśniejsza od czerwieni tras), pogrubiona;
  // zaznaczona zostaje żółta. Po wyłączeniu wraca biała obwódka.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getLayer("pistes-casing")) return;
    if (coverageActive) {
      map.setPaintProperty("pistes-casing", "line-color", ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", ["boolean", ["feature-state", "traveled"], false], "#4ade80", "#fca5a5"] as never);
      map.setPaintProperty("pistes-casing", "line-width", ["case", ["boolean", ["feature-state", "selected"], false], 11, 9] as never);
      return;
    }
    map.setPaintProperty("pistes-casing", "line-color", ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", "#ffffff"] as never);
    map.setPaintProperty("pistes-casing", "line-width", ["case", ["boolean", ["feature-state", "selected"], false], 10, 6] as never);
  }, [coverageActive, mapReady]);

  // Po każdej zmianie geometrii trasy (także po przycięciu w nawigacji co ~5 s)
  // wysyłamy ją na urządzenie. Kontekst urządzenia porównuje CRC i nie wysyła,
  // gdy urządzenie ma już tę wersję.
  useEffect(() => {
    if (!route) return;
    syncRouteRef.current(encodeRoute(route));
  }, [route]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !position || hasCenteredOnPosition.current || !withinBounds(position.coordinate)) return;
    map.easeTo({ center: position.coordinate, zoom: map.getZoom(), duration: 700 });
    hasCenteredOnPosition.current = true;
  }, [mapReady, position]);

  async function calculateRouteFor(routeStart: Position, routeEnd: Position) {
    const generation = routeGenerationRef.current + 1;
    routeGenerationRef.current = generation;
    setRouting(true);
    setRouteError(null);
    // Pozwól przeglądarce namalować markery i komunikat przed synchroniczną
    // budową grafu, która blokuje główny wątek.
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    try {
      const map = mapRef.current;
      const elevationCache = elevationCacheRef.current;
      const cachedElevation = (coordinate: Position): number | null => {
        const key = `${coordinate[0].toFixed(6)},${coordinate[1].toFixed(6)}`;
        const cached = elevationCache.get(key);
        if (cached !== undefined) return cached;
        const value = terrainElevationAt(map, coordinate);
        if (value !== null) elevationCache.set(key, value);
        return value;
      };
      // Wysokości z DEM tylko wtedy, gdy są dostępne dla całej sieci tras.
      // Częściowo wczytane kafelki dają mieszankę null/wartości, która łamie
      // spójność kierunków w grafie (np. domyślny start z P1 gubił połączenie).
      const hasNetworkElevation = map?.areTilesLoaded() === true && mapData.lines.every((feature) => {
        const coordinates = feature.geometry.coordinates;
        return cachedElevation(coordinates[0]) !== null && cachedElevation(coordinates[coordinates.length - 1]) !== null;
      });
      const result = await findRoute(mapData.lines, routeStart, routeEnd, hasNetworkElevation ? cachedElevation : undefined);
      // Wynik spóźniony (wyczyszczenie lub nowy cel) nie może nadpisać stanu.
      if (generation !== routeGenerationRef.current) return;
      setRoute(result);
    } catch (error: unknown) {
      if (generation !== routeGenerationRef.current) return;
      setRoute(null);
      setRouteError(error instanceof Error ? error.message : String(error));
    } finally {
      if (generation === routeGenerationRef.current) setRouting(false);
    }
  }

  useEffect(() => {
    if (!autoRouteRef.current || !destination || !start || routing) return;
    autoRouteRef.current = false;
    void calculateRouteFor(start, destination);
  }, [destination, start, routing]);

  useEffect(() => {
    if (!navigationFromGpsRef.current || !destination || !position || !withinBounds(position.coordinate)) return;
    // Przybycie sprawdzamy na każdym fixie, niezależnie od odstępu odświeżania
    // i progu ruchu, żeby oscylujący GPS nie trzymał trasy w nieskończoność.
    if (coordinateDistance(position.coordinate, destination) <= NAVIGATION_ARRIVAL_M) {
      clearRoute();
      return;
    }
    if (routing) return;
    const now = Date.now();
    if (now - lastNavigationRefreshRef.current < NAVIGATION_REFRESH_MS) return;
    const origin = routePointsRef.current.start;
    if (origin && coordinateDistance(origin, position.coordinate) < NAVIGATION_MOVE_THRESHOLD_M) return;
    lastNavigationRefreshRef.current = now;
    // Zbyt słaby fix nie nadaje się ani do przycinania, ani do routingu od nowa.
    if (position.accuracy > NAVIGATION_MAX_ACCURACY_M) return;
    if (route) {
      const snapped = snapToRoute(route, position.coordinate);
      // GPS wciąż na zaplanowanej trasie: tylko przycinamy przebyty odcinek,
      // bez przebudowy grafu (koszt liniowy, brak migotania wyniku).
      if (snapped && snapped.offsetM <= Math.max(position.accuracy, NAVIGATION_ON_ROUTE_M) && snapped.alongM > 2) {
        const trimmed = trimRoute(route, snapped.alongM);
        if (trimmed) {
          routePointsRef.current = { start: snapped.coordinate, end: destination };
          updateRouteMarkers(routePointsRef.current);
          setManualStart(snapped.coordinate);
          setRoute(trimmed);
          return;
        }
      }
    }
    routePointsRef.current = { start: position.coordinate, end: destination };
    updateRouteMarkers(routePointsRef.current);
    setManualStart(position.coordinate);
    void calculateRouteFor(position.coordinate, destination);
  }, [position, route, destination, routing]);

  function centerOnPosition() {
    if (!position || !mapRef.current) return;
    mapRef.current.flyTo({ center: position.coordinate, zoom: Math.max(mapRef.current.getZoom(), 14), essential: true });
  }

  /** Tylko kamera: zaznaczenie, wyznaczona trasa i tryb pokrycia zostają. */
  function resetView(): void {
    if (!mapRef.current) return;
    // Spóźniony pierwszy fix GPS nie może od razu przesunąć przywróconego widoku.
    hasCenteredOnPosition.current = true;
    showInitialView(mapRef.current, mapData, 600);
  }

  function updateRouteMarkers(points: { start: Position | null; end: Position | null }): void {
    const map = mapRef.current;
    for (const marker of Object.values(routeMarkersRef.current)) marker?.remove();
    routeMarkersRef.current = { start: null, end: null };
    if (!map) return;
    if (points.start) routeMarkersRef.current.start = new maplibregl.Marker({ color: "#16a34a" }).setLngLat(points.start).addTo(map);
    if (points.end) routeMarkersRef.current.end = new maplibregl.Marker({ color: "#dc2626" }).setLngLat(points.end).addTo(map);
  }

  function clearHighlightedFeature(): void {
    const map = mapRef.current;
    blinkRef.current += 1;
    const highlighted = highlightedRef.current;
    if (map && highlighted && (highlighted.source === "pistes" || highlighted.source === "lifts")) {
      for (const id of highlighted.ids) map.setFeatureState({ source: highlighted.source, id }, { selected: false });
    }
    highlightedRef.current = null;
  }

  function closeSelected(): void {
    clearHighlightedFeature();
    setSelected(null);
  }

  function selectMapItem(item: MapItem): void {
    const map = mapRef.current;
    const features = item.ids
      .map((id) => featureIndex.get(id))
      .filter((candidate): candidate is SkiFeature => Boolean(candidate));
    const feature = features[0];
    if (!map || !feature) return;
    clearHighlightedFeature();
    for (const id of item.ids) map.setFeatureState({ source: item.source, id }, { selected: true });
    const reference = referenceCoordinateForFeatures(features) ?? featureReferenceCoordinate(feature);
    const next = selectedFeatureFor(feature, features, item.source, item.ids, map, reference);
    highlightedRef.current = next;
    setSelected(next);
    blinkSelection(item.source, item.ids);
  }

  function selectParking(parking: Parking): void {
    clearHighlightedFeature();
    const next: SelectedFeature = {
      source: "parking",
      ids: [],
      uid: `parking/${parking.id}`,
      label: parking.name,
      kind: "parking",
      difficulty: "unknown",
      color: "#0b3d66",
      warning: false,
      grooming: "",
      aerialway: "",
      openingHours: "",
      lengthM: null,
      elevationDifferenceM: null,
      navigationCoordinate: parking.coordinates,
    };
    highlightedRef.current = next;
    setSelected(next);
  }

  function blinkSelection(source: "pistes" | "lifts", ids: string[]): void {
    const map = mapRef.current;
    if (!map) return;
    const token = ++blinkRef.current;
    const pulses = [false, true, false, true, false, true, false, true, false, true];
    pulses.forEach((on, index) => {
      window.setTimeout(() => {
        if (token !== blinkRef.current) return;
        for (const id of ids) map.setFeatureState({ source, id }, { selected: on });
      }, 180 * (index + 1));
    });
  }

  function fitMapItem(item: MapItem): void {
    const map = mapRef.current;
    if (!map) return;
    const coordinates: Position[] = [];
    for (const id of item.ids) {
      const feature = featureIndex.get(id);
      if (!feature) continue;
      const points = feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] : feature.geometry.coordinates;
      coordinates.push(...points);
    }
    if (coordinates.length === 0) return;
    const bounds = coordinates.reduce((result, coordinate) => result.extend(coordinate), new maplibregl.LngLatBounds(coordinates[0], coordinates[0]));
    map.fitBounds(bounds, { padding: 80, maxZoom: 13, bearing: map.getBearing(), pitch: map.getPitch(), duration: 600 });
  }

  function toggleRouteMode(): void {
    if (routeMode !== "idle" || route || routePointsRef.current.start) {
      clearRoute();
      return;
    }
    setRouteError(null);
    routePointsRef.current = { start: null, end: null };
    setRouteMode("start");
  }

  function snappedNavigationStart(position: Position): Position {
    // Przy parkingu pozwalamy na szerszy snap (dojście pieszo), na stoku zostaje 100 m.
    const nearParking = PARKINGS.some((parking) => coordinateDistance(parking.coordinates, position) <= 150);
    const snapped = snapToPiste(mapData.lines, position, undefined, nearParking ? PARKING_SNAP_RADIUS_M : undefined);
    return snapped?.coordinate ?? position;
  }

  function navigateToSelected(): void {
    if (!selected) return;
    const navigationStart = snappedNavigationStart(deviceStart ?? DEFAULT_NAVIGATION_START);
    let target = selected.navigationCoordinate ?? DEFAULT_NAVIGATION_START;
    let liftUid: string | undefined;
    if (selected.kind !== "parking") {
      const feature = featureIndex.get(selected.uid);
      if (!feature) return;
      const groupFeatures = selected.ids
        .map((id) => featureIndex.get(id))
        .filter((candidate): candidate is SkiFeature => Boolean(candidate));
      target = selected.navigationCoordinate
        ?? referenceCoordinateForFeatures(groupFeatures.length > 0 ? groupFeatures : [feature])
        ?? DEFAULT_NAVIGATION_START;
      liftUid = selected.kind === "lift" ? selected.uid : undefined;
    }
    const snapRadius = selected.kind === "parking" ? PARKING_SNAP_RADIUS_M : undefined;
    const snapped = snapToPiste(mapData.lines, target, liftUid, snapRadius);
    if (!snapped) {
      setRouteError("Nie znalazłem trasy w pobliżu wybranego celu.");
      return;
    }
    if (coordinateDistance(navigationStart, snapped.coordinate) <= 1) {
      setRouteError("Jesteś już na miejscu.");
      return;
    }
    navigationFromGpsRef.current = deviceStart !== null;
    lastNavigationRefreshRef.current = Date.now();
    routePointsRef.current = { start: navigationStart, end: snapped.coordinate };
    updateRouteMarkers(routePointsRef.current);
    autoRouteRef.current = true;
    setRoute(null);
    setManualStart(navigationStart);
    setDestination(snapped.coordinate);
    setRouteMode("idle");
    setRouteError(null);
    // Po udanym wyznaczeniu trasy karta szczegółów i wyszukiwarka nie są już
    // potrzebne — zostaje mapa z panelem wyniku trasy.
    closeSelected();
    setMenuOpen(false);
  }

  function clearRoute(): void {
    autoRouteRef.current = false;
    navigationFromGpsRef.current = false;
    lastNavigationRefreshRef.current = 0;
    routeGenerationRef.current += 1;
    setRouting(false);
    routePointsRef.current = { start: null, end: null };
    updateRouteMarkers(routePointsRef.current);
    setRoute(null);
    setDestination(null);
    setManualStart(null);
    setRouteError(null);
    setRouteMode("idle");
    syncRouteRef.current(null); // CLEAR na urządzeniu
  }

  return (
    <div className="map-page">
      {active && <SupabaseAuthProvider><LiveLocationsLink now={now} reportGpsFixRef={reportGpsFixRef} onChange={setLiveLocations} /></SupabaseAuthProvider>}
      <div className="map-canvas" ref={mapContainer} aria-label="Mapa tras narciarskich Ischgl" />
      <div className="map-actions">
        {coverageActive && <span className="map-coverage-counter" role="status">Przejechane {coverage.visitedCount} z {coverage.total} tras</span>}
        <button className="map-icon-button" type="button" onClick={centerOnPosition} disabled={!position} aria-label="Pokaż moją pozycję" title="Pokaż moją pozycję"><Icon name="activity" size={19} /></button>
        <button className={`map-icon-button${menuOpen ? " map-icon-button-active" : ""}`} type="button" onClick={() => setMenuOpen((open) => !open)} aria-label="Szukaj tras i wyciągów" title="Szukaj tras i wyciągów"><Icon name="search" size={19} /></button>
        <button className={`map-icon-button${routeMode !== "idle" || route ? " map-icon-button-active" : ""}`} type="button" onClick={toggleRouteMode} aria-label={route ? "Wyczyść trasę" : "Wyznacz trasę"} title={route ? "Wyczyść trasę" : "Wyznacz trasę"}><Icon name="route" size={19} /></button>
        <button className={`map-icon-button${coverageActive ? " map-icon-button-active" : ""}`} type="button" onClick={() => setCoverageOn((on) => !on)} disabled={coverageDisabled} aria-label="Pokaż pokrycie tras" title="Pokaż pokrycie tras"><Icon name="ski-check" size={19} /></button>
      </div>
      <button className="map-icon-button map-reset-view" type="button" onClick={resetView} disabled={!mapReady} aria-label="Przywróć widok początkowy" title="Przywróć widok początkowy"><Icon name="reset" size={19} /></button>

      {mapError && <div className="map-alert"><Icon name="x" size={16} /><span>{mapError}. Mapa może nie zawierać tras.</span><button className="map-alert-close" type="button" onClick={() => setMapError(null)} aria-label="Zamknij komunikat"><Icon name="x" size={15} /></button></div>}
      {!mapError && gpsError && <div className="map-alert"><Icon name="x" size={16} /><span>{gpsError}</span><button className="map-alert-close" type="button" onClick={() => setGpsError(null)} aria-label="Zamknij komunikat"><Icon name="x" size={15} /></button></div>}
      {!mapError && !gpsError && transientAlert && <div className="map-alert" role="status"><Icon name="x" size={16} /><span>{transientAlert}</span><button className="map-alert-close" type="button" onClick={() => setTransientAlert(null)} aria-label="Zamknij komunikat"><Icon name="x" size={15} /></button></div>}
      {!mapError && !gpsError && !transientAlert && liveLocations.error && <div className="map-alert" role="status" title={liveLocations.error}><Icon name="x" size={16} /><span>Nie udało się zsynchronizować pozycji grupy. Ponowię próbę.</span></div>}
      {!mapError && basemapReady === false && (
        <div className="map-alert" role="status">
          <Icon name="x" size={16} />
          <span>Podkład mapy jest niedostępny — offline wejście bez wcześniejszego pobrania. Odśwież po odzyskaniu sieci.</span>
          <button className="map-alert-close" type="button" onClick={() => window.location.reload()} aria-label="Odśwież aplikację">Odśwież</button>
        </div>
      )}
      {!mapError && !mapReady && <div className="map-loading"><span className="spinner" /> Wczytuję mapę i trasy…</div>}

      {(routeMode !== "idle" || routeError || routing) && (
        <div className="map-route-message" role="status">
          {routing ? "Wyznaczam trasę…" : routeError ?? (routeMode === "start" ? "Kliknij punkt startowy na trasie." : "Kliknij punkt docelowy na trasie.")}
        </div>
      )}

      {selected && (
        <section className="map-feature-card">
          <button className="map-card-close" type="button" onClick={closeSelected} aria-label="Zamknij szczegóły"><Icon name="x" size={16} /></button>
          <span className="map-feature-kicker">{selected.kind === "lift" ? "Wyciąg" : selected.kind === "parking" ? "Parking" : "Trasa"}</span>
           <strong className="map-feature-title" style={{ color: selected.color }}>
             {selected.kind === "lift" && <LiftIcon aerialway={selected.aerialway} size={19} />}
             <span>{selected.label}</span>
           </strong>
           {selected.kind === "lift" && (AERIALWAY_LABELS[selected.aerialway] ?? selected.aerialway) !== "" && (
             <span className="map-feature-type">{AERIALWAY_LABELS[selected.aerialway] ?? selected.aerialway}</span>
           )}
          {selected.kind === "piste" && <span className="map-feature-difficulty">
            <b>{selected.difficulty === "unknown" ? "Trudność nieznana" : selected.difficulty}{selected.warning ? " · ostrzeżenie" : ""}</b>
            {groomingLabel(selected.grooming) && <small>{groomingLabel(selected.grooming)}</small>}
          </span>}
          {selected.kind !== "parking" && selected.openingHours.trim() !== "" && <span className="map-feature-opening-hours"><small>Godziny</small><b>{selected.openingHours}</b></span>}
          {selected.kind !== "parking" && <div className="map-feature-metrics">
            <span title="Długość"><Icon name="ruler" size={14} /><b>{formatDistance(selected.lengthM)}</b></span>
            <span title="Różnica wysokości"><Icon name="mountain" size={14} /><b>{formatElevationDifference(selected.elevationDifferenceM)}</b></span>
            <span title="Średnie nachylenie"><Icon name="percent" size={14} /><b>{formatAverageSlope(selected.lengthM, selected.elevationDifferenceM)}</b></span>
          </div>}
          <button className="map-feature-navigate" type="button" onClick={navigateToSelected}>{selected.kind === "parking" ? "Nawiguj do parkingu" : "Nawiguj"}</button>
        </section>
      )}

      {route && (
        <section className="map-route-result">
          <strong>[{routeDistanceLabel(route.distanceM)}]</strong>
          <div className="map-route-sequence">
            {routeSequence.map((item, index) => (
              <span key={`${item.kind}:${item.label}`} className="map-route-sequence-item">
                {index > 0 && <b>→</b>}
                <span className="map-route-badge" style={{ background: item.kind === "lift" ? "#7c3aed" : item.color }}>
                  {item.kind === "lift" && <LiftIcon aerialway={item.aerialway} size={14} />}
                  <span>{item.label}</span>
                </span>
              </span>
            ))}
          </div>
          <button className="map-clear-route" type="button" onClick={clearRoute}>Wyczyść</button>
          <div className={`map-route-sync${syncNotice ? ` map-route-sync-${syncNotice.tone}` : ""}`} role="status">
            {syncNotice && <span>{syncNotice.text}</span>}
          </div>
        </section>
      )}

      {menuOpen && <aside className="map-search-panel">
        <div className="map-search-heading">
          <label className="map-search-label" htmlFor="map-feature-search">Trasy i wyciągi</label>
          <button className="map-search-close" type="button" onClick={() => setMenuOpen(false)} aria-label="Zamknij menu"><Icon name="x" size={16} /></button>
        </div>
        <div className="map-search-input-wrap">
          <Icon name="search" size={16} />
          <input id="map-feature-search" type="search" placeholder="Szukaj trasy lub wyciągu…" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus />
        </div>
        <div className="map-search-list">
          {filteredMapItems.map((item, index) => {
            const previous = filteredMapItems[index - 1];
            const sectionName = item.site || "Inne";
            const previousSection = previous?.site || "Inne";
            const showSection = index === 0 || sectionName !== previousSection;
            const showKind = showSection || previous?.kind !== item.kind;
            return (
              <div key={`${item.source}/${item.ids[0]}`}>
                {showSection && <div className="map-search-section">{sectionName}</div>}
                {showKind && <div className="map-search-kind">{item.kind === "trasa" ? "Trasy" : "Wyciągi"}</div>}
                <button className="map-search-item" type="button" onClick={() => selectMapItem(item)} onDoubleClick={() => fitMapItem(item)}>
                  <span className="map-search-item-main">
                    <span className="map-search-item-name">
                      {item.kind === "wyciąg" && <LiftIcon aerialway={item.aerialway} size={16} />}
                      <span>{item.displayLabel}</span>
                    </span>
                    <small>{formatDistance(item.distanceM)}</small>
                  </span>
                  <b style={{ background: item.color }}>{item.kind}</b>
                </button>
              </div>
            );
          })}
          {filteredMapItems.length === 0 && <span className="map-search-empty">Brak wyników</span>}
        </div>
      </aside>}
    </div>
  );
}
