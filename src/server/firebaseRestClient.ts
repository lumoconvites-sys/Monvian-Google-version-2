import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * MONVIAN — FIREBASE SPARK / STARTER-TIER SERVER HELPER (Zero IAM Required)
 *
 * Works identically in Express (server.ts) and Vercel Serverless (api/index.ts):
 *  1. Cryptographically verifies Firebase Auth ID tokens (RS256) using Google's
 *     official public X.509 certificates — requires ZERO IAM or service account keys.
 *  2. Calls Cloud Firestore REST API forwarding the caller's verified
 *     `Authorization: Bearer <firebase_id_token>` so hardened `firestore.rules`
 *     are enforced natively on every read/write.
 */

export const OFFICIAL_ADMIN_EMAILS = new Set([
  'lumoconvites@gmail.com',
  'marioyesk@gmail.com',
  'empresariomario@gmail.com',
  'marioempresario@gmail.com',
]);

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
  exp: number;
  rawToken: string;
}

interface CachedFirebaseConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedFbConfig: CachedFirebaseConfig | null = null;
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

export function getFirebaseRuntimeConfig(): CachedFirebaseConfig {
  if (cachedFbConfig) return cachedFbConfig;

  let fileCfg: any = {};
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {}

  cachedFbConfig = {
    projectId: String(fileCfg.projectId || process.env.FIREBASE_PROJECT_ID || 'inspired-nirvana-5dtd0').trim(),
    apiKey: String(fileCfg.apiKey || process.env.FIREBASE_API_KEY || '').trim(),
    firestoreDatabaseId: String(
      fileCfg.firestoreDatabaseId || 'ai-studio-monvian-57f74cb5-b162-47d6-acac-3774c885a8c4'
    ).trim(),
  };
  return cachedFbConfig;
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }

  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google public certificates (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 3600) : 1800;

  cachedCerts = {
    certs,
    expiresAt: now + ttlSec * 1000,
  };
  return certs;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

/**
 * Cryptographically verifies a Firebase Auth ID token using RS256 + Google X.509 certs.
 * Requires NO IAM, NO service account, and NO Firebase Admin billing/upgrade.
 */
export async function verifyFirebaseIdTokenNoIam(
  idToken: string
): Promise<VerifiedFirebaseToken | null> {
  const token = String(idToken || '').trim();
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
    const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));

    if (header.alg !== 'RS256' || !header.kid) return null;

    const { projectId } = getFirebaseRuntimeConfig();
    const nowSec = Math.floor(Date.now() / 1000);

    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const certs = await fetchGooglePublicCerts();
    const pemCert = certs[header.kid];
    if (!pemCert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = decodeBase64Url(sigB64);

    const isValid = verifier.verify(pemCert, sigBuf);
    if (!isValid) return null;

    return {
      uid: String(payload.user_id || payload.sub),
      email: String(payload.email || '').trim().toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : undefined,
      picture: typeof payload.picture === 'string' ? payload.picture : undefined,
      exp: payload.exp,
      rawToken: token,
    };
  } catch {
    return null;
  }
}

export function isOfficialAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return OFFICIAL_ADMIN_EMAILS.has(String(email).trim().toLowerCase());
}

export function toFirestoreRestValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreRestValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreRestValue(v: any): any {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFirestoreRestValue);
  if ('mapValue' in v) {
    const obj: Record<string, any> = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      obj[k] = fromFirestoreRestValue(val);
    }
    return obj;
  }
  return null;
}

function getFirestoreBaseUrl(): string {
  const { projectId, firestoreDatabaseId } = getFirebaseRuntimeConfig();
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(
    firestoreDatabaseId || '(default)'
  )}/documents`;
}

function buildRestHeaders(firebaseIdToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (firebaseIdToken && firebaseIdToken.split('.').length === 3) {
    headers['Authorization'] = `Bearer ${firebaseIdToken}`;
  }
  return headers;
}

export async function firestoreRestGetDoc(
  col: string,
  docId: string,
  firebaseIdToken?: string | null
): Promise<Record<string, any> | null> {
  if (!col || !docId) return null;
  try {
    const url = `${getFirestoreBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, { headers: buildRestHeaders(firebaseIdToken) });
    if (!res.ok) return null;
    const json: any = await res.json();
    if (!json?.fields) return null;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(json.fields)) {
      out[k] = fromFirestoreRestValue(v);
    }
    return out;
  } catch {
    return null;
  }
}

export async function firestoreRestListCollection(
  col: string,
  firebaseIdToken?: string | null,
  limit = 500
): Promise<Array<Record<string, any>>> {
  if (!col) return [];
  try {
    const url = `${getFirestoreBaseUrl()}:runQuery`;
    const res = await fetch(url, {
      method: 'POST',
      headers: buildRestHeaders(firebaseIdToken),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: col }],
          limit,
        },
      }),
    });
    if (!res.ok) return [];
    const rows: any[] = await res.json();
    const docs: Array<Record<string, any>> = [];
    for (const row of rows) {
      if (!row?.document?.fields) continue;
      const docId = String(row.document.name || '').split('/').pop() || '';
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(row.document.fields)) {
        out[k] = fromFirestoreRestValue(v);
      }
      if (!out.id && docId) out.id = docId;
      docs.push(out);
    }
    return docs;
  } catch {
    return [];
  }
}

export async function firestoreRestUpsertDoc(
  col: string,
  docId: string,
  data: Record<string, any>,
  firebaseIdToken?: string | null
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!col || !docId) return { ok: false, status: 400, error: 'Missing collection or docId' };
  const fields: Record<string, any> = {};
  const maskParams: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreRestValue(v);
    maskParams.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
  }
  const qs = maskParams.length > 0 ? `?${maskParams.join('&')}` : '';
  const url = `${getFirestoreBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}${qs}`;
  try {
    const res = await fetch(url, {
      method: 'PATCH',
      headers: buildRestHeaders(firebaseIdToken),
      body: JSON.stringify({ fields }),
    });
    if (res.ok) return { ok: true, status: res.status };
    const errText = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errText.slice(0, 200) };
  } catch (err: any) {
    return { ok: false, status: 500, error: err?.message || 'Network error' };
  }
}

export async function firestoreRestDeleteDoc(
  col: string,
  docId: string,
  firebaseIdToken?: string | null
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!col || !docId) return { ok: false, status: 400, error: 'Missing collection or docId' };
  const url = `${getFirestoreBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`;
  try {
    const res = await fetch(url, {
      method: 'DELETE',
      headers: buildRestHeaders(firebaseIdToken),
    });
    if (res.ok || res.status === 404) return { ok: true, status: res.status };
    const errText = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errText.slice(0, 200) };
  } catch (err: any) {
    return { ok: false, status: 500, error: err?.message || 'Network error' };
  }
}
