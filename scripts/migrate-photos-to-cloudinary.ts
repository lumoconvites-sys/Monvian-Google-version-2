/**
 * Monvian — Photo Recovery & Cloudinary Migration Script (Zero Supabase SDK dependency)
 *
 * Uses backups/monvian-stage-2b-audit/photo-inventory.json and live Cloud Firestore to:
 *  1. Migrate the 4 legacy inline Base64 user avatars in Firestore `users` -> Cloudinary.
 *  2. Recover & migrate broken original spot covers/galleries, post images, and story media:
 *     - From a local backup directory (--local-dir=/path/to/exported-photos) matched by original filename, AND/OR
 *     - From any previously blocked remote URL if the bucket is temporarily unlocked (HTTP 200).
 *  3. Verify HTTP 200 on every single Cloudinary URL BEFORE updating Firestore.
 *  4. Preserve 100% of original document IDs. NEVER replaces original photos with AI images.
 *
 * Usage:
 *   CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... \
 *     npx tsx scripts/migrate-photos-to-cloudinary.ts [--local-dir=./exported-photos] [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { uploadBase64ToCloudinary, getCloudinaryStatus } from '../src/server/cloudinaryService.ts';

const DRY_RUN = process.argv.includes('--dry-run');
const localDirArg = process.argv.find((a) => a.startsWith('--local-dir='));
const LOCAL_DIR = localDirArg ? path.resolve(localDirArg.slice('--local-dir='.length)) : null;

const firebaseCfg = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8'));
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseCfg.projectId}/databases/${firebaseCfg.firestoreDatabaseId}/documents`;

function indexLocalFiles(dir: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(dir)) return map;
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else map.set(entry.name.toLowerCase(), full);
    }
  };
  walk(dir);
  return map;
}

function guessMimeFromExt(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.avif') return 'image/avif';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  return 'image/jpeg';
}

async function verifyUrlOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

async function loadOriginalAsDataUrl(
  originalUrl: string,
  localIndex: Map<string, string>
): Promise<{ dataUrl: string; source: 'local' | 'remote'; filename: string } | null> {
  const basename = path.basename(originalUrl.split('?')[0] || '').trim();
  const localMatch = basename ? localIndex.get(basename.toLowerCase()) : undefined;
  if (localMatch && fs.existsSync(localMatch)) {
    const buf = fs.readFileSync(localMatch);
    const mime = guessMimeFromExt(localMatch);
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      source: 'local',
      filename: basename,
    };
  }

  if (/^https?:\/\//i.test(originalUrl)) {
    try {
      const res = await fetch(originalUrl);
      if (res.ok) {
        const mime = (res.headers.get('content-type') || guessMimeFromExt(basename)).split(';')[0].trim();
        if (mime.startsWith('image/') || mime.startsWith('video/')) {
          const arr = await res.arrayBuffer();
          const buf = Buffer.from(arr);
          if (buf.length > 0) {
            return {
              dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
              source: 'remote',
              filename: basename || `recovered-${Date.now()}.jpg`,
            };
          }
        }
      }
    } catch {}
  }

  return null;
}

const firebaseTokenArg = process.argv.find((a) => a.startsWith('--firebase-token='));
const FIREBASE_ID_TOKEN = (
  firebaseTokenArg ? firebaseTokenArg.slice('--firebase-token='.length) : process.env.FIREBASE_ID_TOKEN || ''
).trim();

function firestoreHeaders(json = false): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['Content-Type'] = 'application/json';
  if (FIREBASE_ID_TOKEN) h['Authorization'] = `Bearer ${FIREBASE_ID_TOKEN}`;
  return h;
}

async function patchFirestoreField(collection: string, docId: string, fields: Record<string, any>) {
  const maskParams = Object.keys(fields)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const fsFields: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === 'string') fsFields[k] = { stringValue: v };
    else if (Array.isArray(v)) {
      fsFields[k] = { arrayValue: { values: v.map((item) => ({ stringValue: String(item) })) } };
    }
  }
  const res = await fetch(`${FIRESTORE_BASE}/${collection}/${encodeURIComponent(docId)}?${maskParams}`, {
    method: 'PATCH',
    headers: firestoreHeaders(true),
    body: JSON.stringify({ fields: fsFields }),
  });
  if (!res.ok) {
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${await res.text()}`);
  }
}

async function listFirestoreDocs(collection: string): Promise<any[]> {
  const docs: any[] = [];
  let pageToken = '';
  do {
    const url = `${FIRESTORE_BASE}/${collection}?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { headers: firestoreHeaders(false) });
    if (!res.ok) throw new Error(`Firestore list ${collection} failed: ${res.status}`);
    const json = await res.json();
    if (Array.isArray(json.documents)) docs.push(...json.documents);
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function main() {
  if (!DRY_RUN) {
    const status = getCloudinaryStatus();
    if (!status.configured) {
      throw new Error(
        `Cloudinary não configurado. Defina as variáveis de ambiente: ${status.missingVars.join(', ')}`
      );
    }
  }

  const localIndex = LOCAL_DIR ? indexLocalFiles(LOCAL_DIR) : new Map<string, string>();
  console.log(`[PhotoMigration] Starting (dryRun=${DRY_RUN}, localDir=${LOCAL_DIR || 'none'}, indexedLocalFiles=${localIndex.size})`);

  const report = {
    executedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    avatarsMigrated: [] as Array<{ email: string; url: string }>,
    avatarsFailed: [] as Array<{ email: string; reason: string }>,
    urlsMigrated: [] as Array<{ originalUrl: string; cloudinaryUrl: string; source: string }>,
    urlsStillMissing: [] as Array<{ originalUrl: string; reason: string }>,
    spotsUpdated: 0,
  };

  // 1. Migrate legacy inline Base64 avatars from Firestore `users`
  let userDocs: any[] = [];
  try {
    userDocs = await listFirestoreDocs('users');
  } catch (err: any) {
    console.warn(`[PhotoMigration] Skipping users list (${err?.message || err}). Pass FIREBASE_ID_TOKEN for admin Firestore auth.`);
  }
  for (const doc of userDocs) {
    const email = doc.name.split('/').pop();
    const avatar = doc.fields?.avatar_url?.stringValue || '';
    if (!avatar.startsWith('data:image/')) continue;

    if (DRY_RUN) {
      console.log(`[DRY-RUN] Would migrate Base64 avatar for user ${email} (${avatar.length} chars)`);
      continue;
    }

    try {
      const uploaded = await uploadBase64ToCloudinary({
        base64Data: avatar,
        folder: 'avatars',
        publicIdHint: `user-${email.replace(/[^a-z0-9]+/gi, '-')}`,
      });
      const verified = await verifyUrlOk(uploaded.secureUrl);
      if (!verified) throw new Error('Cloudinary URL failed HTTP 200 verification');
      await patchFirestoreField('users', email, {
        avatar_url: uploaded.secureUrl,
        updated_at: new Date().toISOString(),
      });
      report.avatarsMigrated.push({ email, url: uploaded.secureUrl });
      console.log(`[OK] Avatar migrated & verified for ${email} -> ${uploaded.secureUrl}`);
    } catch (err: any) {
      report.avatarsFailed.push({ email, reason: err?.message || String(err) });
      console.error(`[FAIL] Avatar ${email}:`, err?.message || err);
    }
  }

  // 2. Recover & migrate broken spot covers/galleries using photo-inventory.json
  const inventoryPath = path.resolve('backups/monvian-stage-2b-audit/photo-inventory.json');
  const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
  const migratedMap = new Map<string, string>();

  const brokenUrls = (inventory.allCheckedUrls || [])
    .filter((u: any) => u.status === 'BROKEN_LOCAL_MISSING' || u.status === 'BROKEN_SUPABASE_402')
    .map((u: any) => String(u.url));

  for (const originalUrl of brokenUrls) {
    const recovered = await loadOriginalAsDataUrl(originalUrl, localIndex);
    if (!recovered) {
      report.urlsStillMissing.push({ originalUrl, reason: 'Original file unavailable locally and remote returned non-200' });
      continue;
    }
    if (DRY_RUN) {
      console.log(`[DRY-RUN] Found original (${recovered.source}) for ${originalUrl}`);
      continue;
    }
    try {
      const folder = originalUrl.includes('/stories/')
        ? 'stories'
        : originalUrl.includes('/posts/')
          ? 'posts'
          : 'spots';
      const uploaded = await uploadBase64ToCloudinary({
        base64Data: recovered.dataUrl,
        folder,
        publicIdHint: recovered.filename.replace(/\.[^.]+$/, ''),
      });
      const verified = await verifyUrlOk(uploaded.secureUrl);
      if (!verified) throw new Error('Cloudinary URL failed HTTP 200 verification');
      migratedMap.set(originalUrl, uploaded.secureUrl);
      report.urlsMigrated.push({ originalUrl, cloudinaryUrl: uploaded.secureUrl, source: recovered.source });
      console.log(`[OK] Migrated (${recovered.source}): ${originalUrl} -> ${uploaded.secureUrl}`);
    } catch (err: any) {
      report.urlsStillMissing.push({ originalUrl, reason: err?.message || String(err) });
    }
  }

  // 3. Apply verified URL replacements to Firestore `spots` preserving all original IDs
  if (!DRY_RUN && migratedMap.size > 0) {
    const spotDocs = await listFirestoreDocs('spots');
    for (const doc of spotDocs) {
      const spotId = doc.name.split('/').pop();
      const cover = doc.fields?.image?.stringValue || '';
      const rawGallery = doc.fields?.gallery?.stringValue || '';
      let galleryArr: string[] = [];
      try {
        const parsed = JSON.parse(rawGallery);
        if (Array.isArray(parsed)) galleryArr = parsed;
      } catch {}

      const nextCover = migratedMap.get(cover) || cover;
      const nextGallery = galleryArr.map((g) => migratedMap.get(g) || g);
      const changed = nextCover !== cover || JSON.stringify(nextGallery) !== JSON.stringify(galleryArr);
      if (changed) {
        await patchFirestoreField('spots', spotId, {
          image: nextCover,
          gallery: JSON.stringify(nextGallery),
          updated_at: new Date().toISOString(),
        });
        report.spotsUpdated++;
      }
    }
  }

  const outPath = path.resolve('backups/monvian-stage-2c-cleanup/photo-migration-report.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log('[PhotoMigration] Completed. Report saved to', outPath);
  console.log(JSON.stringify({
    avatarsMigrated: report.avatarsMigrated.length,
    urlsMigrated: report.urlsMigrated.length,
    urlsStillMissing: report.urlsStillMissing.length,
    spotsUpdated: report.spotsUpdated,
  }, null, 2));
}

main().catch((err) => {
  console.error('[PhotoMigration] Fatal:', err?.message || err);
  process.exit(1);
});
