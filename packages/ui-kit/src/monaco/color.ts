// Resolves kit CSS tokens to the `#RRGGBB[AA]` strings monaco's theme
// definition requires. Tokens are OKLCH (and occasionally color-mix-derived),
// none of which monaco parses, so each read probes a detached element for the
// browser-computed color and converts per color space.

const srgbToHexChannel = (x: number) =>
  Math.round(Math.min(255, Math.max(0, x * 255)))
    .toString(16)
    .padStart(2, "0");

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

function oklabToSrgb(
  l: number,
  a: number,
  b: number,
): [number, number, number] {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l_ ** 3,
    m3 = m_ ** 3,
    s3 = s_ ** 3;
  const r = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const bl = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;
  return [
    linearToSrgb(Math.min(1, Math.max(0, r))),
    linearToSrgb(Math.min(1, Math.max(0, g))),
    linearToSrgb(Math.min(1, Math.max(0, bl))),
  ];
}

function oklchToHex(l: number, c: number, hDeg: number, alpha: number): string {
  const h = (hDeg * Math.PI) / 180;
  const [r, g, b] = oklabToSrgb(l, Math.cos(h) * c, Math.sin(h) * c);
  return toHex(r, g, b, alpha);
}

function toHex(r: number, g: number, b: number, alpha: number): string {
  const hex = `#${srgbToHexChannel(r)}${srgbToHexChannel(g)}${srgbToHexChannel(b)}`;
  return alpha >= 1 ? hex : `${hex}${srgbToHexChannel(alpha)}`;
}

/** Parses the `getComputedStyle` color serializations we accept into hex.
 *  Returns null for anything unrecognized (monaco keeps its built-in color). */
export function computedColorToHex(computed: string): string | null {
  const parseAlpha = (raw: string | undefined): number => {
    if (raw === undefined || raw === "") return 1;
    if (raw.endsWith("%")) return Number(raw.slice(0, -1)) / 100;
    const n = Number(raw);
    return Number.isNaN(n) ? 1 : n;
  };
  let match = computed.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    // Accept both comma (`rgba(255, 0, 0, 0.5)`) and space
    // (`rgb(255 0 0 / 50%)`) serializations.
    const hadCommas = match[1].includes(",");
    const inner = match[1].replace(/\s*,\s*/g, " ").trim();
    const [base, slashAlpha] = inner.split("/").map((s) => s.trim());
    const channels = base.split(/\s+/).filter(Boolean);
    const alpha =
      slashAlpha !== undefined
        ? parseAlpha(slashAlpha)
        : hadCommas && channels.length === 4
          ? parseAlpha(channels.pop())
          : 1;
    if (channels.length !== 3) return null;
    const channel = (raw: string): number =>
      raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw) / 255;
    const [r, g, b] = channels.map(channel);
    if ([r, g, b].some(Number.isNaN)) return null;
    return toHex(r, g, b, alpha);
  }
  match = computed.match(/^oklch\(([^)]+)\)$/);
  if (match) {
    const cleaned = match[1].replace("/", " ").split(/\s+/).filter(Boolean);
    const [l, c, h, a = 1] = cleaned.map(Number);
    if ([l, c, h].some(Number.isNaN)) return null;
    return oklchToHex(l, c, h, a);
  }
  match = computed.match(/^color\(srgb ([^)]+)\)$/);
  if (match) {
    const cleaned = match[1].replace("/", " ").split(/\s+/).filter(Boolean);
    const [r, g, b, a = 1] = cleaned.map(Number);
    if ([r, g, b].some(Number.isNaN)) return null;
    return toHex(r, g, b, a);
  }
  // Hex passthrough (authored hex tokens never need conversion).
  if (/^#[0-9a-f]{3,8}$/i.test(computed)) {
    return computed.length === 4 || computed.length === 5
      ? computed
          .slice(1)
          .split("")
          .map((c) => c + c)
          .join("")
          .replace(/^/, "#")
      : computed;
  }
  return null;
}

/** Restates a resolved `#RRGGBB[AA]` color at `alpha` (0..1). Monaco paints
 *  anything it calls a "background" over the document — diff word ranges, the
 *  diagonal fill, scrollbar sliders — so those fills have to come out
 *  translucent or they hide the text and decorations underneath. */
export function withAlpha(hex: string | null, alpha: number): string | null {
  if (!hex) return null;
  const rgb = hex.slice(0, 7);
  if (!/^#[0-9a-f]{6}$/i.test(rgb)) return null;
  return `${rgb}${srgbToHexChannel(alpha)}`;
}

let probe: HTMLSpanElement | null = null;

/** Resolves a kit token (`--card`) through the live document to hex. A
 *  direct token read covers hex/rgb/oklch authored values; the probe fallback
 *  resolves composed values (var chains, color-mix) browsers only compute on
 *  an element. jsdom has neither resolution, so tests define tokens directly. */
export function tokenToHex(tokenName: string): string | null {
  if (typeof document === "undefined") return null;
  const direct = getComputedStyle(document.documentElement)
    .getPropertyValue(tokenName)
    .trim();
  if (direct) {
    const parsed = computedColorToHex(direct);
    if (parsed) return parsed;
  }
  if (!probe) {
    probe = document.createElement("span");
    probe.style.display = "none";
  }
  probe.style.color = `var(${tokenName})`;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  if (!computed) return null;
  const parsed = computedColorToHex(computed);
  return parsed;
}
