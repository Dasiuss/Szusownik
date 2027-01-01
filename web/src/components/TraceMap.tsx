// Mini-mapa 2D: trasy OSM + wyciągi + ślad GPS kolorowany prędkością.
// Używana nad wykresami w szczegółach zjazdu i w widoku „Cały dzień".
//
// Ładowana przez `React.lazy` w widokach, żeby MapLibre nie trafiał do głównego
// bundla (współdzieli chunk z pełnym widokiem mapy). Kamera jest płaska (2D,
// bez terenu), obrócona tak samo jak duża mapa.

import { useCallback, useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Icon } from "./Icon.tsx";
import {
  DIFFICULTY_COLORS,
  ISCHGL_CENTER,
  getSkiDataForMatching,
  loadSkiData,
  type SkiData,
} from "../lib/mapData.ts";
import { buildMapStyle } from "../lib/basemapStyle.ts";
import { getMainMapBearing } from "../lib/mapOrientation.ts";
import { prepareBasemap } from "../lib/pmtilesSource.ts";
import { TEXT_CAP_PX, scaledTextPx } from "../lib/textScale.ts";
import { buildTraceCollection, traceBounds, type TracePoint } from "../lib/traceMap.ts";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const EMPTY_PISTES: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const EMPTY_TRACE: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const PISTE_LABEL_FILTER = ["all", ["==", ["geometry-type"], "LineString"], ["has", "label"]] as never;

const PISTE_COLOR_EXPRESSION = [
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

function addMiniLayers(map: maplibregl.Map): void {
  map.addSource("pistes", { type: "geojson", data: EMPTY_PISTES });
  map.addSource("lifts", { type: "geojson", data: EMPTY_PISTES });
  map.addSource("trace", { type: "geojson", data: EMPTY_TRACE });

  map.addLayer({
    id: "pistes-casing",
    type: "line",
    source: "pistes",
    filter: ["==", ["geometry-type"], "LineString"] as never,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffffff", "line-width": 4, "line-opacity": 0.55 },
  });
  map.addLayer({
    id: "pistes-line",
    type: "line",
    source: "pistes",
    filter: ["==", ["geometry-type"], "LineString"] as never,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": PISTE_COLOR_EXPRESSION, "line-width": 2, "line-opacity": 0.55 },
  });
  map.addLayer({
    id: "lifts-line",
    type: "line",
    source: "lifts",
    layout: { "line-cap": "round" },
    paint: { "line-color": "#dc2626", "line-width": 1.8, "line-dasharray": [2, 1.5] },
  });
  map.addLayer({
    id: "trace-casing",
    type: "line",
    source: "trace",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.65 },
  });
  map.addLayer({
    id: "trace-line",
    type: "line",
    source: "trace",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"] as never, "line-width": 4.5 },
  });
  map.addLayer({
    id: "pistes-labels",
    type: "symbol",
    source: "pistes",
    filter: PISTE_LABEL_FILTER,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 160,
      "text-field": ["get", "label"] as never,
      "text-size": scaledTextPx(11, TEXT_CAP_PX.tiny),
      "text-font": ["Noto Sans Bold"],
      "text-allow-overlap": false,
      "text-optional": true,
    },
    paint: { "text-color": "#17363b", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
  });
}

function applySkiData(map: maplibregl.Map, data: SkiData | null): void {
  if (!data) return;
  const pistes = map.getSource("pistes") as GeoJSONSource | undefined;
  const lifts = map.getSource("lifts") as GeoJSONSource | undefined;
  if (pistes) pistes.setData(data.pistes as never);
  if (lifts) lifts.setData(data.lifts as never);
}

function applyTrace(map: maplibregl.Map, traces: TracePoint[][]): void {
  const source = map.getSource("trace") as GeoJSONSource | undefined;
  if (!source) return;
  source.setData(buildTraceCollection(traces) as never);
  const bounds = traceBounds(traces);
  if (!bounds) return;
  const pad = 0.0009;
  map.fitBounds(
    [
      [bounds[0][0] - pad, bounds[0][1] - pad],
      [bounds[1][0] + pad, bounds[1][1] + pad],
    ],
    // Bez jawnego `bearing` fitBounds obraca mapę na północ.
    { padding: 26, duration: 0, bearing: getMainMapBearing() },
  );
  // Faktyczny obrót kamery — do sprawdzenia w e2e.
  map.getContainer().dataset.bearing = String(map.getBearing());
}

interface TraceMapProps {
  traces: TracePoint[][];
  /** Punkt wskazany na wykresie — kropka na mapie; null/brak = bez kropki. */
  highlight?: { lat: number; lon: number } | null;
  ariaLabel?: string;
}

export default function TraceMap({ traces, highlight, ariaLabel = "Mapa śladu" }: TraceMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const tracesRef = useRef(traces);
  tracesRef.current = traces;
  const highlightRef = useRef(highlight ?? null);
  highlightRef.current = highlight ?? null;
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [expanded, setExpanded] = useState(false);

  const setMarker = useCallback((map: maplibregl.Map, point: { lat: number; lon: number } | null): void => {
    if (!point) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const element = document.createElement("div");
      element.className = "trace-highlight-marker";
      markerRef.current = new maplibregl.Marker({ element, anchor: "center" });
    }
    markerRef.current.setLngLat([point.lon, point.lat]).addTo(map);
  }, []);

  const [skiData, setSkiData] = useState<SkiData | null>(
    () => getSkiDataForMatching(),
  );
  const skiRef = useRef(skiData);
  skiRef.current = skiData;

  // Trasy OSM: cache-first, a gdy ich brak — dociągamy w tle (best-effort).
  useEffect(() => {
    if (skiData) return;
    let active = true;
    loadSkiData()
      .then((data) => {
        if (active) setSkiData(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [skiData]);

  const [basemapReady, setBasemapReady] = useState<boolean | null>(null);

  // Podkład wektorowy wczytany do pamięci — jak w dużej mapie (offline bez Range).
  useEffect(() => {
    let active = true;
    void prepareBasemap().then((ready) => {
      if (active) setBasemapReady(ready);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || basemapReady === null) return;
    const map = new maplibregl.Map({
      container,
      style: buildMapStyle({
        basemap: basemapReady,
        hillshade: false,
        terrain: false,
        contours: true,
        contourProfile: "zoom",
      }),
      center: ISCHGL_CENTER,
      zoom: 12,
      pitch: 0,
      bearing: getMainMapBearing(),
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
    });
    // Orientację wyznacza duża mapa — bez obrotu gestami.
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    mapRef.current = map;
    map.on("style.load", () => {
      if (loadedRef.current) return;
      addMiniLayers(map);
      loadedRef.current = true;
      applySkiData(map, skiRef.current);
      applyTrace(map, tracesRef.current);
      setMarker(map, highlightRef.current);
    });
    return () => {
      loadedRef.current = false;
      markerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [setMarker, basemapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    applySkiData(map, skiData);
  }, [skiData]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    applyTrace(map, traces);
  }, [traces]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    setMarker(map, highlight ?? null);
  }, [highlight, setMarker]);

  // Zmiana rozmiaru kafelka: przelicz canvas i dopasuj widok do śladu.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    map.resize();
    applyTrace(map, tracesRef.current);
  }, [expanded]);

  return (
    <section className={`trace-map-card${expanded ? " trace-map-card-expanded" : ""}`} aria-label={ariaLabel}>
      <div className="trace-map" ref={containerRef} />
      <button
        type="button"
        className="trace-map-toggle"
        aria-label={expanded ? "Zwiń mapę" : "Powiększ mapę"}
        aria-pressed={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <Icon name={expanded ? "collapse" : "expand"} size={18} />
      </button>
    </section>
  );
}
