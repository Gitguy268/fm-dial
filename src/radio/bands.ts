import { hash, rng } from '../core/random';

/**
 * The four wavebands and where a station sits on them. One pointer serves all the scales,
 * as on the real set: the knob turns one gang capacitor, the band key picks which coils it tunes,
 * so a band change keeps the pointer where it is and reads a different scale.
 */

export type BandId = 'fm' | 'mw' | 'sw' | 'vhf';

export interface Segment {
  min: number;
  max: number;
  label: string;
}

export interface Band {
  id: BandId;
  label: string;
  /** Lowest and highest frequency in kHz. */
  min: number;
  max: number;
  /** Channel raster in kHz. */
  step: number;
  /** Detune in kHz at which a carrier is lost in the noise. */
  capture: number;
  am: boolean;
  /** Short-wave broadcast bands, spread evenly over the scale ("band spread"). */
  segments?: readonly Segment[];
  /** How many stations the band holds at most. */
  size: number;
}

export const BANDS: Record<BandId, Band> = {
  fm: {
    id: 'fm',
    label: 'FM',
    min: 87500,
    max: 108000,
    step: 100,
    capture: 100,
    am: false,
    size: 40,
  },
  mw: { id: 'mw', label: 'MW', min: 531, max: 1602, step: 9, capture: 6, am: true, size: 30 },
  sw: {
    id: 'sw',
    label: 'SW',
    min: 5900,
    max: 21850,
    step: 5,
    capture: 6,
    am: true,
    size: 42,
    segments: [
      { min: 5900, max: 6200, label: '49 m' },
      { min: 7200, max: 7450, label: '41 m' },
      { min: 9400, max: 9900, label: '31 m' },
      { min: 11600, max: 12100, label: '25 m' },
      { min: 15100, max: 15800, label: '19 m' },
      { min: 17480, max: 17900, label: '16 m' },
      { min: 21450, max: 21850, label: '13 m' },
    ],
  },
  // The 2 m band: speech in narrow channels, over the simulated link (src/audio/link).
  vhf: {
    id: 'vhf',
    label: 'VHF',
    min: 144000,
    max: 146000,
    step: 25,
    capture: 9,
    am: false,
    size: 24,
  },
};

/** The ends of every scale sit this far in from the ends of the pointer's travel. */
const MARGIN = 0.02;
/** Gap between two short-wave segments, as a share of the scale. */
const SW_GAP = 0.025;

/** Pointer position (0 at the left stop, 1 at the right) for a frequency in kHz. */
export function posOf(band: Band, khz: number): number {
  const span = 1 - 2 * MARGIN;
  if (band.segments) {
    const n = band.segments.length;
    const width = (span - SW_GAP * (n - 1)) / n;
    for (let i = 0; i < n; i++) {
      const s = band.segments[i]!;
      if (khz <= s.max || i === n - 1) {
        const u = Math.min(1, Math.max(0, (khz - s.min) / (s.max - s.min)));
        return MARGIN + i * (width + SW_GAP) + u * width;
      }
    }
  }
  // Medium wave reads on a logarithmic scale, crowding the top end as a real dial does.
  const u =
    band.id === 'mw'
      ? Math.log(khz / band.min) / Math.log(band.max / band.min)
      : (khz - band.min) / (band.max - band.min);
  return MARGIN + Math.min(1, Math.max(0, u)) * span;
}

/** Frequency in kHz under the pointer, or null between two short-wave segments. */
export function khzAt(band: Band, pos: number): number | null {
  const span = 1 - 2 * MARGIN;
  const u = (pos - MARGIN) / span;
  if (band.segments) {
    const n = band.segments.length;
    const width = (span - SW_GAP * (n - 1)) / n;
    const at = pos - MARGIN;
    const i = Math.floor(at / (width + SW_GAP));
    const into = at - i * (width + SW_GAP);
    if (i < 0 || i >= n || into > width) return null;
    const s = band.segments[i]!;
    return s.min + (into / width) * (s.max - s.min);
  }
  if (u < 0 || u > 1) return null;
  return band.id === 'mw'
    ? band.min * (band.max / band.min) ** u
    : band.min + u * (band.max - band.min);
}

/** A frequency written in a station's name ("Radio 538 102.1", "AM 1008"), if it fits the band. */
export function frequencyInName(band: Band, name: string): number | null {
  if (band.id === 'fm') {
    for (const m of name.matchAll(/(?<![\d.,])(\d{2,3})[.,](\d{1,2})(?![\d.,])/g)) {
      const mhz = Number(`${m[1]}.${m[2]}`);
      if (mhz * 1000 >= band.min && mhz * 1000 <= band.max) return Math.round(mhz * 10) * 100;
    }
    return null;
  }
  if (band.id === 'mw') {
    for (const m of name.matchAll(/(?<![\d.,])(\d{3,4})(?![\d.,])/g)) {
      const khz = Number(m[1]);
      if (khz >= band.min && khz <= band.max) return snap(band, khz);
    }
  }
  return null;
}

const snap = (band: Band, khz: number): number =>
  band.min + Math.round((khz - band.min) / band.step) * band.step;

export interface Placeable {
  uuid: string;
  name: string;
}

/** Closest two stations may sit, as a share of the scale: always some static between them. */
export const MIN_SPACING = 0.016;

/**
 * Gives each station a frequency: the one in its name when that is free, otherwise a slot drawn
 * from its uuid, so a station keeps its place on every visit. Stations come in order of
 * preference; one that finds no free slot is left off the dial.
 */
export function place<T extends Placeable>(
  band: Band,
  stations: readonly T[],
): (T & { khz: number })[] {
  const placed: (T & { khz: number })[] = [];
  const taken: number[] = [];
  const free = (pos: number): boolean => taken.every((p) => Math.abs(p - pos) >= MIN_SPACING);
  for (const station of stations) {
    if (placed.length >= band.size) break;
    const wanted = frequencyInName(band, station.name);
    const random = rng(hash(station.uuid));
    let khz: number | null = wanted !== null && free(posOf(band, wanted)) ? wanted : null;
    for (let attempt = 0; khz === null && attempt < 24; attempt++) {
      const pos = MARGIN + random() * (1 - 2 * MARGIN);
      const at = khzAt(band, pos);
      if (at === null) continue;
      const candidate = snap(band, at);
      if (free(posOf(band, candidate))) khz = candidate;
    }
    if (khz === null) continue;
    taken.push(posOf(band, khz));
    placed.push({ ...station, khz });
  }
  return placed.sort((a, b) => a.khz - b.khz);
}

/** How a frequency is written on the scale and in the caption. */
export function formatKhz(band: Band, khz: number): string {
  if (band.id === 'fm') return `${(khz / 1000).toFixed(1)} MHz`;
  if (band.id === 'vhf') return `${(khz / 1000).toFixed(3)} MHz`;
  return `${Math.round(khz)} kHz`;
}
