import { describe, expect, it, vi } from 'vitest';
import { BANDS, MIN_SPACING, frequencyInName, khzAt, place, posOf } from '../src/radio/bands';
import { cn0, distanceKm, fading, passband, receive, strengthFor } from '../src/radio/signal';
import {
  RadioBrowser,
  guessCountry,
  isSpeech,
  perCountry,
  shortName,
  toStations,
} from '../src/radio/stations';
import { Power } from '../src/radio/power';
import { TURNS, Tuner } from '../src/radio/tuner';

const stations = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ uuid: `uuid-${i}`, name: `Station ${i}` }));

describe('bands', () => {
  it('maps frequency to pointer position and back on every band', () => {
    for (const band of Object.values(BANDS)) {
      for (const khz of [band.min, (band.min + band.max) / 2, band.max]) {
        const segment = band.segments?.find((s) => khz >= s.min && khz <= s.max);
        if (band.segments && !segment) continue;
        expect(khzAt(band, posOf(band, khz))).toBeCloseTo(khz, 3);
      }
    }
  });

  it('reads nothing between two short-wave segments', () => {
    const sw = BANDS.sw;
    const between = (posOf(sw, 6200) + posOf(sw, 7200)) / 2;
    expect(khzAt(sw, between)).toBeNull();
  });

  it('finds a frequency written in a station name only when it fits the band', () => {
    expect(frequencyInName(BANDS.fm, 'Radio 538 102.1')).toBe(102100);
    expect(frequencyInName(BANDS.fm, 'Hits 2.0')).toBeNull();
    expect(frequencyInName(BANDS.fm, 'Radio 10 Gold 125.5')).toBeNull();
    expect(frequencyInName(BANDS.mw, 'Radio Caroline 648 AM')).toBe(648);
    expect(frequencyInName(BANDS.mw, 'Classic 2024')).toBeNull();
  });

  it('places stations the same way every time, spaced so static sits between them', () => {
    const a = place(BANDS.fm, stations(30));
    const b = place(BANDS.fm, stations(30));
    expect(a.map((s) => s.khz)).toEqual(b.map((s) => s.khz));
    expect(a.length).toBe(30);
    const positions = a.map((s) => posOf(BANDS.fm, s.khz));
    for (let i = 1; i < positions.length; i++)
      expect(positions[i]! - positions[i - 1]!).toBeGreaterThanOrEqual(MIN_SPACING - 1e-9);
    // Between two neighbours the pointer finds no carrier at all.
    const mid = (positions[0]! + positions[1]!) / 2;
    const at = khzAt(BANDS.fm, mid)!;
    for (const s of a) expect(receive(BANDS.fm, at - s.khz, 1).rf).toBe(0);
  });

  it('keeps a station at the frequency in its name and stops at the band size', () => {
    const placed = place(BANDS.fm, [{ uuid: 'x', name: 'Sky 101.5' }, ...stations(200)]);
    expect(placed.find((s) => s.uuid === 'x')!.khz).toBe(101500);
    expect(placed.length).toBeLessThanOrEqual(BANDS.fm.size);
  });
});

describe('signal', () => {
  it('passes the carrier in the middle and loses it at the edge', () => {
    expect(passband(0)).toBe(1);
    expect(passband(1)).toBe(0);
    expect(passband(0.5)).toBeGreaterThan(passband(0.8));
  });

  it('quiets FM noise monotonically as the pointer closes on a carrier', () => {
    let lastNoise = 1;
    let lastAudio = 0;
    for (let detune = 100; detune >= 0; detune -= 5) {
      const r = receive(BANDS.fm, detune, 0.9);
      expect(r.noise).toBeLessThanOrEqual(lastNoise + 1e-12);
      expect(r.audio).toBeGreaterThanOrEqual(lastAudio - 1e-12);
      lastNoise = r.noise;
      lastAudio = r.audio;
    }
    const centre = receive(BANDS.fm, 0, 0.9);
    expect(centre.audio).toBeCloseTo(1, 2);
    expect(centre.noise).toBeLessThan(0.03);
    expect(centre.distortion).toBe(0);
  });

  it('distorts FM tuned off centre and whistles on AM half tuned', () => {
    expect(receive(BANDS.fm, 70, 1).distortion).toBeGreaterThan(0.3);
    const am = receive(BANDS.mw, 3.5, 0.8);
    expect(am.whistle).toBeGreaterThan(0);
    expect(receive(BANDS.mw, 0, 0.8).whistle).toBe(0);
  });

  it('keeps a dead carrier silent but quiet', () => {
    const r = receive(BANDS.fm, 0, 0.9, true);
    expect(r.audio).toBe(0);
    expect(r.noise).toBeLessThan(0.1);
  });

  it('weakens with distance and lifts medium wave after dark', () => {
    expect(strengthFor(BANDS.fm, 20, 0.5, false)).toBeGreaterThan(
      strengthFor(BANDS.fm, 500, 0.5, false),
    );
    expect(strengthFor(BANDS.mw, 1500, 0.5, true)).toBeGreaterThan(
      strengthFor(BANDS.mw, 1500, 0.5, false),
    );
  });

  it('puts near VHF stations within reach of FM and far ones within reach of Escher only', () => {
    expect(cn0(strengthFor(BANDS.vhf, 10, 0.5, false))).toBeGreaterThan(55);
    for (const jitter of [0, 0.5, 1]) {
      const far = cn0(strengthFor(BANDS.vhf, 400, jitter, false));
      expect(far).toBeGreaterThan(33);
      expect(far).toBeLessThan(46);
    }
    expect(receive(BANDS.vhf, 0, 0.3).audio).toBe(1);
    expect(receive(BANDS.vhf, 9, 0.3).rf).toBe(0);
  });

  it('fades short wave within its bounds', () => {
    for (let t = 0; t < 300; t += 0.7) {
      const f = fading(t, 0.37);
      expect(f).toBeGreaterThanOrEqual(0.15);
      expect(f).toBeLessThanOrEqual(1);
    }
  });

  it('measures great-circle distance', () => {
    // Amsterdam to Paris is about 430 km.
    expect(distanceKm(52.37, 4.9, 48.86, 2.35)).toBeCloseTo(430, -1);
  });
});

describe('stations', () => {
  const raw = (over: Record<string, unknown>) => ({
    stationuuid: 'u',
    name: ' A  Station ',
    url_resolved: 'https://a.example/stream',
    homepage: 'https://a.example',
    favicon: '',
    country: 'The Netherlands',
    countrycode: 'NL',
    state: '',
    codec: 'MP3',
    bitrate: 128,
    hls: 0,
    geo_lat: null,
    geo_long: null,
    clickcount: 5,
    ...over,
  });

  it('keeps only https, non-HLS, playable streams, once each', () => {
    const out = toStations([
      raw({}),
      raw({ stationuuid: 'dup' }),
      raw({ url_resolved: 'http://b.example/stream' }),
      raw({ url_resolved: 'https://c.example/live.m3u8', hls: 1 }),
      raw({ url_resolved: 'https://d.example/s', codec: 'WMA' }),
    ]);
    expect(out.map((s) => s.uuid)).toEqual(['u']);
    expect(out[0]!.name).toBe('A Station');
  });

  it('falls back to the next mirror when one fails', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/json/servers'))
        return Response.json([{ name: 'bad.example' }, { name: 'good.example' }]);
      if (url.startsWith('https://bad.example')) throw new TypeError('network');
      return Response.json([raw({})]);
    });
    const api = new RadioBrowser(fetcher as unknown as typeof fetch, null);
    const found = await api.search({ countrycode: 'NL' });
    expect(found).toHaveLength(1);
    expect(calls.some((c) => c.startsWith('https://good.example/json/stations/search'))).toBe(true);
    expect(calls.find((c) => c.includes('stations/search'))).toContain('is_https=true');
  });

  it('caps stations per country and shortens names for the glass', () => {
    const list = [{ countrycode: 'DE' }, { countrycode: 'DE' }, { countrycode: 'BE' }];
    expect(perCountry(list, 1)).toHaveLength(2);
    expect(shortName('Radio Veronica - Hits from the 80s | 128k')).toBe('Radio Veronica');
    expect(shortName('A very long station name indeed').length).toBeLessThanOrEqual(16);
  });

  it('tells speech from music by the tags', () => {
    expect(isSpeech('business,news,talk')).toBe(true);
    expect(isSpeech('talk & speech')).toBe(true);
    expect(isSpeech('culture,information,news,public service')).toBe(true);
    expect(isSpeech('news,pop,rock')).toBe(false);
    expect(isSpeech("local news,80's")).toBe(false);
    expect(isSpeech('community radio,local news')).toBe(false);
    expect(isSpeech('')).toBe(false);
  });

  it('puts each speech station on VHF once, home country first', async () => {
    const at = (id: string, name: string, cc: string, tags: string) =>
      raw({
        stationuuid: id,
        name,
        countrycode: cc,
        tags,
        url_resolved: `https://${id}.example/s`,
        geo_lat: 52,
        geo_long: 5,
      });
    const bnr = at('bnr', 'BNR Nieuwsradio', 'NL', 'news,talk');
    const fetcher = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/json/servers')) return Response.json([{ name: 'a.example' }]);
      if (url.includes('geo_lat'))
        return Response.json([
          bnr,
          at('dlf', 'Deutschlandfunk | MP3', 'DE', 'news'),
          at('dlf2', 'Deutschlandfunk | AAC', 'DE', 'news'),
          at('swr', 'SWR3', 'DE', 'news,pop'),
        ]);
      return Response.json([bnr]);
    };
    const api = new RadioBrowser(fetcher as unknown as typeof fetch, null);
    const band = await api.band('vhf', { countrycode: 'NL', lat: 52, lon: 5 });
    expect(band.map((s) => s.uuid).sort()).toEqual(['bnr', 'dlf']);
  });

  it('guesses the home country from the browser languages', () => {
    expect(guessCountry(['nl-NL', 'en'])).toBe('NL');
    expect(guessCountry(['de'])).toBe('DE');
    expect(guessCountry([])).toBe('NL');
  });
});

describe('tuner', () => {
  it('lets the pointer lag the knob by the cord play when the direction reverses', () => {
    const t = new Tuner();
    t.set(0.5);
    t.turn(0.5);
    t.update(0.016);
    const forward = t.pointer;
    t.turn(-0.01);
    t.update(0.016);
    expect(t.pointer).toBe(forward);
    t.turn(-0.2);
    t.update(0.016);
    expect(t.pointer).toBeLessThan(forward);
  });

  it('spins on after a flick and comes to rest', () => {
    const t = new Tuner();
    t.set(0.2);
    t.grab();
    t.release(4);
    for (let i = 0; i < 300; i++) t.update(1 / 60);
    expect(t.velocity).toBe(0);
    expect(t.knob).toBeGreaterThan(0.2 + 1 / TURNS);
  });

  it('receives the station under the pointer and starts the one approaching', () => {
    const t = new Tuner();
    const [station] = place(BANDS.fm, [{ uuid: 's', name: 'Test 99.0' }]).map((s) => ({
      ...s,
      url: '',
      homepage: '',
      favicon: '',
      country: '',
      countrycode: 'NL',
      state: '',
      codec: 'MP3',
      bitrate: 128,
      tags: '',
      lat: null,
      lon: null,
      clicks: 0,
      km: 10,
      jitter: 0.5,
      label: 'Test',
    }));
    t.stations.fm = [station!];
    t.set(posOf(BANDS.fm, 99000));
    const on = t.tuned(0);
    expect(on.station?.uuid).toBe('s');
    expect(on.reception.audio).toBeGreaterThan(0.95);
    t.set(posOf(BANDS.fm, 99000) + 0.01);
    const near = t.tuned(0);
    expect(near.reception.rf).toBe(0);
    expect(near.approaching?.uuid).toBe('s');
  });
});

describe('power', () => {
  const after = (p: Power, seconds: number): Power => {
    for (let t = 0; t < seconds; t += 0.02) p.update(0.02);
    return p;
  };

  it('lights the lamps at once but passes sound only once the tubes are hot', () => {
    const p = new Power();
    p.on = true;
    after(p, 0.5);
    expect(p.lamp).toBeGreaterThan(0.9);
    expect(p.audio).toBe(0);
    after(p, 2.5);
    expect(p.audio).toBeLessThan(0.3);
    after(p, 9);
    expect(p.audio).toBeGreaterThan(0.97);
  });

  it('goes quiet within seconds of switching off while the heaters still glow', () => {
    const p = after(Object.assign(new Power(), { on: true }), 20);
    p.on = false;
    after(p, 2);
    expect(p.audio).toBeLessThan(0.05);
    expect(p.heater).toBeGreaterThan(0.6);
  });
});
