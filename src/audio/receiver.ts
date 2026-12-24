import { RadioLink } from './link/radio-link';
import { loadWorklet } from './load-worklet';
import { playSfx, type Sfx } from './sfx';
import workletUrl from './worklets/static.worklet.ts?worker&url';
import type { Band } from '../radio/bands';
import type { Power } from '../radio/power';
import type { DialStation } from '../radio/stations';
import { cn0 } from '../radio/signal';
import type { Tuned } from '../radio/tuner';

/**
 * The audio side of the set. Programme and static meet after the detector and go through the
 * same stages: the tone key, the output tube, a small oval speaker in an open-backed wooden box,
 * and the room. Streams open as the pointer nears their carrier, so their start-up hides under
 * the static, and close again once it has moved on.
 *
 *   stream ─► mono ─► band filter ─► (clean | FM distortion) ─► programme ┐
 *   static worklet ──────────────────────────────────────────► static ────┼► tone ─► volume ─►
 *   on VHF:   mono ─► link (src/audio/link: FM or Escher over simulated radio) ─► programme
 *   output tube ─► speaker ─► warm-up ─► (dry + room) ─► out        hum ──┘
 */

const STATIC_PROCESSOR = 'fm-dial-static';
/** A stream nobody tuned to for this long is closed. */
const LINGER_S = 1.5;
const MAX_STREAMS = 2;
/** Without Web Audio (no CORS) a stream skips the chain; this keeps it level with the rest. */
const DIRECT_TRIM = 0.55;

type Mode = 'graph' | 'direct';

interface Slot {
  station: DialStation;
  el: HTMLAudioElement;
  mode: Mode;
  gain: GainNode;
  playing: boolean;
  lastWanted: number;
}

export interface Frame {
  power: Power;
  volume: number;
  speech: boolean;
  /** VHF: Escher in place of FM. */
  digital: boolean;
  band: Band;
  tuned: Tuned;
  /** The volume knob moved this much in the last frame (pot scratch). */
  potMotion: number;
  deemphasisUs: number;
  mainsHz: number;
}

export interface ReceiverEvents {
  /** A stream could not be played in either mode. */
  dead(uuid: string): void;
  /** A stream started or stopped producing sound. */
  playing(uuid: string, playing: boolean): void;
  /** The VHF link could not be made. */
  linkFailed(): void;
}

export class Receiver {
  readonly ctx: AudioContext;
  private readonly slots = new Map<string, Slot>();
  private noise: AudioWorkletNode | null = null;
  /** The VHF link, made when the band is first chosen. */
  link: RadioLink | null = null;
  private linking = false;
  private readonly programmeIn: GainNode;
  private readonly bandLow: BiquadFilterNode;
  private readonly bandHigh: BiquadFilterNode;
  private readonly clean: GainNode;
  private readonly dirty: GainNode;
  private readonly programme: GainNode;
  private readonly staticGain: GainNode;
  private readonly toneLow: BiquadFilterNode;
  private readonly toneHigh: BiquadFilterNode;
  private readonly volume: GainNode;
  private readonly warm: GainNode;
  private readonly hum: OscillatorNode[];
  private readonly humGain: GainNode;
  /** Mechanical sounds: straight to the speakers of the computer, not through the radio. */
  readonly sfxBus: GainNode;
  readonly programmeTap: AnalyserNode;
  readonly staticTap: AnalyserNode;
  readonly outTap: AnalyserNode;
  private lastDeemphasis = 0;
  private time = 0;

  constructor(private readonly events: ReceiverEvents) {
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'playback' }));
    const g = (value = 1): GainNode => new GainNode(ctx, { gain: value });
    const f = (type: BiquadFilterType, frequency: number, Q = 0.707, gain = 0): BiquadFilterNode =>
      new BiquadFilterNode(ctx, { type, frequency, Q, gain });

    // A 1950s table set is mono: every stream is folded down on the way in.
    this.programmeIn = new GainNode(ctx, {
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });
    this.bandHigh = f('highpass', 60);
    this.bandLow = f('lowpass', 15000);
    this.clean = g(1);
    this.dirty = g(0);
    const shaper = new WaveShaperNode(ctx, { curve: discriminatorCurve(), oversample: '2x' });
    this.programme = g(0);
    this.programmeIn.connect(this.bandHigh).connect(this.bandLow);
    this.bandLow.connect(this.clean).connect(this.programme);
    this.bandLow.connect(shaper).connect(this.dirty).connect(this.programme);

    this.staticGain = g(0);
    this.toneHigh = f('highpass', 50);
    this.toneLow = f('lowpass', 12000);
    this.volume = g(0.5);
    const tube = new WaveShaperNode(ctx, { curve: outputTubeCurve(), oversample: '4x' });
    const speaker = [
      f('highpass', 105, 0.9),
      f('peaking', 165, 1.3, 5),
      f('peaking', 1150, 1, -3),
      f('peaking', 3000, 1.6, 4),
      f('lowpass', 7600, 0.75),
    ];
    this.warm = g(0);
    const mix = g(1);
    this.programme.connect(mix);
    this.staticGain.connect(mix);
    mix.connect(this.toneHigh).connect(this.toneLow).connect(this.volume).connect(tube);
    let node: AudioNode = tube;
    for (const s of speaker) node = node.connect(s);

    // Mains hum: the ripple of the rectifier, faint, through the same speaker.
    this.humGain = g(0);
    this.hum = [1, 2].map((k) => {
      const osc = new OscillatorNode(ctx, { frequency: 50 * k });
      osc.connect(new GainNode(ctx, { gain: k === 1 ? 1 : 0.6 })).connect(this.humGain);
      osc.start();
      return osc;
    });
    this.humGain.connect(speaker[0]!);

    node.connect(this.warm);
    const room = new ConvolverNode(ctx, { buffer: roomImpulse(ctx) });
    const roomSend = g(0.14);
    const out = g(0.9);
    this.warm.connect(out);
    this.warm.connect(roomSend).connect(room).connect(out);
    out.connect(ctx.destination);

    this.sfxBus = g(0.9);
    this.sfxBus.connect(ctx.destination);

    this.programmeTap = new AnalyserNode(ctx, { fftSize: 16384 });
    this.staticTap = new AnalyserNode(ctx, { fftSize: 16384 });
    this.outTap = new AnalyserNode(ctx, { fftSize: 16384 });
    this.programme.connect(this.programmeTap);
    this.staticGain.connect(this.staticTap);
    out.connect(this.outTap);
  }

  /** Loads the static generator. Call from the click that switches the set on. */
  async start(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.noise) return;
    await loadWorklet(this.ctx, workletUrl);
    this.noise = new AudioWorkletNode(this.ctx, STATIC_PROCESSOR, { outputChannelCount: [1] });
    this.noise.connect(this.staticGain);
  }

  sfx(sound: Sfx): void {
    if (this.ctx.state === 'running') playSfx(this.ctx, this.sfxBus, sound);
  }

  /** Puts the link between the stations and the programme: 7 kHz of speech in, the same out. */
  private async connectLink(): Promise<void> {
    if (this.linking) return;
    this.linking = true;
    try {
      const link = await RadioLink.create(this.ctx, () => this.events.linkFailed());
      const low = (Q: number): BiquadFilterNode =>
        new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: 7000, Q });
      this.programmeIn.connect(low(0.54)).connect(low(1.31)).connect(link.node);
      link.node.connect(low(0.707)).connect(this.programme);
      this.link = link;
    } catch {
      this.events.linkFailed();
    }
  }

  /** Called once per animation frame with the state of the set. */
  update(frame: Frame, dt: number): void {
    this.time += dt;
    const { power, tuned, band } = frame;
    const r = tuned.reception;
    const t = this.ctx.currentTime;
    const smooth = (param: AudioParam, value: number, tau = 0.03): void => {
      param.setTargetAtTime(value, t, tau);
    };

    this.manageStreams(frame);
    const vhf = band.id === 'vhf';
    if (vhf && !this.link) void this.connectLink();
    this.link?.run(vhf && (power.on || power.audio > 0));
    if (vhf)
      this.link?.set(tuned.station?.uuid ?? null, {
        digital: frame.digital,
        cn0Db: Math.round(cn0(tuned.strength) * 10) / 10,
        detuneHz: Math.round(tuned.detune * 100) * 10,
      });

    // Static: its colour by band, its level by how well the pointer sits on a carrier.
    if (this.noise) {
      const p = this.noise.parameters;
      if (frame.deemphasisUs !== this.lastDeemphasis) {
        this.noise.port.postMessage({ deemphasisUs: frame.deemphasisUs });
        this.lastDeemphasis = frame.deemphasisUs;
      }
      smooth(p.get('fm')!, band.am ? 0 : 1, 0.01);
      smooth(p.get('am')!, band.am ? (band.id === 'sw' ? 1 : 0.75) : 0, 0.01);
      smooth(p.get('pops')!, r.pops);
      smooth(p.get('crackle')!, band.am ? (band.id === 'sw' ? 0.6 : 1) * r.noise : 0);
      smooth(p.get('whistle')!, r.whistle);
      p.get('whistleHz')!.setValueAtTime(Math.max(40, r.whistleHz), t);
      smooth(p.get('scratch')!, Math.min(1, frame.potMotion * 40), 0.02);
    }
    smooth(this.staticGain.gain, vhf ? 0 : (band.am ? 0.32 : 0.2) * r.noise, 0.025);

    // Programme: band width of the detector, FM distortion off centre, AM treble lost at the edge.
    const width = band.am ? (band.id === 'sw' ? 3000 : 4500) * (1 - 0.6 * r.distortion) : 15000;
    smooth(this.bandLow.frequency, width, 0.05);
    smooth(this.bandHigh.frequency, band.am ? (band.id === 'sw' ? 220 : 110) : 40, 0.05);
    const d = band.am ? 0 : r.distortion;
    smooth(this.clean.gain, vhf ? 0 : 1 - d);
    smooth(this.dirty.gain, d * 0.8);
    // The link gives noise as well as programme, so it is open all along the band.
    smooth(this.programme.gain, vhf ? 0.85 : r.audio * 0.85);

    smooth(this.toneHigh.frequency, frame.speech ? 300 : 50, 0.08);
    smooth(this.toneLow.frequency, frame.speech ? 3300 : 12000, 0.08);
    // The pot is log-tapered: a quarter turn is about a fifth of full volume.
    smooth(this.volume.gain, frame.volume ** 2.2 * 2.2, 0.02);
    smooth(this.warm.gain, power.audio, 0.05);
    this.hum.forEach((osc, i) => osc.frequency.setValueAtTime(frame.mainsHz * (i + 1), t));
    smooth(this.humGain.gain, 0.0035 * power.heater * (power.on ? 1 : power.hv), 0.2);

    // Streams that play outside Web Audio follow the same levels by their element volume.
    for (const slot of this.slots.values()) {
      const tunedHere = tuned.station?.uuid === slot.station.uuid;
      // On VHF this is what the station sends, whatever is left of it at the pointer.
      const level = tunedHere ? (vhf ? 1 : r.audio) : 0;
      if (slot.mode === 'graph') smooth(slot.gain.gain, level, 0.03);
      else
        slot.el.volume = Math.min(
          1,
          // Outside Web Audio there is no way onto the link.
          (vhf ? 0 : level) *
            power.audio *
            frame.volume ** 2.2 *
            DIRECT_TRIM *
            (frame.speech ? 0.8 : 1),
        );
    }
  }

  /** Opens the stream being tuned or approached, closes the ones left behind. */
  private manageStreams({ tuned, power }: Frame): void {
    const wanted = power.on
      ? [tuned.reception.rf > 0 ? tuned.station : null, tuned.approaching]
      : [];
    for (const station of wanted) {
      if (!station) continue;
      const slot = this.slots.get(station.uuid);
      if (slot) slot.lastWanted = this.time;
      else this.open(station, 'graph');
    }
    const byAge = [...this.slots.values()].sort((a, b) => b.lastWanted - a.lastWanted);
    byAge.forEach((slot, i) => {
      if (i >= MAX_STREAMS || this.time - slot.lastWanted > LINGER_S) this.close(slot);
    });
  }

  private open(station: DialStation, mode: Mode): void {
    const el = new Audio();
    el.preload = 'auto';
    const gain = new GainNode(this.ctx, { gain: 0 });
    const slot: Slot = { station, el, mode, gain, playing: false, lastWanted: this.time };
    if (mode === 'graph') {
      // Web Audio may only read a cross-origin stream that allows it (CORS).
      el.crossOrigin = 'anonymous';
      this.ctx.createMediaElementSource(el).connect(gain).connect(this.programmeIn);
    } else {
      el.volume = 0;
    }
    el.addEventListener('playing', () => this.setPlaying(slot, true));
    el.addEventListener('waiting', () => this.setPlaying(slot, false));
    el.addEventListener('error', () => {
      if (this.slots.get(station.uuid) !== slot) return;
      this.close(slot);
      // shortcut: a stream without CORS headers plays unprocessed (no tube, speaker or room);
      // a small proxy that adds the headers would put it through the chain.
      if (mode === 'graph') this.open(station, 'direct');
      else this.events.dead(station.uuid);
    });
    el.src = station.url;
    this.slots.set(station.uuid, slot);
    el.play().catch(() => {
      // Autoplay refusals and aborted loads end up in the error handler or in close().
    });
  }

  private close(slot: Slot): void {
    if (this.slots.get(slot.station.uuid) === slot) this.slots.delete(slot.station.uuid);
    this.setPlaying(slot, false);
    slot.el.pause();
    slot.el.removeAttribute('src');
    slot.el.load();
    slot.gain.disconnect();
  }

  private setPlaying(slot: Slot, playing: boolean): void {
    if (slot.playing === playing) return;
    slot.playing = playing;
    this.events.playing(slot.station.uuid, playing);
  }

  /** Streams that are open now, for the debug view and the checks. */
  get streams(): { uuid: string; mode: Mode; playing: boolean }[] {
    return [...this.slots.values()].map((s) => ({
      uuid: s.station.uuid,
      mode: s.mode,
      playing: s.playing,
    }));
  }

  isPlaying(uuid: string): boolean {
    return this.slots.get(uuid)?.playing ?? false;
  }

  /** RMS in dBFS of the last ~0.34 s at a tap. */
  levelDb(tap: AnalyserNode): number {
    const data = new Float32Array(tap.fftSize);
    tap.getFloatTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += v * v;
    return 20 * Math.log10(Math.sqrt(sum / data.length) + 1e-9);
  }
}

/** A slope detector off centre: the softer the slope gets, the more it squashes the peaks. */
function discriminatorCurve(): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(2.6 * x + 0.35 * x * x) / Math.tanh(2.6);
  }
  return curve;
}

/** A single-ended output pentode: soft, and a little lopsided, so it adds even harmonics. */
function outputTubeCurve(): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(n);
  const bias = 0.18;
  const k = 1.3;
  const offset = Math.tanh(k * bias);
  const scale = Math.tanh(k * (1 + bias)) - offset;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 4 - 2;
    curve[i] = (Math.tanh(k * (x + bias)) - offset) / scale;
  }
  return curve;
}

/** A small living room: a few early reflections and a short decay, slightly different per ear. */
function roomImpulse(ctx: BaseAudioContext): AudioBuffer {
  const seconds = 0.45;
  const length = Math.round(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate;
      const w = Math.random() * 2 - 1;
      lp += 0.35 * (w - lp);
      data[i] = lp * Math.exp(-t / 0.11) * (t < 0.004 ? t / 0.004 : 1);
    }
    for (const [ms, gain] of [
      [6 + c, 0.5],
      [11 + 2 * c, 0.35],
      [17 - c, 0.25],
    ] as const) {
      data[Math.round((ms / 1000) * ctx.sampleRate)] += gain;
    }
  }
  return buffer;
}
