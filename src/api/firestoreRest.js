/**
 * Firestore REST API — Zero SDK, stateless HTTPS.
 * Matches the Expo app's utils/firestoreRest.ts exactly.
 */

const PROJECT_ID = 'audio-midas';
const API_KEY = 'AIzaSyBKv9a70P9TAaK2TVuPdNL2elHx-lwP6Uk';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const TIMEOUT_MS = 8000;

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = toFirestoreValue(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val) {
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

function fromFirestoreFields(fields) {
  const result = {};
  for (const [key, val] of Object.entries(fields)) result[key] = fromFirestoreValue(val);
  return result;
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) fields[key] = toFirestoreValue(val);
  }
  return fields;
}

export async function getDocument(collection, docId) {
  const url = `${BASE}/${collection}/${docId}?key=${API_KEY}`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (res.status === 404) return { exists: false, id: docId, data: null, networkError: false };
    if (!res.ok) return { exists: false, id: docId, data: null, networkError: true };
    const json = await res.json();
    return { exists: true, id: docId, data: fromFirestoreFields(json.fields || {}), networkError: false };
  } catch {
    return { exists: false, id: docId, data: null, networkError: true };
  }
}

export async function setDocument(collection, docId, data) {
  const url = `${BASE}/${collection}/${docId}?key=${API_KEY}`;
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
    return res.ok;
  } catch { return false; }
}

export async function mergeDocument(collection, docId, data) {
  const fieldPaths = Object.keys(data).map(k => `updateMask.fieldPaths=${k}`).join('&');
  const url = `${BASE}/${collection}/${docId}?${fieldPaths}&key=${API_KEY}`;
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
    return res.ok;
  } catch { return false; }
}

export async function queryDocuments(collectionId, filters) {
  const url = `${BASE}:runQuery?key=${API_KEY}`;
  try {
    const structuredQuery = { from: [{ collectionId }] };
    if (filters.length === 1) {
      const f = filters[0];
      structuredQuery.where = {
        fieldFilter: { field: { fieldPath: f.field }, op: f.op, value: toFirestoreValue(f.value) },
      };
    } else if (filters.length > 1) {
      structuredQuery.where = {
        compositeFilter: {
          op: 'AND',
          filters: filters.map(f => ({
            fieldFilter: { field: { fieldPath: f.field }, op: f.op, value: toFirestoreValue(f.value) },
          })),
        },
      };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const results = await res.json();
    return results
      .filter(item => item.document)
      .map(item => ({
        exists: true,
        id: item.document.name.split('/').pop(),
        data: fromFirestoreFields(item.document.fields || {}),
      }));
  } catch { return []; }
}
