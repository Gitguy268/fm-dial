/**
 * Switching on a tube set: the dial lamps light at once, the heaters take their time, and only
 * when the cathodes are hot do the tubes pass any sound. Switching off, the high tension drains in
 * a second while the heaters glow on and fade.
 */

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Power {
  on = false;
  /** Dial-lamp filament temperature, 0–1. */
  lamp = 0;
  /** Tube cathode temperature, 0–1. */
  heater = 0;
  /** High tension, 0–1: follows the cathodes up, drains fast when switched off. */
  hv = 0;

  update(dt: number): void {
    const toward = (v: number, target: number, tau: number): number =>
      target + (v - target) * Math.exp(-dt / tau);
    this.lamp = toward(this.lamp, this.on ? 1 : 0, this.on ? 0.09 : 0.16);
    this.heater = toward(this.heater, this.on ? 1 : 0, this.on ? 4.5 : 7);
    this.hv = this.on ? this.heater : toward(this.hv, 0, 0.45);
  }

  /** How much the audio stages pass, 0–1. */
  get audio(): number {
    return Math.min(smoothstep(0.42, 0.95, this.heater), smoothstep(0, 0.9, this.hv));
  }

  /** Brightness of the magic eye's phosphor, 0–1. */
  get eye(): number {
    return Math.min(smoothstep(0.3, 0.8, this.heater), smoothstep(0, 0.5, this.hv));
  }
}
