/**
 * The audio thread's end of the VHF link: brings the station's sound down to 16 kHz and sends it
 * to the worker in blocks of 30 ms, queues the speech that comes back and plays it at the
 * context's rate.
 *
 * shortcut: straight lines between samples instead of a proper resampling filter; the filters
 * around the node and the radio's speaker (7.6 kHz) hide the images. Do it properly if the link
 * is ever heard without them.
 */

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: unknown): void;

const RATE = 16000;
const BLOCK = 480;
/** Speech queued before it starts to play: the worker answers in lumps. */
const AHEAD = 0.2 * RATE;
const CAPACITY = 2 * RATE;
/** With this many blocks unanswered (a second) the worker is behind: drop some. */
const MAX_WAITING = 33;

class LinkProcessor extends AudioWorkletProcessor {
  private worker: MessagePort | null = null;
  private on = false;
  private block = new Float32Array(BLOCK);
  private filled = 0;
  private waiting = 0;
  /** Where the next 16 kHz sample falls, in input samples after `last`. */
  private inPhase = 0;
  private last = 0;
  private readonly queue = new Float32Array(CAPACITY);
  private write = 0;
  private read = 0;
  private queued = 0;
  private outPhase = 0;
  private playing = false;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<{ port: MessagePort } | { on: boolean }>) => {
      if ('port' in event.data) {
        this.worker = event.data.port;
        this.worker.onmessage = (e: MessageEvent<Float32Array | null>) => this.receive(e.data);
      } else {
        this.on = event.data.on;
        this.clear();
      }
    };
  }

  private clear(): void {
    this.queued = this.filled = 0;
    this.read = this.write;
    this.playing = false;
  }

  private receive(speech: Float32Array | null): void {
    if (!speech) {
      this.clear();
      return;
    }
    this.waiting--;
    if (!this.on) return;
    if (this.queued + speech.length > CAPACITY) this.clear();
    for (const v of speech) {
      this.queue[this.write] = v;
      this.write = (this.write + 1) % CAPACITY;
    }
    this.queued += speech.length;
  }

  private take(v: number): void {
    this.block[this.filled++] = v;
    if (this.filled < BLOCK) return;
    this.filled = 0;
    if (this.waiting >= MAX_WAITING) return;
    this.waiting++;
    this.worker!.postMessage(this.block, [this.block.buffer]);
    this.block = new Float32Array(BLOCK);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.on || !this.worker) return true;
    const out = outputs[0]![0]!;
    // No input at all while no stream is connected; the link still wants its silence.
    const input = inputs[0]![0];
    const down = sampleRate / RATE;
    for (let i = 0; i < out.length; i++) {
      const x = input ? input[i]! : 0;
      for (; this.inPhase < 1; this.inPhase += down)
        this.take(this.last + (x - this.last) * this.inPhase);
      this.inPhase -= 1;
      this.last = x;

      if (!this.playing) {
        if (this.queued < AHEAD) continue;
        this.playing = true;
      }
      const a = this.queue[this.read]!;
      const b = this.queue[(this.read + 1) % CAPACITY]!;
      out[i] = a + (b - a) * this.outPhase;
      for (this.outPhase += 1 / down; this.outPhase >= 1; this.outPhase--) {
        this.read = (this.read + 1) % CAPACITY;
        this.queued--;
      }
      // The line needs a next sample: stop with one left and fill up again.
      if (this.queued < 2) this.playing = false;
    }
    return true;
  }
}

registerProcessor('fm-dial-link', LinkProcessor);
