import { URL } from './urls';

export type PhotoSize = { width: number; height: number };
export type LoadedPhoto = PhotoSize & { uri: string; mimeType?: string };

export function highResPhotoVariants(uri: string): string[] {
  const upgrades: string[] = [];
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.toLowerCase();

    // Phys.org RSS feeds only ship tiny /csz/news/tmb/ thumbnails; their CDN serves 800px and full-res hires at sibling paths.
    if (
      host === 'scx1.b-cdn.net' ||
      host === 'scx2.b-cdn.net' ||
      host === 'phys.org' ||
      host.endsWith('.phys.org')
    ) {
      const physMatch = parsed.pathname.match(/^\/csz\/news\/(?:tmb|\d+a?)\/(.+)$/i);
      if (physMatch?.[1]) {
        const assetPath = physMatch[1];
        upgrades.push(`https://scx2.b-cdn.net/gfx/news/hires/${assetPath}`);
        upgrades.push(`https://scx1.b-cdn.net/csz/news/800a/${assetPath}`);
      }
    }

    // WordPress & common CMS feeds often embed cropped -150x150 / -300x200 thumbnails; try the original upload first.
    const wpThumb = parsed.pathname.match(/^(.+)-(\d{2,3})x(\d{2,3})(\.(?:jpe?g|png|webp))$/i);
    if (wpThumb && (Number(wpThumb[2]) <= 480 || Number(wpThumb[3]) <= 480)) {
      const full = new URL(parsed.href);
      full.pathname = `${wpThumb[1]}${wpThumb[4]}`;
      upgrades.push(full.href);
    }

    // CDN resize query params (w=150, width=300, resize=300,200)
    const widthParam = parsed.searchParams.get('w') ?? parsed.searchParams.get('width');
    if (widthParam && /^\d+$/.test(widthParam) && Number(widthParam) > 0 && Number(widthParam) <= 480) {
      const larger = new URL(parsed.href);
      if (larger.searchParams.has('w')) larger.searchParams.set('w', '1200');
      if (larger.searchParams.has('width')) larger.searchParams.set('width', '1200');
      upgrades.push(larger.href);
    }
    const resizeParam = parsed.searchParams.get('resize');
    if (resizeParam) {
      const resizeMatch = resizeParam.match(/^(\d+),(\d+)$/);
      if (resizeMatch && (Number(resizeMatch[1]) <= 480 || Number(resizeMatch[2]) <= 480)) {
        const larger = new URL(parsed.href);
        larger.searchParams.delete('resize');
        upgrades.push(larger.href);
      }
    }
  } catch {
    return [uri];
  }
  return [...new Set([...upgrades, uri])];
}

export function expandHighResCandidates(uris: string[]): string[] {
  const expanded: string[] = [];
  const originals: string[] = [];
  for (const uri of uris) {
    const variants = highResPhotoVariants(uri);
    for (const variant of variants) {
      if (variant === uri) originals.push(variant);
      else expanded.push(variant);
    }
  }
  return [...new Set([...expanded, ...originals])];
}

export function photoQuality(size: PhotoSize, card: PhotoSize, viewer: PhotoSize) {
  if (size.width <= 2 || size.height <= 2 || !Number.isFinite(size.width * size.height)) return 0;
  // Cover needs both axes to fit; contain needs only its limiting axis to fit.
  const cardQuality = Math.min(size.width / card.width, size.height / card.height);
  const viewerQuality = Math.max(size.width / viewer.width, size.height / viewer.height);
  return Math.min(cardQuality, viewerQuality);
}

export function preferPhoto(
  current: LoadedPhoto | undefined,
  candidate: LoadedPhoto,
  card: PhotoSize,
  viewer: PhotoSize,
) {
  const quality = photoQuality(candidate, card, viewer);
  return quality > (current ? photoQuality(current, card, viewer) : 0) ? candidate : current;
}

export function photoIdentityKey(uri: string): string {
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.toLowerCase();

    // All YouTube thumbnail resolutions (maxresdefault, sddefault, hqdefault, mqdefault, default, 0..3)
    // represent the exact same single thumbnail for a video.
    if (host.endsWith('ytimg.com') || host.endsWith('youtube.com')) {
      const ytMatch = parsed.pathname.match(/\/(?:vi|vi_webp)\/([^/]+)\//i);
      if (ytMatch?.[1]) return `yt:${ytMatch[1]}`;
    }

    // Phys.org CDN variants (/csz/news/tmb/..., /csz/news/800a/..., /gfx/news/hires/...)
    if (
      host === 'scx1.b-cdn.net' ||
      host === 'scx2.b-cdn.net' ||
      host === 'phys.org' ||
      host.endsWith('.phys.org')
    ) {
      const physMatch = parsed.pathname.match(
        /^\/(?:csz|gfx)\/news\/(?:tmb|hires|\d+a?)\/(.+)$/i,
      );
      if (physMatch?.[1]) return `phys:${physMatch[1].toLowerCase()}`;
    }

    const file = parsed.pathname.split('/').pop() ?? parsed.pathname;
    const normalizedFile = file
      .toLowerCase()
      .replace(/\.(?:jpe?g|png|webp|avif|gif)$/i, '')
      .replace(/(?:[-_]\d{2,4}x\d{2,4}|[-_](?:scaled|thumb|thumbnail|small|medium|large|orig|original|pillars|article|preview|\d{3,4}w?))+$/i, '');

    return `${host}:${normalizedFile || parsed.pathname.toLowerCase()}`;
  } catch {
    return uri;
  }
}

export function dedupeGalleryUris(primary: string | undefined, uris: string[]): string[] {
  const seenKeys = new Set<string>();
  const out: string[] = [];
  const push = (u: string | undefined) => {
    if (!u) return;
    const key = photoIdentityKey(u);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(u);
  };
  push(primary);
  for (const u of uris) push(u);
  return out;
}

export function shouldDismissPhoto(y: number, x: number, velocity: number) {
  'worklet';
  return y > Math.abs(x) && (y >= 112 || (y >= 32 && velocity >= 850));
}
