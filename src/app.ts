import { Vector2 } from 'three';
import { Receiver } from './audio/receiver';
import { BANDS, formatKhz, posOf, type BandId } from './radio/bands';
import { Power } from './radio/power';
import { RadioBrowser, guessCountry, type DialStation } from './radio/stations';
import { TURNS, Tuner, type Tuned } from './radio/tuner';
import { STOPS } from './scene/camera';
import { TRAVEL, drawGlass } from './scene/dial';
import { photoSupported, startPhoto, type Photo } from './scene/photo';
import type { KeyName } from './scene/radio';
import { World } from './scene/world';
import { Controls } from './ui/controls';

/**
 * Ties the pieces together: the tuner and the power supply (the model of the set), the receiver
 * (its sound), the world (its picture) and the controls (the hands on it).
 */

const STORE = 'fm-dial.state';
const VOLUME_SWEEP = (300 * Math.PI) / 180;
/** Countries on 60 Hz mains; FM in the Americas and Korea uses 75 µs de-emphasis. */
const SIXTY_HZ = new Set([
  'US',
  'CA',
  'MX',
  'GT',
  'SV',
  'HN',
  'NI',
  'CR',
  'PA',
  'CO',
  'VE',
  'EC',
  'PE',
  'BR',
  'SA',
  'KR',
  'TW',
  'PH',
  'CU',
  'DO',
  'PR',
]);
const US_DEEMPHASIS = new Set([
  'US',
  'CA',
  'MX',
  'KR',
  'TW',
  'BR',
  'CO',
  'VE',
  'PE',
  'EC',
  'CL',
  'AR',
  'PR',
  'DO',
]);

interface Saved {
  pos: number;
  band: BandId;
  volume: number;
  speech: boolean;
  digital: boolean;
  country: string;
}

export class App {
  readonly tuner = new Tuner();
  readonly power = new Power();
  readonly api = new RadioBrowser();
  receiver: Receiver | null = null;
  world: World | null = null;
  readonly controls: Controls;
  volume = 0.45;
  speech = false;
  digital = false;
  country: string;
  readonly pressed = new Set<KeyName>();
  tuned: Tuned;
  private last = performance.now();
  private volumeMoved = 0;
  private clicked = new Set<string>();
  private listened = 0;
  private listenedTo: string | null = null;
  private lastAnnounced: string | null = null;
  private stationSince = 0;
  private hidden = false;
  private loading = 0;
  photo: Photo | null = null;
  private photoStarting = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const saved = load();
    this.tuner.set(saved.pos ?? 0.42);
    this.tuner.band = saved.band ?? 'fm';
    this.volume = saved.volume ?? 0.45;
    this.speech = saved.speech ?? false;
    this.digital = saved.digital ?? false;
    this.country = saved.country ?? guessCountry();
    this.tuned = this.tuner.tuned(0);
    this.controls = new Controls(this);
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.last = performance.now();
    });
  }

  async start(): Promise<void> {
    const world = new World(this.canvas);
    await world.load();
    this.world = world;
    world.rig.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (innerWidth < 700) {
      world.rig.home = STOPS.phone;
      world.rig.goTo({ ...STOPS.phone }, 0);
    }
    this.resize();
    addEventListener('resize', () => this.resize());
    this.loop();
    void this.loadStations();
  }

  /** Without WebGL: the same set, drawn as a flat dial above the control strip. */
  startFlat(): void {
    this.world = null;
    this.loop();
    void this.loadStations();
  }

  /** Fetches home and the bands, prints them on the glass. */
  async loadStations(): Promise<void> {
    const ticket = ++this.loading;
    this.controls.status('Reading the station list…');
    try {
      const home = await this.api.home(this.country);
      if (ticket !== this.loading) return;
      this.tuner.home = home;
      const bands = await Promise.all(
        (['fm', 'mw', 'sw', 'vhf'] as const).map((id) =>
          this.api.band(id, home).catch((): DialStation[] => []),
        ),
      );
      if (ticket !== this.loading) return;
      this.tuner.stations = {
        fm: bands[0]!,
        mw: bands[1]!,
        sw: bands[2]!,
        vhf: bands[3]!,
      };
      const glass = drawGlass(this.tuner.stations);
      if (this.world) this.world.radio.setGlass(glass);
      else this.controls.flatGlass(glass.image as HTMLCanvasElement);
      const total = bands.reduce((n, b) => n + b.length, 0);
      this.controls.status(total ? '' : 'No stations found. Try another country.');
    } catch {
      if (ticket === this.loading)
        this.controls.status('Radio Browser cannot be reached. Static only.');
    }
  }

  /** Photo mode on or off. Returns whether it is on. */
  async togglePhoto(): Promise<boolean> {
    if (this.photo) {
      this.stopPhoto();
      return false;
    }
    if (!this.world || this.photoStarting || !photoSupported()) return false;
    this.photoStarting = true;
    try {
      this.photo = await startPhoto(this.world, (text) => this.controls.status(text));
      return true;
    } catch (error) {
      this.controls.status(
        `Photo mode could not start: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    } finally {
      this.photoStarting = false;
    }
  }

  stopPhoto(): void {
    if (!this.photo) return;
    this.photo.stop();
    this.photo = null;
    this.controls.status('');
  }

  setCountry(code: string): void {
    this.country = code;
    this.save();
    void this.loadStations();
  }

  /** Band keys switch the set on, as on the real thing; OFF switches it off. */
  async press(key: KeyName): Promise<void> {
    if (key === 'tone' || key === 'digital') {
      if (key === 'tone') this.speech = !this.speech;
      else this.digital = !this.digital;
      this.receiver?.sfx('key');
      this.save();
      return;
    }
    if (key === 'off') {
      if (!this.power.on) return;
      this.power.on = false;
      this.receiver?.sfx('keys-release');
      this.receiver?.sfx('mains-off');
      this.controls.announce('Switched off');
      return;
    }
    const wasOn = this.power.on;
    const changed = key !== this.tuner.band;
    this.tuner.band = key;
    this.power.on = true;
    const receiver = await this.ensureReceiver();
    receiver.sfx('key');
    if (wasOn && changed) receiver.sfx('keys-release');
    if (!wasOn) receiver.sfx('mains-on');
    this.save();
    if (!wasOn) this.controls.announce(`${BANDS[key].label}, warming up`);
  }

  togglePower(): void {
    void this.press(this.power.on ? 'off' : this.tuner.band);
  }

  private async ensureReceiver(): Promise<Receiver> {
    if (!this.receiver) {
      this.receiver = new Receiver({
        dead: (uuid) => this.tuner.dead.add(uuid),
        playing: () => {},
        linkFailed: () => this.controls.status('VHF could not start in this browser.'),
      });
    }
    await this.receiver.start();
    return this.receiver;
  }

  setVolume(v: number): void {
    const next = Math.min(1, Math.max(0, v));
    this.volumeMoved += Math.abs(next - this.volume);
    this.volume = next;
  }

  /** Turns the tuning knob; stops at the ends of the cord. */
  turn(turns: number): void {
    const before = this.tuner.knob;
    this.tuner.turn(turns);
    if (before !== this.tuner.knob && (this.tuner.knob === 0 || this.tuner.knob === 1))
      this.receiver?.sfx('knob-stop');
  }

  private resize(): void {
    const ratio = Math.min(devicePixelRatio, innerWidth * devicePixelRatio > 2600 ? 1.5 : 2);
    this.world?.resize(innerWidth, innerHeight, ratio);
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    if (this.hidden) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.step(dt);
    if (this.photo) this.photo.frame();
    else this.world?.render(dt);
  };

  /** One frame of the set: mechanics, reception, sound, picture, captions. */
  step(dt: number): void {
    this.tuner.update(dt);
    this.power.update(dt);
    const seconds = performance.now() / 1000;
    this.tuned = this.tuner.tuned(seconds);
    const band = BANDS[this.tuner.band];
    const r = this.tuned.reception;
    const cc = this.tuner.home?.countrycode ?? this.country;
    this.receiver?.update(
      {
        power: this.power,
        volume: this.volume,
        speech: this.speech,
        digital: this.digital,
        band,
        tuned: this.tuned,
        potMotion: this.volumeMoved,
        deemphasisUs: US_DEEMPHASIS.has(cc) ? 75 : 50,
        mainsHz: SIXTY_HZ.has(cc) ? 60 : 50,
      },
      dt,
    );
    this.volumeMoved = 0;
    this.world?.radio.update(
      {
        pointer: this.tuner.pointer,
        tuningAngle: this.tuner.knob * TURNS * 2 * Math.PI,
        volumeAngle: this.volume * VOLUME_SWEEP,
        band: this.tuner.band,
        power: this.power,
        speech: this.speech,
        digital: this.digital,
        signal: r.rf,
        pressed: this.pressed,
      },
      dt,
    );
    this.track(dt, r.audio);
    this.controls.update();
  }

  /** Counts a listen after five seconds on a station, and announces stations as they come in. */
  private track(dt: number, audio: number): void {
    const station = audio > 0.5 && this.power.audio > 0.5 ? this.tuned.station : null;
    if (station?.uuid !== this.listenedTo) {
      this.listenedTo = station?.uuid ?? null;
      this.listened = 0;
      this.stationSince = performance.now();
    }
    if (!station) return;
    this.listened += dt;
    if (
      this.listened > 5 &&
      this.receiver?.isPlaying(station.uuid) &&
      !this.clicked.has(station.uuid)
    ) {
      this.clicked.add(station.uuid);
      this.api.click(station.uuid);
    }
    if (performance.now() - this.stationSince > 700 && this.lastAnnounced !== station.uuid) {
      this.lastAnnounced = station.uuid;
      this.controls.announce(`${station.name}, ${station.country}`);
      this.controls.media(station);
      this.save();
    }
  }

  /** The frequency under the pointer, as the scale reads it. */
  get readout(): string {
    const k = this.tuned.khz;
    return k === null ? 'between bands' : formatKhz(BANDS[this.tuner.band], k);
  }

  /** Moves the pointer onto a station (debug and checks). */
  tuneTo(khz: number, detune = 0): void {
    const band = BANDS[this.tuner.band];
    this.tuner.set(posOf(band, khz + detune));
  }

  /** Pointer position for a point on the glass (metres from its middle). */
  posFromGlass(x: number): number {
    return 0.5 + x / TRAVEL;
  }

  save(): void {
    const saved: Saved = {
      pos: this.tuner.pointer,
      band: this.tuner.band,
      volume: this.volume,
      speech: this.speech,
      digital: this.digital,
      country: this.country,
    };
    try {
      localStorage.setItem(STORE, JSON.stringify(saved));
    } catch {
      // Private windows may refuse storage; the set still works, it just forgets.
    }
  }

  ndc(clientX: number, clientY: number): Vector2 {
    return new Vector2((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  }
}

function load(): Partial<Saved> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Saved>;
    if (saved.band && !BANDS[saved.band]) delete saved.band;
    return saved;
  } catch {
    return {};
  }
}
