import { BANDS, place, type BandId } from './bands';
import { distanceKm } from './signal';
import { hash } from '../core/random';

/**
 * The Radio Browser API (https://api.radio-browser.info): a public, community-kept directory of
 * internet radio streams. Every request goes to one of its mirrors, picked at random as the API
 * asks, and on to the next if that one fails.
 */

export interface Station {
  uuid: string;
  name: string;
  url: string;
  homepage: string;
  favicon: string;
  country: string;
  countrycode: string;
  state: string;
  codec: string;
  bitrate: number;
  tags: string;
  lat: number | null;
  lon: number | null;
  clicks: number;
}

export interface DialStation extends Station {
  khz: number;
  /** Kilometres from home, when the station has a position. */
  km: number | null;
  /** 0–1, fixed per station: stands in for transmitter power. */
  jitter: number;
  /** What the glass says. */
  label: string;
}

export interface Home {
  countrycode: string;
  lat: number;
  lon: number;
}

const FALLBACK_SERVERS = [
  'https://de1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
];
const PLAYABLE = new Set(['MP3', 'AAC', 'AAC+', 'OGG']);
const CACHE_HOURS = 24;

type Fetch = typeof fetch;

export class RadioBrowser {
  private servers: string[] | null = null;

  constructor(
    private readonly fetcher: Fetch = (...args) => fetch(...args),
    private readonly storage: Pick<
      Storage,
      'getItem' | 'setItem'
    > | null = globalThis.localStorage ?? null,
  ) {}

  /** The mirrors, shuffled. The list itself comes from any mirror that answers. */
  private async mirrors(): Promise<string[]> {
    if (this.servers) return this.servers;
    let list = FALLBACK_SERVERS;
    try {
      const response = await this.fetcher('https://all.api.radio-browser.info/json/servers');
      const found = ((await response.json()) as { name: string }[]).map((s) => `https://${s.name}`);
      if (found.length) list = [...new Set(found)];
    } catch {
      // The fixed list still works; the API's DNS round robin is only a convenience.
    }
    this.servers = [...list].sort(() => Math.random() - 0.5);
    return this.servers;
  }

  /** GET a JSON path from the first mirror that answers with 200. */
  async get<T>(path: string): Promise<T> {
    let last: unknown = null;
    for (const server of await this.mirrors()) {
      try {
        const response = await this.fetcher(`${server}/json/${path}`);
        if (response.ok) return (await response.json()) as T;
        last = new Error(`${server} answered ${response.status}`);
      } catch (error) {
        last = error;
      }
    }
    throw last ?? new Error('no Radio Browser mirror answered');
  }

  async search(params: Record<string, string | number | boolean>): Promise<Station[]> {
    const query = new URLSearchParams({
      hidebroken: 'true',
      is_https: 'true',
      order: 'clickcount',
      reverse: 'true',
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    });
    return toStations(await this.get<RawStation[]>(`stations/search?${query}`));
  }

  async countries(): Promise<{ code: string; name: string; stations: number }[]> {
    const raw =
      await this.get<{ name: string; iso_3166_1: string; stationcount: number }[]>('countries');
    return raw
      .filter((c) => /^[A-Z]{2}$/.test(c.iso_3166_1) && c.stationcount >= 10)
      .map((c) => ({ code: c.iso_3166_1, name: c.name, stations: c.stationcount }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Where "home" is: the median position of the country's stations that have one. */
  async home(countrycode: string): Promise<Home> {
    const stations = await this.search({ countrycode, has_geo_info: true, limit: 300 });
    const lats = stations.map((s) => s.lat!).sort((a, b) => a - b);
    const lons = stations.map((s) => s.lon!).sort((a, b) => a - b);
    if (!lats.length) return { countrycode, lat: 50, lon: 10 };
    const mid = Math.floor(lats.length / 2);
    return { countrycode, lat: lats[mid]!, lon: lons[mid]! };
  }

  /** The stations a band holds for this home, placed on the dial. Cached for a day. */
  async band(id: BandId, home: Home): Promise<DialStation[]> {
    const key = `fm-dial.band.${id}.${home.countrycode}`;
    const cached = this.storage?.getItem(key);
    if (cached) {
      const { t, stations } = JSON.parse(cached) as { t: number; stations: DialStation[] };
      if (Date.now() - t < CACHE_HOURS * 3600_000 && stations.length) return stations;
    }
    const band = BANDS[id];
    let pool: Station[];
    if (id === 'fm') {
      pool = await this.search({ countrycode: home.countrycode, limit: 250 });
    } else if (id === 'mw') {
      const near = await this.search({
        geo_lat: home.lat,
        geo_long: home.lon,
        geo_distance: 2_000_000,
        limit: 600,
      });
      pool = perCountry(
        near.filter((s) => s.countrycode !== home.countrycode),
        4,
      );
    } else if (id === 'vhf') {
      const [news, talk, near] = await Promise.all([
        this.search({ countrycode: home.countrycode, tag: 'news', limit: 250 }),
        this.search({ countrycode: home.countrycode, tag: 'talk', limit: 250 }),
        this.search({
          tag: 'news',
          geo_lat: home.lat,
          geo_long: home.lon,
          geo_distance: 2_000_000,
          limit: 250,
        }),
      ]);
      // Escher only does speech. One entry per name: big stations list every bitrate.
      const names = new Set<string>();
      pool = [
        ...news,
        ...talk,
        ...perCountry(
          near.filter((s) => s.countrycode !== home.countrycode && isSpeech(s.tags)),
          4,
        ),
      ].filter((s) => {
        const name = shortName(s.name);
        return isSpeech(s.tags) && !names.has(name) && names.add(name);
      });
    } else {
      pool = perCountry(await this.search({ limit: 1500 }), 1);
    }
    const stations = place(band, pool).map((s): DialStation => {
      const km =
        s.lat !== null && s.lon !== null ? distanceKm(home.lat, home.lon, s.lat, s.lon) : null;
      return {
        ...s,
        km,
        jitter: (hash(s.uuid) % 1000) / 1000,
        label: id === 'sw' ? s.country : shortName(s.name),
      };
    });
    this.storage?.setItem(key, JSON.stringify({ t: Date.now(), stations }));
    return stations;
  }

  /** Counts a listen, as the API asks of every client that plays a station. */
  click(uuid: string): void {
    this.get(`url/${encodeURIComponent(uuid)}`).catch(() => {});
  }
}

interface RawStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  homepage: string;
  favicon: string;
  country: string;
  countrycode: string;
  state: string;
  codec: string;
  bitrate: number;
  tags?: string;
  hls: number;
  geo_lat: number | null;
  geo_long: number | null;
  clickcount: number;
}

/** Keeps what an https page can play straight from an <audio> element, once per stream. */
export function toStations(raw: readonly RawStation[]): Station[] {
  const seen = new Set<string>();
  const out: Station[] = [];
  for (const r of raw) {
    const url = r.url_resolved?.trim();
    if (!url?.startsWith('https://') || r.hls || !PLAYABLE.has(r.codec?.toUpperCase())) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      uuid: r.stationuuid,
      name: r.name.trim().replace(/\s+/g, ' '),
      url,
      homepage: /^https?:\/\//.test(r.homepage ?? '') ? r.homepage : '',
      favicon: r.favicon?.startsWith('https://') ? r.favicon : '',
      country: r.country,
      countrycode: r.countrycode,
      state: r.state ?? '',
      codec: r.codec,
      bitrate: r.bitrate,
      tags: r.tags ?? '',
      lat: Number.isFinite(r.geo_lat) && r.geo_lat !== null ? r.geo_lat : null,
      lon: Number.isFinite(r.geo_long) && r.geo_long !== null ? r.geo_long : null,
      clicks: r.clickcount,
    });
  }
  return out;
}

const SPEECH = /\b(talk|speech|spoken|nieuws|nachrichten|noticias|information|politics)\b/;
const MUSIC =
  /\b(\w*music\w*|muziek|musik|musique|m[uú]sica|pop|rock|hits?|dance|top ?\d+|jazz|oldies|\d0'?s|classic\w*|schlager|funk|soul|house|techno|folk|smooth)\b/;

/** Mostly talking, going by its tags? "Local news" alone says little: most of those play music. */
export function isSpeech(tags: string): boolean {
  const list = tags
    .toLowerCase()
    .split(',')
    .map((t) => t.trim());
  if (list.some((t) => MUSIC.test(t))) return false;
  return list.some((t) => SPEECH.test(t) || (/\bnews\b/.test(t) && !/local|regional/.test(t)));
}

/** At most `n` stations per country, keeping the order (most listened first). */
export function perCountry<T extends { countrycode: string }>(
  stations: readonly T[],
  n: number,
): T[] {
  const count = new Map<string, number>();
  return stations.filter((s) => {
    const c = count.get(s.countrycode) ?? 0;
    count.set(s.countrycode, c + 1);
    return c < n;
  });
}

/** A name short enough for the glass: no slogans, no bitrates, at most 16 letters. */
export function shortName(name: string): string {
  let s = name
    .split(/\s+[-|–—:•]\s+|\s*\|\s*|\s*\(/)[0]!
    .replace(/\b\d{2,3}\s*k(bps|b)?\b/gi, '')
    .replace(/\b(mp3|aac\+?|ogg|hq|hd|live|stream|webradio|online)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) s = name.trim();
  return s.length > 16 ? `${s.slice(0, 15).trimEnd()}…` : s;
}

/** The country to start in: the region of the browser's language, else the Netherlands. */
export function guessCountry(
  languages: readonly string[] = globalThis.navigator?.languages ?? [],
): string {
  for (const tag of languages) {
    const region = tag.split('-')[1];
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
  }
  const byLanguage: Record<string, string> = {
    nl: 'NL',
    de: 'DE',
    fr: 'FR',
    es: 'ES',
    it: 'IT',
    pt: 'PT',
    pl: 'PL',
    sv: 'SE',
    da: 'DK',
    nb: 'NO',
    fi: 'FI',
    ja: 'JP',
    ko: 'KR',
    zh: 'CN',
    ru: 'RU',
    tr: 'TR',
    cs: 'CZ',
    el: 'GR',
    en: 'GB',
  };
  for (const tag of languages) {
    const c = byLanguage[tag.split('-')[0]!.toLowerCase()];
    if (c) return c;
  }
  return 'NL';
}
