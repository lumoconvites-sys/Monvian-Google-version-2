import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { CAMPOS_36_VERIFIED_SPOTS } from './data/campos36Spots';

interface CommonsImageMeta {
  title: string;
  thumbUrl: string;
  originalUrl: string;
  descriptionUrl: string;
  width: number;
  height: number;
  mime: string;
  author: string;
  license: string;
}

const USER_AGENT = 'MonvianCamposGuideSeeder/1.0 (https://monvian.app; contact@monvian.app) Node.js/22';

function stripHtml(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidImageFile(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size < 5000) return false;
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(8);
    fs.readSync(fd, header, 0, 8, 0);
    fs.closeSync(fd);
    const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng =
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47;
    const isWebp =
      header.toString('ascii', 0, 4) === 'RIFF' &&
      header.toString('ascii', 8, 12) === 'WEBP';
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchCommonsMetadataMap(titles: string[]): Promise<Record<string, CommonsImageMeta>> {
  const result: Record<string, CommonsImageMeta> = {};

  // Load pre-verified cache from /tmp/verified_photo_meta.json if available
  const cachePath = '/tmp/verified_photo_meta.json';
  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as Record<string, CommonsImageMeta>;
      for (const [k, v] of Object.entries(cached)) {
        if (v && (v.thumbUrl || v.originalUrl)) {
          result[k] = v;
        }
      }
    } catch {
      // ignore cache parse errors
    }
  }

  const missingTitles = titles.filter((t) => !result[t]);
  if (missingTitles.length === 0) {
    return result;
  }

  console.log(`[Seeder] Resolving metadata from Wikimedia Commons API for ${missingTitles.length} title(s)...`);
  const batchSize = 30;
  for (let i = 0; i < missingTitles.length; i += batchSize) {
    const batch = missingTitles.slice(i, i + batchSize);
    const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
    apiUrl.searchParams.set('action', 'query');
    apiUrl.searchParams.set('titles', batch.join('|'));
    apiUrl.searchParams.set('prop', 'imageinfo');
    apiUrl.searchParams.set('iiprop', 'url|size|mime|extmetadata');
    apiUrl.searchParams.set('iiurlwidth', '1280');
    apiUrl.searchParams.set('format', 'json');

    let attempts = 0;
    while (attempts < 4) {
      attempts++;
      const res = await fetch(apiUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });
      if (!res.ok) {
        await sleep(800 * attempts);
        continue;
      }
      const data = (await res.json()) as any;
      const normalizedMap: Record<string, string> = {};
      if (data?.query?.normalized) {
        for (const n of data.query.normalized) {
          normalizedMap[n.to] = n.from;
        }
      }
      const pages = data?.query?.pages || {};
      for (const page of Object.values(pages) as any[]) {
        if (!page?.imageinfo?.[0]) continue;
        const ii = page.imageinfo[0];
        const ext = ii.extmetadata || {};
        const author =
          stripHtml(ext.Artist?.value) ||
          stripHtml(ext.Credit?.value) ||
          'Wikimedia Commons Contributor';
        const license =
          stripHtml(ext.LicenseShortName?.value) ||
          stripHtml(ext.UsageTerms?.value) ||
          'CC BY-SA';
        const meta: CommonsImageMeta = {
          title: page.title,
          thumbUrl: ii.thumburl || ii.url,
          originalUrl: ii.url,
          descriptionUrl:
            ii.descriptionurl ||
            `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
          width: ii.width || 1280,
          height: ii.height || 853,
          mime: ii.mime || 'image/jpeg',
          author,
          license,
        };
        result[page.title] = meta;
        const origKey = normalizedMap[page.title];
        if (origKey) {
          result[origKey] = meta;
        }
      }
      break;
    }
    if (i + batchSize < missingTitles.length) {
      await sleep(450);
    }
  }

  try {
    fs.writeFileSync(cachePath, JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    // ignore cache write issues
  }

  return result;
}

async function downloadImageWithRetry(
  meta: CommonsImageMeta,
  destPath: string
): Promise<void> {
  if (isValidImageFile(destPath)) {
    return;
  }

  const urlsToTry = Array.from(new Set([meta.thumbUrl, meta.originalUrl].filter(Boolean)));
  let lastErr: Error | null = null;

  for (const downloadUrl of urlsToTry) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        const res = await fetch(downloadUrl, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8',
          },
        });

        if (res.status === 429 || res.status >= 500) {
          const waitMs = 900 * attempt;
          await sleep(waitMs);
          continue;
        }

        if (!res.ok) {
          throw new Error(`HTTP ${res.status} on ${downloadUrl}`);
        }

        const arrayBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        if (buf.length < 5000) {
          throw new Error(`Downloaded payload too small (${buf.length} bytes)`);
        }

        fs.writeFileSync(destPath, buf);
        if (!isValidImageFile(destPath)) {
          fs.unlinkSync(destPath);
          throw new Error(`Invalid image magic bytes for ${destPath}`);
        }
        await sleep(280);
        return;
      } catch (err: any) {
        lastErr = err;
        await sleep(500 * attempt);
      }
    }
  }

  throw lastErr || new Error(`Failed to download ${meta.title}`);
}

async function main() {
  const rootDir = process.cwd();
  const dbPath = path.join(rootDir, 'database.sqlite');
  const mediaDir = path.join(rootDir, 'public', 'uploads', 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  console.log(`[Seeder]Validating catalog size: ${CAMPOS_36_VERIFIED_SPOTS.length} spots`);
  if (CAMPOS_36_VERIFIED_SPOTS.length !== 36) {
    throw new Error(`Expected exactly 36 spots, found ${CAMPOS_36_VERIFIED_SPOTS.length}`);
  }

  // Gather all unique Wikimedia Commons titles
  const allTitles = Array.from(
    new Set(CAMPOS_36_VERIFIED_SPOTS.flatMap((s) => s.commonsFiles))
  );
  console.log(`[Seeder] Total unique Wikimedia Commons photograph titles: ${allTitles.length}`);

  const metaMap = await fetchCommonsMetadataMap(allTitles);

  let downloadedCount = 0;
  let cachedOnDiskCount = 0;

  // Prepare per-spot media records
  const spotMediaMap = new Map<
    string,
    {
      mainImageUrl: string;
      mainImageSource: string;
      mainImageRights: string;
      galleryUrls: string[];
      galleryMetadata: Array<{
        url: string;
        source: string;
        rights: string;
        caption: string;
      }>;
    }
  >();

  for (const spot of CAMPOS_36_VERIFIED_SPOTS) {
    const slug = spot.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const galleryUrls: string[] = [];
    const galleryMetadata: Array<{
      url: string;
      source: string;
      rights: string;
      caption: string;
    }> = [];

    for (let idx = 0; idx < spot.commonsFiles.length; idx++) {
      const fileTitle = spot.commonsFiles[idx];
      const meta = metaMap[fileTitle];
      if (!meta) {
        throw new Error(`Missing Wikimedia Commons metadata for "${fileTitle}" (spot: ${spot.id})`);
      }

      const fileName = `media_spot_${slug}_${idx + 1}.jpg`;
      const diskPath = path.join(mediaDir, fileName);
      const appUrl = `/api/media/${fileName}`;

      const existedBefore = isValidImageFile(diskPath);
      await downloadImageWithRetry(meta, diskPath);
      if (existedBefore) {
        cachedOnDiskCount++;
      } else {
        downloadedCount++;
      }

      const sourceStr = `Wikimedia Commons — ${meta.descriptionUrl}`;
      const rightsStr = `Foto: ${meta.author} · Licença: ${meta.license}`;

      galleryUrls.push(appUrl);
      galleryMetadata.push({
        url: appUrl,
        source: sourceStr,
        rights: rightsStr,
        caption: `${spot.name} (${spot.neighborhood}, Campos do Jordão - SP)`,
      });
    }

    spotMediaMap.set(spot.id, {
      mainImageUrl: galleryUrls[0],
      mainImageSource: galleryMetadata[0].source,
      mainImageRights: galleryMetadata[0].rights,
      galleryUrls,
      galleryMetadata,
    });
  }

  console.log(
    `[Seeder] Photos ready in /public/uploads/media/: ${downloadedCount} newly downloaded, ${cachedOnDiskCount} already verified on disk (${downloadedCount + cachedOnDiskCount} total).`
  );

  // Open SQLite database and ensure all 30-field columns exist
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');

  const extraColumns: Array<[string, string]> = [
    ['short_summary', 'TEXT'],
    ['opening_days', 'TEXT'],
    ['entry_fee', 'TEXT'],
    ['website', 'TEXT'],
    ['phone', 'TEXT'],
    ['instagram', 'TEXT'],
    ['accessibility_info', 'TEXT'],
    ['visitation_status', "TEXT DEFAULT 'open'"],
    ['info_source', 'TEXT'],
    ['last_verified_at', 'TEXT'],
    ['publish_status', "TEXT DEFAULT 'published'"],
    ['image_source', 'TEXT'],
    ['image_rights', 'TEXT'],
    ['gallery_metadata', 'TEXT'],
    ['catalog_version', 'INTEGER DEFAULT 2'],
    ['popular_name', 'TEXT'],
    ['history_context', 'TEXT'],
    ['neighborhood', 'TEXT'],
    ['free_entry_info', 'TEXT'],
    ['parking_info', 'TEXT'],
    ['average_visit_duration', 'TEXT'],
    ['visitor_recommendations', 'TEXT'],
    ['important_notes', 'TEXT'],
    ['city', "TEXT DEFAULT 'Campos do Jordão'"],
    ['state', "TEXT DEFAULT 'SP'"],
  ];

  for (const [col, colType] of extraColumns) {
    try {
      db.exec(`ALTER TABLE spots ADD COLUMN ${col} ${colType}`);
    } catch {
      // Column already exists
    }
  }

  const upsertStmt = db.prepare(`
    INSERT INTO spots (
      id,
      name,
      popular_name,
      short_name,
      category,
      category_label,
      rating,
      review_count,
      hours,
      opening_days,
      entry_fee,
      free_entry_info,
      parking_info,
      average_visit_duration,
      duration_minutes,
      short_summary,
      description,
      history_context,
      image,
      image_source,
      image_rights,
      gallery,
      gallery_metadata,
      address,
      neighborhood,
      city,
      state,
      lat,
      lng,
      website,
      phone,
      instagram,
      accessibility_info,
      visitor_recommendations,
      important_notes,
      visitation_status,
      info_source,
      last_verified_at,
      publish_status,
      catalog_version,
      is_verified,
      is_active,
      tourist_tip,
      updated_at
    ) VALUES (
      @id,
      @name,
      @popular_name,
      @short_name,
      @category,
      @category_label,
      @rating,
      @review_count,
      @hours,
      @opening_days,
      @entry_fee,
      @free_entry_info,
      @parking_info,
      @average_visit_duration,
      @duration_minutes,
      @short_summary,
      @description,
      @history_context,
      @image,
      @image_source,
      @image_rights,
      @gallery,
      @gallery_metadata,
      @address,
      @neighborhood,
      @city,
      @state,
      @lat,
      @lng,
      @website,
      @phone,
      @instagram,
      @accessibility_info,
      @visitor_recommendations,
      @important_notes,
      @visitation_status,
      @info_source,
      @last_verified_at,
      @publish_status,
      @catalog_version,
      @is_verified,
      @is_active,
      @tourist_tip,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      popular_name = excluded.popular_name,
      short_name = excluded.short_name,
      category = excluded.category,
      category_label = excluded.category_label,
      hours = excluded.hours,
      opening_days = excluded.opening_days,
      entry_fee = excluded.entry_fee,
      free_entry_info = excluded.free_entry_info,
      parking_info = excluded.parking_info,
      average_visit_duration = excluded.average_visit_duration,
      duration_minutes = excluded.duration_minutes,
      short_summary = excluded.short_summary,
      description = excluded.description,
      history_context = excluded.history_context,
      image = excluded.image,
      image_source = excluded.image_source,
      image_rights = excluded.image_rights,
      gallery = excluded.gallery,
      gallery_metadata = excluded.gallery_metadata,
      address = excluded.address,
      neighborhood = excluded.neighborhood,
      city = excluded.city,
      state = excluded.state,
      lat = excluded.lat,
      lng = excluded.lng,
      website = excluded.website,
      phone = excluded.phone,
      instagram = excluded.instagram,
      accessibility_info = excluded.accessibility_info,
      visitor_recommendations = excluded.visitor_recommendations,
      important_notes = excluded.important_notes,
      visitation_status = excluded.visitation_status,
      info_source = excluded.info_source,
      last_verified_at = excluded.last_verified_at,
      publish_status = excluded.publish_status,
      catalog_version = excluded.catalog_version,
      is_verified = excluded.is_verified,
      is_active = excluded.is_active,
      tourist_tip = excluded.tourist_tip,
      updated_at = CURRENT_TIMESTAMP
  `);

  const validIds = CAMPOS_36_VERIFIED_SPOTS.map((s) => s.id);
  const placeholders = validIds.map(() => '?').join(',');
  const deleteStaleStmt = db.prepare(`DELETE FROM spots WHERE id NOT IN (${placeholders})`);

  const seedTransaction = db.transaction(() => {
    deleteStaleStmt.run(...validIds);
    try {
      db.prepare(
        `DELETE FROM push_alerts WHERE spot_id IS NOT NULL AND spot_id NOT IN (${placeholders})`
      ).run(...validIds);
    } catch {
      // push_alerts table may not exist yet
    }

    for (const spot of CAMPOS_36_VERIFIED_SPOTS) {
      const media = spotMediaMap.get(spot.id)!;
      upsertStmt.run({
        id: spot.id,
        name: spot.name,
        popular_name: spot.popularName,
        short_name: spot.shortName,
        category: spot.category,
        category_label: spot.categoryLabel,
        rating: 4.8,
        review_count: 0,
        hours: spot.hours,
        opening_days: spot.openingDays,
        entry_fee: spot.entryFee,
        free_entry_info: spot.freeEntryInfo,
        parking_info: spot.parkingInfo,
        average_visit_duration: spot.averageVisitDuration,
        duration_minutes: spot.durationMinutes,
        short_summary: spot.shortSummary,
        description: spot.description,
        history_context: spot.historyContext,
        image: media.mainImageUrl,
        image_source: media.mainImageSource,
        image_rights: media.mainImageRights,
        gallery: JSON.stringify(media.galleryUrls),
        gallery_metadata: JSON.stringify(media.galleryMetadata),
        address: spot.address,
        neighborhood: spot.neighborhood,
        city: 'Campos do Jordão',
        state: 'SP',
        lat: spot.lat,
        lng: spot.lng,
        website: spot.website,
        phone: spot.phone,
        instagram: spot.instagram,
        accessibility_info: spot.accessibilityInfo,
        visitor_recommendations: spot.visitorRecommendations,
        important_notes: spot.importantNotes,
        visitation_status: spot.visitationStatus,
        info_source: spot.infoSource,
        last_verified_at: spot.lastVerifiedAt,
        publish_status: spot.publishStatus,
        catalog_version: 2,
        is_verified: 1,
        is_active: 1,
        tourist_tip: spot.touristTip,
      });
    }
  });

  seedTransaction();

  const stats = db
    .prepare(
      `SELECT
        COUNT(*) as total,
        COUNT(DISTINCT id) as distinct_ids,
        COUNT(DISTINCT name) as distinct_names,
        COUNT(DISTINCT (lat || ',' || lng)) as distinct_coords,
        SUM(CASE WHEN publish_status = 'published' THEN 1 ELSE 0 END) as published_count
       FROM spots`
    )
    .get() as any;

  const categoryBreakdown = db
    .prepare(
      `SELECT category, category_label, COUNT(*) as count
       FROM spots
       GROUP BY category, category_label
       ORDER BY count DESC`
    )
    .all() as any[];

  db.close();

  console.log('[Seeder] Database verification summary:', JSON.stringify(stats));
  console.log('[Seeder] Category breakdown:', JSON.stringify(categoryBreakdown));
}

main().catch((err) => {
  console.error('[Seeder] Fatal error:', err);
  process.exit(1);
});
