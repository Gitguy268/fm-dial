import { CanvasTexture, SRGBColorSpace, type Texture } from 'three';
import { BANDS, formatKhz, posOf, type Band, type BandId } from '../radio/bands';
import type { DialStation } from '../radio/stations';

/**
 * Everything printed: the dial glass (four scales with the stations' names at their
 * frequencies, printed on the back of the glass as on a real set), the glow of the back plate
 * behind it, the magic eye's phosphor and the key legends.
 */

/** Glass size and pointer travel, in metres (from scripts/model.js). */
export const GLASS = { w: 0.448, h: 0.11 };
export const TRAVEL = 0.41;

const W = 3072;
const H = Math.round((W * GLASS.h) / GLASS.w);
const INK = '#24180f';
const ROWS: { band: BandId; ink: string; unit: string }[] = [
  { band: 'fm', ink: '#7d1a12', unit: 'MHz' },
  { band: 'mw', ink: '#1f1a14', unit: 'kHz' },
  { band: 'sw', ink: '#16403a', unit: 'm' },
  { band: 'vhf', ink: '#1c2f5c', unit: 'MHz' },
];
const FONT = '"Futura", "Avenir Next Condensed", "DIN Condensed", "Arial Narrow", sans-serif';

/** Canvas x of a pointer position. */
const xOf = (pos: number): number => W * (0.5 + ((pos - 0.5) * TRAVEL) / GLASS.w);

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Ticks and numbers of one scale, along a line at `y`. */
function scale(ctx: CanvasRenderingContext2D, band: Band, y: number, ink: string): void {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 3;
  const x0 = xOf(posOf(band, band.min));
  const x1 = xOf(posOf(band, band.max));
  const tick = (khz: number, len: number, label?: string): void => {
    const x = xOf(posOf(band, khz));
    ctx.fillRect(x - 1.5, y - len, 3, len);
    if (label) {
      ctx.font = `600 30px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(label, x, y + 34);
    }
  };
  if (band.segments) {
    for (const s of band.segments) {
      const a = xOf(posOf(band, s.min));
      const b = xOf(posOf(band, s.max));
      ctx.fillRect(a, y, b - a, 3);
      for (let k = s.min; k <= s.max; k += 50) tick(k, k % 100 === 0 ? 16 : 9);
      ctx.font = `600 30px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = ink;
      ctx.fillText(s.label, (a + b) / 2, y + 34);
      ctx.fillStyle = INK;
    }
    return;
  }
  ctx.fillRect(x0, y, x1 - x0, 3);
  if (band.id === 'fm') {
    for (let k = 88000; k <= 108000; k += 500)
      tick(
        k,
        k % 2000 === 0 ? 20 : k % 1000 === 0 ? 13 : 8,
        k % 2000 === 0 ? String(k / 1000) : undefined,
      );
  } else if (band.id === 'vhf') {
    for (let k = band.min; k <= band.max; k += 50)
      tick(
        k,
        k % 200 === 0 ? 20 : k % 100 === 0 ? 13 : 8,
        k % 200 === 0 ? (k / 1000).toFixed(1) : undefined,
      );
  } else {
    for (const k of [550, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600])
      tick(k, 20, String(k));
    for (let k = 550; k <= 1600; k += 50) tick(k, 9);
  }
}

/**
 * The glass: transparent where it is clear, ink where it is printed. Station names stand on the
 * scale line, turned upright the way old dials printed them.
 */
export function drawGlass(stations: Record<BandId, readonly DialStation[]>): Texture {
  const [c, ctx] = canvas(W, H);
  // The frame's lip covers the edges of the glass: print inside it.
  const top = 30;
  const rowH = (H - 44) / ROWS.length;
  ctx.clearRect(0, 0, W, H);
  // A fine border and the band letters at both ends.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ROWS.forEach(({ band: id, ink, unit }, row) => {
    const band = BANDS[id];
    const y = top + rowH * row + rowH * 0.65;
    scale(ctx, band, y, ink);
    ctx.font = `700 40px ${FONT}`;
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.fillText(band.label, 38, y + 2);
    ctx.font = `500 24px ${FONT}`;
    ctx.fillText(unit, 40, y + 32);
    ctx.textAlign = 'right';
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(band.label, W - 38, y + 2);
    // Names: upright, rising from just above the ticks; a slight jitter, as hand-set type has.
    ctx.font = `600 25px ${FONT}`;
    for (const s of stations[id]) {
      const x = xOf(posOf(band, s.khz));
      ctx.save();
      ctx.translate(x + 9, y - 26);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'left';
      ctx.fillStyle = ink;
      ctx.fillText(s.label.toUpperCase().slice(0, 13), 0, 0, rowH * 0.55);
      ctx.restore();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y - 22, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Where the light of the two dial lamps falls on the back plate: bright at the ends. */
export function drawGlow(): Texture {
  const [c, ctx] = canvas(512, 96);
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.18, '#c9c9c9');
  g.addColorStop(0.5, '#8a8a8a');
  g.addColorStop(0.82, '#c9c9c9');
  g.addColorStop(1, '#ffffff');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 96);
  // Hot spots just under each lamp, at the top edge.
  for (const x of [30, 482]) {
    const r = ctx.createRadialGradient(x, 0, 0, x, 0, 90);
    r.addColorStop(0, 'rgba(255,255,255,0.9)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, 512, 96);
  }
  const vignette = ctx.createLinearGradient(0, 0, 0, 96);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 512, 96);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * The magic eye seen end-on (an EM34-style indicator): a ring of green phosphor around the dark
 * cap of the cathode shield, with two shadow sectors that close as the carrier grows.
 */
export class Eye {
  readonly texture: CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private last = -1;

  constructor(private readonly size = 256) {
    const [c, ctx] = canvas(size, size);
    this.ctx = ctx;
    this.texture = new CanvasTexture(c);
    this.texture.colorSpace = SRGBColorSpace;
    this.draw(0);
  }

  /** `signal` 0–1 (AGC voltage). Redraws only when it changes visibly. */
  draw(signal: number): void {
    const s = Math.round(signal * 200) / 200;
    if (s === this.last) return;
    this.last = s;
    const { ctx, size } = this;
    const r = size / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(r, r);
    const phosphor = ctx.createRadialGradient(0, 0, r * 0.22, 0, 0, r * 0.98);
    phosphor.addColorStop(0, '#d8ffc8');
    phosphor.addColorStop(0.25, '#5dff6e');
    phosphor.addColorStop(0.75, '#18c43a');
    phosphor.addColorStop(1, '#0a5a1c');
    ctx.fillStyle = phosphor;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
    ctx.fill();
    // Shadow sectors: the sensitive one at the top, a narrower one below that closes later.
    const sector = (centre: number, half: number): void => {
      if (half <= 0.002) return;
      ctx.fillStyle = '#020803';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, centre - half, centre + half);
      ctx.closePath();
      ctx.fill();
    };
    const open = Math.max(0, 1 - s);
    sector(-Math.PI / 2, 0.02 + 0.85 * open);
    sector(Math.PI / 2, 0.02 + 0.5 * Math.max(0, 1 - s * 1.6));
    // The cathode's cap in the middle.
    const cap = ctx.createRadialGradient(-r * 0.05, -r * 0.05, 0, 0, 0, r * 0.26);
    cap.addColorStop(0, '#2b2b2b');
    cap.addColorStop(1, '#050505');
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    this.texture.needsUpdate = true;
  }
}

/** A key legend, printed in dark ink on the ivory key face. */
export function drawLegend(text: string): Texture {
  const [c, ctx] = canvas(256, 128);
  ctx.fillStyle = 'rgba(0,0,0,0)';
  ctx.fillRect(0, 0, 256, 128);
  ctx.font = `600 50px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#3a2a1c';
  ctx.fillText(text, 128, 66, 220);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The badge's script, in dark enamel on brass. */
export function drawBadge(): Texture {
  const [c, ctx] = canvas(512, 112);
  ctx.font = `italic 700 64px "Brush Script MT", "Snell Roundhand", "Segoe Script", cursive`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#2a1a0e';
  ctx.fillText('fm-dial', 256, 58, 470);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** The caption under the radio names the frequency as the scale would. */
export const readout = (band: Band, khz: number | null): string =>
  khz === null ? '' : formatKhz(band, khz);
