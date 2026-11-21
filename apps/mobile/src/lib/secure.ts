import { Capacitor } from '@capacitor/core';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';

/**
 * Secrets (refresh token, installation id) live in the Android Keystore-backed store on device.
 * The browser fallback (sessionStorage) exists for development only and is never used in the APK.
 */
const native = () => Capacitor.isNativePlatform();
export const secure = {
  async get(k: string): Promise<string | null> {
    try { return native() ? ((await SecureStorage.get(k)) as string | null) : sessionStorage.getItem(`sm:${k}`); } catch { return null; }
  },
  async set(k: string, v: string) { if (native()) await SecureStorage.set(k, v); else sessionStorage.setItem(`sm:${k}`, v); },
  async remove(k: string) { try { if (native()) await SecureStorage.remove(k); else sessionStorage.removeItem(`sm:${k}`); } catch { /* ignore */ } },
};
/** Random per-install identifier. Deliberately NOT IMEI/serial. */
export async function installId(): Promise<string> {
  let id = await secure.get('installId');
  if (!id) { id = crypto.randomUUID(); await secure.set('installId', id); }
  return id;
}
