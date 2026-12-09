import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { clearVideoCache } from './youtube';
const id = 'scout.youtube.apiKey';
let sessionKey = '';
export const webSession = Platform.OS === 'web';
export type ConnectionStatus = 'Not configured' | 'Not tested' | 'Connected' | 'Invalid';
export const useConnection = create<{
  configured: boolean;
  status: ConnectionStatus;
  revision: number;
  mark: (status: ConnectionStatus) => void;
  initialize: () => Promise<void>;
  replace: (key: string) => Promise<void>;
  remove: () => Promise<void>;
}>((set, get) => ({
  configured: false,
  status: 'Not configured',
  revision: 0,
  mark: (status) => set({ status }),
  async initialize() {
    const key = await getKey();
    if (key && !get().configured) set({ configured: true, status: 'Not tested' });
  },
  async replace(key) {
    if (webSession) sessionKey = key;
    else await SecureStore.setItemAsync(id, key);
    clearVideoCache();
    set((state) => ({ configured: true, status: 'Not tested', revision: state.revision + 1 }));
  },
  async remove() {
    if (webSession) sessionKey = '';
    else await SecureStore.deleteItemAsync(id);
    clearVideoCache();
    set((state) => ({ configured: false, status: 'Not configured', revision: state.revision + 1 }));
  },
}));
export async function getKey(): Promise<string> {
  return webSession ? sessionKey : ((await SecureStore.getItemAsync(id)) ?? '');
}
