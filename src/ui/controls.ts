import { BANDS, type BandId } from '../radio/bands';
import { cn0 } from '../radio/signal';
import type { DialStation } from '../radio/stations';
import { GLASS, TRAVEL } from '../scene/dial';
import { photoSupported } from '../scene/photo';
import type { KeyName } from '../scene/radio';
import type { App } from '../app';

/**
 * The hands on the set. On the 3D radio: drag a knob round (the tuning knob runs on when flicked),
 * press a key, drag the pointer along the glass, drag anywhere else to look around. Off it: the
 * strip at the bottom does the same with ordinary buttons and sliders, for keyboards, screen
 * readers and machines without WebGL.
 */

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const STOP_ORDER = ['hero', 'dial', 'front', 'back'] as const;

interface Drag {
  kind: 'tuning' | 'volume' | 'glass' | 'orbit';
  x: number;
  y: number;
  /** Knob centre on screen, for angle tracking. */
  cx: number;
  cy: number;
  angle: number;
  /** Recent angular speed, turns per second, for the flywheel on release. */
  speed: number;
  t: number;
  moved: boolean;
}

export class Controls {
  private readonly caption = $('#caption');
  private readonly name = $('#station-name');
  private readonly details = $('#station-details');
  private readonly home = $<HTMLAnchorElement>('#station-home');
  private readonly live = $('#live');
  private readonly tuning = $<HTMLInputElement>('#tuning');
  private readonly volume = $<HTMLInputElement>('#volume');
  private readonly statusLine = $('#status');
  private readonly countryButton = $<HTMLButtonElement>('#country');
  private readonly flatPointer = $('#flat-pointer');
  private drag: Drag | null = null;
  private stop = 0;
  private shown = '';

  constructor(private readonly app: App) {
    const canvas = app.canvas;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('dblclick', () => app.world?.rig.goTo(app.world.rig.home));
    addEventListener('keydown', (e) => this.key(e));

    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-key]'))
      button.addEventListener('click', () => void app.press(button.dataset.key as KeyName));
    this.tuning.addEventListener('input', () => app.tuner.set(Number(this.tuning.value) / 1000));
    this.volume.addEventListener('input', () => app.setVolume(Number(this.volume.value) / 100));
    $('#view').addEventListener('click', () => this.nextStop());
    $('#light').addEventListener('click', () => this.toggleLight());
    this.countryButton.addEventListener('click', () => void this.pickCountry());
    $('#about').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());
    const photo = $<HTMLButtonElement>('#photo');
    photo.hidden = !photoSupported();
    photo.addEventListener('click', () => void this.photo());
  }

  private down(e: PointerEvent): void {
    const app = this.app;
    const world = app.world;
    if (!world) return;
    app.stopPhoto();
    const hit = world.pick(app.ndc(e.clientX, e.clientY), world.radio.handles);
    const name = hit?.object.name ?? '';
    app.canvas.setPointerCapture(e.pointerId);
    let kind: Drag['kind'] = 'orbit';
    if (name.startsWith('key_')) {
      const key = name.slice(4) as KeyName;
      app.pressed.add(key);
      void app.press(key);
      this.drag = null;
      return;
    }
    if (name === 'knob_tuning') kind = 'tuning';
    else if (name === 'knob_volume') kind = 'volume';
    else if (name === 'dial_glass') kind = 'glass';
    const knob = kind === 'tuning' || kind === 'volume' ? world.radio.part(`knob_${kind}`) : null;
    const [cx, cy] = knob ? world.project(knob, innerWidth, innerHeight) : [0, 0];
    this.drag = {
      kind,
      x: e.clientX,
      y: e.clientY,
      cx,
      cy,
      angle: Math.atan2(e.clientY - cy, e.clientX - cx),
      speed: 0,
      t: performance.now(),
      moved: false,
    };
    if (kind === 'tuning') app.tuner.grab();
    if (kind === 'glass' && hit) this.glassTo(hit.point.x);
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    const app = this.app;
    const world = app.world;
    if (!d || !world) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved ||= Math.abs(dx) + Math.abs(dy) > 2;
    if (d.kind === 'orbit') {
      world.rig.orbit(dx, dy);
      return;
    }
    if (d.kind === 'glass') {
      const hit = world.pick(app.ndc(e.clientX, e.clientY), [world.radio.part('dial_glass')]);
      if (hit) this.glassTo(hit.point.x);
      return;
    }
    // A knob: follow the hand round its centre; close to the centre, plain drags work too.
    const angle = Math.atan2(e.clientY - d.cy, e.clientX - d.cx);
    const far = Math.hypot(e.clientX - d.cx, e.clientY - d.cy) > 18;
    let delta = far ? angle - d.angle : (dx - dy) * 0.02;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    d.angle = angle;
    const turns = delta / (2 * Math.PI);
    const now = performance.now();
    const dt = Math.max(1, now - d.t) / 1000;
    d.speed = d.speed * 0.6 + (turns / dt) * 0.4;
    d.t = now;
    if (d.kind === 'tuning') app.turn(turns);
    else app.setVolume(app.volume + turns / (300 / 360));
  }

  private up(e: PointerEvent): void {
    const app = this.app;
    app.pressed.clear();
    const d = this.drag;
    this.drag = null;
    if (app.canvas.hasPointerCapture(e.pointerId)) app.canvas.releasePointerCapture(e.pointerId);
    if (d?.kind === 'tuning') {
      // A flick spins the flywheel on; a hand that stopped before letting go does not.
      const fresh = performance.now() - d.t < 80;
      app.tuner.release(fresh ? d.speed : 0);
    }
    if (d && d.kind !== 'orbit') app.save();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const app = this.app;
    const world = app.world;
    if (!world) return;
    const hit = world.pick(app.ndc(e.clientX, e.clientY), world.radio.handles);
    const name = hit?.object.name ?? '';
    const steps = Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100);
    if (name === 'knob_volume') app.setVolume(app.volume - steps * 0.03);
    else if (name === 'knob_tuning' || name === 'dial_glass') app.turn(-steps * 0.05);
    else world.rig.dolly(1 + steps * 0.08);
  }

  private glassTo(worldX: number): void {
    const local = worldX - (this.app.world?.radio.root.position.x ?? 0);
    this.app.tuner.set(this.app.posFromGlass(local));
  }

  private key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest('input[type=text], input[type=search], dialog')) return;
    const app = this.app;
    const fine = e.shiftKey ? 0.25 : 1;
    const bands: Record<string, BandId> = { '1': 'fm', '2': 'mw', '3': 'sw', '4': 'vhf' };
    if (e.key === 'p' || e.key === 'P') {
      void this.photo();
      return;
    }
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) app.stopPhoto();
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      if (target === this.volume) return;
      e.preventDefault();
      app.turn((e.key === 'ArrowRight' ? 1 : -1) * 0.04 * fine);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && target !== this.tuning) {
      if (target === this.volume) return;
      e.preventDefault();
      app.setVolume(app.volume + (e.key === 'ArrowUp' ? 0.04 : -0.04));
    } else if (bands[e.key]) void app.press(bands[e.key]!);
    else if (e.key === ' ' && target.tagName !== 'BUTTON' && target.tagName !== 'INPUT') {
      e.preventDefault();
      app.togglePower();
    } else if (e.key === 't' || e.key === 'T') void app.press('tone');
    else if (e.key === 'd' || e.key === 'D') void app.press('digital');
    else if (e.key === 'c' || e.key === 'C') this.nextStop();
    else if (e.key === 'l' || e.key === 'L') this.toggleLight();
  }

  private async photo(): Promise<void> {
    const on = await this.app.togglePhoto();
    $('#photo').setAttribute('aria-pressed', String(on));
  }

  private nextStop(): void {
    this.stop = (this.stop + 1) % STOP_ORDER.length;
    this.app.world?.goTo(STOP_ORDER[this.stop]!);
  }

  private toggleLight(): void {
    const w = this.app.world;
    if (!w) return;
    w.setAmbience(w.ambience === 'evening' ? 'day' : 'evening');
    $('#light').setAttribute('aria-pressed', String(w.ambience === 'day'));
  }

  /** Once per frame: the strip and the caption follow the set. */
  update(): void {
    const app = this.app;
    if (document.activeElement !== this.tuning)
      this.tuning.value = String(Math.round(app.tuner.pointer * 1000));
    if (document.activeElement !== this.volume)
      this.volume.value = String(Math.round(app.volume * 100));
    const band = BANDS[app.tuner.band];
    const station = app.tuned.reception.audio > 0.3 ? app.tuned.station : null;
    if (!app.world)
      this.flatPointer.style.left = `${(0.5 + (app.tuner.pointer - 0.5) * (TRAVEL / GLASS.w)) * 100}%`;
    this.tuning.setAttribute(
      'aria-valuetext',
      `${band.label} ${app.readout}${station ? `, ${station.name}` : ''}`,
    );
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-key]')) {
      const k = button.dataset.key as KeyName;
      const down =
        k === 'tone'
          ? app.speech
          : k === 'digital'
            ? app.digital
            : k === 'off'
              ? !app.power.on
              : app.power.on && app.tuner.band === k;
      button.setAttribute('aria-pressed', String(down));
    }
    const shown = !app.power.on
      ? 'off'
      : app.power.audio < 0.5
        ? 'warming'
        : station
          ? station.uuid
          : 'static';
    // Static shows the moving frequency, VHF the state of its link: those two keep changing.
    if (shown === this.shown && shown !== 'static' && band.id !== 'vhf') return;
    this.shown = shown;
    this.caption.dataset.state =
      shown === 'off' || shown === 'warming' || shown === 'static' ? shown : 'station';
    if (shown === 'off') {
      this.name.textContent = 'fm-dial';
      this.details.textContent = 'Press FM, MW, SW or VHF to switch on';
      this.home.hidden = true;
    } else if (shown === 'warming') {
      this.name.textContent = 'Warming up';
      this.details.textContent = `${band.label} · ${app.readout}`;
      this.home.hidden = true;
    } else if (station) {
      this.name.textContent = station.name;
      this.details.textContent =
        band.id === 'vhf' ? this.describeLink(station) : describe(station, band.id);
      this.home.hidden = !station.homepage;
      if (station.homepage) this.home.href = station.homepage;
    } else {
      this.name.textContent = band.label;
      // Digital gives no static between stations: say so, or it looks broken.
      this.details.textContent =
        band.id === 'vhf' && app.digital ? `${app.readout} · digital, no signal` : app.readout;
      this.home.hidden = true;
    }
  }

  /** VHF: where the station is, how strong it comes in, and what the receiver makes of it. */
  private describeLink(s: DialStation): string {
    const app = this.app;
    const link = app.receiver?.link;
    const where = s.km === null ? s.country : `${s.country} · ${Math.round(s.km)} km`;
    const state = !app.digital
      ? 'FM'
      : link?.failed
        ? 'digital voice could not be loaded'
        : !link?.weights
          ? 'digital, loading'
          : link.lock
            ? 'digital, locked'
            : 'digital, searching';
    return `${where} · ${Math.round(cn0(app.tuned.strength))} dB-Hz · ${state}`;
  }

  /** Flat mode: the printed glass as a picture, with a pointer drawn over it. */
  flatGlass(glass: HTMLCanvasElement): void {
    const holder = $('#flat-dial');
    holder.hidden = false;
    holder.querySelector('canvas')?.remove();
    glass.setAttribute('aria-hidden', 'true');
    holder.prepend(glass);
  }

  announce(text: string): void {
    this.live.textContent = text;
  }

  status(text: string): void {
    this.statusLine.textContent = text;
    this.statusLine.hidden = !text;
  }

  /** The station in the system's media controls. */
  media(station: DialStation): void {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: station.name,
      artist: station.country,
      album: 'fm-dial',
      artwork: station.favicon ? [{ src: station.favicon }] : [],
    });
  }

  private async pickCountry(): Promise<void> {
    const dialog = $<HTMLDialogElement>('#countries');
    const list = $<HTMLUListElement>('#country-list');
    const filter = $<HTMLInputElement>('#country-filter');
    dialog.showModal();
    if (!list.querySelector('button')) {
      list.innerHTML = '<li class="muted">Loading…</li>';
      try {
        const countries = await this.app.api.countries();
        list.textContent = '';
        for (const c of countries) {
          const li = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = c.name;
          button.dataset.code = c.code;
          button.dataset.name = c.name.toLowerCase();
          const count = document.createElement('span');
          count.textContent = `${c.code} · ${c.stations}`;
          button.append(count);
          button.addEventListener('click', () => {
            this.app.setCountry(c.code);
            this.countryButton.textContent = c.code;
            dialog.close();
          });
          li.append(button);
          list.append(li);
        }
      } catch {
        list.innerHTML = '<li class="muted">Radio Browser cannot be reached.</li>';
      }
    }
    filter.value = '';
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
      for (const b of list.querySelectorAll<HTMLButtonElement>('button'))
        b.parentElement!.hidden =
          !!q && !b.dataset.name!.includes(q) && b.dataset.code!.toLowerCase() !== q;
    };
    filter.focus();
  }

  /** Shown country code on the picker button. */
  setCountryLabel(code: string): void {
    this.countryButton.textContent = code;
  }
}

function describe(s: DialStation, band: BandId): string {
  const where = band === 'fm' ? s.state || s.country : s.country;
  const distance =
    s.km !== null && band !== 'fm' ? ` · ${Math.round(s.km).toLocaleString()} km` : '';
  const codec = s.bitrate ? `${s.codec} ${s.bitrate} kbps` : s.codec;
  return `${where}${distance} · ${codec}`;
}
