/**
 * Firestore REST API — Zero SDK, Zero Persistent Connections
 *
 * Replaces the Firebase Firestore SDK entirely. Every call is a stateless
 * HTTPS fetch — no WebSocket, no gRPC, no persistent connections.
 * Uses the same connection pool as TMDB without holding it open.
 */

import { debugLog } from './debugLog';

const PROJECT_ID = 'audio-midas';
const API_KEY = 'AIzaSyBKv9a70P9TAaK2TVuPdNL2elHx-lwP6Uk';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

// ─── Type Converters ─────────────────────────────────────────────────────────
// Firestore REST uses typed value wrappers like { stringValue: "x" }.
// These helpers convert to/from plain JS objects.

function toFirestoreValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'number') {
    // NaN / Infinity serialise to JSON null and make Firestore reject the whole write
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'boolean') return { booleanValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: any): any {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return parseInt(val.integerValue, 10);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in val) return fromFirestoreFields(val.mapValue.fields || {});
  return null;
}

function fromFirestoreFields(fields: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(fields)) {
    result[key] = fromFirestoreValue(val);
  }
  return result;
}

function toFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      fields[key] = toFirestoreValue(val);
    }
  }
  return fields;
}

// ─── REST Operations ─────────────────────────────────────────────────────────

const TIMEOUT_MS = 8000;

/** Last failed write's reason — surfaced in the UI when a watch party can't be created. */
export let lastWriteError = '';

interface DocResult {
  exists: boolean;
  id: string;
  data: Record<string, any> | null;
  /** True when the failure was a network/server error (not a genuine 404).
   *  Callers must NOT treat this as "doc doesn't exist" — the doc may well
   *  exist in Firestore but was unreachable. */
  networkError?: boolean;
}

/**
 * GET a single document by collection/docId.
 */
export async function getDocument(collection: string, docId: string): Promise<DocResult> {
  const url = `${BASE}/${collection}/${encodeURIComponent(docId)}?key=${API_KEY}`;
  const t0 = Date.now();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    const elapsed = Date.now() - t0;

    if (res.status === 404) {
      // Genuine "document does not exist" — safe to treat as missing.
      debugLog(`REST: GET ${collection}/${docId} NOT_FOUND ${elapsed}ms`);
      return { exists: false, id: docId, data: null, networkError: false };
    }

    if (!res.ok) {
      // HTTP error (5xx, 403, etc.) — we cannot confirm the doc is absent.
      debugLog(`REST: GET ${collection}/${docId} FAIL ${res.status} ${elapsed}ms`);
      return { exists: false, id: docId, data: null, networkError: true };
    }

    const json = await res.json();
    const data = fromFirestoreFields(json.fields || {});
    debugLog(`REST: GET ${collection}/${docId} OK ${elapsed}ms`);
    return { exists: true, id: docId, data, networkError: false };
  } catch (err: any) {
    const elapsed = Date.now() - t0;
    // Timeout, abort, or no network — doc may exist but was unreachable.
    debugLog(`REST: GET ${collection}/${docId} ERR ${elapsed}ms ${err?.message?.slice(0, 40)}`);
    return { exists: false, id: docId, data: null, networkError: true };
  }
}

/**
 * SET (create or overwrite) a document.
 */
export async function setDocument(
  collection: string,
  docId: string,
  data: Record<string, any>
): Promise<boolean> {
  const url = `${BASE}/${collection}/${encodeURIComponent(docId)}?key=${API_KEY}`;
  const t0 = Date.now();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(data) }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const elapsed = Date.now() - t0;
    debugLog(`REST: SET ${collection}/${docId} ${res.ok ? 'OK' : 'FAIL'} ${res.status} ${elapsed}ms`);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      lastWriteError = `HTTP ${res.status} ${body.slice(0, 160)}`;
      console.error(`[Firestore] SET ${collection}/${docId} failed:`, lastWriteError);
    }
    return res.ok;
  } catch (err: any) {
    const elapsed = Date.now() - t0;
    debugLog(`REST: SET ${collection}/${docId} ERR ${elapsed}ms ${err?.message?.slice(0, 40)}`);
    lastWriteError = String(err?.message || err);
    console.error(`[Firestore] SET ${collection}/${docId} error:`, lastWriteError);
    return false;
  }
}

/**
 * MERGE (partial update) a document — only updates specified fields.
 */
export async function mergeDocument(
  collection: string,
  docId: string,
  data: Record<string, any>
): Promise<boolean> {
  const fieldPaths = Object.keys(data).map(k => `updateMask.fieldPaths=${k}`).join('&');
  const url = `${BASE}/${collection}/${encodeURIComponent(docId)}?${fieldPaths}&key=${API_KEY}`;
  const t0 = Date.now();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(data) }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const elapsed = Date.now() - t0;
    debugLog(`REST: MERGE ${collection}/${docId} ${res.ok ? 'OK' : 'FAIL'} ${res.status} ${elapsed}ms`);
    return res.ok;
  } catch (err: any) {
    const elapsed = Date.now() - t0;
    debugLog(`REST: MERGE ${collection}/${docId} ERR ${elapsed}ms ${err?.message?.slice(0, 40)}`);
    return false;
  }
}

/**
 * DELETE a document.
 */
export async function deleteDocument(collection: string, docId: string): Promise<boolean> {
  const url = `${BASE}/${collection}/${encodeURIComponent(docId)}?key=${API_KEY}`;
  const t0 = Date.now();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const res = await fetch(url, { method: 'DELETE', signal: controller.signal });
    clearTimeout(timeout);

    const elapsed = Date.now() - t0;
    debugLog(`REST: DEL ${collection}/${docId} ${res.ok ? 'OK' : 'FAIL'} ${elapsed}ms`);
    return res.ok;
  } catch (err: any) {
    const elapsed = Date.now() - t0;
    debugLog(`REST: DEL ${collection}/${docId} ERR ${elapsed}ms ${err?.message?.slice(0, 40)}`);
    return false;
  }
}

/**
 * QUERY documents with field filters (AND logic).
 */
export async function queryDocuments(
  collectionId: string,
  filters: Array<{ field: string; op: 'EQUAL' | 'LESS_THAN' | 'GREATER_THAN'; value: any }>
): Promise<DocResult[]> {
  const url = `${BASE}:runQuery?key=${API_KEY}`;
  const t0 = Date.now();

  const structuredQuery: any = {
    from: [{ collectionId }],
  };

  if (filters.length === 1) {
    const f = filters[0];
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: f.field },
        op: f.op,
        value: toFirestoreValue(f.value),
      },
    };
  } else if (filters.length > 1) {
    structuredQuery.where = {
      compositeFilter: {
        op: 'AND',
        filters: filters.map(f => ({
          fieldFilter: {
            field: { fieldPath: f.field },
            op: f.op,
            value: toFirestoreValue(f.value),
          },
        })),
      },
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const elapsed = Date.now() - t0;

    if (!res.ok) {
      debugLog(`REST: QUERY ${collectionId} FAIL ${res.status} ${elapsed}ms`);
      return [];
    }

    const results: any[] = await res.json();
    const docs: DocResult[] = [];

    for (const item of results) {
      if (item.document) {
        const name: string = item.document.name;
        const rawId = name.split('/').pop() || '';
        // Document IDs may be percent-encoded (names with spaces/non-ASCII); legacy IDs are unaffected.
        let id = rawId;
        try { id = decodeURIComponent(rawId); } catch { /* keep raw */ }
        const data = fromFirestoreFields(item.document.fields || {});
        docs.push({ exists: true, id, data });
      }
    }

    debugLog(`REST: QUERY ${collectionId} OK ${docs.length} docs ${elapsed}ms`);
    return docs;
  } catch (err: any) {
    const elapsed = Date.now() - t0;
    debugLog(`REST: QUERY ${collectionId} ERR ${elapsed}ms ${err?.message?.slice(0, 40)}`);
    return [];
  }
}
