import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { decodeHTML } from 'entities';
import { z } from 'zod';
import { expandHighResCandidates } from './photo-quality';
import type { Source } from './sources';
import { URL } from './urls';

export const storySchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  date: z.number().nullable(),
  image: z.string().optional(),
  imageAlternatives: z.array(z.string()).max(3).optional(),
  credit: z.string().optional(),
  source: z.string(),
  official: z.boolean(),
  url: z.string(),
  publisher: z.string(),
  archive: z.boolean().optional(),
});
export type Story = z.infer<typeof storySchema>;
type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => !!x && typeof x === 'object' && !Array.isArray(x);
const node = (x: unknown): Node => (isNode(x) ? x : {});
const array = (x: unknown): unknown[] => (Array.isArray(x) ? x : x == null ? [] : [x]);
const str = (x: unknown): string =>
  typeof x === 'string' ? x : typeof node(x)['#text'] === 'string' ? String(node(x)['#text']) : '';
export const DAY = 86_400_000;
export function httpUrl(value: string, base?: string, clean = false): string | undefined {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value, base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return undefined;
    if (clean) {
      const remove: string[] = [];
      url.searchParams.forEach((_, key) => {
        if (/^utm_|^(fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) remove.push(key);
      });
      if (remove.length) {
        const excluded = new Set(remove);
        url.search = url.search
          .slice(1)
          .split('&')
          .filter((pair) => {
            try {
              return !excluded.has(decodeURIComponent(pair.split('=')[0].replace(/\+/g, ' ')));
            } catch {
              return true;
            }
          })
          .join('&');
      }
    }
    return url.href;
  } catch {
    return undefined;
  }
}
export function plain(html: string) {
  return decodeHTML(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<\/(p|li|div|blockquote|h[1-6]|section|article|tr)\s*>|<br\b[^>]*>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  stopNodes: ['*.content', '*.content:encoded', '*.description', '*.summary'],
});
const decoded = (x: unknown) => {
  const text = str(x).trim();
  return text.startsWith('<![CDATA[') && text.endsWith(']]>')
    ? text.slice(9, -3)
    : text.startsWith('<')
      ? text
      : decodeHTML(text);
};
type ImageCandidate = { uri: string; score: number };

function size(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(16000, parsed) : 0;
}

function storyImages(item: Node, base: string, html: string) {
  const candidates = new Map<string, ImageCandidate>();
  function add(raw: string, priority: number, width = 0, height = 0) {
    if ((width && width <= 2) || (height && height <= 2)) return;
    const uri = httpUrl(decodeHTML(raw), base);
    if (!uri) return;
    const resolution = width && height ? Math.sqrt(width * height) : (width || height) * 0.8;
    // Prefer source renditions over unknown-size thumbnails; measured resolution can override that order.
    const score = (resolution || priority) + priority / 1000;
    if (score > (candidates.get(uri)?.score ?? 0)) candidates.set(uri, { uri, score });
  }
  function media(value: unknown, priority: number) {
    const entry = node(value);
    const type = str(entry['@_type']).toLowerCase();
    const medium = str(entry['@_medium']).toLowerCase();
    if ((type && !type.startsWith('image/')) || (medium && medium !== 'image')) return;
    const raw = str(entry['@_url']) || str(entry['@_href']);
    if (!type && /\.(?:mp4|mov|mp3|m4a|webm|pdf)(?:[?#]|$)/i.test(raw)) return;
    add(raw, priority, size(entry['@_width']), size(entry['@_height']));
  }
  const groups = array(item['media:group']).map(node);
  const contents = [item, ...groups].flatMap((group) => array(group['media:content']));
  for (const content of contents) media(content, 680);
  for (const enclosure of [
    ...array(item.enclosure),
    ...array(item.link),
    ...array(item['atom:link']),
  ]) {
    if (array(item.enclosure).includes(enclosure) || node(enclosure)['@_rel'] === 'enclosure') {
      media(enclosure, 650);
    }
  }
  for (const parent of [item, ...groups, ...contents.map(node)]) {
    for (const thumb of array(parent['media:thumbnail'])) media(thumb, 180);
  }
  for (const value of array(item.image)) {
    const entry = node(value);
    add(
      str(entry.url) || str(entry['@_url']) || str(entry['@_href']) || str(value),
      520,
      size(entry.width),
      size(entry.height),
    );
  }
  for (const value of array(item['itunes:image'])) add(str(node(value)['@_href']), 420);

  const markup = html.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const tag of markup.matchAll(/<(img|source)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attributes = new Map<string, string>();
    for (const [, name, double, single, bare] of tag[2].matchAll(
      /([^\s=/'"<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
    )) {
      attributes.set(name.toLowerCase(), double ?? single ?? bare ?? '');
    }
    const width = size(attributes.get('width'));
    const height = size(attributes.get('height'));
    if ((width && width <= 2) || (height && height <= 2)) continue;
    for (const key of ['data-srcset', 'srcset']) {
      // Keep commas inside URL tokens (for example signed query parameters).
      for (const candidate of (attributes.get(key) ?? '').matchAll(
        /(?:^|[\s,])([^\s]+?)(?:\s+([\d.]+)([wx])(?=\s|,|$)|(?=,\s|\s|$))/g,
      )) {
        const [, raw, value, unit] = candidate;
        const scaledWidth =
          unit === 'w' ? size(value) : unit === 'x' && width ? size(width * Number(value)) : width;
        const scaledHeight = width && height && scaledWidth ? (height * scaledWidth) / width : 0;
        add(
          raw.replace(/,+$/, ''),
          520 + (unit === 'x' && !width ? Math.min(5, size(value)) * 20 : 0),
          scaledWidth,
          scaledHeight,
        );
      }
    }
    if (tag[1].toLowerCase() === 'img') {
      add(attributes.get('data-src') ?? '', 510, width, height);
      add(attributes.get('src') ?? '', 460, width, height);
    }
  }
  const ranked = [...candidates.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ uri }) => uri);
  return expandHighResCandidates(ranked).slice(0, 4);
}

export function parseFeed(xml: string, source: Source): Story[] {
  xml = xml.replace(/^\uFEFF/, '').trim();
  if (
    xml.length > 5_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new Error('Invalid feed');
  const root = node(parser.parse(xml));
  const rss = node(root.rss);
  const rdf = node(root['rdf:RDF']);
  if (!rss.channel && !('feed' in root) && !rdf.channel) throw new Error('Not an RSS or Atom feed');
  return array(node(rss.channel).item ?? node(root.feed).entry ?? rdf.item)
    .slice(0, 120)
    .flatMap((entry) => {
      const item = node(entry);
      const link = array(item.link).find(
        (l) => typeof l === 'string' || !node(l)['@_rel'] || node(l)['@_rel'] === 'alternate',
      );
      const atomLink = array(item['atom:link']).find(
        (l) => typeof l === 'string' || !node(l)['@_rel'] || node(l)['@_rel'] === 'alternate',
      );
      const url = httpUrl(
        decodeHTML(
          str(link) ||
            str(node(link)['@_href']) ||
            str(atomLink) ||
            str(node(atomLink)['@_href']) ||
            str(item.guid) ||
            str(item.id),
        ),
        source.site,
        true,
      );
      const title = plain(decoded(item.title));
      const summaryHtml = decoded(
        item.description ?? item.summary ?? node(item['media:group'])['media:description'],
      );
      const bodyHtml = decoded(item['content:encoded'] ?? item.content);
      const body = plain(bodyHtml);
      const summary = plain(summaryHtml);
      const categories = array(item.category)
        .map((c) => str(c) || str(node(c)['@_term']) || str(node(c)['@_label']))
        .join(' ');
      if (
        !url ||
        !title ||
        (source.relevance &&
          !/\byoutube\b|\byoutubers?\b|creator economy/i.test(
            `${title} ${summary} ${body} ${categories}`,
          ))
      )
        return [];
      const [image, ...alternatives] = storyImages(item, url, `${bodyHtml}\n${summaryHtml}`);
      const imageAlternatives = alternatives.length ? alternatives : undefined;
      const credit = [item, ...array(item['media:group']).map(node)]
        .flatMap((parent) => array(parent['media:credit']))
        .map((value) => plain(decoded(value)))
        .find(Boolean);
      const timestamp = Date.parse(
        str(item.pubDate ?? item.published ?? item['dc:date'] ?? item.updated),
      );
      return [
        {
          id: url,
          title,
          summary: summary || body.split(/\n+/)[0] || '',
          body,
          date: Number.isFinite(timestamp) ? timestamp : null,
          image,
          imageAlternatives,
          credit,
          source: source.name,
          official: source.official,
          url,
          publisher: source.site,
        },
      ];
    });
}
const stop = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'is',
  'for',
  'on',
  'and',
  'by',
  'with',
  'from',
  'in',
  'at',
  'its',
  'this',
  'new',
]);
const tokens = (title: string) =>
  new Set(
    title
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((word) => !stop.has(word)) ?? [],
  );
const quality = (s: Story) =>
  (s.official ? 3 : 0) +
  (s.image ? 1 : 0) +
  (s.date ? 1 : 0) +
  Math.min(5, (s.body || s.summary).length / 500);
export function rankStories(items: Story[]) {
  const unique: Story[] = [];
  const sorted = [...items].sort(
    (a, b) => quality(b) - quality(a) || (b.date ?? 0) - (a.date ?? 0),
  );
  const seenUrls = new Set<string>();
  const byDay = new Map<number, { date: number; words: Set<string> }[]>();
  for (const item of sorted) {
    const key = item.url.split('#')[0];
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    if (item.date === null) {
      unique.push(item);
      continue;
    }
    const date = item.date;
    const day = Math.floor(date / DAY);
    const words = tokens(item.title);
    let duplicate = false;
    for (let i = day - 4; i <= day + 4 && !duplicate; i++) {
      duplicate = (byDay.get(i) ?? []).some((other) => {
        if (Math.abs(date - other.date) > 4 * DAY) return false;
        const needed = Math.max(4, Math.ceil(Math.max(words.size, other.words.size) * 0.75));
        if (Math.min(words.size, other.words.size) < needed) return false;
        let overlap = 0;
        for (const token of words) if (other.words.has(token) && ++overlap >= needed) return true;
        return false;
      });
    }
    if (duplicate) continue;
    const group = byDay.get(day) ?? [];
    if (!byDay.has(day)) byDay.set(day, group);
    group.push({ date, words });
    unique.push(item);
  }
  return unique.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
}
export type Filters = {
  query: string;
  publisher: string;
  kind: string;
  days: number;
  topic: string;
};
export function matches(story: Story, filter: Filters, topic?: RegExp, now = Date.now()) {
  const text = `${story.title} ${story.summary} ${story.body}`;
  return (
    (!filter.publisher || filter.publisher === story.source) &&
    (!filter.kind || story.official === (filter.kind === 'official')) &&
    (!filter.days ||
      (story.date !== null && story.date >= now - filter.days * DAY && story.date <= now)) &&
    (!topic || topic.test(text)) &&
    (!filter.query.trim() ||
      `${story.source} ${text}`.toLowerCase().includes(filter.query.trim().toLowerCase()))
  );
}
