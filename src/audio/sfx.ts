/**
 * The set's own mechanical sounds, synthesized as in the cassette deck (src/audio/mechanism.ts
 * there): a few hits each, a pitched body sweeping down and/or a band of noise. They are heard
 * through the air, so they skip the radio's audio chain and its volume.
 */

export type Sfx = 'key' | 'keys-release' | 'mains-on' | 'mains-off' | 'knob-stop';

interface Hit {
  f0?: number;
  f1?: number;
  type?: OscillatorType;
  dur?: number;
  gain?: number;
  noise?: number;
  nf?: number;
  nf1?: number;
  q?: number;
  at?: number;
}

const HITS: Record<Sfx, readonly Hit[]> = {
  // A piano key travels down against its spring and the latch drops in: plastic, then metal.
  key: [
    { noise: 0.025, nf: 1400, nf1: 900, dur: 0.05, q: 1.2 },
    { f0: 2300, f1: 900, dur: 0.018, gain: 0.05, noise: 0.07, nf: 3600, q: 3, at: 0.045 },
    { f0: 210, f1: 110, type: 'triangle', dur: 0.06, gain: 0.07, at: 0.047 },
  ],
  // The latch bar lets the other keys spring back up.
  'keys-release': [
    { f0: 1700, f1: 700, dur: 0.02, gain: 0.04, noise: 0.05, nf: 2800, q: 2.5 },
    { f0: 380, f1: 160, type: 'triangle', dur: 0.05, gain: 0.04, at: 0.012 },
  ],
  // The mains switch on the key bank: a snap and the transformer's first thump.
  'mains-on': [
    { f0: 1500, f1: 500, dur: 0.02, gain: 0.06, noise: 0.07, nf: 3000, q: 2 },
    { f0: 50, f1: 50, type: 'sine', dur: 0.25, gain: 0.05, at: 0.02 },
  ],
  'mains-off': [
    { f0: 1300, f1: 450, dur: 0.02, gain: 0.06, noise: 0.06, nf: 2700, q: 2 },
    { noise: 0.012, nf: 600, nf1: 200, dur: 0.4, q: 0.8, at: 0.05 },
  ],
  // The pointer reaching an end stop of the dial cord.
  'knob-stop': [{ f0: 900, f1: 300, dur: 0.03, gain: 0.03, noise: 0.03, nf: 1800, q: 1.5 }],
};

let noise: AudioBuffer | null = null;
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

export function playSfx(ctx: BaseAudioContext, bus: AudioNode, sound: Sfx): void {
  for (const h of HITS[sound]) {
    const t = ctx.currentTime + (h.at ?? 0);
    const dur = h.dur ?? 0.05;
    const envelope = (peak: number): GainNode => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(bus);
      return g;
    };
    if (h.f0) {
      const osc = ctx.createOscillator();
      osc.type = h.type ?? 'sine';
      osc.frequency.setValueAtTime(h.f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, h.f1 ?? h.f0), t + dur);
      osc.connect(envelope(h.gain ?? 0.06));
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
    if (h.noise) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = h.q ?? 1;
      filter.frequency.setValueAtTime(h.nf ?? 2000, t);
      filter.frequency.exponentialRampToValueAtTime(h.nf1 ?? h.nf ?? 2000, t + dur);
      src.connect(filter).connect(envelope(h.noise));
      src.start(t, Math.random() * 0.7);
      src.stop(t + dur + 0.02);
    }
  }
}
