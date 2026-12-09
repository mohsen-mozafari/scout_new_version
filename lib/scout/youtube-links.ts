const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;

export function youtubeWatchUrl(id: string) {
  return videoIdPattern.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

export function youtubeThumbnails(id: string) {
  if (!youtubeWatchUrl(id)) return [];
  return [
    ['maxresdefault', 1000],
    ['sddefault', 600],
    ['hqdefault', 400],
    ['mqdefault', 280],
  ].map(([name, minWidth]) => ({
    uri: `https://i.ytimg.com/vi/${id}/${name}.jpg`,
    minWidth: Number(minWidth),
  }));
}

export async function launchYouTube(
  id: string,
  open: (url: string) => Promise<unknown>,
  tryApp: boolean,
) {
  const url = youtubeWatchUrl(id);
  if (!url) throw new Error('This video has an invalid YouTube link.');
  if (tryApp) {
    try {
      await open(`vnd.youtube:${id}`);
      return;
    } catch {
      // A device without a YouTube handler can still open the HTTPS link.
    }
  }
  try {
    await open(url);
  } catch {
    throw new Error('Could not open YouTube. Copy the link to open it manually.');
  }
}
