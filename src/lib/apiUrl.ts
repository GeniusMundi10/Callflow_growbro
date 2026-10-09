import { Capacitor } from "@capacitor/core";

export function apiUrl(path: string) {
  return Capacitor.isNativePlatform() ? `https://callflow.eltcorporate.com${path}` : path;
}
