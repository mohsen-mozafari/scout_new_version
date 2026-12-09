import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { DAY, httpUrl, matches, parseFeed, rankStories } from '../lib/scout/feed';
import { HttpError, request, TimeoutError } from '../lib/scout/network';
import {
  apiProblem,
  clearVideoCache,
  defaultOptions,
  formatDuration,
  invalidKey,
  mapVideos,
  searchVideos,
  testKey,
} from '../lib/scout/youtube';
import { splitForTranslation, translateFields } from '../lib/scout/translation-text';
import {
  expandHighResCandidates,
  photoQuality,
  preferPhoto,
  shouldDismissPhoto,
} from '../lib/scout/photo-quality';
import {
  buildDailyBriefing,
  clusterStories,
  computeViewVelocity,
  extractArticleFromHtml,
  formatProjectMarkdown,
  formatStoryBrief,
  matchingKeywords,
  normalizeCustomFeedInput,
  protectGlossaryTerms,
  restoreGlossaryTerms,
} from '../lib/scout/research-utils';
import { launchYouTube, youtubeThumbnails, youtubeWatchUrl } from '../lib/scout/youtube-links';
import {
  buildDailySignalPrompt,
  detectContentGaps,
  detectOutliers,
} from '../lib/scout/signals';
import {
  parseYouTubeTarget,
  selectComparisonThumbnails,
} from '../lib/scout/youtube-intel';

const nasa = { name: 'NASA', official: true, site: 'https://example.test/' };
const rss = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Webb &amp; Hubble</title><link>https://example.test/story?ref=abc%20def&amp;utm_source=feed</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>A summary.</p>]]></description><content:encoded><![CDATA[<p>First paragraph.</p><p>Second paragraph.</p>]]></content:encoded><media:thumbnail url="https://example.test/photo.jpg"/></item><item><title>Missing content</title><link>/short</link><pubDate>Unknown</pubDate></item><item><title>Skip unsafe link</title><link>javascript:alert(1)</link></item></channel></rss>`;

void test('RSS preserves article paragraphs, important URL parameters, dates and optional media', () => {
  const stories = parseFeed(rss, nasa);
  assert.equal(stories.length, 2);
  const [first, second] = stories;
  assert.equal(first.title, 'Webb & Hubble');
  assert.equal(first.url, 'https://example.test/story?ref=abc%20def');
  assert.equal(first.body, 'First paragraph.\n\nSecond paragraph.');
  assert.equal(first.summary, 'A summary.');
  assert.equal(first.image, 'https://example.test/photo.jpg');
  assert.equal(first.official, true);
  assert.equal(first.date, Date.UTC(2026, 11, 3, 10));
  assert.equal(second.date, null);
  assert.equal(second.image, undefined);
  assert.equal(second.summary, '');
});

void test('Atom resolves alternate URLs, paragraph markup and escaped text', () => {
  const [story] = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>YouTube rolls out captions</title><link rel="self" href="/self" /><link rel="alternate" href="/article"/><published>2026-12-01T01:02:03Z</published><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>One</p><p>Two &amp; three</p></div></content></entry></feed>`,
    { ...nasa, relevance: true },
  );
  assert.equal(story.url, 'https://example.test/article');
  assert.equal(story.body, 'One\n\nTwo & three');
});

void test('Atom category term relevance and nested media thumbnails preserve imaged and imageless stories', () => {
  const stories = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><entry><title>Creator payout update</title><category term="YouTube" /><link rel="alternate" href="/payout"/><media:content medium="video" url="https://example.test/video.mp4"><media:thumbnail url="https://example.test/thumb.jpg"/></media:content></entry><entry><title>Creator economy insights</title><link rel="alternate" href="/no-image"/></entry></feed>`,
    { ...nasa, relevance: true },
  );
  assert.equal(stories.length, 2);
  assert.equal(stories[0].image, 'https://example.test/thumb.jpg');
  assert.equal(stories[1].image, undefined);
});

void test('invalid XML, HTML and DTD documents are rejected', () => {
  for (const xml of [
    '<rss><channel></rss>',
    '<html>Publisher blocked this.</html>',
    '<!DOCTYPE rss [<!ENTITY a "foo">]><rss><channel>&a;</channel></rss>',
  ])
    assert.throws(() => parseFeed(xml, nasa));
  assert.equal(httpUrl('https://name:pass@example.test'), undefined);
});

void test('news relevance, duplicate selection, publication order and date filters', () => {
  const [first, second] = parseFeed(rss, nasa);
  assert.equal(parseFeed(rss, { ...nasa, relevance: true }).length, 0);
  const dated = {
    ...first,
    title: 'Webb Telescope Reveals Hidden Stars Inside Eagle Nebula',
    date: Date.UTC(2026, 11, 3),
  };
  const duplicate = {
    ...dated,
    id: 'duplicate',
    url: 'https://independent.test/story',
    title: 'Webb Telescope Reveals the Hidden Stars Inside the Eagle Nebula',
    official: false,
    body: '',
    source: 'Independent',
  };
  const newer = { ...second, date: Date.UTC(2026, 11, 4) };
  assert.deepEqual(
    rankStories([duplicate, dated, newer]).map((x) => x.id),
    [newer.id, dated.id],
  );
  const filters = { query: 'webb', publisher: 'NASA', kind: 'official', days: 1, topic: '' };
  assert.equal(matches(dated, filters, undefined, (dated.date ?? 0) + DAY), true);
  assert.equal(matches(dated, filters, undefined, (dated.date ?? 0) + DAY + 1), false);
  assert.equal(matches(second, { ...filters, query: '' }), false);
});

void test('network timeouts abort a request', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    (_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  );
  await assert.rejects(
    request('https://example.test', (res) => res.text(), {}, 15),
    TimeoutError,
  );
});

void test('YouTube details join by ID without invented counts', () => {
  const ids = ['aBcDeFGhij1', 'aBcDeFGhij2'];
  const [first, second] = mapVideos(
    [...ids, ids[0]].map((id) => ({ id: { videoId: id }, snippet: { title: 'Example' } })),
    [
      { id: ids[1], statistics: { viewCount: '0' }, contentDetails: { duration: 'PT1H3M8S' } },
      { id: ids[0], statistics: { likeCount: '23' } },
    ],
  );
  assert.deepEqual(first.stats, [{ label: 'likes', count: '23' }]);
  assert.deepEqual(second.stats, [{ label: 'views', count: '0' }]);
  assert.equal(second.duration, '1:03:08');
  assert.equal(first.duration, undefined);
  assert.equal(formatDuration('PT15S'), '0:15');
  assert.equal(formatDuration('P0D'), 'LIVE');
});

void test('YouTube calls both endpoints, follows the page token, caches and identifies error classes', async (t) => {
  clearVideoCache();
  const seen: string[] = [];
  const id = 'aBcDeFGhij1';
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    assert.equal(url.searchParams.has('key'), false);
    const key = new Headers(init?.headers).get('x-goog-api-key');
    seen.push(`${url.pathname}?${url.searchParams.toString()}`);
    if (key === 'invalid')
      return Promise.resolve(
        Response.json({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }),
      );
    if (key === 'quota')
      return Promise.resolve(
        Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }),
      );
    if (url.pathname.endsWith('/videos'))
      return Promise.resolve(Response.json({ items: [{ id, statistics: { viewCount: '55' } }] }));
    if (url.searchParams.has('pageToken')) return Promise.resolve(Response.json({ items: [] }));
    return Promise.resolve(
      Response.json({
        items: [{ id: { videoId: id }, snippet: { title: 'NASA webcast' } }],
        nextPageToken: 'next-token',
      }),
    );
  });
  const page = await searchVideos('webb', defaultOptions, 'fixture');
  assert.equal(page.items[0].stats[0].count, '55');
  assert.equal(page.next, 'next-token');
  assert.equal(await searchVideos('webb', defaultOptions, 'fixture'), page);
  assert.equal(seen.length, 2);
  assert.deepEqual((await searchVideos('webb', defaultOptions, 'fixture', page.next)).items, []);
  assert.match(seen[2], /pageToken=next-token/);
  await assert.rejects(testKey('invalid'), (error) => invalidKey(error));
  await assert.rejects(
    testKey('quota'),
    (error) => !invalidKey(error) && /quota/i.test(apiProblem(error)),
  );
  assert.match(apiProblem(new HttpError(429)), /rate limiting/);
});

void test('translation chunks preserve paragraph separators and Unicode exactly', () => {
  const text = `Webb observed the nebula. ${'A separate sentence describing the view. '.repeat(35)}\n\n${'🌌'.repeat(400)}\nLast paragraph.`;
  const parts = splitForTranslation(text);
  assert.equal(parts.join(''), text);
  assert.ok(parts.includes('\n\n'));
  assert.ok(parts.every((p) => p.length <= 750 && !/[\uD800-\uDBFF]$/.test(p)));
  assert.equal(splitForTranslation('').join(''), '');
});

void test('all generated launcher layers are PNGs at the canonical dimensions', async () => {
  for (const [name, size] of [
    ['1024', 1024],
    ['foreground', 1024],
    ['monochrome', 1024],
    ['512', 512],
    ['180', 180],
  ] as const) {
    const png = await readFile(new URL(`../public/icons/scout-${name}.png`, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

// Regression: Expo autolinking requires a declared Gradle project version for local modules.
void test('Android translation module declares its Gradle project version', async () => {
  const gradle = await readFile(
    new URL('../modules/scout-translation/android/build.gradle', import.meta.url),
    'utf8',
  );
  assert.match(gradle, /^version\s*=\s*['"]1\.0\.0['"]\s*$/m);
});

void test('YouTube tries the Android app first and falls back to the exact HTTPS watch URL', async () => {
  const id = 'dQw4w9WgXcQ';
  const watch = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  const app = 'vnd.youtube:dQw4w9WgXcQ';
  const opened: string[] = [];
  await launchYouTube(id, async (url) => { opened.push(url); }, true);
  assert.deepEqual(opened.splice(0), [app]);
  await launchYouTube(id, async (url) => {
    opened.push(url);
    if (url === app) throw new Error('No app');
  }, true);
  assert.deepEqual(opened.splice(0), [app, watch]);
  await launchYouTube(id, async (url) => { opened.push(url); }, false);
  assert.deepEqual(opened.splice(0), [watch]);
  await assert.rejects(launchYouTube(id, async () => { throw new Error('No handler'); }, true), /Copy the link/);
  await assert.rejects(launchYouTube('foo&bar', async (url) => { opened.push(url); }, true), /invalid/i);
  assert.deepEqual(opened, []);
  assert.equal(youtubeWatchUrl(id), watch);
  assert.deepEqual(youtubeThumbnails(id).map(({ uri }) => uri.split('/').pop()), [
    'maxresdefault.jpg', 'sddefault.jpg', 'hqdefault.jpg', 'mqdefault.jpg',
  ]);
});

void test('feed media picks the highest measured resolution, preserves signed URLs and retains fallbacks and credit', () => {
  const [story] = parseFeed(
    `<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
    <title>Webb observes a nebula</title><link>/webb</link>
    <media:thumbnail url="/thumb.jpg" width="160" height="90" />
    <media:content url="/video.mp4" medium="video" width="4096" />
    <media:content url="/image.jpg?sig=Ab%2BC&amp;utm_source=do-not-strip" type="image/jpeg" width="1800" height="1200" />
    <enclosure url="/backup.jpg" type="image/jpeg" width="900" height="600" />
    <media:credit>NASA &amp; ESA</media:credit>
    <description><![CDATA[<img src="/pixel.png" width="1" height="1"><img src="/small.jpg" srcset="/mid.jpg 640w, /large.jpg?crop=1,2&amp;token=xyz 2400w">]]></description>
  </item></channel></rss>`,
    nasa,
  );
  assert.equal(story.image, 'https://example.test/large.jpg?crop=1,2&token=xyz');
  assert.equal(
    story.imageAlternatives?.[0],
    'https://example.test/image.jpg?sig=Ab%2BC&utm_source=do-not-strip',
  );
  assert.equal(story.imageAlternatives?.[1], 'https://example.test/backup.jpg');
  assert.equal(story.credit, 'NASA & ESA');
});

void test('Atom enclosure beats an unmeasured thumbnail without touching the story link', () => {
  const [story] = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><entry>
    <title>Space image</title><link rel="enclosure" type="image/webp" href="/original.webp" />
    <link rel="alternate" href="/article"/><media:thumbnail url="/thumbnail.jpg" />
  </entry></feed>`,
    nasa,
  );
  assert.equal(story.url, 'https://example.test/article');
  assert.equal(story.image, 'https://example.test/original.webp');
  assert.deepEqual(story.imageAlternatives, ['https://example.test/thumbnail.jpg']);
});

void test('translation sends one batch for all fields, preserving separators and refusing incomplete results', async () => {
  const source = { title: ' Title ', summary: 'Summary', body: 'Part 1\n\n  Part 2' };
  let calls = 0;
  const result = await translateFields(source, async (parts) => {
    calls++;
    assert.deepEqual(parts, ['Title', 'Summary', 'Part 1', 'Part 2']);
    return ['عنوان', 'خلاصه', 'بخش اول', 'بخش دوم'];
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { title: ' عنوان ', summary: 'خلاصه', body: 'بخش اول\n\n  بخش دوم' });
  await assert.rejects(() => translateFields(source, async () => ['عنوان']), /whole story/);
  await assert.rejects(
    () => translateFields(source, async () => ['عنوان', '', 'بخش اول', 'بخش دوم']),
    /whole story/,
  );
});

void test('image selection replaces a successful low-resolution load and rejects corrupt dimensions', () => {
  const card = { width: 1080, height: 516 };
  const viewer = { width: 1080, height: 2200 };
  const small = { uri: 'small', width: 320, height: 180 };
  const large = { uri: 'large', width: 1800, height: 1000 };
  const corrupt = { uri: 'corrupt', width: 0, height: 0 };
  assert.ok(photoQuality(small, card, viewer) < 1);
  assert.ok(photoQuality(large, card, viewer) >= 1);
  assert.equal(preferPhoto(undefined, small, card, viewer), small);
  assert.equal(preferPhoto(small, large, card, viewer), large);
  assert.equal(preferPhoto(small, corrupt, card, viewer), small);
  assert.equal(preferPhoto(undefined, corrupt, card, viewer), undefined);
});

void test('photo dismissal accepts a long or fast downward drag, but not horizontal or upward motion', () => {
  assert.equal(shouldDismissPhoto(120, 12, 100), true);
  assert.equal(shouldDismissPhoto(38, 8, 900), true);
  assert.equal(shouldDismissPhoto(23, 4, 1500), false);
  assert.equal(shouldDismissPhoto(70, 130, 900), false);
  assert.equal(shouldDismissPhoto(-120, 0, 900), false);
});

// Regression: release builds must compile only the target device ABI, not every Android ABI.
void test('Android release script builds only the arm64-v8a native architecture', async () => {
  const script = await readFile(new URL('../scripts/android-release.sh', import.meta.url), 'utf8');
  assert.match(script, /\.\/gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a/);
});

void test('Phys.org and WordPress thumbnail URLs expand to high-resolution candidates with original fallback', () => {
  const physThumb = 'https://scx1.b-cdn.net/csz/news/tmb/2026/space-galaxy.jpg';
  const physExpanded = expandHighResCandidates([physThumb]);
  assert.equal(physExpanded[0], 'https://scx2.b-cdn.net/gfx/news/hires/2026/space-galaxy.jpg');
  assert.equal(physExpanded[1], 'https://scx1.b-cdn.net/csz/news/800a/2026/space-galaxy.jpg');
  assert.equal(physExpanded.at(-1), physThumb);

  const wpThumb = 'https://example.test/wp-content/uploads/2026/12/rocket-300x169.jpg';
  const wpExpanded = expandHighResCandidates([wpThumb]);
  assert.equal(wpExpanded[0], 'https://example.test/wp-content/uploads/2026/12/rocket.jpg');
  assert.equal(wpExpanded.at(-1), wpThumb);
});

void test('parseFeed upgrades Phys.org thumbnail enclosures while preserving original fallback', () => {
  const physSource = { name: 'Phys.org', official: false, site: 'https://phys.org/space-news/' };
  const [story] = parseFeed(
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
      <title>New exoplanet found</title>
      <link>https://phys.org/news/2026-12-exoplanet.html</link>
      <description>Summary text</description>
      <media:thumbnail url="https://scx1.b-cdn.net/csz/news/tmb/2026/exoplanet.jpg" />
    </item></channel></rss>`,
    physSource,
  );
  assert.equal(story.image, 'https://scx2.b-cdn.net/gfx/news/hires/2026/exoplanet.jpg');
  assert.ok(story.imageAlternatives?.includes('https://scx1.b-cdn.net/csz/news/800a/2026/exoplanet.jpg'));
  assert.ok(story.imageAlternatives?.includes('https://scx1.b-cdn.net/csz/news/tmb/2026/exoplanet.jpg'));
});

void test('custom source normalization handles RSS URLs, YouTube channel URLs, and raw UC IDs', () => {
  const ytFromId = normalizeCustomFeedInput('UC1234567890abcdefghijkl');
  assert.equal(ytFromId.isYouTube, true);
  assert.equal(
    ytFromId.feed,
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl',
  );

  const ytFromUrl = normalizeCustomFeedInput('https://www.youtube.com/channel/UC1234567890abcdefghijkl');
  assert.equal(ytFromUrl.isYouTube, true);
  assert.equal(
    ytFromUrl.feed,
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl',
  );

  const rssFeed = normalizeCustomFeedInput('https://spacenews.com/feed/');
  assert.equal(rssFeed.isYouTube, false);
  assert.equal(rssFeed.feed, 'https://spacenews.com/feed/');
  assert.equal(rssFeed.site, 'https://spacenews.com/');
});

void test('watchlist matching and story brief formatting work with English and Persian content', () => {
  const story = {
    id: 'test-1',
    title: 'Starship reaches orbital velocity',
    summary: 'Flight test completed.',
    body: 'Flight test completed.',
    source: 'NASA',
    publisher: 'NASA',
    official: true,
    url: 'https://example.test/starship',
    date: Date.UTC(2026, 11, 8),
  };
  assert.deepEqual(matchingKeywords(story, ['starship', 'JWST']), ['starship']);
  const brief = formatStoryBrief(story, {
    title: 'استارشیپ به سرعت مداری رسید',
    summary: 'آزمایش پروازی تکمیل شد.',
    body: 'آزمایش پروازی تکمیل شد.',
  });
  assert.match(brief, /Starship reaches orbital velocity/);
  assert.match(brief, /استارشیپ به سرعت مداری رسید/);
  assert.match(brief, /https:\/\/example\.test\/starship/);
});

void test('Custom glossary protects and restores specialized terms around translation', () => {
  const glossary = [
    { id: '1', source: 'Exoplanet', target: 'سیاره فراخورشیدی' },
    { id: '2', source: 'Starship', target: 'استارشیپ' },
  ];
  const { parts, tokens } = protectGlossaryTerms(
    ['New Exoplanet observed while Starship launches.'],
    glossary,
  );
  assert.doesNotMatch(parts[0], /Exoplanet/);
  const restored = restoreGlossaryTerms(parts, tokens);
  assert.equal(restored[0], 'New سیاره فراخورشیدی observed while استارشیپ launches.');
});

void test('Trending radar clusters stories about the same topic across multiple sources', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const stories = [
    {
      id: '1',
      title: 'James Webb discovers distant exoplanet atmosphere signals',
      summary: 'NASA scientists report new spectroscopy.',
      body: 'Details.',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      url: 'https://nasa.gov/1',
      date: now,
    },
    {
      id: '2',
      title: 'James Webb telescope reveals distant exoplanet atmosphere data',
      summary: 'ESA astronomers confirm findings.',
      body: 'Details.',
      source: 'ESA',
      publisher: 'ESA',
      official: true,
      url: 'https://esa.int/2',
      date: now - 1000,
    },
    {
      id: '3',
      title: 'Mars rover drills rock sample in Jezero crater',
      summary: 'Perseverance collects core.',
      body: 'Details.',
      source: 'Phys.org',
      publisher: 'Phys.org',
      official: false,
      url: 'https://phys.org/3',
      date: now - 2000,
    },
  ];
  const clusters = clusterStories(stories).filter((c) => c.related.length > 0);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].related.length, 1);
});

void test('View velocity computes growth rate and daily briefing summarizes unread/watchlist/trending', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const v = computeViewVelocity(
    {
      id: 'abc12345678',
      title: 'Starship Flight Test',
      description: 'Test flight',
      channel: 'SpaceX',
      date: new Date(now - 24 * 3600 * 1000).toISOString(),
      stats: [{ label: 'views', count: '48000' }],
    },
    now,
  );
  assert.equal(v?.trending, true);
  assert.equal(v?.label, '2.0K/hr');

  const brief = buildDailyBriefing(
    [
      {
        id: '1',
        title: 'Starship Orbital Launch Success',
        summary: 'Launch reached orbit.',
        body: 'Launch reached orbit.',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        url: 'https://nasa.gov/launch',
        date: now,
      },
    ],
    [],
    ['starship'],
    now,
  );
  assert.equal(brief.recentUnreadCount, 1);
  assert.equal(brief.watchlistHitCount, 1);
});

void test('Project Markdown export combines stories, videos, notes and timestamps', () => {
  const md = formatProjectMarkdown({
    project: {
      id: 'p1',
      name: 'JWST Report',
      createdAt: 1,
      updatedAt: 1,
      storyIds: ['s1'],
      videoIds: ['v1'],
    },
    stories: [
      {
        id: 's1',
        title: 'Webb Image',
        summary: 'Deep field.',
        body: 'Deep field.',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        url: 'https://nasa.gov/webb',
        date: null,
      },
    ],
    videos: [
      {
        id: 'v1',
        title: 'Webb Breakdown',
        description: '',
        channel: 'Space Lab',
        stats: [],
      },
    ],
    annotations: {
      'story:s1': { tag: 'Script', note: 'Use in intro' },
    },
    timestampNotes: {
      v1: [{ id: 't1', seconds: 75, text: 'Great chart', createdAt: 1 }],
    },
  });
  assert.match(md, /# JWST Report/);
  assert.match(md, /Use in intro/);
  assert.match(md, /01:15/);
  assert.match(md, /Great chart/);
});

void test('Full Article Reader extracts clean article paragraphs from HTML', () => {
  const html = `<html><head><title>Space Mission</title></head><body><nav>Home Menu</nav><article><h1>Space Mission</h1><p>First long paragraph about the space mission launching toward Jupiter moons.</p><p>Second long paragraph detailing the scientific instruments aboard the spacecraft.</p><script>alert(1)</script></article></body></html>`;
  const extracted = extractArticleFromHtml(html);
  assert.equal(extracted.paragraphs.length, 2);
  assert.match(extracted.paragraphs[0], /Jupiter moons/);
  assert.ok(!extracted.paragraphs.join(' ').includes('alert(1)'));
});

void test('MOHSEN SCOUT NEXT upgrade identity and APK output are aligned', async () => {
  const appConfig = await readFile(new URL('../app.config.ts', import.meta.url), 'utf8');
  const script = await readFile(new URL('../scripts/android-release.sh', import.meta.url), 'utf8');
  const workflow = await readFile(
    new URL('../.github/workflows/android-release.yml', import.meta.url),
    'utf8',
  );
  assert.match(appConfig, /name:\s*'MOHSEN SCOUT NEXT'/);
  assert.match(appConfig, /slug:\s*'mohsenscout-next'/);
  assert.match(appConfig, /scheme:\s*'mohsenscoutnext'/);
  assert.match(appConfig, /com\.mohsenmozafari\.scoutnext/);
  assert.match(script, /MOHSEN-SCOUT-release\.apk/);
  assert.match(workflow, /com\.mohsenmozafari\.scoutnext/);
  assert.match(workflow, /MOHSEN-SCOUT-release\.apk/);
});

void test('Signal engine detects Outliers, Content Gaps, and builds a ready prompt', () => {
  const now = Date.now();
  const recentIso = new Date(now - 2 * 3600_000).toISOString();
  const videos = [
    {
      id: 'v1',
      title: 'Normal Starship Update',
      description: '',
      channel: 'Space Lab',
      channelId: 'UC1',
      date: recentIso,
      stats: [{ label: 'views', count: '10,000' }],
    },
    {
      id: 'v2',
      title: 'Another Normal Update',
      description: '',
      channel: 'Space Lab',
      channelId: 'UC1',
      date: recentIso,
      stats: [{ label: 'views', count: '12,000' }],
    },
    {
      id: 'v3',
      title: 'Breakout Starship Catch',
      description: '',
      channel: 'Space Lab',
      channelId: 'UC1',
      date: recentIso,
      stats: [{ label: 'views', count: '88,000' }],
    },
  ];

  const outliers = detectOutliers(videos);
  assert.equal(outliers.v3.isOutlier, true);
  assert.ok(outliers.v3.ratio >= 2.2);
  assert.equal(outliers.v1.isOutlier, false);

  const stories = [
    {
      id: 's1',
      title: 'Europa Clipper reveals icy plume chemistry around Jupiter',
      summary: 'NASA spacecraft captures fresh spectroscopic data.',
      body: 'NASA spacecraft captures fresh spectroscopic data.',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      url: 'https://nasa.gov/europa',
      date: now - 3600_000,
    },
    {
      id: 's2',
      title: 'Starship booster catch update from Boca Chica',
      summary: 'Another Starship test update.',
      body: 'Another Starship test update.',
      source: 'SpaceX',
      publisher: 'SpaceX',
      official: true,
      url: 'https://spacex.com/starship',
      date: now - 3600_000,
    },
  ];

  const gaps = detectContentGaps(stories, videos, now);
  assert.ok(gaps.length >= 1);
  assert.match(gaps[0].headline, /Europa Clipper/);

  const prompt = buildDailySignalPrompt({
    stories,
    videos,
    outliers,
    gaps,
  });
  assert.match(prompt, /Breakout Starship Catch/);
  assert.match(prompt, /Europa Clipper/);
});

void test('YouTube target parser and comparison thumbnail selector handle URLs, handles, and outlier mixes', () => {
  const yt1 = parseYouTubeTarget('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(yt1?.kind, 'video');
  assert.equal(yt1?.kind === 'video' ? yt1.videoId : '', 'dQw4w9WgXcQ');

  const yt2 = parseYouTubeTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42');
  assert.equal(yt2?.kind, 'video');
  assert.equal(yt2?.kind === 'video' ? yt2.videoId : '', 'dQw4w9WgXcQ');

  const yt3 = parseYouTubeTarget('@NASA');
  assert.equal(yt3?.kind, 'channel');
  assert.equal(yt3?.kind === 'channel' ? yt3.handle : '', 'NASA');

  const yt4 = parseYouTubeTarget('https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw');
  assert.equal(yt4?.kind, 'channel');
  assert.equal(yt4?.kind === 'channel' ? yt4.channelId : '', 'UC_x5XG1OV2P6uZZ5FSM9Ttw');

  assert.equal(parseYouTubeTarget('just a question about space'), null);

  const sample = Array.from({ length: 12 }, (_, idx) => ({
    id: `vid${idx}`,
    title: `Video ${idx}`,
    publishedAt: '2026-12-01T00:00:00Z',
    views: (idx + 1) * 10_000,
    likes: 500,
    comments: 50,
    ratioToChannelAvg: (idx + 1) / 6,
    thumbnailUrl: `https://i.ytimg.com/vi/vid${idx}/hqdefault.jpg`,
  }));
  const picked = selectComparisonThumbnails(sample, 8);
  assert.equal(picked.length, 8);
  assert.ok(picked.some((p) => p.role === 'top'));
  assert.ok(picked.some((p) => p.role === 'baseline'));
});
