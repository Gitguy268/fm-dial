/**
 * The noise of the air between stations, made sample by sample:
 * - FM: white noise tilted up the way a discriminator makes it, then de-emphasised (50 µs in
 *   Europe, 75 µs in the Americas), plus the clicks of a signal sitting on the threshold.
 * - AM: band-limited rumble with crackle (nearby sparks) and now and then a lightning crash, and
 *   the whistle of a half-tuned carrier beating against its neighbour.
 * - The volume pot's scratch while it turns.
 * Levels arrive as AudioParams; the de-emphasis time constant as a message.
 */

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: unknown): void;

const STATIC_PROCESSOR = 'fm-dial-static';

interface Burst {
  amp: number;
  decay: number;
  /** Lightning: a longer roar of noise. */
  roar: boolean;
}

class StaticProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const p = (name: string, max = 1, defaultValue = 0) => ({
      name,
      defaultValue,
      minValue: 0,
      maxValue: max,
      automationRate: 'k-rate',
    });
    return [
      p('fm', 1, 1),
      p('am'),
      p('pops'),
      p('crackle'),
      p('whistle'),
      p('whistleHz', 8000, 1000),
      p('scratch'),
    ];
  }

  private seed = 0x9e3779b9;
  private tilt = 0;
  private deemph = 0;
  private deemphA = 1 - Math.exp(-1 / (50e-6 * sampleRate));
  private am1 = 0;
  private am2 = 0;
  private rumble = 0;
  private phase = 0;
  private hz = 1000;
  private bursts: Burst[] = [];
  private click = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<{ deemphasisUs: number }>) => {
      this.deemphA = 1 - Math.exp(-1 / (event.data.deemphasisUs * 1e-6 * sampleRate));
    };
  }

  private random(): number {
    // xorshift32: cheap, and good enough for noise.
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 2147483648 - 1;
  }

  process(
    _: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, Float32Array>,
  ): boolean {
    const out = outputs[0]![0]!;
    const fm = params.fm![0]!;
    const am = params.am![0]!;
    const pops = params.pops![0]!;
    const crackle = params.crackle![0]!;
    const whistle = params.whistle![0]!;
    const targetHz = params.whistleHz![0]!;
    const scratch = params.scratch![0]!;
    const n = out.length;
    const dt = 1 / sampleRate;
    // Events per block: Poisson by a coin per sample would cost more than it is worth.
    const popRate = pops * 25 * n * dt;
    const crackleRate = crackle * 9 * n * dt;
    const crashRate = crackle * 0.12 * n * dt;
    const scratchRate = scratch * 180 * n * dt;
    if (Math.random() < popRate)
      this.click = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.6);
    if (Math.random() < crackleRate)
      this.bursts.push({
        amp: 0.25 + Math.random() ** 3 * 1.4,
        decay: Math.exp(-dt / (0.0015 + Math.random() * 0.004)),
        roar: false,
      });
    if (Math.random() < crashRate)
      this.bursts.push({
        amp: 0.5 + Math.random() * 0.6,
        decay: Math.exp(-dt / (0.08 + Math.random() * 0.3)),
        roar: true,
      });
    let scratchHit = Math.random() < scratchRate ? (Math.random() - 0.5) * 0.5 : 0;
    const glide = 1 - Math.exp((-n * dt) / 0.03);
    this.hz += (targetHz - this.hz) * glide;
    const step = (2 * Math.PI * this.hz) / sampleRate;
    const amA = 1 - Math.exp(-2 * Math.PI * 3800 * dt);
    const rumbleA = 1 - Math.exp(-2 * Math.PI * 180 * dt);

    for (let i = 0; i < n; i++) {
      const w = this.random();
      let s = 0;
      if (fm > 0) {
        // A discriminator's noise rises with frequency; de-emphasis brings it back down.
        const tilted = w - 0.75 * this.tilt;
        this.tilt = w;
        let x = tilted * 1.9 + this.click;
        this.click *= 0.93;
        this.deemph += this.deemphA * (x - this.deemph);
        x = this.deemph;
        s += fm * x;
      }
      if (am > 0) {
        this.am1 += amA * (w - this.am1);
        this.am2 += amA * (this.am1 - this.am2);
        this.rumble += rumbleA * (w - this.rumble);
        let b = 0;
        for (const burst of this.bursts) {
          b += burst.amp * (burst.roar ? this.am2 * 3 : w);
          burst.amp *= burst.decay;
        }
        s += am * (this.am2 * 1.6 + this.rumble * 1.2 + b);
      }
      if (whistle > 0) {
        this.phase += step;
        if (this.phase > Math.PI) this.phase -= 2 * Math.PI;
        s += whistle * 0.22 * Math.sin(this.phase);
      }
      if (scratchHit) {
        s += scratchHit;
        scratchHit *= 0.9;
        if (Math.abs(scratchHit) < 1e-3) scratchHit = 0;
      }
      out[i] = s;
    }
    this.bursts = this.bursts.filter((b) => b.amp > 1e-3);
    for (let c = 1; c < outputs[0]!.length; c++) outputs[0]![c]!.set(out);
    return true;
  }
}

registerProcessor(STATIC_PROCESSOR, StaticProcessor);
