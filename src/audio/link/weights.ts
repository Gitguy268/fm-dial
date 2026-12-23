/**
 * Escher comes in two sizes that share one signal: Lite (4.6 MB) and full (17 MB), which sounds
 * better and takes about two and a half times the work. Everyone starts on Lite; how hard that
 * makes the machine work decides whether it gets the full one.
 */

export type Weights = 'lite' | 'full';

/** Lite's share of a core below which full has room to spare: it would take up to half of one. */
const ROOM = 0.2;
/** Full's share of a core above which it is given up. */
const TOO_MUCH = 0.6;

export function nextWeights(current: Weights, load: number, saveData = false): Weights {
  if (current === 'lite') return load < ROOM && !saveData ? 'full' : 'lite';
  return load > TOO_MUCH ? 'lite' : 'full';
}
