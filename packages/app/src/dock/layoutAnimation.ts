// The layout-animation coordinator now lives in the kit (change
// extract-dock-layout-into-ui-kit): the app keeps this module as a re-export
// so its established import sites (`../layoutAnimation`, `../../dock/layoutAnimation`)
// keep working unchanged, while the implementation itself is the kit's
// single copy.
export {
  beginLayoutAnimation,
  cancelWhenLayoutSettled,
  isLayoutAnimating,
  LAYOUT_ANIMATION_EASING,
  LAYOUT_ANIMATION_MS,
  onLayoutAnimationStart,
  prefersReducedMotion,
  runWhenLayoutSettled,
} from "@ttyx/ui-kit";