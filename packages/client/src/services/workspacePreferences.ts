import { isTemporarySession } from "./http";

export function readPreference(key: string): string | null {
  if (isTemporarySession()) return null;
  try {
    return localStorage.getItem(key);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.warn("[Preferences] Cannot read browser storage:", error.name);
    return null;
  }
}

export function writePreference(key: string, value: string | null): void {
  if (isTemporarySession()) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.warn("[Preferences] Cannot persist preference:", error.name);
  }
}
