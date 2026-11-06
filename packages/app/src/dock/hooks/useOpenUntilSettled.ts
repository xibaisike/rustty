import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  cancelWhenLayoutSettled,
  runWhenLayoutSettled,
} from "../layoutAnimation";

/**
 * Whether a zone still counts as shown: true at once when it opens, and
 * through its closing animation (`layoutAnimation.ts`) until that ends.
 * Call it after the layout effect that begins the animation, so a toggle's
 * animation is already running when this hook queues behind it.
 *
 * Port of the reference `useOpenUntilSettled`.
 */
export function useOpenUntilSettled(isOpen: boolean): boolean {
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const [settledOpen, setSettledOpen] = useState(isOpen);
  const settle = useCallback(() => setSettledOpen(isOpenRef.current), []);
  useLayoutEffect(() => {
    runWhenLayoutSettled(settle);
  }, [isOpen, settle]);
  useEffect(() => () => cancelWhenLayoutSettled(settle), [settle]);
  return isOpen || settledOpen;
}
