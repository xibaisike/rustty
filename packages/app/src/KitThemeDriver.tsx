import { useLayoutEffect, useRef } from "react";

import { useTheme } from "./theme";

/**
 * The kit toggles nothing: the app owns the theme. This driver applies the
 * active theme from the `theme.ts` store (the source of truth, including
 * system-preference selection) to the root element as the kit's `.dark`
 * class, and suppresses the kit's color transitions for one frame during a
 * swap via `oc-theme-switching` (see ui-kit README, "Own the theme class").
 *
 * Renders nothing — mount it once alongside the app root.
 */
export function KitThemeDriver() {
  const theme = useTheme();
  const isFirstApplication = useRef(true);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const isDark = theme === "dark";

    if (isFirstApplication.current) {
      // First paint: apply before the browser paints (layout effect), no
      // transition to suppress.
      isFirstApplication.current = false;
      root.classList.toggle("dark", isDark);
      return;
    }

    root.classList.add("oc-theme-switching");
    root.classList.toggle("dark", isDark);
    const raf = requestAnimationFrame(() =>
      root.classList.remove("oc-theme-switching"),
    );
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  return null;
}
