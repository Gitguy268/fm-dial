import { loadWorklet } from '../load-worklet';
import liteUrl from '../../assets/escher_lite.bin?url';
import workletUrl from '../worklets/link.worklet.ts?worker&url';
import LinkWorker from './link.worker.ts?worker&inline';
import type { LinkReport, LinkSettings, ToWorker } from './link.worker';
import { nextWeights, type Weights } from './weights';

const LINK_PROCESSOR = 'fm-dial-link';
/** The one-file version carries Lite only; it fetches the full weights from the site. */
const FULL_URL =
  location.protocol === 'file:'
    ? 'https://gitguy268.github.io/fm-dial/escher/escher.bin'
    : new URL(`${import.meta.env.BASE_URL}escher/escher.bin`, document.baseURI).href;

/**
 * The page's end of the VHF link: an audio node that takes the station's sound and gives what
 * the receiver makes of it after a simulated radio path, plus the settings of that path.
 */
export class RadioLink {
  /** Signal in dB-Hz while Escher is locked, 0 while it is not. */
  lock = 0;
  /** The weights in use; null until digital was first asked for. */
  weights: Weights | null = null;
  /** Share of a core digital reception took when last measured. */
  load: number | null = null;
  /** Lite could not be loaded, so digital stays silent. */
  failed = false;
  private readonly worker = new LinkWorker();
  private loading = false;
  /** The choice of weights is final: full was tried, or cannot be had. */
  private settled = false;
  private sent = '';
  private station: string | null = null;
  private on = false;

  private constructor(
    readonly node: AudioWorkletNode,
    onFail: () => void,
  ) {
    const { port1, port2 } = new MessageChannel();
    node.port.postMessage({ port: port1 }, [port1]);
    this.send({ port: port2 }, [port2]);
    this.worker.onmessage = (event: MessageEvent<LinkReport>) => this.report(event.data);
    this.worker.onerror = () => {
      this.failed = true;
      onFail();
    };
  }

  static async create(ctx: BaseAudioContext, onFail: () => void): Promise<RadioLink> {
    await loadWorklet(ctx, workletUrl);
    return new RadioLink(
      new AudioWorkletNode(ctx, LINK_PROCESSOR, {
        channelCount: 1,
        channelCountMode: 'explicit',
        outputChannelCount: [1],
      }),
      onFail,
    );
  }

  /** Starts and stops the traffic; off, the link costs nothing. */
  run(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.node.port.postMessage({ on });
  }

  set(station: string | null, settings: Omit<LinkSettings, 'carrier' | 'fresh'>): void {
    if (settings.digital && !this.weights && !this.loading && !this.failed) void this.use('lite');
    // Drifting off a station and back onto it is one transmission; another station is a new one.
    const fresh = station !== null && station !== this.station;
    if (station) this.station = station;
    const next = { ...settings, carrier: station !== null };
    const key = JSON.stringify(next);
    if (!fresh && key === this.sent) return;
    this.sent = key;
    if (fresh) this.lock = 0;
    this.send({ settings: { ...next, fresh } });
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private report({ lock, load }: LinkReport): void {
    this.lock = lock;
    if (load === null) return;
    this.load = load;
    if (!this.weights || this.loading || this.settled) return;
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const next = nextWeights(this.weights, load, saveData);
    if (next === this.weights) return;
    if (next === 'lite') this.settled = true;
    void this.use(next);
  }

  private async use(weights: Weights): Promise<void> {
    this.loading = true;
    try {
      const response = await fetch(weights === 'lite' ? liteUrl : FULL_URL);
      if (!response.ok) throw new Error(`the weights answered ${response.status}`);
      const bytes = await response.arrayBuffer();
      this.send({ weights: bytes }, [bytes]);
      this.weights = weights;
      this.lock = 0;
    } catch {
      // Without full, Lite plays on; without Lite there is no digital voice.
      if (this.weights) this.settled = true;
      else this.failed = true;
    } finally {
      this.loading = false;
    }
  }
}
