import type { Sample } from "./csv.ts";
import { gradeDeg, haversineM, movingAvg } from "./geo.ts";

export interface EnrichedSample extends Sample {
  distM: number; // dystans od poprzedniej próbki
  cumDistM: number; // dystans skumulowany w pliku
  speedSm: number; // prędkość wygładzona MA3
  altSm: number; // wysokość wygładzona MA5
  gradeSm: number; // nachylenie wygładzone (stopnie, ujemne = w dół)
}

export interface Run {
  id: string;
  startT: string;
  endT: string;
  samples: EnrichedSample[];
  distanceM: number; // suma odcinków zjazdu
  rawMaxSpeed: number; // max z surowej (niewygładzonej) prędkości
  rawMaxSampleIndex: number;
  rawMaxQuality: PeakQuality;
  confirmedMaxSpeed: number | null;
  confirmedSampleIndex: number | null;
  confirmedQuality: PeakQuality | null;
  maxGradeDown: number; // max |nachylenie w dół| w stopniach
}

export interface DayStats {
  downhillM: number; // suma dystansów zjazdów (bez podjazdów)
  confirmedMaxSpeed: number | null;
  runs: Run[];
}

export interface PeakQuality {
  accelerationOk: boolean;
  gnssOk: boolean;
  shapeOk: boolean;
}

export const QUALITY_ANALYSIS_VERSION = 3;

const PEAK_WINDOW_MS = 1000;
const MAX_POSITIVE_ACCELERATION_MPS2 = 9.81;
const MAX_GNSS_AGE_MS = 500;
const MIN_SATELLITES = 5;
const MAX_HDOP = 2.5;
const MIN_SHAPE_SAMPLES = 5;
const MIN_SHAPE_SAMPLES_PER_SIDE = 2;
const HUBER_DELTA = 1.345;
const HUBER_MAX_ITERATIONS = 10;
const HUBER_CONVERGENCE_KMH = 1e-4;
const HUBER_MIN_SCALE_KMH = 0.1;

const ALT_TAU_S = 10; // stała czasowa dosuwania baro do GPS (filtr komplementarny)
// Luka >= 120 s to twarda granica: ukryty postój z firmware (min. 120 s) oraz
// każda dłuższa utrata danych. Nie mieszamy przez nią wysokości ani okien
// wygładzania i tniemy na pierwszej próbce po luce.
const MAX_SAMPLE_GAP_S = 120;

function isGap(previous: Sample, current: Sample): boolean {
  const dt = (Date.parse(current.t) - Date.parse(previous.t)) / 1000;
  return !(dt >= 0 && dt < MAX_SAMPLE_GAP_S);
}

/**
 * Filtr komplementarny wysokości: barometr daje precyzyjny kształt (zmiany),
 * GPS powoli kotwiczy wartość absolutną (korekta dryfu baro). alpha liczona
 * z rzeczywistego odstępu czasu, więc działa przy zmiennym tempie 0,5–10 Hz.
 * Gdy altBaro = 0 (brak barometru), baroStep = 0 i wynik zbiega do GPS.
 */
function fuseAltitude(samples: Sample[]): number[] {
  const out = new Array<number>(samples.length).fill(0);
  if (samples.length === 0) return out;
  let fused = samples[0].altGps;
  out[0] = fused;
  for (let i = 1; i < samples.length; i++) {
    const dt = (Date.parse(samples[i].t) - Date.parse(samples[i - 1].t)) / 1000;
    const baroStep = samples[i].altBaro - samples[i - 1].altBaro;
    if (!Number.isFinite(dt) || dt < 0 || dt >= MAX_SAMPLE_GAP_S) {
      fused = samples[i].altGps; // luka >= 120 s — reset do GPS (ciśnienie mogło się zmienić)
    } else if (dt === 0) {
      // Ten sam znacznik czasu (np. >1 Hz przy sekundowej rozdzielczości):
      // nie znamy odstępu, więc propagujemy barometr bez korekty GPS (nie reset).
      fused = fused + baroStep;
    } else {
      const alpha = ALT_TAU_S / (ALT_TAU_S + dt);
      fused = alpha * (fused + baroStep) + (1 - alpha) * samples[i].altGps;
    }
    out[i] = fused;
  }
  return out;
}

/** Wzbogaca próbki: dystanse + wygładzanie (wysokość MA5 z fuzji baro+GPS,
 *  prędkość MA3, nachylenie na oknie ~15 m + MA3). Surowe pola zostają nietknięte. */
export function enrich(samples: Sample[]): EnrichedSample[] {
  const distM = new Array<number>(samples.length).fill(0);
  const cum: number[] = new Array<number>(samples.length).fill(0);
  for (let i = 1; i < samples.length; i++) {
    const d = haversineM(samples[i - 1].lat, samples[i - 1].lon, samples[i].lat, samples[i].lon);
    distM[i] = d < 200 ? d : 0; // odrzuć skoki (tunel / zgubiony fix)
    cum[i] = cum[i - 1] + distM[i];
  }
  const fused = fuseAltitude(samples);
  const altSm = new Array<number>(samples.length).fill(0);
  const speedSm = new Array<number>(samples.length).fill(0);
  const gradeSm = new Array<number>(samples.length).fill(0);
  let start = 0;
  for (let end = 1; end <= samples.length; end++) {
    if (end < samples.length && !isGap(samples[end - 1], samples[end])) continue;
    // Osobne okna per odcinek ciągły: próbki sprzed luki >= 120 s nie mogą
    // wpływać na wysokość, prędkość ani nachylenie po luce.
    const alt = movingAvg(fused.slice(start, end), 5);
    const speed = movingAvg(samples.slice(start, end).map((s) => s.speed), 3);
    const grade = movingAvg(gradeDeg(alt, cum.slice(start, end), 15), 3);
    for (let i = start; i < end; i++) {
      altSm[i] = alt[i - start];
      speedSm[i] = speed[i - start];
      gradeSm[i] = grade[i - start];
    }
    start = end;
  }
  return samples.map((s, i) => ({
    ...s,
    distM: distM[i],
    cumDistM: cum[i],
    speedSm: speedSm[i],
    altSm: altSm[i],
    gradeSm: gradeSm[i],
  }));
}

interface LocalWindow {
  indices: number[];
  freshLimitMs: number | null;
  hasLargeGap: boolean;
}

interface ShapeCheck {
  ok: boolean;
  outlier: boolean;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function lowerBound(values: number[], target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound(values: number[], target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (values[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function localWindow(
  indices: number[],
  timestamps: number[],
  candidateIndex: number,
  timestampsSorted: boolean,
): LocalWindow | null {
  const center = timestamps[candidateIndex];
  if (!Number.isFinite(center)) return null;
  const low = center - PEAK_WINDOW_MS;
  const high = center + PEAK_WINDOW_MS;
  let windowIndices: number[];

  if (timestampsSorted) {
    const start = lowerBound(timestamps, low);
    const end = upperBound(timestamps, high);
    windowIndices = indices.slice(start, end);
  } else {
    windowIndices = indices.filter((index) => {
      const timestamp = timestamps[index];
      return Number.isFinite(timestamp) && timestamp >= low && timestamp <= high;
    });
  }

  const intervals: number[] = [];
  for (let i = 1; i < windowIndices.length; i++) {
    const dt = timestamps[windowIndices[i]] - timestamps[windowIndices[i - 1]];
    if (dt > 0) intervals.push(dt);
  }
  const medianIntervalMs = median(intervals);
  const freshLimitMs = medianIntervalMs === null
    ? null
    : Math.min(MAX_GNSS_AGE_MS, 2 * medianIntervalMs);
  const hasLargeGap = freshLimitMs === null || intervals.some((interval) => interval > freshLimitMs);
  return { indices: windowIndices, freshLimitMs, hasLargeGap };
}

function solveThreeByThree(matrix: number[][], right: number[]): [number, number, number] | null {
  const augmented = matrix.map((row, index) => [...row, right[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) return null;
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];

    const divisor = augmented[column][column];
    for (let cell = column; cell <= 3; cell++) augmented[column][cell] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let cell = column; cell <= 3; cell++) {
        augmented[row][cell] -= factor * augmented[column][cell];
      }
    }
  }
  return [augmented[0][3], augmented[1][3], augmented[2][3]];
}

function fitQuadratic(xs: number[], ys: number[], weights: number[]): [number, number, number] | null {
  const matrix = Array.from({ length: 3 }, () => [0, 0, 0]);
  const right = [0, 0, 0];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const row = [1, x, x * x];
    const weight = weights[i];
    for (let r = 0; r < 3; r++) {
      right[r] += weight * row[r] * ys[i];
      for (let c = 0; c < 3; c++) matrix[r][c] += weight * row[r] * row[c];
    }
  }
  return solveThreeByThree(matrix, right);
}

function predictQuadratic(coefficients: [number, number, number], x: number): number {
  return coefficients[0] + coefficients[1] * x + coefficients[2] * x * x;
}

function robustQuadraticFit(xs: number[], ys: number[]): [number, number, number] | null {
  let coefficients = fitQuadratic(xs, ys, xs.map(() => 1));
  if (!coefficients) return null;

  for (let iteration = 0; iteration < HUBER_MAX_ITERATIONS; iteration++) {
    const residuals = ys.map((speed, index) => speed - predictQuadratic(coefficients!, xs[index]));
    const residualMedian = median(residuals) ?? 0;
    const mad = median(residuals.map((residual) => Math.abs(residual - residualMedian))) ?? 0;
    const scale = Math.max(1.4826 * mad, HUBER_MIN_SCALE_KMH);
    const weights = residuals.map((residual) => {
      const standardized = Math.abs(residual) / scale;
      return standardized <= HUBER_DELTA ? 1 : HUBER_DELTA / standardized;
    });
    const next = fitQuadratic(xs, ys, weights);
    if (!next) return null;
    const maxPredictionChange = Math.max(
      ...xs.map((x) => Math.abs(predictQuadratic(next, x) - predictQuadratic(coefficients!, x))),
    );
    coefficients = next;
    if (maxPredictionChange < HUBER_CONVERGENCE_KMH) break;
  }
  return coefficients;
}

function checkShape(
  samples: Sample[],
  timestamps: number[],
  candidateIndex: number,
  window: LocalWindow | null,
): ShapeCheck {
  if (!window) return { ok: false, outlier: false };
  const candidateTime = timestamps[candidateIndex];
  const before = window.indices.filter((index) => timestamps[index] < candidateTime).length;
  const after = window.indices.filter((index) => timestamps[index] > candidateTime).length;
  const enoughSamples = window.indices.length >= MIN_SHAPE_SAMPLES &&
    before >= MIN_SHAPE_SAMPLES_PER_SIDE && after >= MIN_SHAPE_SAMPLES_PER_SIDE;

  const xs = window.indices.map((index) => (timestamps[index] - candidateTime) / 1000);
  const ys = window.indices.map((index) => samples[index].speed);
  const coefficients = xs.length >= 3 ? robustQuadraticFit(xs, ys) : null;
  if (!coefficients) return { ok: false, outlier: false };

  const residuals = ys.map((speed, index) => speed - predictQuadratic(coefficients, xs[index]));
  const residualMedian = median(residuals) ?? 0;
  const mad = median(residuals.map((residual) => Math.abs(residual - residualMedian))) ?? 0;
  const shapeLimitKmh = Math.max(1, 3 * 1.4826 * mad);
  const candidatePosition = window.indices.indexOf(candidateIndex);
  if (candidatePosition < 0) return { ok: false, outlier: false };
  const outlier = Math.abs(residuals[candidatePosition]) > shapeLimitKmh;
  return {
    ok: enoughSamples && !window.hasLargeGap && !outlier,
    outlier,
  };
}

function checkGnss(sample: Sample, window: LocalWindow | null): boolean {
  if (!window || window.freshLimitMs === null) return false;
  const freshLimit = window.freshLimitMs;
  const ages = [sample.gnssFixAgeMs, sample.gnssSatellitesAgeMs, sample.gnssHdopAgeMs];
  return sample.gnssFixValid === true &&
    sample.gnssSatellites !== null && sample.gnssSatellites >= MIN_SATELLITES &&
    sample.gnssHdop !== null && sample.gnssHdop <= MAX_HDOP &&
    ages.every((age) => age !== null && age <= freshLimit);
}

function checkAcceleration(
  samples: Sample[],
  timestamps: number[],
  candidateIndex: number,
  window: LocalWindow | null,
  shapeChecks: ShapeCheck[],
): boolean {
  if (!window || !Number.isFinite(timestamps[candidateIndex])) return false;
  const usableIndices = window.indices.filter(
    (index) => index === candidateIndex || !shapeChecks[index].outlier,
  );
  const candidatePosition = usableIndices.indexOf(candidateIndex);
  if (candidatePosition <= 0) return false;

  for (let i = 1; i < usableIndices.length; i++) {
    const previousIndex = usableIndices[i - 1];
    const currentIndex = usableIndices[i];
    const dtSeconds = (timestamps[currentIndex] - timestamps[previousIndex]) / 1000;
    if (!(dtSeconds > 0)) return false;
    const deltaSpeed = samples[currentIndex].speed - samples[previousIndex].speed;
    const positiveAcceleration = Math.max(0, deltaSpeed / 3.6 / dtSeconds);
    if (positiveAcceleration > MAX_POSITIVE_ACCELERATION_MPS2) return false;
  }
  return true;
}

export function evaluatePeakQuality(samples: Sample[], candidateIndex: number): PeakQuality {
  const indices = samples.map((_, index) => index);
  const timestamps = samples.map((sample) => Date.parse(sample.t));
  const timestampsSorted = timestamps.every(
    (timestamp, index) => Number.isFinite(timestamp) && (index === 0 || timestamp >= timestamps[index - 1]),
  );
  const windows = samples.map((_, index) => localWindow(indices, timestamps, index, timestampsSorted));
  const shapeChecks = samples.map((_, index) => checkShape(samples, timestamps, index, windows[index]));
  const window = windows[candidateIndex] ?? null;
  const sample = samples[candidateIndex];
  if (!sample) return { accelerationOk: false, gnssOk: false, shapeOk: false };
  return {
    accelerationOk: checkAcceleration(samples, timestamps, candidateIndex, window, shapeChecks),
    gnssOk: checkGnss(sample, window),
    shapeOk: shapeChecks[candidateIndex]?.ok ?? false,
  };
}

function analyzePeak(samples: Sample[]): Pick<Run,
  "rawMaxSpeed" | "rawMaxSampleIndex" | "rawMaxQuality" |
  "confirmedMaxSpeed" | "confirmedSampleIndex" | "confirmedQuality"
> {
  const indices = samples.map((_, index) => index);
  const timestamps = samples.map((sample) => Date.parse(sample.t));
  const timestampsSorted = timestamps.every(
    (timestamp, index) => Number.isFinite(timestamp) && (index === 0 || timestamp >= timestamps[index - 1]),
  );
  const windows = samples.map((_, index) => localWindow(indices, timestamps, index, timestampsSorted));
  const shapeChecks = samples.map((_, index) => checkShape(samples, timestamps, index, windows[index]));
  const qualityFor = (index: number): PeakQuality => ({
    accelerationOk: checkAcceleration(samples, timestamps, index, windows[index], shapeChecks),
    gnssOk: checkGnss(samples[index], windows[index]),
    shapeOk: shapeChecks[index].ok,
  });

  const candidates = indices.sort((a, b) => samples[b].speed - samples[a].speed || a - b);
  const rawMaxSampleIndex = candidates[0] ?? 0;
  const rawMaxSpeed = samples[rawMaxSampleIndex]?.speed ?? 0;
  const rawMaxQuality = qualityFor(rawMaxSampleIndex);
  for (const candidateIndex of candidates) {
    const quality = qualityFor(candidateIndex);
    if (quality.accelerationOk && quality.gnssOk && quality.shapeOk) {
      return {
        rawMaxSpeed,
        rawMaxSampleIndex,
        rawMaxQuality,
        confirmedMaxSpeed: samples[candidateIndex].speed,
        confirmedSampleIndex: candidateIndex,
        confirmedQuality: quality,
      };
    }
  }
  return {
    rawMaxSpeed,
    rawMaxSampleIndex,
    rawMaxQuality,
    confirmedMaxSpeed: null,
    confirmedSampleIndex: null,
    confirmedQuality: null,
  };
}

const REVERSAL_THRESHOLD_M = 5; // T: minimalny zwrot wysokości w ZigZagu

interface AltitudePivot {
  index: number;
  kind: "peak" | "valley";
}

/**
 * Zwroty wysokości (ZigZag): histereza T sprawia, że pojedyncze zaszumione
 * próbki nie zmieniają stanu, a przerwa >= 120 s zamyka bieżący zwrot i startuje
 * śledzenie od nowa, żeby zjazd nie przeskoczył przez lukę w danych.
 */
function findAltitudePivots(enriched: EnrichedSample[], thresholdM: number): AltitudePivot[] {
  const pivots: AltitudePivot[] = [];
  if (enriched.length < 2) return pivots;
  const altAt = (index: number) => enriched[index].altSm;
  let trend = 0; // 0 = brak, 1 = rośnie (śledzimy szczyt), -1 = spada (śledzimy dołek)
  let highest = 0;
  let lowest = 0;
  for (let i = 1; i < enriched.length; i++) {
    if (isGap(enriched[i - 1], enriched[i])) {
      // Twarda granica: cięcie na pierwszej próbce po przerwie, żeby zjazd
      // nie przeszedł przez lukę w danych.
      pivots.push({ index: i, kind: "valley" });
      trend = 0;
      highest = i;
      lowest = i;
      continue;
    }
    const dt = (Date.parse(enriched[i].t) - Date.parse(enriched[i - 1].t)) / 1000;
    if (dt === 0) continue;

    const altitude = altAt(i);
    if (trend === 0) {
      if (altitude > altAt(highest)) highest = i;
      if (altitude < altAt(lowest)) lowest = i;
      if (altitude >= altAt(lowest) + thresholdM) {
        pivots.push({ index: lowest, kind: "valley" });
        trend = 1;
        highest = i;
      } else if (altitude <= altAt(highest) - thresholdM) {
        pivots.push({ index: highest, kind: "peak" });
        trend = -1;
        lowest = i;
      }
    } else if (trend === 1) {
      if (altitude > altAt(highest)) highest = i;
      else if (altitude <= altAt(highest) - thresholdM) {
        pivots.push({ index: highest, kind: "peak" });
        trend = -1;
        lowest = i;
      }
    } else {
      if (altitude < altAt(lowest)) lowest = i;
      else if (altitude >= altAt(lowest) + thresholdM) {
        pivots.push({ index: lowest, kind: "valley" });
        trend = 1;
        highest = i;
      }
    }
  }
  return pivots;
}

/**
 * Cięcia na dołkach (początek każdego podejścia): "Zjazd X" = wyciąg + zjazd.
 * Odcinki są ciągłe i pokrywają cały ślad (brak luk na wykresie). Skrajne
 * granice to początek i koniec śladu.
 */
function runSegments(enriched: EnrichedSample[], pivots: AltitudePivot[]): Array<[number, number]> {
  const n = enriched.length;
  const cuts = new Set<number>([0, n]);
  for (const pivot of pivots) if (pivot.kind === "valley") cuts.add(pivot.index);
  const ordered = [...cuts].sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    if (ordered[i + 1] - ordered[i] >= 2) segments.push([ordered[i], ordered[i + 1]]);
  }
  return segments.length > 0 ? segments : [[0, n]];
}

/**
 * Cięcie na zjazdy (ZigZag z histerezą): granica wypada na **początku
 * podejścia** (dołku), więc "Zjazd X" obejmuje wyciąg i następujący po nim
 * zjazd, a odcinki są ciągłe. Dystans i nachylenie liczone są tylko po części
 * schodzącej (od najwyższego punktu segmentu w dół). Zwroty wykrywane są progiem
 * działającym jak histereza, więc zaszumione próbki nie rozbijają zjazdu, a wynik
 * nie zależy od częstotliwości próbkowania (liczy się tylko `altSm`). Przerwa
 * >= 120 s zamyka odcinek, a ślad bez żadnego zwrotu >= T to jeden zjazd.
 */
export function splitRuns(enriched: EnrichedSample[], reversalM = REVERSAL_THRESHOLD_M): Run[] {
  const segments = runSegments(enriched, findAltitudePivots(enriched, reversalM));
  const runs: Run[] = [];
  for (const [start, end] of segments) {
    const part = enriched.slice(start, end);
    if (part.length < 2) continue;
    // Dystans liczy tylko część schodzącą: od najwyższego punktu segmentu w dół.
    // Podejście (wyciąg) zostaje w `samples` na wykresie, ale nie w dystansie.
    let peakIndex = start;
    for (let i = start + 1; i < end; i++) {
      if (enriched[i].altSm > enriched[peakIndex].altSm) peakIndex = i;
    }
    let distanceM = 0;
    for (let i = peakIndex + 1; i < end; i++) distanceM += enriched[i].distM;
    let maxGradeDown = 0;
    for (let i = start; i < end; i++) {
      if (-enriched[i].gradeSm > maxGradeDown) maxGradeDown = -enriched[i].gradeSm;
    }
    const peak = analyzePeak(part);
    runs.push({
      id: `zjazd-${runs.length + 1}`,
      startT: part[0].t,
      endT: part[part.length - 1].t,
      samples: part,
      distanceM,
      ...peak,
      maxGradeDown,
    });
  }
  return runs;
}

/** Numery zjazdów w obrębie jednego dnia: chronologicznie, „Zjazd 1" = pierwszy.
 *  Kolejność wejściowa nie ma znaczenia (sortujemy po `startT`). Wspólne źródło
 *  numeracji dla listy dnia, podsumowania dnia i widoku szczegółów. */
export function runNumbers<T extends { id: string; startT: string }>(runs: T[]): Map<string, number> {
  const ordered = [...runs].sort((first, second) => Date.parse(first.startT) - Date.parse(second.startT));
  return new Map(ordered.map((run, index) => [run.id, index + 1]));
}

/** Lokalny klucz dnia (strefa czasowa telefonu) — grupowanie i cięcie per dzień. */
export function localDayKey(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Źródło próbek do scalenia: plik z urządzenia (lub fixture demo). */
export interface SampleSource {
  file: string;
  samples: Sample[];
}

function samplesEqual(first: Sample, second: Sample): boolean {
  return first.t === second.t &&
    first.lat === second.lat && first.lon === second.lon &&
    first.speed === second.speed && first.altGps === second.altGps &&
    first.hdg === second.hdg && first.altBaro === second.altBaro &&
    first.gnssFixValid === second.gnssFixValid &&
    first.gnssFixAgeMs === second.gnssFixAgeMs &&
    first.gnssSatellites === second.gnssSatellites &&
    first.gnssSatellitesAgeMs === second.gnssSatellitesAgeMs &&
    first.gnssHdop === second.gnssHdop &&
    first.gnssHdopAgeMs === second.gnssHdopAgeMs;
}

/**
 * Scala próbki z wielu plików w jedną osię czasu. Sortuje po `Date.parse(t)`,
 * a przy równych timestampach deterministycznie po nazwie pliku i pozycji w pliku.
 * Deduplikuje wyłącznie realne powtórki na styku plików (rotacja może powtórzyć
 * skrajną próbkę) — próbki o tym samym `t`, ale innych danych, zostają.
 */
export function mergeSamples(sources: SampleSource[]): Sample[] {
  const entries = sources.flatMap(({ file, samples }) =>
    samples.map((sample, index) => ({ sample, file, index, timestamp: Date.parse(sample.t) })),
  );
  entries.sort((first, second) =>
    first.timestamp - second.timestamp ||
    (first.file < second.file ? -1 : first.file > second.file ? 1 : 0) ||
    first.index - second.index,
  );
  const merged: Sample[] = [];
  for (let i = 0; i < entries.length; i++) {
    const previous = entries[i - 1];
    const current = entries[i];
    const boundaryDuplicate = previous !== undefined &&
      previous.file !== current.file &&
      previous.timestamp === current.timestamp &&
      samplesEqual(previous.sample, current.sample);
    if (!boundaryDuplicate) merged.push(current.sample);
  }
  return merged;
}

/** Wynik scalenia: jeden lokalny dzień i zjazdy wycięte raz, po połączeniu plików. */
export interface MergedDay {
  dayKey: string;
  runs: Run[];
}

/**
 * Scalenie i analiza całego zbioru surowych próbek: najpierw wspólna oś czasu,
 * potem grupowanie po lokalnym dniu i dopiero na końcu `enrich` + `splitRuns`
 * raz na dzień. Dzięki temu zjazd rozbity rotacją pliku składa się w jeden,
 * a `cumDistM`/`distM` są liczone po scaleniu (nie sklejane z gotowych plików).
 */
export function analyzeMergedSamples(sources: SampleSource[]): MergedDay[] {
  const merged = mergeSamples(sources);
  const byDay = new Map<string, Sample[]>();
  for (const sample of merged) {
    const dayKey = localDayKey(sample.t);
    const bucket = byDay.get(dayKey);
    if (bucket) bucket.push(sample);
    else byDay.set(dayKey, [sample]);
  }
  const days: MergedDay[] = [];
  for (const [dayKey, daySamples] of byDay) {
    days.push({ dayKey, runs: analyzeDay(daySamples).runs });
  }
  return days;
}

export function analyzeDay(samples: Sample[]): DayStats {
  const enriched = enrich(samples);
  const runs = splitRuns(enriched);
  const confirmedSpeeds = runs.flatMap((run) => run.confirmedMaxSpeed === null ? [] : [run.confirmedMaxSpeed]);
  return {
    downhillM: runs.reduce((a, r) => a + r.distanceM, 0),
    confirmedMaxSpeed: confirmedSpeeds.length > 0 ? Math.max(...confirmedSpeeds) : null,
    runs,
  };
}
