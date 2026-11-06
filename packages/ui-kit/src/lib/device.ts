// Kit device seam (change add-ui-kit, design.md Decision 3): upstream's
// `@/lib/device` reads the desktop shell, the VS Code runtime and the iPad app
// — none of which exist here. This is the inlined UA + pointer check the kit
// needs, with the same `DeviceInfo` shape `useDeviceInfo` returns upstream so
// ported components keep reading `isMobile` / `isTablet` / `isDesktop`.
import * as React from "react";

export type DeviceType = "desktop" | "mobile" | "tablet";

export interface DeviceInfo {
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  deviceType: DeviceType;
  screenWidth: number;
  hasTouchInput: boolean;
}

const MOBILE_UA = /android.*mobile|iphone|ipod/i;
const TABLET_UA = /android(?!.*mobile)|ipad/i;

const readViewportWidth = (): number =>
  typeof window === "undefined" ? 1024 : window.innerWidth || document.documentElement.clientWidth || 1024;

const hasTouch = (): boolean =>
  typeof window !== "undefined" &&
  ("ontouchstart" in window || (navigator.maxTouchPoints ?? 0) > 0);

const coarsePointer = (): boolean =>
  typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

/** Resolve the device class from the user agent, with touch as a fallback. */
export function getDeviceInfo(): DeviceInfo {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const touch = hasTouch() || coarsePointer();
  const width = readViewportWidth();

  const isTablet = TABLET_UA.test(ua) || (touch && width >= 640 && width < 1024);
  const isMobile = MOBILE_UA.test(ua) || (touch && width < 640);
  const isDesktop = !isMobile && !isTablet;

  const deviceType: DeviceType = isMobile ? "mobile" : isTablet ? "tablet" : "desktop";
  return { isMobile, isTablet, isDesktop, deviceType, screenWidth: width, hasTouchInput: touch };
}

/** Tracks the viewport so a rotated tablet re-classifies. */
export function useDeviceInfo(): DeviceInfo {
  const [info, setInfo] = React.useState(getDeviceInfo);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setInfo(getDeviceInfo());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return info;
}
