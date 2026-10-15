import { useSyncExternalStore } from "react";

/** Live `matchMedia` result, e.g. to render a table OR cards instead of both with one hidden by CSS. */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

/** Tailwind's `md` breakpoint. */
export const DESKTOP = "(min-width: 768px)";
