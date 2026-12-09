import { request } from './network';

async function googleGtxTranslate(text: string): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q=${encodeURIComponent(text)}`;
  const data = await request<unknown>(
    url,
    (res) => res.json(),
    { headers: { Accept: 'application/json' } },
    10_000,
  );
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Unexpected response from translation service.');
  }
  const translated = (data[0] as unknown[])
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('')
    .trim();
  if (!translated) throw new Error('Empty translation returned.');
  return translated;
}

async function myMemoryTranslate(text: string): Promise<string> {
  // MyMemory enforces ~500 bytes per query; split long chunks cleanly on spaces.
  if (text.length > 440) {
    const pieces: string[] = [];
    let rest = text;
    while (rest.length > 440) {
      const cut = rest.lastIndexOf(' ', 440);
      const idx = cut > 120 ? cut : 440;
      pieces.push(rest.slice(0, idx).trim());
      rest = rest.slice(idx).trim();
    }
    if (rest) pieces.push(rest);
    const out: string[] = [];
    for (const piece of pieces) out.push(await myMemoryTranslate(piece));
    return out.join(' ');
  }

  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|fa`;
  const data = await request<{
    responseData?: { translatedText?: string };
    responseStatus?: number;
  }>(url, (res) => res.json(), { headers: { Accept: 'application/json' } }, 10_000);
  const translated = data?.responseData?.translatedText?.trim() ?? '';
  if (!translated || data?.responseStatus === 403 || data?.responseStatus === 429) {
    throw new Error('Fallback translation service unavailable.');
  }
  return translated;
}

export async function translateSingleOnline(text: string): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    return await googleGtxTranslate(trimmed);
  } catch {
    return await myMemoryTranslate(trimmed);
  }
}

export async function translatePartsOnline(parts: string[]): Promise<string[]> {
  const output: string[] = [];
  for (const part of parts) {
    const translated = await translateSingleOnline(part);
    if (!translated) {
      throw new Error('Online translation could not translate this story. Check your connection.');
    }
    output.push(translated);
  }
  return output;
}
