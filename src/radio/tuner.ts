import { BANDS, khzAt, posOf, type BandId } from './bands';
import { NOTHING, fading, isNight, receive, strengthFor, type Reception } from './signal';
import type { DialStation, Home } from './stations';

/**
 * The mechanical side of tuning: the knob with its flywheel, the dial cord that drags the pointer
 * with a little play in it, and the band switch. Then what the set receives at the pointer.
 */

/** Knob turns from one end of the scale to the other. */
export const TURNS = 9;
/** Dial-cord play, as a share of the scale. */
const BACKLASH = 0.0012;
/** Flywheel: seconds for a spin to lose most of its speed. */
const SPIN_DOWN_S = 0.7;

export interface Tuned {
  station: DialStation | null;
  reception: Reception;
  /** Strength of its carrier at the aerial, 0–1, and how far off it the pointer is, in kHz. */
  strength: number;
  detune: number;
  /** kHz under the pointer, null between short-wave segments. */
  khz: number | null;
  /** The nearest station within preloading range: its stream should start now. */
  approaching: DialStation | null;
}

export class Tuner {
  /** Knob position on the scale, 0–1. The pointer follows through the cord. */
  knob = 0.5;
  pointer = 0.5;
  /** Knob speed, scale per second, while the flywheel runs on. */
  velocity = 0;
  band: BandId = 'fm';
  stations: Record<BandId, DialStation[]> = { fm: [], mw: [], sw: [], vhf: [] };
  /** Streams that failed: their carriers stay on air without programme. */
  readonly dead = new Set<string>();
  home: Home | null = null;
  private dragging = false;

  /** Turn the knob by `turns` (positive clockwise, toward the right end of the scale). */
  turn(turns: number): void {
    this.knob = clamp01(this.knob + turns / TURNS);
  }

  /** A drag is on: the hand holds the knob, so the flywheel follows it exactly. */
  grab(): void {
    this.dragging = true;
    this.velocity = 0;
  }

  /** The hand lets go at `turnsPerSecond`: the flywheel carries on. */
  release(turnsPerSecond: number): void {
    this.dragging = false;
    this.velocity = turnsPerSecond / TURNS;
  }

  /** Puts the pointer straight onto a position (a click on the scale, a slider). */
  set(pos: number): void {
    this.knob = this.pointer = clamp01(pos);
    this.velocity = 0;
  }

  update(dt: number): void {
    if (!this.dragging && this.velocity !== 0) {
      this.knob = clamp01(this.knob + this.velocity * dt);
      this.velocity *= Math.exp(-dt / SPIN_DOWN_S);
      if (Math.abs(this.velocity) < 2e-3 || this.knob === 0 || this.knob === 1) this.velocity = 0;
    }
    // The cord only pulls the pointer once its slack is taken up.
    this.pointer = Math.min(this.knob + BACKLASH, Math.max(this.knob - BACKLASH, this.pointer));
    this.pointer = clamp01(this.pointer);
  }

  /** What is heard at the pointer at time `seconds`. */
  tuned(seconds: number, now = new Date()): Tuned {
    const band = BANDS[this.band];
    const khz = khzAt(band, this.pointer);
    const night = this.home ? isNight(this.home.lon, now) : false;
    let best: Omit<Tuned, 'khz' | 'approaching'> = {
      station: null,
      reception: NOTHING,
      strength: 0,
      detune: 0,
    };
    let approaching: DialStation | null = null;
    let nearest = Infinity;
    for (const station of this.stations[this.band]) {
      const d = Math.abs(posOf(band, station.khz) - this.pointer);
      if (d < nearest) {
        nearest = d;
        approaching = station;
      }
      if (khz === null) continue;
      let strength = strengthFor(band, station.km, station.jitter, night);
      if (band.id === 'sw') strength *= fading(seconds, station.jitter);
      const detune = khz - station.khz;
      const reception = receive(band, detune, strength, this.dead.has(station.uuid));
      if (reception.rf > best.reception.rf) best = { station, reception, strength, detune };
    }
    // Start a stream once the pointer is within a few channel widths of its carrier.
    if (approaching && nearest > PRELOAD_RANGE) approaching = null;
    return { ...best, khz, approaching };
  }
}

/** Preloading reaches this far along the scale (about 4 FM channel widths). */
export const PRELOAD_RANGE = 0.02;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
