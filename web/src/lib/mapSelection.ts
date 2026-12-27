import type { Position, SkiFeature } from "./mapData.ts";

const METERS_PER_DEGREE = 111320;

export interface GroupFeatureStats {
  lengthM: number;
  elevationDifferenceM: number | null;
}

type ElevationAt = (coordinate: Position) => number | null;

function coordinateDistance(a: Position, b: Position): number {
  const latitude = ((a[1] + b[1]) / 2) * Math.PI / 180;
  const longitudeScale = METERS_PER_DEGREE * Math.max(Math.cos(latitude), 0.1);
  return Math.hypot((b[0] - a[0]) * longitudeScale, (b[1] - a[1]) * METERS_PER_DEGREE);
}

function featureCoordinates(feature: SkiFeature): Position[] {
  return feature.geometry.type === "Polygon"
    ? feature.geometry.coordinates[0] ?? []
    : feature.geometry.coordinates;
}

/**
 * Statystyki grupy odcinków OSM tworzących jedną trasę (ta sama lokalizacja i
 * etykieta): długość to suma długości geometrii odcinków (bez skoków między
 * nimi), a różnica wysokości to rozstęp DEM po wszystkich ich wierzchołkach.
 */
export function groupFeatureStats(features: SkiFeature[], elevationAt: ElevationAt): GroupFeatureStats {
  let lengthM = 0;
  let lowestElevation = Infinity;
  let highestElevation = -Infinity;
  let elevationCount = 0;

  for (const feature of features) {
    const coordinates = featureCoordinates(feature);
    for (let index = 0; index < coordinates.length; index += 1) {
      const coordinate = coordinates[index];
      if (index > 0) lengthM += coordinateDistance(coordinates[index - 1], coordinate);
      const elevation = elevationAt(coordinate);
      if (typeof elevation === "number" && Number.isFinite(elevation)) {
        lowestElevation = Math.min(lowestElevation, elevation);
        highestElevation = Math.max(highestElevation, elevation);
        elevationCount += 1;
      }
    }
  }

  return {
    lengthM,
    elevationDifferenceM: elevationCount >= 2 ? highestElevation - lowestElevation : null,
  };
}

/**
 * Punkt referencyjny całej trasy: środek geometryczny liczony wzdłuż sumy
 * długości wszystkich odcinków grupy (interpolowany na fragmencie trasy).
 */
export function referenceCoordinateForFeatures(features: SkiFeature[]): Position | null {
  let totalLength = 0;
  let firstCoordinate: Position | null = null;
  const lengths: number[] = [];

  for (const feature of features) {
    const coordinates = featureCoordinates(feature);
    if (!firstCoordinate && coordinates.length > 0) firstCoordinate = coordinates[0];
    let featureLength = 0;
    for (let index = 1; index < coordinates.length; index += 1) {
      featureLength += coordinateDistance(coordinates[index - 1], coordinates[index]);
    }
    lengths.push(featureLength);
    totalLength += featureLength;
  }

  if (!firstCoordinate) return null;
  if (totalLength <= 0) return firstCoordinate;

  let remaining = totalLength / 2;
  for (let featureIndex = 0; featureIndex < features.length; featureIndex += 1) {
    const coordinates = featureCoordinates(features[featureIndex]);
    if (remaining > lengths[featureIndex]) {
      remaining -= lengths[featureIndex];
      continue;
    }
    for (let index = 1; index < coordinates.length; index += 1) {
      const start = coordinates[index - 1];
      const end = coordinates[index];
      const segmentLength = coordinateDistance(start, end);
      if (segmentLength <= 0) continue;
      if (remaining <= segmentLength) {
        const ratio = remaining / segmentLength;
        return [
          start[0] + (end[0] - start[0]) * ratio,
          start[1] + (end[1] - start[1]) * ratio,
        ];
      }
      remaining -= segmentLength;
    }
  }
  return firstCoordinate;
}
