// Type fixture for spec "Icon Sprite System" / scenario "Unknown names fail
// type-checking". Compiled by `npm run typecheck`; the directives below must
// each catch an error, so a name that accidentally becomes valid breaks the
// build with "Unused '@ts-expect-error' directive".
import { Icon } from "../src/icon/Icon";

export const known = [
  <Icon key="check" name="check" />,
  <Icon key="close" name="close" />,
];

export const unknownNames = [
  // Not a glyph in the generated sprite.
  // @ts-expect-error unknown icon name must not type-check
  <Icon key="nope" name="definitely-not-a-glyph" />,
  // An upstream sprite name the lean kit sprite does not carry.
  // @ts-expect-error unused glyph must not type-check
  <Icon key="bulk" name="github" />,
];
