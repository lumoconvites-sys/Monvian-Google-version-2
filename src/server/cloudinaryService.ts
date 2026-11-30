import crypto from 'crypto';

/**
 * MONVIAN — CLOUDINARY PERSISTENT MEDIA SERVICE (Backend-Only)
 *
 * Strictly server-side: reads credentials exclusively from process.env:
 *   - CLOUDINARY_CLOUD_NAME
 *   - CLOUDINARY_API_KEY
 *   - CLOUDINARY_API_SECRET
 *   (or optional CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>)
 *
 * Security & Cost Control:
 *   - NEVER exposes API secrets to the frontend.
 *   - NEVER invents mock credentials or returns fake upload URLs.
 *   - NEVER writes Base64 image data into Firestore documents.
 *   - Enforces MIME allowlist, file size caps, and automatic optimization
 *     (`f_auto,q_auto`) to protect Cloudinary's free tier (25 credits/month).
 */

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export interface CloudinaryUploadInput {
  buffer: Buffer;
  mimeType: string;
  folder?: string;
  publicIdHint?: string;
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  resourceType: 'image' | 'video';
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const FOLDER_MAP: Record<string, string> = {
  spots: 'monvian/spots',
  itineraries: 'monvian/itineraries',
  posts: 'monvian/posts',
  stories: 'monvian/stories',
  avatars: 'monvian/avatars',
  media: 'monvian/media',
};

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB

function cleanEnvValue(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export function resolveCloudinaryConfig(): CloudinaryConfig | null {
  let cloudName = cleanEnvValue(
    process.env.CLOUDINARY_CLOUD_NAME ||
      process.env.VITE_CLOUDINARY_CLOUD_NAME ||
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
  );
  let apiKey = cleanEnvValue(
    process.env.CLOUDINARY_API_KEY ||
      process.env.VITE_CLOUDINARY_API_KEY ||
      process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY
  );
  let apiSecret = cleanEnvValue(
    process.env.CLOUDINARY_API_SECRET ||
      process.env.VITE_CLOUDINARY_API_SECRET
  );

  const rawCloudinaryUrl = cleanEnvValue(process.env.CLOUDINARY_URL);
  if ((!cloudName || !apiKey || !apiSecret) && rawCloudinaryUrl) {
    try {
      const parsed = new URL(rawCloudinaryUrl);
      if (parsed.protocol === 'cloudinary:') {
        cloudName = cloudName || decodeURIComponent(parsed.hostname || '');
        apiKey = apiKey || decodeURIComponent(parsed.username || '');
        apiSecret = apiSecret || decodeURIComponent(parsed.password || '');
      }
    } catch {
      // Ignore malformed CLOUDINARY_URL; treated as unconfigured below
    }
  }

  // Handle full cloudinary:// URL accidentally pasted into one of the individual env vars
  for (const candidate of [cloudName, apiKey, apiSecret]) {
    if (candidate.startsWith('cloudinary://')) {
      try {
        const parsed = new URL(candidate);
        cloudName = decodeURIComponent(parsed.hostname || '');
        apiKey = decodeURIComponent(parsed.username || '');
        apiSecret = decodeURIComponent(parsed.password || '');
        break;
      } catch {}
    }
  }

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }

  // Auto-heal if the user accidentally swapped the 15-digit numeric API Key and the 27-char alphanumeric API Secret
  const isKeyNumeric = /^\d{10,25}$/.test(apiKey);
  const isSecretNumeric = /^\d{10,25}$/.test(apiSecret);
  if (!isKeyNumeric && isSecretNumeric) {
    const tmp = apiKey;
    apiKey = apiSecret;
    apiSecret = tmp;
  }

  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured(): boolean {
  return resolveCloudinaryConfig() !== null;
}

export function getCloudinaryStatus(): {
  configured: boolean;
  missingVars: string[];
  cloudNameConfigured: boolean;
  apiKeyLooksNumeric?: boolean;
  diagnosticHint?: string;
} {
  const cfg = resolveCloudinaryConfig();
  const missingVars: string[] = [];
  if (!cfg) {
    if (
      !cleanEnvValue(
        process.env.CLOUDINARY_CLOUD_NAME ||
          process.env.VITE_CLOUDINARY_CLOUD_NAME ||
          process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
      )
    ) {
      missingVars.push('CLOUDINARY_CLOUD_NAME');
    }
    if (
      !cleanEnvValue(
        process.env.CLOUDINARY_API_KEY ||
          process.env.VITE_CLOUDINARY_API_KEY ||
          process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY
      )
    ) {
      missingVars.push('CLOUDINARY_API_KEY');
    }
    if (
      !cleanEnvValue(
        process.env.CLOUDINARY_API_SECRET || process.env.VITE_CLOUDINARY_API_SECRET
      )
    ) {
      missingVars.push('CLOUDINARY_API_SECRET');
    }
  }
  const apiKeyLooksNumeric = cfg ? /^\d{10,25}$/.test(cfg.apiKey) : false;
  return {
    configured: cfg !== null,
    missingVars,
    cloudNameConfigured: Boolean(cfg?.cloudName),
    apiKeyLooksNumeric,
    diagnosticHint:
      cfg && !apiKeyLooksNumeric
        ? 'CLOUDINARY_API_KEY deve ser o número de 15 dígitos do Cloudinary (ex: 123456789012345), não o API Secret alfanumérico.'
        : undefined,
  };
}

function sanitizeFolder(raw?: string): string {
  const clean = String(raw || 'media')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return FOLDER_MAP[clean] || 'monvian/media';
}

function sanitizePublicId(raw?: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (cleaned) return `${cleaned}-${Date.now().toString(36)}`;
  return `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function signCloudinaryParams(params: Record<string, string>, apiSecret: string): string {
  const sortedKeys = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort();
  const toSign = sortedKeys.map((k) => `${k}=${params[k]}`).join('&') + apiSecret;
  return crypto.createHash('sha1').update(toSign).digest('hex');
}

/**
 * Injects automatic delivery optimization (`f_auto,q_auto`) into Cloudinary image URLs
 * so all delivered images use modern formats (WebP/AVIF) and low bandwidth on the free tier.
 */
export function buildOptimizedCloudinaryUrl(secureUrl: string, resourceType: 'image' | 'video'): string {
  if (!secureUrl || resourceType !== 'image') return secureUrl;
  if (secureUrl.includes('/image/upload/f_auto')) return secureUrl;
  return secureUrl.replace('/image/upload/', '/image/upload/f_auto,q_auto,c_limit,w_1600/');
}

export async function uploadBufferToCloudinary(
  input: CloudinaryUploadInput
): Promise<CloudinaryUploadResult> {
  const cfg = resolveCloudinaryConfig();
  if (!cfg) {
    const status = getCloudinaryStatus();
    const err: any = new Error(
      `Cloudinary não configurado no servidor. Defina as variáveis de ambiente: ${status.missingVars.join(', ')}.`
    );
    err.code = 'CLOUDINARY_NOT_CONFIGURED';
    err.statusCode = 503;
    err.missingVars = status.missingVars;
    throw err;
  }

  const normalizedMime = String(input.mimeType || '').trim().toLowerCase();
  const isImage = ALLOWED_IMAGE_MIMES.has(normalizedMime);
  const isVideo = ALLOWED_VIDEO_MIMES.has(normalizedMime);

  if (!isImage && !isVideo) {
    const err: any = new Error(`Formato de mídia não suportado: ${normalizedMime || 'desconhecido'}.`);
    err.code = 'UNSUPPORTED_MEDIA_TYPE';
    err.statusCode = 400;
    throw err;
  }

  const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (!input.buffer || input.buffer.length === 0) {
    const err: any = new Error('Arquivo de mídia vazio.');
    err.code = 'EMPTY_FILE';
    err.statusCode = 400;
    throw err;
  }
  if (input.buffer.length > maxBytes) {
    const err: any = new Error(
      `Arquivo muito grande (${(input.buffer.length / (1024 * 1024)).toFixed(1)} MB). Limite: ${
        maxBytes / (1024 * 1024)
      } MB.`
    );
    err.code = 'FILE_TOO_LARGE';
    err.statusCode = 413;
    throw err;
  }

  const resourceType: 'image' | 'video' = isVideo ? 'video' : 'image';
  const folder = sanitizeFolder(input.folder);
  const publicId = sanitizePublicId(input.publicIdHint);
  const timestamp = String(Math.floor(Date.now() / 1000));

  const signedParams: Record<string, string> = {
    folder,
    public_id: publicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signedParams, cfg.apiSecret);

  const form = new FormData();
  const blob = new Blob([new Uint8Array(input.buffer)], { type: normalizedMime });
  form.append('file', blob, `${publicId}.${normalizedMime.split('/')[1] || 'bin'}`);
  form.append('api_key', cfg.apiKey);
  form.append('timestamp', timestamp);
  form.append('folder', folder);
  form.append('public_id', publicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/upload`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    body: form,
  });

  const payload: any = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.secure_url) {
    const err: any = new Error(
      payload?.error?.message || `Falha ao enviar mídia para Cloudinary (HTTP ${resp.status}).`
    );
    err.code = 'CLOUDINARY_UPLOAD_FAILED';
    err.statusCode = resp.status >= 400 && resp.status < 600 ? resp.status : 502;
    throw err;
  }

  return {
    secureUrl: buildOptimizedCloudinaryUrl(String(payload.secure_url), resourceType),
    publicId: String(payload.public_id || `${folder}/${publicId}`),
    format: String(payload.format || ''),
    bytes: Number(payload.bytes || input.buffer.length),
    width: typeof payload.width === 'number' ? payload.width : undefined,
    height: typeof payload.height === 'number' ? payload.height : undefined,
    resourceType,
  };
}

/**
 * Parses a base64 / data-URI upload payload safely on the server and forwards directly to Cloudinary.
 */
export async function uploadBase64ToCloudinary(params: {
  base64Data: string;
  mimeType?: string;
  folder?: string;
  publicIdHint?: string;
}): Promise<CloudinaryUploadResult> {
  const raw = String(params.base64Data || '').trim();
  const dataUriMatch = raw.match(/^data:([^;]+);base64,(.+)$/i);
  const resolvedMime = (dataUriMatch ? dataUriMatch[1] : params.mimeType || 'image/webp').trim().toLowerCase();
  const cleanB64 = (dataUriMatch ? dataUriMatch[2] : raw).replace(/\s+/g, '');
  const buffer = Buffer.from(cleanB64, 'base64');

  return uploadBufferToCloudinary({
    buffer,
    mimeType: resolvedMime,
    folder: params.folder,
    publicIdHint: params.publicIdHint,
  });
}

export interface CloudinaryDeleteResult {
  publicId: string;
  result: string;
  deleted: boolean;
}

/**
 * Controlled deletion of a Cloudinary asset strictly confined to the `monvian/` folder namespace.
 * Requires valid server-side Cloudinary credentials; never exposes API secrets to the client.
 */
export async function deleteFromCloudinary(params: {
  publicId: string;
  resourceType?: 'image' | 'video';
}): Promise<CloudinaryDeleteResult> {
  const cfg = resolveCloudinaryConfig();
  if (!cfg) {
    const status = getCloudinaryStatus();
    const err: any = new Error(
      `Cloudinary não configurado no servidor. Defina as variáveis de ambiente: ${status.missingVars.join(', ')}.`
    );
    err.code = 'CLOUDINARY_NOT_CONFIGURED';
    err.statusCode = 503;
    err.missingVars = status.missingVars;
    throw err;
  }

  const publicId = String(params.publicId || '').trim();
  if (!publicId || !publicId.startsWith('monvian/') || !/^[a-zA-Z0-9/_-]{6,220}$/.test(publicId)) {
    const err: any = new Error(
      'publicId inválido. Apenas arquivos dentro do namespace controlado monvian/* podem ser excluídos.'
    );
    err.code = 'INVALID_PUBLIC_ID';
    err.statusCode = 400;
    throw err;
  }

  const resourceType: 'image' | 'video' = params.resourceType === 'video' ? 'video' : 'image';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signedParams: Record<string, string> = {
    invalidate: 'true',
    public_id: publicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signedParams, cfg.apiSecret);

  const form = new FormData();
  form.append('public_id', publicId);
  form.append('invalidate', 'true');
  form.append('api_key', cfg.apiKey);
  form.append('timestamp', timestamp);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/destroy`;
  const resp = await fetch(endpoint, { method: 'POST', body: form });
  const payload: any = await resp.json().catch(() => null);

  if (!resp.ok || !payload) {
    const err: any = new Error(
      payload?.error?.message || `Falha ao excluir mídia no Cloudinary (HTTP ${resp.status}).`
    );
    err.code = 'CLOUDINARY_DELETE_FAILED';
    err.statusCode = resp.status >= 400 && resp.status < 600 ? resp.status : 502;
    throw err;
  }

  const resultStr = String(payload.result || 'unknown');
  return {
    publicId,
    result: resultStr,
    deleted: resultStr === 'ok',
  };
}

