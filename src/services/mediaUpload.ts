/**
 * Monvian Media Upload Service (Cloudinary Backend Proxy)
 * Optimizes images to WebP client-side and uploads strictly through authenticated
 * server-side Cloudinary endpoints (/api/admin/upload or /api/upload).
 * Never exposes Cloudinary credentials to the frontend and never writes Base64 to Firestore.
 */

export interface ImageUploadOptions {
  maxDimension?: number;
  quality?: number;
  filename?: string;
}

export async function optimizeImageToWebP(
  fileOrDataUrl: File | string,
  options: ImageUploadOptions = {}
): Promise<{ blob: Blob; contentType: string; ext: string }> {
  const maxDimension = options.maxDimension ?? 1280;
  const quality = options.quality ?? 0.82;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (fileOrDataUrl instanceof File) {
      return {
        blob: fileOrDataUrl,
        contentType: fileOrDataUrl.type || 'image/jpeg',
        ext: fileOrDataUrl.name.split('.').pop() || 'jpg',
      };
    }
    throw new Error('Image optimization requires a browser context');
  }

  if (fileOrDataUrl instanceof File) {
    if (fileOrDataUrl.type.startsWith('video/') || fileOrDataUrl.type === 'image/svg+xml') {
      return {
        blob: fileOrDataUrl,
        contentType: fileOrDataUrl.type,
        ext: fileOrDataUrl.name.split('.').pop() || 'bin',
      };
    }
  }

  const objectUrl =
    fileOrDataUrl instanceof File ? URL.createObjectURL(fileOrDataUrl) : fileOrDataUrl;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem para otimização'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDimension) / width));
        width = maxDimension;
      } else {
        width = Math.max(1, Math.round((width * maxDimension) / height));
        height = maxDimension;
      }
    }

    const encodeAtScale = async (targetW: number, targetH: number, q: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Contexto 2D indisponível');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const webpBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/webp', q);
      });
      if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
        return { blob: webpBlob, contentType: 'image/webp', ext: 'webp' };
      }

      const jpegBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', Math.min(0.88, q + 0.04));
      });
      if (jpegBlob && jpegBlob.size > 0) {
        return { blob: jpegBlob, contentType: 'image/jpeg', ext: 'jpg' };
      }
      return null;
    };

    let encoded = await encodeAtScale(width, height, quality);
    if (encoded && encoded.blob.size > 480 * 1024) {
      const ratio = Math.min(1, 960 / Math.max(width, height));
      const compactW = Math.max(1, Math.round(width * ratio));
      const compactH = Math.max(1, Math.round(height * ratio));
      const reEncoded = await encodeAtScale(compactW, compactH, Math.min(0.72, quality));
      if (reEncoded && reEncoded.blob.size < encoded.blob.size) {
        encoded = reEncoded;
      }
    }

    if (encoded) {
      return encoded;
    }

    if (fileOrDataUrl instanceof File) {
      return {
        blob: fileOrDataUrl,
        contentType: fileOrDataUrl.type || 'image/jpeg',
        ext: fileOrDataUrl.name.split('.').pop() || 'jpg',
      };
    }

    throw new Error('Falha ao gerar imagem otimizada');
  } finally {
    if (fileOrDataUrl instanceof File) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao converter imagem'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Optimizes (WebP + resize) and uploads an image or video via the Monvian backend Cloudinary proxy.
 */
export async function uploadMediaToCloudinary(
  fileOrDataUrl: File | string,
  folder = 'spots',
  options: ImageUploadOptions = {}
): Promise<string | null> {
  const defaultMaxDim = folder === 'avatars' ? 512 : 1280;
  let blob: Blob;
  let contentType = 'image/webp';
  let ext = 'webp';

  try {
    const optimized = await optimizeImageToWebP(fileOrDataUrl, {
      maxDimension: options.maxDimension ?? defaultMaxDim,
      quality: options.quality ?? 0.82,
      filename: options.filename,
    });
    blob = optimized.blob;
    contentType = optimized.contentType;
    ext = optimized.ext;
  } catch {
    if (fileOrDataUrl instanceof File) {
      blob = fileOrDataUrl;
      contentType = fileOrDataUrl.type || 'image/jpeg';
      ext = fileOrDataUrl.name.split('.').pop() || 'jpg';
    } else if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')) {
      const match = fileOrDataUrl.match(/^data:(image|video)\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) return null;
      contentType = `${match[1]}/${match[2]}`;
      ext = match[2] === 'jpeg' ? 'jpg' : match[2];
      const byteCharacters = atob(match[3]);
      const bytes = new Uint8Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        bytes[i] = byteCharacters.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: contentType });
    } else {
      return null;
    }
  }

  const dataUrl = await blobToDataUrl(blob);
  const { getFreshAdminAuthHeaders } = await import('../utils/adminAuthHeaders');
  const authHeaders = await getFreshAdminAuthHeaders();
  const isAdminFolder = folder === 'spots' || folder === 'itineraries';
  const endpoint = isAdminFolder ? '/api/admin/upload' : '/api/upload';

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      imageBase64: dataUrl,
      folder,
      filename: options.filename || `upload.${ext}`,
    }),
  });
  const json = await res.json().catch(() => null);
  if (res.ok && json?.success && typeof json.url === 'string' && !json.url.startsWith('data:')) {
    return json.url;
  }

  if (json?.error) {
    throw new Error(String(json.error));
  }

  if (json?.code === 'CLOUDINARY_NOT_CONFIGURED' || res.status === 503 || res.status === 401 || res.status === 403) {
    throw new Error(
      'Upload indisponível: verifique sua autenticação de administrador ou as variáveis do Cloudinary no servidor.'
    );
  }

  return null;
}

/**
 * Deletes an uploaded local persistent media file (/api/media/media_...) or Cloudinary asset
 * through the authenticated admin delete endpoint.
 */
export async function deleteUploadedMedia(url: string): Promise<boolean> {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  const isLocalMedia = /^\/api\/media\/media_[a-zA-Z0-9_-]+\.(webp|jpg|jpeg|png|gif|avif)$/.test(trimmed);
  if (!isLocalMedia) return false;

  try {
    const { getFreshAdminAuthHeaders } = await import('../utils/adminAuthHeaders');
    const authHeaders = await getFreshAdminAuthHeaders();
    const res = await fetch('/api/admin/upload/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ url: trimmed }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

