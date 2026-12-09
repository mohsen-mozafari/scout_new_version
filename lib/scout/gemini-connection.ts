import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

const GEMINI_KEY_SLOT = 'scout.gemini.apiKey';
const GEMINI_PREFS_STORAGE = 'scout:gemini:prefs:v1';

export type GeminiModelId =
  | 'gemini-2.5-flash'
  | 'gemini-2.5-flash-lite'
  | 'gemini-2.0-flash';

export type GeminiModelOption = {
  id: GeminiModelId;
  label: string;
  badge: string;
  hint: string;
};

export const GEMINI_MODELS: GeminiModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    badge: 'پیشنهادی • رایگان',
    hint: 'متعادل برای تحلیل متنی و بصری تامنیل‌ها',
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    badge: 'سریع • سهمیه بیشتر',
    hint: 'سبک‌تر و اقتصادی‌تر برای سهمیه رایگان روزانه',
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    badge: 'پایدار • رایگان',
    hint: 'نسخه پایدار جایگزین برای چت و تحلیل Multimodal',
  },
];

export const DEFAULT_GEMINI_MODEL: GeminiModelId = 'gemini-2.5-flash';

type StoredPrefs = {
  model: GeminiModelId;
  dailyDate: string;
  dailyCount: number;
};

function todayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultPrefs(): StoredPrefs {
  return {
    model: DEFAULT_GEMINI_MODEL,
    dailyDate: todayKey(),
    dailyCount: 0,
  };
}

let sessionKey: string | null = null;
let cachedKey: string | null = null;
let cachedPrefs: StoredPrefs = defaultPrefs();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export async function readGeminiKey(): Promise<string | null> {
  if (Platform.OS === 'web') return sessionKey;
  if (cachedKey) return cachedKey;
  try {
    const stored = await SecureStore.getItemAsync(GEMINI_KEY_SLOT);
    cachedKey = stored?.trim() || null;
    return cachedKey;
  } catch {
    return null;
  }
}

export async function saveGeminiKey(raw: string): Promise<string | null> {
  const value = raw.trim();
  if (!value) {
    await clearGeminiKey();
    return null;
  }
  if (Platform.OS === 'web') {
    sessionKey = value;
  } else {
    await SecureStore.setItemAsync(GEMINI_KEY_SLOT, value);
    cachedKey = value;
  }
  notify();
  return value;
}

export async function clearGeminiKey(): Promise<void> {
  if (Platform.OS === 'web') {
    sessionKey = null;
  } else {
    cachedKey = null;
    try {
      await SecureStore.deleteItemAsync(GEMINI_KEY_SLOT);
    } catch {
      // Ignore cleanup errors on unavailable keystore.
    }
  }
  notify();
}

export async function readGeminiPrefs(): Promise<StoredPrefs> {
  try {
    const raw = await AsyncStorage.getItem(GEMINI_PREFS_STORAGE);
    if (!raw) {
      cachedPrefs = defaultPrefs();
      return cachedPrefs;
    }
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    const today = todayKey();
    const validModel = GEMINI_MODELS.some((m) => m.id === parsed.model)
      ? (parsed.model as GeminiModelId)
      : DEFAULT_GEMINI_MODEL;
    const sameDay = parsed.dailyDate === today;
    cachedPrefs = {
      model: validModel,
      dailyDate: today,
      dailyCount: sameDay && typeof parsed.dailyCount === 'number' && parsed.dailyCount >= 0
        ? parsed.dailyCount
        : 0,
    };
    return cachedPrefs;
  } catch {
    cachedPrefs = defaultPrefs();
    return cachedPrefs;
  }
}

async function writeGeminiPrefs(next: StoredPrefs): Promise<void> {
  cachedPrefs = next;
  notify();
  try {
    await AsyncStorage.setItem(GEMINI_PREFS_STORAGE, JSON.stringify(next));
  } catch {
    // Keep in-memory state if AsyncStorage is full.
  }
}

export async function setGeminiModel(model: GeminiModelId): Promise<void> {
  const current = await readGeminiPrefs();
  await writeGeminiPrefs({ ...current, model });
}

export async function recordGeminiRequest(count = 1): Promise<number> {
  const current = await readGeminiPrefs();
  const today = todayKey();
  const base = current.dailyDate === today ? current.dailyCount : 0;
  const nextCount = base + Math.max(1, count);
  await writeGeminiPrefs({
    model: current.model,
    dailyDate: today,
    dailyCount: nextCount,
  });
  return nextCount;
}

export async function resetGeminiDailyCounter(): Promise<void> {
  const current = await readGeminiPrefs();
  await writeGeminiPrefs({
    model: current.model,
    dailyDate: todayKey(),
    dailyCount: 0,
  });
}

export async function testGeminiKey(
  key: string,
  model: GeminiModelId = DEFAULT_GEMINI_MODEL,
): Promise<{ ok: boolean; message: string }> {
  const trimmed = key.trim();
  if (!trimmed) {
    return { ok: false, message: 'لطفاً ابتدا کلید Google Gemini API را وارد کنید.' };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmed,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      }),
    });

    if (response.ok) {
      await recordGeminiRequest(1);
      return { ok: true, message: `اتصال با ${model} برقرار شد.` };
    }

    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;
    const status = response.status;
    if (status === 400 || status === 401 || status === 403) {
      return { ok: false, message: 'کلید API نامعتبر است یا دسترسی به Gemini فعال نیست.' };
    }
    if (status === 429) {
      return { ok: false, message: 'سهمیه رایگان لحظه‌ای پر شده است؛ کمی بعد دوباره تلاش کنید یا Flash-Lite را انتخاب کنید.' };
    }
    return {
      ok: false,
      message: body?.error?.message || `خطای سرور Gemini (کد ${status}).`,
    };
  } catch {
    return { ok: false, message: 'اتصال اینترنت برقرار نشد یا دسترسی به سرور Gemini مسدود است.' };
  }
}

export function useGeminiConnection() {
  const [key, setKey] = useState<string | null>(Platform.OS === 'web' ? sessionKey : cachedKey);
  const [prefs, setPrefs] = useState<StoredPrefs>(cachedPrefs);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [k, p] = await Promise.all([readGeminiKey(), readGeminiPrefs()]);
      if (!active) return;
      setKey(k);
      setPrefs(p);
      setReady(true);
    };
    void load();
    const listener = () => {
      void load();
    };
    listeners.add(listener);
    return () => {
      active = false;
      listeners.delete(listener);
    };
  }, []);

  return {
    key,
    hasKey: Boolean(key),
    model: prefs.model,
    dailyCount: prefs.dailyCount,
    dailyDate: prefs.dailyDate,
    ready,
    saveKey: saveGeminiKey,
    clearKey: clearGeminiKey,
    setModel: setGeminiModel,
    testKey: testGeminiKey,
    resetDailyCount: resetGeminiDailyCounter,
  };
}
