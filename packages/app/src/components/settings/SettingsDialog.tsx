import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Icon,
  Input,
  ProductIconProvider,
  Switch,
  useConfirmDialog,
} from "@ttyx/ui-kit";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { DEFAULT_PRODUCT_ICON_THEME_ID } from "../../appearancePersistence";
import { RailSurfacesSection } from "../../dock/components/rail/RailSurfacesDialog";
import type { SidebarPanelDef } from "../../dock/surface/SidebarRegistry";
import { themeCatalogModel } from "../../models/ThemeCatalogModel";
import { dirtySections, discardDirty, isAnyDirty } from "../../settings/dirty";
import {
  type AppearanceMode,
  setIconTheme,
  setMode,
  setProductIconTheme,
  setTheme,
  useAppearance,
  useExtensionColorThemes,
  useExtensionIconThemes,
  useExtensionProductIconThemes,
  useTheme,
  useThemeCatalog,
} from "../../theme";
import {
  defaultTheme,
  iconGlyphUrl,
  mergeIconThemes,
  mergeThemes,
  resolveFileGlyph,
  resolveFolderGlyph,
  resolveVariant,
  terminalPaletteFor,
} from "../../themeResolution";
import type {
  IconThemeRecord,
  ProductIconGlyph,
  ProductIconThemeRecord,
  ThemeRecord,
} from "../../utils/themeApi";
import { ThemeIconImage } from "../common/ThemeIconImage";
import { AgentsSection } from "./sections/agents/AgentsSection";
import { ExtensionsSection } from "./sections/extensions/ExtensionsSection";
import { FilesSection } from "./sections/files/FilesSection";
import { GeneralSection } from "./sections/general/GeneralSection";
import { HotkeysSection } from "./sections/hotkeys/HotkeysSection";
import { LspSection } from "./sections/lsp/LspSection";
import { ServerSection } from "./sections/server/ServerSection";
import { SkillsSection } from "./sections/skills/SkillsSection";
import "./settings.scss";

/**
 * The app's Settings dialog. Appearance and feature configuration share one
 * settings surface and update their respective stores immediately.
 */

export interface RailSurfacesSettings {
  registry: ReadonlyArray<SidebarPanelDef>;
  savedOrder: readonly string[];
  hidden: readonly string[];
  onOrderChange: (order: string[]) => void;
  onHiddenChange: (hidden: string[]) => void;
}

/** The rail's hover-preview setting, owned by the shell's persisted view state. */
interface RailHoverPreviewSettings {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}

/** The floating zone's visibility, owned by the shell's persisted view state. */
export interface FloatZoneVisibilitySettings {
  visible: boolean;
  onChange: (visible: boolean) => void;
}

/**
 * One setting row: the label says what the control governs, the switch is the
 * control, and a line under the label says what it does while it is on.
 */
function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="ttyd-settings__row">
      <label className="ttyd-settings__row-label" htmlFor={`setting-${label}`}>
        <span className="ttyd-settings__row-title">{label}</span>
        <span className="ttyd-settings__row-description">{description}</span>
      </label>
      <Switch
        id={`setting-${label}`}
        checked={checked}
        onCheckedChange={onChange}
        aria-label={label}
      />
    </div>
  );
}

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "features"
  | "server"
  | "hotkeys"
  | "files"
  | "lsp"
  | "extensions"
  | "agents"
  | "skills";

/**
 * The nav icons are drawn here (not the kit sprite) so every section carries
 * one consistent 24-grid stroke glyph that inherits the tab's text color.
 */
const SECTION_ICON_PATHS: Record<SettingsSectionId, React.ReactNode> = {
  general: (
    <>
      <path d="M5 4v6M5 14v6M12 4v2M12 10v10M19 4v10M19 18v2" />
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="8" r="2" />
      <circle cx="19" cy="16" r="2" />
    </>
  ),
  appearance: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
    </>
  ),
  features: (
    <>
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h9M17 17h3" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="15" cy="17" r="2" />
    </>
  ),
  server: (
    <>
      <rect x="3.5" y="4" width="17" height="7" rx="2" />
      <rect x="3.5" y="13" width="17" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01M11 7.5h2M11 16.5h2" />
    </>
  ),
  hotkeys: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6.5 10h.01M10.25 10h.01M14 10h.01M17.5 10h.01M6.5 14h.01M17.5 14h.01M9.5 14h5" />
    </>
  ),
  files: (
    <path d="M3.5 6.5A2.5 2.5 0 0 1 6 4h3.2c.7 0 1.3.3 1.8.8l1.2 1.4c.2.2.5.3.8.3H18a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17v-10.5Z" />
  ),
  lsp: <path d="M8.5 7 4 12l4.5 5M15.5 7 20 12l-4.5 5M13.2 4.5l-2.4 15" />,
  extensions: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <path d="M17 13.5v7M13.5 17h7" />
    </>
  ),
  agents: (
    <>
      <path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5Z" />
      <path d="M18.5 15.5c.3 1.7 1.1 2.5 2.8 2.8-1.7.3-2.5 1.1-2.8 2.8-.3-1.7-1.1-2.5-2.8-2.8 1.7-.3 2.5-1.1 2.8-2.8Z" />
    </>
  ),
  skills: <path d="M13.5 2.5 4.5 13.5h6l-1 8 9-11h-6l1-8Z" />,
};

function SectionIcon({
  id,
  className,
}: {
  id: SettingsSectionId;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {SECTION_ICON_PATHS[id]}
    </svg>
  );
}

/** The dialog's section registry, in presentation order. */
export const SETTINGS_SECTIONS: ReadonlyArray<{
  id: SettingsSectionId;
  label: string;
  group: string;
  description: string;
}> = [
  {
    id: "general",
    label: "General",
    group: "Personalize",
    description: "Cursor, font, and Option-key behavior for terminals.",
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "Personalize",
    description: "Mode, color theme, file icon theme, and product icon theme.",
  },
  {
    id: "features",
    label: "Features",
    group: "Personalize",
    description: "Rail hover preview, floating zone, and panel visibility.",
  },
  {
    id: "server",
    label: "Server",
    group: "Workspace",
    description: "The local ttyd server lifecycle and listening port.",
  },
  {
    id: "hotkeys",
    label: "Hotkeys",
    group: "Workspace",
    description: "Review and rebind this device's keyboard shortcuts.",
  },
  {
    id: "files",
    label: "Files",
    group: "Workspace",
    description:
      "Workspaces, where new surfaces open, and which editor takes each suffix.",
  },
  {
    id: "lsp",
    label: "LSP",
    group: "Workspace",
    description: "Detected language servers and per-language enablement.",
  },
  {
    id: "extensions",
    label: "Extensions",
    group: "Workspace",
    description: "Installed extensions, listed by the kind that hosts them.",
  },
  // {
  //   id: "agents",
  //   label: "Agents",
  //   group: "Intelligence",
  //   description: "Agent engines, their commands, and environment.",
  // },
  // {
  //   id: "skills",
  //   label: "Skills",
  //   group: "Intelligence",
  //   description: "Skill packs discovered from the project and your account.",
  // },
];

const SECTION_KEYWORDS: Record<SettingsSectionId, readonly string[]> = {
  general: [
    "cursor",
    "blink",
    "font",
    "family",
    "weight",
    "size",
    "line height",
    "option",
    "mac",
    "terminal",
  ],
  appearance: [
    "mode",
    "light",
    "dark",
    "system",
    "theme",
    "color",
    "icon theme",
    "product icon",
  ],
  features: ["hover preview", "floating zone", "rail", "panels", "visibility"],
  server: [
    "ttyd",
    "port",
    "start",
    "stop",
    "vscode",
    "vs code",
    "extension host",
    "log",
  ],
  hotkeys: ["keyboard", "shortcuts", "bindings", "rebind"],
  files: ["workspaces", "folder", "alias", "editor", "suffix", "open area"],
  lsp: ["language server", "diagnostics", "typescript", "rust", "python"],
  extensions: [
    "installed",
    "marketplace",
    "browser",
    "node",
    "openvsx",
    "install",
    "uninstall",
  ],
  agents: ["agent", "engines", "ai"],
  skills: ["skills", "packs"],
};

const MODES: Array<{ value: AppearanceMode; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const MODE_ICON_PATHS: Record<AppearanceMode, React.ReactNode> = {
  system: (
    <>
      <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
      <path d="M9 20.5h6M12 17v3.5" />
    </>
  ),
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" />
    </>
  ),
  dark: <path d="M20 14.8A8.6 8.6 0 1 1 9.2 4a7 7 0 0 0 10.8 10.8Z" />,
};

function ModeIcon({ value }: { value: AppearanceMode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="ttyd-settings__mode-icon"
      aria-hidden="true"
      focusable="false"
    >
      {MODE_ICON_PATHS[value]}
    </svg>
  );
}

const ANSI_SWATCHES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

/** Foreground-derived alpha, as rgba() so Safari 14 needs no color-mix. */
function inkAlpha(hex: string, alpha: number): string {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return hex;
  const raw = hex.slice(1);
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  const n = Number.parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * One theme option in the Appearance section (register-builtin-theme-catalog):
 * the card IS a miniature terminal window painted from the theme's palette for
 * the resolved mode — traffic lights, prompt line, description as a comment and
 * the eight ANSI chips. A variant the theme does not declare paints the default
 * theme's palette and says so in the comment. Selecting applies immediately
 * (no Save step); the selection is announced with `aria-pressed`.
 */
function ThemeCard({
  theme,
  fallback,
}: {
  theme: ThemeRecord;
  fallback: ThemeRecord;
}) {
  const { theme: selected } = useAppearance();
  const mode = useTheme();
  const isSelected = theme.id === selected;
  const ownsMode = Boolean(theme.variants[mode]);
  const palette = terminalPaletteFor(resolveVariant(theme, mode, fallback));
  const ink = palette.foreground ?? "#ffffff";

  return (
    <button
      type="button"
      className={
        isSelected
          ? "ttyd-settings__theme ttyd-settings__theme--selected"
          : "ttyd-settings__theme"
      }
      style={
        {
          "--term-bg": palette.background,
          "--term-ink": ink,
          "--term-muted": inkAlpha(ink, 0.66),
          "--term-edge": inkAlpha(ink, 0.16),
          "--term-edge-strong": inkAlpha(ink, 0.34),
          "--term-bar": inkAlpha(ink, 0.06),
          "--term-chip-ring": inkAlpha(ink, 0.1),
          "--term-cursor": palette.cursor ?? ink,
        } as CSSProperties
      }
      aria-pressed={isSelected}
      aria-label={`${theme.name} theme`}
      onClick={() => setTheme(theme.id)}
    >
      <span className="ttyd-settings__term-bar">
        <span className="ttyd-settings__term-dots" aria-hidden="true">
          <i style={{ background: palette.red }} />
          <i style={{ background: palette.yellow }} />
          <i style={{ background: palette.green }} />
        </span>
        <span className="ttyd-settings__term-title">{theme.name}</span>
        <span className="ttyd-settings__term-mode">{mode}</span>
      </span>
      <span className="ttyd-settings__term-body">
        <span className="ttyd-settings__term-line">
          $ <span style={{ color: palette.green }}>ttyx</span>{" "}
          <span style={{ color: palette.blue }}>src</span>{" "}
          <span style={{ color: palette.yellow }}>Cargo.toml</span>
          <span className="ttyd-settings__term-cursor" aria-hidden="true" />
        </span>
        <span className="ttyd-settings__term-comment">
          {ownsMode ? "" : `${mode} falls back to Default · `}
          {theme.description ?? ""}
        </span>
        <span className="ttyd-settings__term-chips" aria-hidden="true">
          {ANSI_SWATCHES.map((key) => (
            <i
              key={key}
              style={{ background: palette[key] as string | undefined }}
            />
          ))}
        </span>
      </span>
    </button>
  );
}

/**
 * The names an icon-theme card samples, resolved through that theme's own
 * rules: a folder, an exact-name file, and an extension-matched file.
 */
const ICON_THEME_SAMPLES: ReadonlyArray<{
  kind: "file" | "folder";
  name: string;
}> = [
  { kind: "folder", name: "src" },
  { kind: "file", name: "package.json" },
  { kind: "file", name: "app.ts" },
];

/**
 * One icon-theme option in the Appearance radiogroup. The card samples the
 * theme's real catalog glyph assets (not sprite placeholders), and selecting
 * it applies immediately through `setIconTheme`.
 */
function IconThemeCard({ theme }: { theme: IconThemeRecord }) {
  const { iconTheme: selected } = useAppearance();
  const isSelected = theme.id === selected;

  const samples = ICON_THEME_SAMPLES.map((sample) =>
    sample.kind === "folder"
      ? resolveFolderGlyph(theme, sample.name, false)
      : resolveFileGlyph(theme, sample.name),
  ).filter(
    (glyphId): glyphId is string =>
      glyphId !== null && theme.glyphs[glyphId] !== undefined,
  );

  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      className={
        isSelected
          ? "ttyd-settings__icon-theme ttyd-settings__icon-theme--selected"
          : "ttyd-settings__icon-theme"
      }
      aria-label={`${theme.name} icon theme`}
      onClick={() => setIconTheme(theme.id)}
    >
      <span className="ttyd-settings__icon-theme-name">{theme.name}</span>
      <span className="ttyd-settings__icon-theme-sample">
        {samples.map((glyphId) => (
          <ThemeIconImage
            key={glyphId}
            themeId={theme.id}
            glyphId={glyphId}
            url={iconGlyphUrl(theme, glyphId) ?? undefined}
            className="ttyd-settings__icon-theme-glyph"
          />
        ))}
      </span>
    </button>
  );
}

const PRODUCT_ICON_SAMPLES = [
  "files",
  "search",
  "source-control",
  "settings-gear",
  "terminal",
  "account",
] as const;

const DEFAULT_PRODUCT_ICON_SAMPLES = [
  "node-tree",
  "search",
  "git-branch",
  "terminal-box",
  "user",
] as const;

function productGlyphStyle(glyph: ProductIconGlyph): CSSProperties {
  return {
    fontFamily: glyph.fontFamily,
    fontWeight: glyph.fontWeight as CSSProperties["fontWeight"],
    fontStyle: glyph.fontStyle as CSSProperties["fontStyle"],
  };
}

/**
 * One product-icon-theme option in the Appearance radiogroup. Extension themes
 * sample their own font glyphs; the default card samples the kit sprites.
 */
function ProductIconThemeCard({
  id,
  name,
  theme,
}: {
  id: string;
  name: string;
  theme?: ProductIconThemeRecord;
}) {
  const { productIconTheme: selected } = useAppearance();
  const isSelected = id === selected;
  const samples = theme
    ? PRODUCT_ICON_SAMPLES.flatMap((codicon) => {
        const glyph = theme.glyphs[codicon];
        return glyph ? [glyph] : [];
      })
    : [];

  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      className={
        isSelected
          ? "ttyd-settings__product-icon-theme ttyd-settings__product-icon-theme--selected"
          : "ttyd-settings__product-icon-theme"
      }
      aria-label={`${name} product icon theme`}
      onClick={() => setProductIconTheme(id)}
    >
      <span className="ttyd-settings__product-icon-name">{name}</span>
      <span className="ttyd-settings__product-icon-sample">
        {theme ? (
          samples.map((glyph, index) => (
            <span
              key={`${glyph.fontFamily}-${index}`}
              className="ttyd-settings__product-icon-glyph"
              style={productGlyphStyle(glyph)}
              aria-hidden="true"
            >
              {glyph.character}
            </span>
          ))
        ) : (
          <ProductIconProvider resolver={null}>
            {DEFAULT_PRODUCT_ICON_SAMPLES.map((sample) => (
              <Icon
                key={sample}
                name={sample}
                className="ttyd-settings__product-icon-glyph"
              />
            ))}
          </ProductIconProvider>
        )}
      </span>
    </button>
  );
}

/** The catalog-degraded state: an explanation plus the on-demand retry. */
function CatalogUnavailable({ message }: { message: string | null }) {
  return (
    <div className="ttyd-settings__catalog-unavailable" role="note">
      <p className="ttyd-settings__hint">
        The theme catalog could not be loaded
        {message ? ` (${message})` : ""}. The app is using the default
        appearance; other features are unaffected.
      </p>
      <button
        type="button"
        className="ttyd-settings__button"
        onClick={() => void themeCatalogModel.retry()}
      >
        Retry
      </button>
    </div>
  );
}

function AppearanceSection() {
  const { mode } = useAppearance();
  const catalog = useThemeCatalog();
  const extensionIconThemes = useExtensionIconThemes();
  const extensionColorThemes = useExtensionColorThemes();
  const productIconThemes = useExtensionProductIconThemes();
  const [query, setQuery] = useState("");

  const themes = mergeThemes(
    catalog.themes,
    extensionColorThemes.map((theme) => theme.record),
  );
  const iconThemes = mergeIconThemes(catalog.iconThemes, extensionIconThemes);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredThemes = normalizedQuery
    ? themes.filter(
        (theme) =>
          theme.name.toLowerCase().includes(normalizedQuery) ||
          (theme.description ?? "").toLowerCase().includes(normalizedQuery),
      )
    : themes;

  return (
    <div className="ttyd-settings__section" data-testid="settings-appearance">
      <h3 className="ttyd-settings__section-label">Mode</h3>
      <div
        className="ttyd-settings__modes"
        role="radiogroup"
        aria-label="Appearance mode"
      >
        {MODES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            className={
              mode === value
                ? "ttyd-settings__mode ttyd-settings__mode--active"
                : "ttyd-settings__mode"
            }
            onClick={() => setMode(value)}
          >
            <ModeIcon value={value} />
            {label}
          </button>
        ))}
      </div>
      {catalog.status === "unavailable" ? (
        <CatalogUnavailable message={catalog.error?.message ?? null} />
      ) : catalog.status !== "ready" ? (
        <p className="ttyd-settings__hint">Loading the theme catalog…</p>
      ) : (
        <>
          <h3 className="ttyd-settings__section-label">Theme</h3>
          <div className="ttyd-settings__search">
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              className="ttyd-settings__search-icon"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20.5 20.5-4.2-4.2" />
            </svg>
            <Input
              type="search"
              inputSize="compact"
              className="ttyd-settings__theme-filter"
              placeholder="Filter themes by name or description"
              aria-label="Filter themes"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <span className="ttyd-settings__search-count" aria-live="polite">
              {normalizedQuery
                ? `${filteredThemes.length} of ${themes.length}`
                : `${themes.length} themes`}
            </span>
          </div>
          <div className="ttyd-settings__themes">
            {filteredThemes.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                fallback={catalog.themes ? defaultTheme(catalog.themes) : theme}
              />
            ))}
          </div>
          {filteredThemes.length === 0 && (
            <p className="ttyd-settings__hint">No themes match “{query}”.</p>
          )}
          <h3 className="ttyd-settings__section-label" id="icon-theme-label">
            Icon theme
          </h3>
          <div
            className="ttyd-settings__icon-themes"
            role="radiogroup"
            aria-labelledby="icon-theme-label"
          >
            {iconThemes.map((theme) => (
              <IconThemeCard key={theme.id} theme={theme} />
            ))}
          </div>
        </>
      )}
      {productIconThemes.length > 0 ? (
        <>
          <h3
            className="ttyd-settings__section-label"
            id="product-icon-theme-label"
          >
            Product icon theme
          </h3>
          <div
            className="ttyd-settings__product-icon-themes"
            role="radiogroup"
            aria-labelledby="product-icon-theme-label"
          >
            <ProductIconThemeCard
              id={DEFAULT_PRODUCT_ICON_THEME_ID}
              name="Default"
            />
            {productIconThemes.map((theme) => (
              <ProductIconThemeCard
                key={theme.id}
                id={theme.id}
                name={theme.name}
                theme={theme}
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function FeaturesSection({
  railSurfaces,
  railHoverPreview,
  floatZone,
}: {
  railSurfaces?: RailSurfacesSettings;
  railHoverPreview?: RailHoverPreviewSettings;
  floatZone?: FloatZoneVisibilitySettings;
}) {
  return (
    <>
      {railHoverPreview ? (
        <div className="ttyd-settings__section">
          <h3 className="ttyd-settings__section-label">Context rail</h3>
          <ToggleRow
            label="Hover preview"
            description="Resting the mouse on a rail icon floats its panel over the work area."
            checked={railHoverPreview.enabled}
            onChange={railHoverPreview.onChange}
          />
        </div>
      ) : null}
      {floatZone ? (
        <div className="ttyd-settings__section">
          <h3 className="ttyd-settings__section-label">Floating zone</h3>
          <ToggleRow
            label="Show floating zone"
            description="The card that hosts files and terminals opened floating. While off, its tabs wait in the bottom bar."
            checked={floatZone.visible}
            onChange={floatZone.onChange}
          />
        </div>
      ) : null}
      {railSurfaces ? <RailSurfacesSection {...railSurfaces} /> : null}
    </>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
  railSurfaces,
  railHoverPreview,
  floatZone,
  finalFocus,
  initialSection,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  railSurfaces?: RailSurfacesSettings;
  railHoverPreview?: RailHoverPreviewSettings;
  floatZone?: FloatZoneVisibilitySettings;
  /** The control that opened the dialog; focus returns here on close. */
  finalFocus?: RefObject<HTMLElement | null>;
  /** Section an open intent asked for; applied each time the dialog opens. */
  initialSection?: SettingsSectionId;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(
    initialSection ?? "appearance",
  );
  const [settingsQuery, setSettingsQuery] = useState("");
  const tabRefs = useRef<
    Partial<Record<SettingsSectionId, HTMLButtonElement | null>>
  >({});
  const { confirm, dialog } = useConfirmDialog();

  useEffect(() => {
    if (open && initialSection) setActiveSection(initialSection);
  }, [open, initialSection]);

  /**
   * Ask before losing a draft. Sections register their guard in
   * `settings/dirty`; a section with no draft to lose is never asked about.
   */
  async function confirmDiscard(): Promise<boolean> {
    const pending = dirtySections();
    if (pending.length === 0) return true;
    const keep = await confirm({
      title: "Discard unsaved changes?",
      message:
        "The Agents section has engine edits that were never saved. Discarding them restores the server's current engines.",
      action: "Discard",
      decline: "Keep editing",
      destructive: true,
    });
    if (!keep) return false;
    discardDirty(pending);
    return true;
  }

  /**
   * Section switches and closes stay synchronous when nothing is dirty, so the
   * plain flow never waits on a tick; only a draft makes them wait for an
   * answer.
   */
  function activate(id: SettingsSectionId, focus = false): void {
    if (id === activeSection) return;
    const move = () => {
      setActiveSection(id);
      if (focus) tabRefs.current[id]?.focus();
    };
    if (!isAnyDirty()) {
      move();
      return;
    }
    void confirmDiscard().then((ok) => {
      if (ok) move();
    });
  }

  function requestOpenChange(next: boolean): void {
    if (next || !isAnyDirty()) {
      onOpenChange(next);
      return;
    }
    // The question nests over the still-open settings window: closing first
    // would unmount the sections and destroy the drafts "Keep editing" keeps.
    void confirmDiscard().then((ok) => {
      if (ok) onOpenChange(false);
    });
  }

  /** Roving tabindex: arrows/Home/End move selection and focus together. */
  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>): void {
    const index = SETTINGS_SECTIONS.findIndex(
      (section) => section.id === activeSection,
    );
    let next: number | null = null;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        next = (index + 1) % SETTINGS_SECTIONS.length;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next =
          (index - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = SETTINGS_SECTIONS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    activate(SETTINGS_SECTIONS[next].id, true);
  }

  const normalizedSettingsQuery = settingsQuery.trim().toLowerCase();
  const visibleSections = normalizedSettingsQuery
    ? SETTINGS_SECTIONS.filter(
        (section) =>
          section.label.toLowerCase().includes(normalizedSettingsQuery) ||
          section.description.toLowerCase().includes(normalizedSettingsQuery) ||
          (SECTION_KEYWORDS[section.id] ?? []).some((kw) =>
            kw.includes(normalizedSettingsQuery),
          ),
      )
    : SETTINGS_SECTIONS;

  const panelId = `settings-panel-${activeSection}`;
  const tabId = `settings-tab-${activeSection}`;
  const activeMeta = SETTINGS_SECTIONS.find(
    (section) => section.id === activeSection,
  );

  return (
    <>
      {dialog}
      <Dialog open={open} onOpenChange={requestOpenChange}>
        <DialogContent
          className="ttyd-settings__content"
          finalFocus={finalFocus}
        >
          <DialogHeader className="ttyd-settings__header">
            <span className="ttyd-settings__header-glyph">
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M4 8h7M15 8h5M4 16h5M13 16h7" />
                <circle cx="13" cy="8" r="2.2" />
                <circle cx="11" cy="16" r="2.2" />
              </svg>
            </span>
            <span className="ttyd-settings__header-text">
              <DialogTitle className="ttyd-settings__title">
                Settings
              </DialogTitle>
              <DialogDescription className="ttyd-settings__subtitle">
                Changes apply immediately. Drafts ask before they're discarded.
              </DialogDescription>
            </span>
            <span className="ttyd-settings__header-kbd" aria-hidden="true">
              <kbd>Esc</kbd> to close
            </span>
          </DialogHeader>
          <div className="ttyd-settings__body">
            <nav className="ttyd-settings__nav" aria-label="Settings">
              <div className="ttyd-settings__nav-search">
                <Icon
                  name="search"
                  className="ttyd-settings__nav-search-icon"
                  aria-hidden="true"
                />
                <Input
                  inputSize="compact"
                  className="ttyd-settings__nav-search-input"
                  placeholder="Search settings…"
                  aria-label="Search settings"
                  value={settingsQuery}
                  onChange={(event) => setSettingsQuery(event.target.value)}
                />
                {settingsQuery ? (
                  <button
                    type="button"
                    className="ttyd-settings__nav-search-clear"
                    aria-label="Clear settings search"
                    onClick={() => setSettingsQuery("")}
                  >
                    <Icon name="close" className="size-3" />
                  </button>
                ) : null}
              </div>
              <div
                className="ttyd-settings__tabs"
                aria-label="Settings sections"
                role="tablist"
                aria-orientation="vertical"
              >
                {visibleSections.map((section, index) => {
                  const selected = activeSection === section.id;
                  const startsGroup =
                    index === 0 ||
                    visibleSections[index - 1].group !== section.group;
                  return (
                    <div
                      key={section.id}
                      role="presentation"
                      className="ttyd-settings__tab-slot"
                    >
                      {startsGroup && (
                        <span
                          className="ttyd-settings__nav-group"
                          role="presentation"
                        >
                          {section.group}
                        </span>
                      )}
                      <button
                        ref={(element) => {
                          tabRefs.current[section.id] = element;
                        }}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={`settings-panel-${section.id}`}
                        id={`settings-tab-${section.id}`}
                        tabIndex={selected ? 0 : -1}
                        className={
                          selected
                            ? "ttyd-settings__tab ttyd-settings__tab--active"
                            : "ttyd-settings__tab"
                        }
                        onClick={() => {
                          void activate(section.id);
                        }}
                        onKeyDown={onTabKeyDown}
                      >
                        <SectionIcon
                          id={section.id}
                          className="ttyd-settings__tab-icon"
                        />
                        {section.label}
                      </button>
                    </div>
                  );
                })}
                {visibleSections.length === 0 ? (
                  <div className="ttyd-settings__nav-empty">
                    <span>No matching sections</span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setSettingsQuery("")}
                    >
                      Clear
                    </Button>
                  </div>
                ) : null}
              </div>
              <p className="ttyd-settings__nav-foot">
                <kbd>↑</kbd>
                <kbd>↓</kbd> navigate sections
              </p>
            </nav>
            <div className="ttyd-settings__main">
              {activeMeta && (
                <div className="ttyd-settings__panel-head" key={activeSection}>
                  <span
                    className="ttyd-settings__panel-glyph"
                    aria-hidden="true"
                  >
                    <SectionIcon id={activeMeta.id} />
                  </span>
                  <span className="ttyd-settings__panel-head-text">
                    <span className="ttyd-settings__panel-title">
                      {activeMeta.label}
                    </span>
                    <span className="ttyd-settings__panel-description">
                      {activeMeta.description}
                    </span>
                  </span>
                </div>
              )}
              <div
                className="ttyd-settings__panel"
                id={panelId}
                role="tabpanel"
                aria-labelledby={tabId}
              >
                {activeSection === "general" ? <GeneralSection /> : null}
                {activeSection === "appearance" ? <AppearanceSection /> : null}
                {activeSection === "features" ? (
                  <FeaturesSection
                    railSurfaces={railSurfaces}
                    railHoverPreview={railHoverPreview}
                    floatZone={floatZone}
                  />
                ) : null}
                {activeSection === "server" ? <ServerSection /> : null}
                {activeSection === "hotkeys" ? <HotkeysSection /> : null}
                {activeSection === "files" ? <FilesSection /> : null}
                {activeSection === "lsp" ? <LspSection /> : null}
                {activeSection === "extensions" ? <ExtensionsSection /> : null}
                {activeSection === "agents" ? <AgentsSection /> : null}
                {activeSection === "skills" ? <SkillsSection /> : null}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
