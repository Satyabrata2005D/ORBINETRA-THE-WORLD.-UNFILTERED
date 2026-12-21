import { env } from '../config/env.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';

export const COUNTRY_PRIMARY_AIRPORT = {
  IN: { iata: 'DEL', label: 'Indira Gandhi International (Delhi)' },
  US: { iata: 'JFK', label: 'John F. Kennedy International (New York)' },
  GB: { iata: 'LHR', label: 'London Heathrow (London)' },
  DE: { iata: 'FRA', label: 'Frankfurt Airport (Frankfurt)' },
  FR: { iata: 'CDG', label: 'Charles de Gaulle (Paris)' },
  JP: { iata: 'HND', label: 'Tokyo Haneda (Tokyo)' },
  AE: { iata: 'DXB', label: 'Dubai International (Dubai)' },
  SG: { iata: 'SIN', label: 'Singapore Changi (Singapore)' },
  AU: { iata: 'SYD', label: 'Sydney Kingsford Smith (Sydney)' },
  CA: { iata: 'YYZ', label: 'Toronto Pearson (Toronto)' },
  BR: { iata: 'GRU', label: 'São Paulo–Guarulhos' },
  ZA: { iata: 'JNB', label: 'O. R. Tambo (Johannesburg)' },
  KR: { iata: 'ICN', label: 'Incheon International (Seoul)' },
  CN: { iata: 'PEK', label: 'Beijing Capital (Beijing)' },
  QA: { iata: 'DOH', label: 'Hamad International (Doha)' },
  IT: { iata: 'FCO', label: 'Leonardo da Vinci–Fiumicino (Rome)' },
  ES: { iata: 'MAD', label: 'Madrid–Barajas (Madrid)' }
};

export const aviationstackProviderMeta = {
  providerId: 'apilayer_aviationstack',
  name: 'APILayer Aviationstack',
  kind: 'telemetry_api',
  docsUrl: 'https://apilayer.com/marketplace/aviationstack-api',
  dailyLimit: 0,
  supportsHistorical: false,
  archiveStartDate: null,
  supportsEventSearch: false,
  notes: 'Free plan: 100 req/month via api.apilayer.net/aviationstack/v1/flights (on-demand live airport & flight telemetry cached 6h; not a news articles API).'
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_FLIGHT_CACHE_ENTRIES = 50;
const flightCache = new Map();

export function clearAviationCache() {
  flightCache.clear();
}

export async function fetchCountryFlights({ countryCode = 'ALL', limit = 6, forceRefresh = false } = {}) {
  if (!env.apiLayerKey) {
    throw new ProviderError({
      state: RESPONSE_STATES.AUTHENTICATION_ERROR,
      statusCode: 401,
      providerId: aviationstackProviderMeta.providerId,
      providerName: aviationstackProviderMeta.name,
      message: 'APILAYER_API_KEY is not configured on the server.'
    });
  }

  const code = String(countryCode || 'ALL').toUpperCase();
  const hub = COUNTRY_PRIMARY_AIRPORT[code] || null;
  const cacheKey = `${code}::${hub?.iata || 'GLOBAL'}::${limit}`;
  const cached = !forceRefresh ? flightCache.get(cacheKey) : null;
  if (cached && (Date.now() - cached.ts < CACHE_TTL_MS)) {
    return { ...cached.payload, cached: true };
  }

  const url = new URL('https://api.apilayer.net/aviationstack/v1/flights');
  url.searchParams.set('access_key', env.apiLayerKey);
  url.searchParams.set('limit', String(Math.min(10, Math.max(1, Number(limit) || 6))));
  if (hub?.iata) {
    url.searchParams.set('arr_iata', hub.iata);
  }

  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
  } catch (err) {
    throw new ProviderError({
      state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
      statusCode: 503,
      providerId: aviationstackProviderMeta.providerId,
      providerName: aviationstackProviderMeta.name,
      message: `APILayer Aviationstack connection error: ${err.message}`
    });
  }

  const rawText = await response.text();
  let payload = {};
  try { payload = JSON.parse(rawText); } catch { payload = {}; }

  if (!response.ok || payload?.error) {
    const errCode = String(payload?.error?.code || '').toLowerCase();
    const mappedStatus = !response.ok
      ? response.status
      : (errCode.includes('rate_limit') || errCode.includes('usage_limit') ? 429
        : (errCode.includes('invalid_access_key') || errCode.includes('inactive_user') ? 401 : 400));
    throw classifyProviderHttpError({
      providerId: aviationstackProviderMeta.providerId,
      providerName: aviationstackProviderMeta.name,
      status: mappedStatus,
      payload: payload?.error ? { message: payload.error.message || payload.error.info || payload.error.code } : payload,
      rawText
    });
  }

  const flights = (payload?.data || []).map((row) => ({
    flightNumber: row.flight?.iata || row.flight?.icao || row.flight?.number || 'Flight',
    airline: row.airline?.name || 'Commercial Carrier',
    status: row.flight_status || 'scheduled',
    flightDate: row.flight_date || '',
    departure: {
      airport: row.departure?.airport || '',
      iata: row.departure?.iata || '',
      scheduled: row.departure?.scheduled || '',
      delayMinutes: row.departure?.delay ?? null
    },
    arrival: {
      airport: row.arrival?.airport || '',
      iata: row.arrival?.iata || '',
      scheduled: row.arrival?.scheduled || '',
      delayMinutes: row.arrival?.delay ?? null
    }
  }));

  const result = {
    ok: true,
    isTelemetryOnly: true,
    providerId: aviationstackProviderMeta.providerId,
    providerName: aviationstackProviderMeta.name,
    countryCode: code,
    airport: hub,
    totalAvailable: payload?.pagination?.total || flights.length,
    flights,
    fetchedAt: new Date().toISOString(),
    cached: false
  };

  if (flightCache.size >= MAX_FLIGHT_CACHE_ENTRIES) {
    const oldest = flightCache.keys().next().value;
    if (oldest !== undefined) flightCache.delete(oldest);
  }
  flightCache.set(cacheKey, { ts: Date.now(), payload: result });
  return result;
}
