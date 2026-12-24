import type { Band } from './bands';

/**
 * What the set hears at a given detune from a carrier. Pure functions of the detune, the carrier's
 * strength at the aerial and the band, so the tests can hold the curves to their shape.
 */

export interface Reception {
  /** Carrier at the detector after the IF filter, 0–1. Drives the magic eye. */
  rf: number;
  /** Programme level, 0–1. */
  audio: number;
  /** Noise level, 0–1 of the band's full static. */
  noise: number;
  /** FM: slope-detector distortion when tuned off centre, 0–1. AM: lost treble from the edge. */
  distortion: number;
  /** AM: the heterodyne whistle of a carrier half-tuned, in Hz, and its level. */
  whistleHz: number;
  whistle: number;
  /** FM near threshold: rate of the clicks a weak signal makes. */
  pops: number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** IF filter response at `x` = detune / capture: flat in the middle, gone at the edge. */
export function passband(x: number): number {
  const a = Math.abs(x);
  return a >= 1 ? 0 : (1 - a * a) ** 1.5;
}

export const NOTHING: Reception = {
  rf: 0,
  audio: 0,
  noise: 1,
  distortion: 0,
  whistleHz: 0,
  whistle: 0,
  pops: 0,
};

/**
 * Reception of one carrier `detune` kHz away with `strength` (0–1) at the aerial. A dead carrier
 * (its stream failed) still quiets the noise but carries no programme.
 */
export function receive(band: Band, detune: number, strength: number, dead = false): Reception {
  const x = detune / band.capture;
  const rf = strength * passband(x);
  if (rf <= 0) return NOTHING;
  if (band.id === 'vhf') {
    // Noise and distortion come out of the simulated link itself; this is for the eye and the
    // caption, which names a station once there is something to hear.
    return { ...NOTHING, rf, audio: dead ? 0 : smoothstep(0, 0.1, passband(x)), noise: 0 };
  }
  if (!band.am) {
    // FM captures: past its threshold the limiter takes the noise away almost at once.
    const quieting = smoothstep(0.04, 0.3, rf);
    return {
      rf,
      audio: dead ? 0 : quieting,
      noise: 1 - 0.985 * quieting,
      distortion: smoothstep(0.35, 0.95, Math.abs(x)) * quieting,
      whistleHz: 0,
      whistle: 0,
      pops: smoothstep(0.02, 0.12, rf) * (1 - smoothstep(0.12, 0.3, rf)),
    };
  }
  // AM: the AGC lifts a weak carrier, but the noise under it lifts with it.
  const agc = rf / (rf + 0.12);
  const edge = Math.abs(x);
  return {
    rf,
    audio: dead ? 0 : agc,
    noise: 1 - 0.9 * agc,
    distortion: smoothstep(0.25, 0.85, edge),
    whistleHz: 250 + 2600 * edge,
    whistle: rf * smoothstep(0.3, 0.75, edge) * (1 - smoothstep(0.8, 1, edge)),
    pops: 0,
  };
}

/** Great-circle distance in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Carrier strength at the aerial for a station `km` away. FM is line of sight, so far stations
 * fade fast; medium wave carries far after dark (skywave); short wave arrives from anywhere at
 * middling strength. `jitter` (0–1, fixed per station) stands in for transmitter power.
 */
export function strengthFor(band: Band, km: number | null, jitter: number, night: boolean): number {
  const j = 0.8 + 0.4 * jitter;
  if (band.id === 'fm') {
    const d = km ?? 150;
    return Math.min(1, Math.max(0.12, (1 - d / 700) * j));
  }
  if (band.id === 'vhf') {
    // Barely past the horizon: a carrier that far away is weak, but Escher still reads it.
    const d = km ?? 120;
    return Math.min(1, Math.max(0.12 + 0.3 * jitter, (1 - d / 260) * j));
  }
  if (band.id === 'mw') {
    const d = km ?? 900;
    const ground = Math.max(0, 1 - d / 400);
    const sky = night ? 0.75 : 0.18;
    return Math.min(1, Math.max(0.06, Math.max(ground, sky * (1 - d / 3500)) * j));
  }
  return Math.min(1, 0.28 + 0.4 * jitter);
}

/**
 * VHF: signal power over noise density in dB-Hz, as the simulated link wants it. FM needs about 46
 * to be understood, Escher about 33: the far half of the band lies between the two.
 */
export const cn0 = (strength: number): number => 30 + 32 * strength;

/** Is it dark at this longitude right now? A rough solar clock, good to an hour or so. */
export function isNight(lon: number, date = new Date()): boolean {
  const solarHours = (date.getUTCHours() + date.getUTCMinutes() / 60 + lon / 15 + 24) % 24;
  return solarHours < 6.5 || solarHours > 18.5;
}

/**
 * Short-wave fading (QSB): a slow wander of a few sines with incommensurate periods, now and then
 * dipping deep. Returns a factor around 0.15–1 for a station seeded by `seed`.
 */
export function fading(seconds: number, seed: number): number {
  const p = seed * 6.283;
  const v =
    Math.sin(seconds / 7.3 + p) * 0.5 +
    Math.sin(seconds / 3.1 + p * 1.7) * 0.3 +
    Math.sin(seconds / 17.9 + p * 0.3) * 0.4;
  return 0.15 + 0.85 * smoothstep(-1.1, 0.7, v);
}
