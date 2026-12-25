import { Capacitor } from "@capacitor/core";

/** Where the Android app finds the server. scripts/build-app.mjs sets VITE_API_URL; without it the app refuses to sync. */
export const API_BASE: string = import.meta.env.VITE_API_URL ?? "";

export function apiUrl(path: string) {
  return Capacitor.isNativePlatform() ? `${API_BASE}${path}` : path;
}
