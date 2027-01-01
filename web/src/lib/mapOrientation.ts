// Wspólna orientacja map: duża mapa zapisuje swój obrót, mini-mapy go czytają.
// Żyje tylko w pamięci — po przeładowaniu obie wracają do domyślnej.

/** Południe u góry: parkingi w wiosce są na dole, stoki i wyciągi nad nimi. */
export const DEFAULT_MAP_BEARING = 180;

let mainMapBearing = DEFAULT_MAP_BEARING;

export function getMainMapBearing(): number {
  return mainMapBearing;
}

export function setMainMapBearing(bearing: number): void {
  mainMapBearing = bearing;
}
