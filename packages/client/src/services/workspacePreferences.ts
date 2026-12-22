import { isTemporarySession } from "./http";

export function readPreference(key: string): string | null {
  if (isTemporarySession()) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    console.warn("[Preferences] Browser storage read failed");
    return null;
  }
}

export function writePreference(key: string, value: string | null): void {
  if (isTemporarySession()) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    console.warn("[Preferences] Browser storage write failed");
  }
}
