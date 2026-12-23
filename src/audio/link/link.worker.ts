import createLink, { type Link } from './escher.js';

/**
 * Runs the VHF link away from the audio thread: Escher works in lumps of 60 ms of signal that can
 * take tens of milliseconds. Audio comes and goes over a port straight to the worklet; the page
 * sends settings and weights and hears how reception is doing.
 */

export interface LinkSettings {
  /** A station is on the air at the pointer. */
  carrier: boolean;
  digital: boolean;
  cn0Db: number;
  detuneHz: number;
  /** Another station than before. */
  fresh: boolean;
}

export type ToWorker =
  { port: MessagePort } | { settings: LinkSettings } | { weights: ArrayBuffer };

export interface LinkReport {
  /** Signal in dB-Hz while Escher is locked to one, 0 while it is not. */
  lock: number;
  /** Share of one processor core that digital reception takes; null when not measured. */
  load: number | null;
}

declare const self: {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: LinkReport): void;
};

const BLOCK_MS = 30;
/** Blocks between two reports of the lock, and between two of the load. */
const LOCK_EVERY = 5;
const LOAD_EVERY = 100;

let link: Link;
let port: MessagePort | null = null;
let digital = false;
let opened = false;
let blocks = 0;
let busy = 0;

function run(block: Float32Array): void {
  link.HEAPF32.set(block, link._link_in() / 4);
  const start = performance.now();
  const n = link._link_run();
  busy += performance.now() - start;
  // Answered even when empty, so the worklet knows the block is done.
  const output = link._link_out() / 4;
  const speech = link.HEAPF32.slice(output, output + n);
  port!.postMessage(speech, [speech.buffer]);
  if (++blocks % LOCK_EVERY) return;
  const measured = blocks >= LOAD_EVERY;
  self.postMessage({
    lock: link._link_lock(),
    load: measured && digital && opened ? busy / (blocks * BLOCK_MS) : null,
  });
  if (measured) blocks = busy = 0;
}

function handle(message: ToWorker): void {
  if ('port' in message) {
    port = message.port;
    port.onmessage = (event: MessageEvent<Float32Array>) => run(event.data);
  } else if ('settings' in message) {
    const s = message.settings;
    if (s.fresh || s.digital !== digital) {
      // What is still queued belongs to the last station or mode.
      port?.postMessage(null);
      blocks = busy = 0;
    }
    digital = s.digital;
    link._link_set(+s.carrier, +s.digital, s.cn0Db, s.detuneHz, +s.fresh);
  } else {
    link.FS.writeFile('/weights', new Uint8Array(message.weights));
    opened = link.ccall('link_open', 'number', ['string'], ['/weights']) === 1 || opened;
    link.FS.unlink('/weights');
    blocks = busy = 0;
  }
}

// Messages wait for the WASM, in order.
const ready = createLink().then((l) => (link = l));
self.onmessage = (event) => void ready.then(() => handle(event.data));
