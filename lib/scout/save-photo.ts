import { Image } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';
import { Album, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';
import type { LoadedPhoto } from './photo-quality';

const formats: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif', 'image/bmp': 'bmp',
};
const saved = new Set<string>();
const pending = new Map<string, Promise<void>>();

export function isPhotoSaved(uri: string) {
  return saved.has(uri);
}

export function savePhoto(photo: LoadedPhoto, onProgress: (value: number | null) => void) {
  const { uri } = photo;
  if (isPhotoSaved(uri)) return Promise.resolve();
  const existing = pending.get(uri);
  if (existing) return existing;
  const task = saveOriginal(photo, onProgress).then(() => {
    saved.add(uri);
  }).finally(() => pending.delete(uri));
  pending.set(uri, task);
  return task;
}

async function saveOriginal(photo: LoadedPhoto, onProgress: (value: number | null) => void) {
  if (Platform.OS !== 'android' || !FileSystem.cacheDirectory) throw new Error('Photo saving is unavailable.');
  if (Platform.Version < 30) {
    const permission = await requestPermissionsAsync(true, []);
    if (!permission.granted) throw new Error('Allow photo saving in your device settings and try again.');
  }

  const base = `${FileSystem.cacheDirectory}MOHSEN-SCOUT-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const temporary = `${base}.download`;
  let local: string | undefined;
  try {
    const download = FileSystem.createDownloadResumable(photo.uri, temporary, {}, (event) => {
      const total = event.totalBytesExpectedToWrite;
      onProgress(total > 0 ? Math.min(99, Math.round(event.totalBytesWritten * 100 / total)) : null);
    });
    const result = await download.downloadAsync();
    if (!result || result.status !== 200) throw new Error('Could not download the photo.');
    const contentType = Object.entries(result.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
    const mediaType = contentType?.split(';')[0].trim().toLowerCase();
    const extension = (mediaType ? formats[mediaType] : undefined)
      ?? (photo.mimeType ? formats[photo.mimeType] : undefined)
      ?? /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.exec(new URL(photo.uri).pathname)?.[1].toLowerCase();
    if (!extension || (mediaType && !mediaType.startsWith('image/') && mediaType !== 'application/octet-stream')) {
      throw new Error('This photo format cannot be saved.');
    }
    local = `${base}.${extension}`;
    await FileSystem.moveAsync({ from: temporary, to: local });
    const decoded = await Image.loadAsync(local);
    if (decoded.width < photo.width || decoded.height < photo.height) {
      throw new Error('The original photo is no longer available.');
    }
    await Album.create('MOHSEN SCOUT', [local]);
  } finally {
    await Promise.all([temporary, ...(local ? [local] : [])].map((file) =>
      FileSystem.deleteAsync(file, { idempotent: true }).catch(() => undefined),
    ));
  }
}
