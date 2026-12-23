// derived from: openchamber/packages/ui/src/components/icon/Icon.tsx @ 2b94db847
// Adaptations: kit-scoped sprite element and `kit-` symbol prefix (coexistence
// with other sprite systems), DIRECTIONAL_ICONS typed as string so the
// lean generated sprite cannot break this file's typing.
import React from "react";
import { cn } from "../lib/utils";
import type { IconName } from "./icons";
import { useProductIconResolver } from "./productIcons";
import { iconSpriteData } from "./sprite";

const SPRITE_ID = "ttyx-ui-kit-icon-sprite";
const SYMBOL_PREFIX = "kit-";

let spriteInjected = false;

function ensureSpriteOnce() {
  if (spriteInjected) return;
  if (typeof document === "undefined") return;
  const body = document.body;
  if (!body) return;

  const existing = document.getElementById(SPRITE_ID);
  if (existing) {
    spriteInjected = true;
    return;
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = SPRITE_ID;
  svg.setAttribute("aria-hidden", "true");
  svg.style.display = "none";
  svg.innerHTML = Object.entries(iconSpriteData)
    .map(
      ([name, content]) =>
        `<symbol id="${SYMBOL_PREFIX}${name}" viewBox="0 0 24 24">${content}</symbol>`,
    )
    .join("");
  body.insertBefore(svg, body.firstChild);
  spriteInjected = true;
}

/**
 * Append a single missing symbol. Needed when the sprite was injected before a
 * newly generated icon landed (HMR / late sprite regenerate) — a one-shot
 * inject would otherwise leave the <use> reference pointing at nothing.
 */
function ensureSpriteSymbol(name: IconName) {
  if (typeof document === "undefined") return;
  ensureSpriteOnce();
  if (document.getElementById(`${SYMBOL_PREFIX}${name}`)) return;

  const content = iconSpriteData[name];
  if (typeof content !== "string") return;

  const sprite = document.getElementById(SPRITE_ID);
  if (!sprite) return;

  const symbol = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "symbol",
  );
  symbol.id = `${SYMBOL_PREFIX}${name}`;
  symbol.setAttribute("viewBox", "0 0 24 24");
  symbol.innerHTML = content;
  sprite.appendChild(symbol);
}

// Icons whose meaning has a horizontal direction; utilities.css mirrors them
// in a right-to-left layout. Keyboard glyphs stay out: keys are physical.
const DIRECTIONAL_ICONS: ReadonlySet<string> = new Set<string>([
  "arrow-left",
  "arrow-right",
  "arrow-left-s",
  "arrow-right-s",
  "arrow-go-back",
  "arrow-go-forward",
  "layout-left",
  "layout-right",
  "menu-fold-2",
  "send-plane",
  "send-plane-2",
]);

export interface IconProps extends React.ComponentPropsWithoutRef<"svg"> {
  name?: IconName;
  /** The exact VS Code codicon id when the caller knows it. */
  codicon?: string;
}

export const Icon = React.memo(
  ({ name, codicon, className, ...rest }: IconProps) => {
    const resolveProductIcon = useProductIconResolver();
    const productIcon = resolveProductIcon?.(name, codicon) ?? null;
    if (!productIcon && name === undefined) return null;
    // Inline sprite injection during render — must run before <use> tries
    // to resolve the reference during the same commit.
    if (!productIcon && name !== undefined && typeof document !== "undefined") {
      ensureSpriteSymbol(name);
    }

    return (
      <svg
        className={cn("remixicon", className)}
        viewBox={productIcon ? "0 0 16 16" : "0 0 24 24"}
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        data-directional={
          name !== undefined && DIRECTIONAL_ICONS.has(name) ? "" : undefined
        }
        {...rest}
      >
        {productIcon ? (
          <text
            x="8"
            y="8"
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="16"
            fill="currentColor"
            fontFamily={productIcon.fontFamily}
            fontWeight={productIcon.fontWeight}
            fontStyle={productIcon.fontStyle}
          >
            {productIcon.character}
          </text>
        ) : name !== undefined ? (
          <use href={`#${SYMBOL_PREFIX}${name}`} />
        ) : null}
      </svg>
    );
  },
);

Icon.displayName = "Icon";
