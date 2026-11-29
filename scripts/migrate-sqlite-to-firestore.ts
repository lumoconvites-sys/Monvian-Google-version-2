import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

interface MigrationCollectionStats {
  collection: string;
  sqliteTotal: number;
  firestoreExistingBefore: number;
  migratedCount: number;
  preservedExistingCount: number;
  conflictsCount: number;
  skippedSensitiveCount: number;
  conflicts: Array<{ id: string; reason: string }>;
}

const SENSITIVE_SETTING_KEYS = new Set([
  'stripe_secret_key',
  'stripe_webhook_secret',
  'supabase_service_role_key',
  'cloudinary_api_secret',
]);

function toFirestoreValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(v: any): any {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in v) {
    const o: Record<string, any> = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) o[k] = fromFirestoreValue(val);
    return o;
  }
  return null;
}

async function listFirestoreCollection(baseUrl: string, col: string): Promise<Map<string, Record<string, any>>> {
  const res = await fetch(`${baseUrl}:runQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: col }], limit: 2000 } }),
  });
  const map = new Map<string, Record<string, any>>();
  if (!res.ok) return map;
  const rows: any[] = await res.json();
  for (const r of rows) {
    if (!r.document) continue;
    const docId = String(r.document.name || '').split('/').pop() || '';
    const data: Record<string, any> = {};
    for (const [k, v] of Object.entries(r.document.fields || {})) {
      data[k] = fromFirestoreValue(v);
    }
    if (docId) map.set(docId, data);
  }
  return map;
}

async function createFirestoreDocIfMissing(
  baseUrl: string,
  col: string,
  docId: string,
  payload: Record<string, any>
): Promise<{ ok: boolean; status: number; error?: string }> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  const url = `${baseUrl}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?currentDocument.exists=false`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (res.ok) return { ok: true, status: res.status };
  const errText = await res.text().catch(() => '');
  return { ok: false, status: res.status, error: errText.slice(0, 200) };
}

function normalizeCommentRow(row: any) {
  return {
    id: String(row.id),
    postId: String(row.post_id || row.postId || ''),
    userId: String(row.user_id || row.userId || ''),
    userName: String(row.user_name || row.userName || 'Viajante'),
    userPhoto: String(row.user_photo || row.userPhoto || '/fotoperfil.png'),
    text: String(row.text || ''),
    createdAt: String(row.created_at || row.createdAt || new Date().toISOString()),
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const fbCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf8'));
  const dbId = fbCfg.firestoreDatabaseId || '(default)';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${fbCfg.projectId}/databases/${dbId}/documents`;

  const db = new Database(path.join(process.cwd(), 'database.sqlite'), { readonly: true });

  const plan: Array<{
    collection: string;
    sqliteTable: string;
    getId: (row: any) => string;
    transform?: (row: any) => Record<string, any> | null;
    compareKeys?: string[];
  }> = [
    {
      collection: 'itineraries',
      sqliteTable: 'itineraries',
      getId: (r) => String(r.id),
      compareKeys: ['title', 'days_count', 'is_premium', 'price'],
    },
    {
      collection: 'itinerary_categories',
      sqliteTable: 'itinerary_categories',
      getId: (r) => String(r.id),
      compareKeys: ['name', 'sort_order'],
    },
    {
      collection: 'itinerary_days',
      sqliteTable: 'itinerary_days',
      getId: (r) => String(r.id),
      compareKeys: ['itinerary_id', 'day_number', 'title'],
    },
    {
      collection: 'itinerary_steps',
      sqliteTable: 'itinerary_steps',
      getId: (r) => String(r.id),
      compareKeys: ['itinerary_id', 'day_id', 'spot_id', 'step_order'],
    },
    {
      collection: 'platanos_packages',
      sqliteTable: 'platanos_packages',
      getId: (r) => String(r.id),
      compareKeys: ['platanos', 'price_cents', 'price_brl'],
    },
    {
      collection: 'services',
      sqliteTable: 'services',
      getId: (r) => String(r.id),
      compareKeys: ['name', 'category'],
    },
    {
      collection: 'post_comments',
      sqliteTable: 'post_comments',
      getId: (r) => String(r.id),
      transform: normalizeCommentRow,
      compareKeys: ['postId', 'text'],
    },
    {
      collection: 'system_settings',
      sqliteTable: 'system_settings',
      getId: (r) => String(r.key),
      transform: (r) => {
        const key = String(r.key || '').trim();
        if (!key || SENSITIVE_SETTING_KEYS.has(key.toLowerCase())) return null;
        return {
          key,
          value: String(r.value ?? ''),
          updated_at: String(r.updated_at || new Date().toISOString()),
        };
      },
      compareKeys: ['value'],
    },
    // Verification-only / insert-missing for already-synced collections (zero overwrites)
    {
      collection: 'spots',
      sqliteTable: 'spots',
      getId: (r) => String(r.id),
      compareKeys: ['name', 'lat', 'lng', 'image'],
    },
    {
      collection: 'map_visual_icons',
      sqliteTable: 'map_visual_icons',
      getId: (r) => String(r.id),
      compareKeys: ['category', 'latitude', 'longitude'],
    },
    {
      collection: 'users',
      sqliteTable: 'users',
      getId: (r) => String(r.email || '').trim().toLowerCase(),
      transform: (r) => {
        const email = String(r.email || '').trim().toLowerCase();
        if (!email) return null;
        const { password_hash: _skipEmpty, ...rest } = r;
        return {
          ...rest,
          email,
          ...(r.password_hash ? { password_hash: r.password_hash } : {}),
        };
      },
      compareKeys: ['role'],
    },
  ];

  const report: MigrationCollectionStats[] = [];

  for (const item of plan) {
    const sqRows = db.prepare(`SELECT * FROM "${item.sqliteTable}"`).all() as any[];
    const existingMap = await listFirestoreCollection(baseUrl, item.collection);

    const stats: MigrationCollectionStats = {
      collection: item.collection,
      sqliteTotal: sqRows.length,
      firestoreExistingBefore: existingMap.size,
      migratedCount: 0,
      preservedExistingCount: existingMap.size,
      conflictsCount: 0,
      skippedSensitiveCount: 0,
      conflicts: [],
    };

    for (const rawRow of sqRows) {
      const docId = item.getId(rawRow);
      if (!docId) continue;

      const transformed = item.transform ? item.transform(rawRow) : rawRow;
      if (transformed === null) {
        stats.skippedSensitiveCount++;
        continue;
      }

      if (existingMap.has(docId)) {
        const existingDoc = existingMap.get(docId)!;
        if (item.compareKeys && item.compareKeys.length > 0) {
          const diffs = item.compareKeys.filter(
            (k) => String(existingDoc[k] ?? '') !== String(transformed[k] ?? '')
          );
          if (diffs.length > 0) {
            stats.conflictsCount++;
            stats.conflicts.push({
              id: docId,
              reason: `Preserved Firestore record (field diffs on: ${diffs.join(', ')})`,
            });
          }
        }
        continue;
      }

      if (!dryRun) {
        const res = await createFirestoreDocIfMissing(baseUrl, item.collection, docId, transformed);
        if (res.ok) {
          stats.migratedCount++;
        } else {
          stats.conflictsCount++;
          stats.conflicts.push({
            id: docId,
            reason: `Insert skipped/failed (HTTP ${res.status}): ${res.error || ''}`,
          });
        }
      } else {
        stats.migratedCount++;
      }
    }

    report.push(stats);
  }

  const summary = {
    executedAt: new Date().toISOString(),
    dryRun,
    totalMigrated: report.reduce((s, r) => s + r.migratedCount, 0),
    totalPreservedExisting: report.reduce((s, r) => s + r.preservedExistingCount, 0),
    totalConflicts: report.reduce((s, r) => s + r.conflictsCount, 0),
    totalSkippedSensitive: report.reduce((s, r) => s + r.skippedSensitiveCount, 0),
    collections: report,
  };

  const outPath = path.join(
    process.cwd(),
    'backups',
    'monvian-pre-migration-2026-11-28',
    'stage-2a-migration-report.json'
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('Migration error:', err);
  process.exit(1);
});
