import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import createLink, { type Link } from '../src/audio/link/escher.js';
import { nextWeights } from '../src/audio/link/weights';

/** The compiled link itself, with six seconds of a voice neither size of Escher was trained on. */

const BLOCK = 480;
const file = (path: string): Buffer => readFileSync(new URL(`../${path}`, import.meta.url));
const wav = file('tests/fixtures/voice.wav');
const voice = Float32Array.from(
  { length: 200 * BLOCK },
  (_, i) => wav.readInt16LE(44 + i * 2) / 32768,
);

/** Loudness every 30 ms. */
function envelope(x: ArrayLike<number>): number[] {
  return Array.from({ length: Math.floor(x.length / BLOCK) }, (_, b) => {
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += x[b * BLOCK + i]! ** 2;
    return Math.sqrt(sum / BLOCK);
  });
}

/** Best correlation of two loudness curves over a lag of up to a second either way. */
function likeness(a: number[], b: number[]): number {
  let best = -1;
  for (let lag = -33; lag <= 33; lag++) {
    const pairs = a.flatMap((v, i) => (b[i + lag] === undefined ? [] : [[v, b[i + lag]!]]));
    const ma = pairs.reduce((s, p) => s + p[0]!, 0) / pairs.length;
    const mb = pairs.reduce((s, p) => s + p[1]!, 0) / pairs.length;
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (const [x, y] of pairs as [number, number][]) {
      ab += (x - ma) * (y - mb);
      aa += (x - ma) ** 2;
      bb += (y - mb) ** 2;
    }
    best = Math.max(best, ab / Math.sqrt(aa * bb + 1e-20));
  }
  return best;
}

describe('link', () => {
  let link: Link;
  const send = (carrier: boolean, digital: boolean, cn0: number, detune = 0): number[] => {
    link._link_set(+carrier, +digital, cn0, detune, 1);
    const out: number[] = [];
    for (let i = 0; i < voice.length; i += BLOCK) {
      link.HEAPF32.set(voice.subarray(i, i + BLOCK), link._link_in() / 4);
      const n = link._link_run();
      const at = link._link_out() / 4;
      out.push(...link.HEAPF32.subarray(at, at + n));
    }
    return out;
  };
  const same = (out: number[]): number => likeness(envelope(out), envelope(voice));

  beforeAll(async () => {
    link = await createLink();
  });

  it('gives FM before the weights are there, and digital waits for them', () => {
    expect(send(true, false, 60)).toHaveLength(voice.length);
    expect(send(true, true, 60)).toHaveLength(0);
  });

  for (const weights of ['src/assets/escher_lite.bin', 'public/escher/escher.bin'])
    it(`${weights} carries speech where FM drowns`, () => {
      link.FS.writeFile('/w', file(weights));
      expect(link.ccall('link_open', 'number', ['string'], ['/w'])).toBe(1);
      expect(same(send(true, false, 60))).toBeGreaterThan(0.7);
      expect(same(send(true, false, 37))).toBeLessThan(0.4);
      expect(same(send(true, true, 37))).toBeGreaterThan(0.85);
      expect(link._link_lock()).toBeGreaterThan(34);
      expect(same(send(true, true, 37, 6000))).toBeGreaterThan(0.85);
    });

  it('keeps the old weights when new ones are no good', () => {
    link.FS.writeFile('/bad', new Uint8Array(100));
    expect(link.ccall('link_open', 'number', ['string'], ['/bad'])).toBe(0);
    expect(same(send(true, true, 45))).toBeGreaterThan(0.85);
  });

  it('without a carrier FM gives noise and Escher nothing', () => {
    expect(Math.max(...envelope(send(false, false, 40)))).toBeGreaterThan(0.1);
    expect(send(false, true, 40)).toHaveLength(0);
    expect(link._link_lock()).toBe(0);
  });
});

describe('weights', () => {
  it('gives full Escher to machines with room to spare and Lite to the rest', () => {
    expect(nextWeights('lite', 0.04)).toBe('full');
    expect(nextWeights('lite', 0.04, true)).toBe('lite');
    expect(nextWeights('lite', 0.3)).toBe('lite');
    expect(nextWeights('full', 0.1)).toBe('full');
    expect(nextWeights('full', 0.8)).toBe('lite');
  });
});
