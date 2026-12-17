import { FlitsData, Flitser } from '../types';

const PAGE_URL = 'https://www.anwb.nl/verkeer/flitsers';

const APELDOORN_LAT = 52.22;
const APELDOORN_LON = 5.97;

// Rijkswaterstaat Nationaal Wegen Bestand — used to resolve a hectometerpaal
// (road + hm marker) to a lat/lon point along the road's geometry.
const NWB_WFS_URL = 'https://geo.rijkswaterstaat.nl/services/ogc/gdr/nwb_wegen/wfs';

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Resolve a hectometerpaal (e.g. road "A1", hm 23.4) to a lat/lon by fetching
// the NWB road segment that spans that hm marker and interpolating along its
// geometry between beginkm/eindkm.
async function hmpToLatLon(road: string, hm: number, attempt = 1): Promise<{ lat: number; lon: number } | undefined> {
  try {
    const cql = `wegnr_hmp='${road}' AND ((beginkm<=${hm} AND eindkm>=${hm}) OR (beginkm>=${hm} AND eindkm<=${hm}))`;
    const url = `${NWB_WFS_URL}?service=WFS&version=2.0.0&request=GetFeature&typeName=nwb_wegen:wegvakken` +
      `&outputFormat=application/json&srsName=EPSG:4326&count=1&CQL_FILTER=${encodeURIComponent(cql)}`;

    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return undefined;

    const data = await res.json() as any;
    const feature = data?.features?.[0];
    const coords: [number, number][] | undefined = feature?.geometry?.coordinates;
    if (!coords?.length) return undefined;

    const { beginkm, eindkm } = feature.properties ?? {};
    const fraction = beginkm === eindkm ? 0 : (hm - beginkm) / (eindkm - beginkm);
    const target = Math.min(1, Math.max(0, fraction));

    return pointAlongLine(coords, target);
  } catch (e) {
    if (attempt < 3) return hmpToLatLon(road, hm, attempt + 1);
    console.warn(`[flitsers] Could not resolve hmp for ${road} hm ${hm}:`, e);
    return undefined;
  }
}

// Run async tasks with limited concurrency — the NWB WFS service starts
// timing out requests when too many land at once.
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Walk a lon/lat polyline by cumulative length and return the point at the
// given fraction (0..1) of its total length.
function pointAlongLine(coords: [number, number][], fraction: number): { lat: number; lon: number } {
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    segLengths.push(d);
    total += d;
  }

  let remaining = fraction * total;
  for (let i = 0; i < segLengths.length; i++) {
    if (remaining <= segLengths[i] || i === segLengths.length - 1) {
      const t = segLengths[i] === 0 ? 0 : remaining / segLengths[i];
      const [lon1, lat1] = coords[i];
      const [lon2, lat2] = coords[i + 1];
      return { lat: lat1 + (lat2 - lat1) * t, lon: lon1 + (lon2 - lon1) * t };
    }
    remaining -= segLengths[i];
  }

  const [lon, lat] = coords[coords.length - 1];
  return { lat, lon };
}

async function getBuildId(): Promise<string> {
  const res = await fetch(PAGE_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`[flitsers] ANWB fetch error ${res.status} for ${PAGE_URL}`);
  const html = await res.text();
  const match = html.match(/"buildId":"([^"]+)"/);
  if (!match) throw new Error(`[flitsers] Could not find ANWB buildId in ${PAGE_URL}`);
  return match[1];
}

export async function fetchFlitsers(): Promise<FlitsData> {
  const buildId = await getBuildId();
  const url = `https://www.anwb.nl/_next/data/${buildId}/verkeer/flitsers.json`;

  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`[flitsers] ANWB fetch error ${res.status} for ${url}`);

  const data = await res.json() as any;
  const loaderData = data?.pageProps?.loaderData ?? {};

  // Robustly find the component with roads data
  let roads: any[] = [];
  for (const componentId of Object.keys(loaderData)) {
    const queries = loaderData[componentId]?.dehydratedState?.queries ?? [];
    for (const q of queries) {
      if (Array.isArray(q?.state?.data?.roads)) {
        roads = q.state.data.roads;
        break;
      }
    }
    if (roads.length) break;
  }

  type RawFlitser = Pick<Flitser, 'id' | 'road' | 'from' | 'to' | 'hm' | 'direction'>;
  const raw: RawFlitser[] = [];
  for (const road of roads) {
    for (const segs of road.segments ?? []) {
      for (const seg of segs) {
        if (seg.category === 'radars' || seg.incidentType === 'radar') {
          const directionCity = seg.codeDirection === 1
            ? (seg.segment?.end || seg.to)
            : (seg.segment?.start || seg.from);
          raw.push({
            id: seg.id,
            road: seg.road,
            from: seg.from || '',
            to: seg.to || '',
            hm: seg.HM,
            direction: directionCity ? `richting ${directionCity}` : '',
          });
        }
      }
    }
  }

  // Resolve each flitser's hectometerpaal to a lat/lon, caching per road+hm
  // pair since the same marker can appear more than once (e.g. both lanes).
  const hmpCache = new Map<string, Promise<{ lat: number; lon: number } | undefined>>();
  const flitsers: Flitser[] = await mapWithConcurrency(raw, 4, async (f) => {
    let point: { lat: number; lon: number } | undefined;
    if (f.road && f.hm != null) {
      const key = `${f.road}|${f.hm}`;
      let promise = hmpCache.get(key);
      if (!promise) {
        promise = hmpToLatLon(f.road, f.hm);
        hmpCache.set(key, promise);
      }
      point = await promise;
    }
    const dist = point
      ? parseFloat(haversineKm(APELDOORN_LAT, APELDOORN_LON, point.lat, point.lon).toFixed(1))
      : undefined;
    return { ...f, lat: point?.lat, lon: point?.lon, distanceFromApeldoorn: dist };
  });

  flitsers.sort((a, b) => (a.distanceFromApeldoorn ?? 999) - (b.distanceFromApeldoorn ?? 999));
  console.log(`[flitsers] ${flitsers.length} speed cameras fetched`);
  return { flitsers, fetchedAt: new Date().toISOString() };
}
