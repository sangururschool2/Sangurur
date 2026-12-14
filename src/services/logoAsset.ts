import { SCHOOL_LOGO_SRC } from '../components/common/SchoolLogo';

export const CAMARA_LOGO_SRC = '/assets/camara_education_logo.png';

let cachedDataUrl: string | null = null;
let cachedBuffer: ArrayBuffer | null = null;
let pendingDataUrlPromise: Promise<string | null> | null = null;
let pendingBufferPromise: Promise<ArrayBuffer | null> | null = null;

let cachedCamaraDataUrl: string | null = null;
let pendingCamaraDataUrlPromise: Promise<string | null> | null = null;

async function fetchImageAsDataUrl(src: string): Promise<string | null> {
  try {
    const response = await fetch(src, { cache: 'force-cache' });
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function getSchoolLogoArrayBuffer(): Promise<ArrayBuffer | null> {
  if (cachedBuffer) return cachedBuffer;
  if (pendingBufferPromise) return pendingBufferPromise;

  pendingBufferPromise = (async () => {
    try {
      const response = await fetch(SCHOOL_LOGO_SRC, { cache: 'force-cache' });
      if (!response.ok) return null;
      const buf = await response.arrayBuffer();
      cachedBuffer = buf;
      return buf;
    } catch {
      return null;
    } finally {
      pendingBufferPromise = null;
    }
  })();

  return pendingBufferPromise;
}

export async function getSchoolLogoDataUrl(): Promise<string | null> {
  if (cachedDataUrl) return cachedDataUrl;
  if (pendingDataUrlPromise) return pendingDataUrlPromise;

  pendingDataUrlPromise = (async () => {
    const dataUrl = await fetchImageAsDataUrl(SCHOOL_LOGO_SRC);
    if (dataUrl) cachedDataUrl = dataUrl;
    pendingDataUrlPromise = null;
    return dataUrl;
  })();

  return pendingDataUrlPromise;
}

export async function getCamaraLogoDataUrl(): Promise<string | null> {
  if (cachedCamaraDataUrl) return cachedCamaraDataUrl;
  if (pendingCamaraDataUrlPromise) return pendingCamaraDataUrlPromise;

  pendingCamaraDataUrlPromise = (async () => {
    const dataUrl = await fetchImageAsDataUrl(CAMARA_LOGO_SRC);
    if (dataUrl) cachedCamaraDataUrl = dataUrl;
    pendingCamaraDataUrlPromise = null;
    return dataUrl;
  })();

  return pendingCamaraDataUrlPromise;
}

if (typeof window !== 'undefined') {
  getSchoolLogoDataUrl().catch(() => {});
  getCamaraLogoDataUrl().catch(() => {});
}

