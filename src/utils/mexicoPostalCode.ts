export interface PostalCodeColony {
  name: string;
  settlementType: string;
}

export interface PostalCodeLookupResult {
  postalCode: string;
  municipality: string;
  state: string;
  colonies: PostalCodeColony[];
}

interface TerioRow {
  codigo_postal?: string;
  asentamiento?: string;
  tipo_asentamiento?: string;
  municipio?: string;
  estado?: string;
  ciudad?: string;
}

interface ZippopotamPlace {
  'place name'?: string;
  state?: string;
}

const MEMORY_CACHE = new Map<string, PostalCodeLookupResult>();
const SESSION_PREFIX = 'nexopos_mx_cp_';

function normalizeStateName(raw: string | undefined): string {
  const clean = (raw ?? '').trim();
  if (!clean) return '';
  const low = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (low === 'mexico' || low === 'edo. de mexico' || low === 'estado de mexico') {
    return 'Estado de México';
  }
  return clean;
}

function readCached(cp: string): PostalCodeLookupResult | null {
  const mem = MEMORY_CACHE.get(cp);
  if (mem) return mem;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${cp}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PostalCodeLookupResult;
    if (parsed && parsed.postalCode === cp && Array.isArray(parsed.colonies)) {
      MEMORY_CACHE.set(cp, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCached(result: PostalCodeLookupResult): void {
  MEMORY_CACHE.set(result.postalCode, result);
  try {
    window.sessionStorage.setItem(`${SESSION_PREFIX}${result.postalCode}`, JSON.stringify(result));
  } catch {
    // Ignore storage quota errors
  }
}

export async function lookupMexicoPostalCode(
  rawPostalCode: string,
  externalSignal?: AbortSignal,
): Promise<PostalCodeLookupResult | null> {
  const cp = rawPostalCode.replace(/\D/g, '').slice(0, 5);
  if (cp.length !== 5) return null;

  const cached = readCached(cp);
  if (cached) return cached;

  const fetchWithTimeout = async (url: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5500);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    try {
      return await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };

  // Primary source: official SEPOMEX catalog via cp.terio.dev (CORS open, no token)
  try {
    const res = await fetchWithTimeout(`https://cp.terio.dev/v1/codigos-postales/${cp}`);
    if (res.ok) {
      const json = (await res.json()) as { datos?: TerioRow[] };
      const rows = Array.isArray(json.datos) ? json.datos : [];
      if (rows.length > 0) {
        const first = rows[0];
        const municipality = (first.municipio || first.ciudad || '').trim();
        const state = normalizeStateName(first.estado);
        const seen = new Set<string>();
        const colonies: PostalCodeColony[] = [];
        for (const r of rows) {
          const name = (r.asentamiento ?? '').trim();
          if (!name) continue;
          const key = name.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          colonies.push({
            name,
            settlementType: (r.tipo_asentamiento ?? 'Colonia').trim() || 'Colonia',
          });
        }
        colonies.sort((a, b) => a.name.localeCompare(b.name, 'es'));
        const result: PostalCodeLookupResult = {
          postalCode: cp,
          municipality,
          state,
          colonies,
        };
        writeCached(result);
        return result;
      }
    }
  } catch {
    if (externalSignal?.aborted) return null;
  }

  // Secondary fallback: api.zippopotam.us/mx/{cp}
  try {
    const res = await fetchWithTimeout(`https://api.zippopotam.us/mx/${cp}`);
    if (res.ok) {
      const json = (await res.json()) as { places?: ZippopotamPlace[] };
      const places = Array.isArray(json.places) ? json.places : [];
      if (places.length > 0) {
        const state = normalizeStateName(places[0].state);
        const seen = new Set<string>();
        const colonies: PostalCodeColony[] = [];
        for (const p of places) {
          const name = (p['place name'] ?? '').trim();
          if (!name) continue;
          const key = name.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          colonies.push({ name, settlementType: 'Colonia' });
        }
        colonies.sort((a, b) => a.name.localeCompare(b.name, 'es'));
        const result: PostalCodeLookupResult = {
          postalCode: cp,
          municipality: '',
          state,
          colonies,
        };
        writeCached(result);
        return result;
      }
    }
  } catch {
    // Ignore offline/network error
  }

  return null;
}
