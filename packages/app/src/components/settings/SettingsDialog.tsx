import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Switch,
  useConfirmDialog,
} from "@ttyx/ui-kit";
import type { ITheme } from "@xterm/xterm";
import { type RefObject, useEffect, useRef, useState } from "react";
import { RailSurfacesSection } from "../../dock/components/rail/RailSurfacesDialog";
import type { SidebarPanelDef } from "../../dock/surface/SidebarRegistry";
import { themeCatalogModel } from "../../models/ThemeCatalogModel";
import { dirtySections, discardDirty, isAnyDirty } from "../../settings/dirty";
import {
  type AppearanceMode,
  setIconTheme,
  setMode,
  setTheme,
  useAppearance,
  useTheme,
  useThemeCatalog,
} from "../../theme";
import {
  type ResolvedMode,
  resolveFileGlyph,
  resolveFolderGlyph,
  terminalPaletteFor,
  tokensFor,
} from "../../themeResolution";
import type { IconThemeRecord, ThemeRecord } from "../../utils/themeApi";
import { ThemeIconImage } from "../common/ThemeIconImage";
import { AgentsSection } from "./sections/agents/AgentsSection";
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
    description: "Mode, color theme, and file icon theme.",
  },
  {
    id: "features",
    label: "Features",
    group: "Personalize",
    description: "Context rail hover preview and panel visibility.",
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
    description: "Where new surfaces open and which editor takes each suffix.",
  },
  {
    id: "lsp",
    label: "LSP",
    group: "Workspace",
    description: "Detected language servers and per-language enablement.",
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

const MODES: Array<{ value: AppearanceMode; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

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

function PalettePreview({
  palette,
  variant,
  active,
}: {
  palette: ITheme;
  variant: ResolvedMode;
  active: boolean;
}) {
  return (
    <div
      className={
        active
          ? "ttyd-settings__preview ttyd-settings__preview--active"
          : "ttyd-settings__preview"
      }
      style={{ background: palette.background, color: palette.foreground }}
      data-variant={variant}
    >
      <span className="ttyd-settings__preview-cap">
        {variant}
        {active ? " · active" : ""}
      </span>
      <span className="ttyd-settings__preview-line">
        $ <span style={{ color: palette.green }}>ttyx</span>{" "}
        <span style={{ color: palette.blue }}>src</span>{" "}
        <span style={{ color: palette.yellow }}>Cargo.toml</span>
      </span>
      <span className="ttyd-settings__swatches">
        {ANSI_SWATCHES.map((key) => (
          <i
            key={key}
            style={{ background: palette[key] as string | undefined }}
            aria-hidden="true"
          />
        ))}
      </span>
    </div>
  );
}

/**
 * The chrome tokens sampled on a theme card, in reading order. Only keys the
 * variant actually carries render — the default/inherited theme carries none
 * (its chrome is the kit's static blocks) and shows a hint instead.
 */
const CHROME_SWATCH_KEYS = [
  "background",
  "foreground",
  "primary",
  "accent",
  "border",
] as const;

/** One variant's chrome swatch row, painted from the theme's own tokens. */
function ChromeSwatchRow({
  variant,
  mode,
}: {
  variant: NonNullable<ThemeRecord["variants"]["light"]>;
  mode: ResolvedMode;
}) {
  const tokens = tokensFor(variant);
  const keys = CHROME_SWATCH_KEYS.filter((key) => tokens[key] !== undefined);
  return (
    <span className="ttyd-settings__chrome-swatches" data-variant={mode}>
      <span className="ttyd-settings__chrome-swatches-cap">{mode}</span>
      {keys.length > 0 ? (
        keys.map((key) => (
          <i
            key={key}
            title={`${mode} ${key}`}
            style={{ background: tokens[key] }}
            aria-hidden="true"
          />
        ))
      ) : (
        <span className="ttyd-settings__chrome-swatches-hint">kit default</span>
      )}
    </span>
  );
}

/**
 * One theme option in the Appearance section (register-builtin-theme-catalog):
 * name and description, a chrome swatch row per variant, and the terminal
 * previews in both modes — every color from the theme's own catalog record. A
 * variant the theme does not declare is marked as falling back to the default
 * theme. Selecting a card applies immediately (no Save step), and the selected
 * card is announced with `aria-pressed`.
 */
function ThemeCard({ theme }: { theme: ThemeRecord }) {
  const { theme: selected } = useAppearance();
  const activeTheme = useTheme();
  const isSelected = theme.id === selected;

  const terminalPreview = (mode: ResolvedMode) => {
    const variant = theme.variants[mode];
    if (!variant) {
      return (
        <div
          className="ttyd-settings__preview ttyd-settings__preview--missing"
          data-variant={mode}
        >
          <span className="ttyd-settings__preview-cap">
            {mode} · falls back to Default
          </span>
        </div>
      );
    }
    return (
      <PalettePreview
        palette={terminalPaletteFor(variant)}
        variant={mode}
        active={activeTheme === mode}
      />
    );
  };

  return (
    <button
      type="button"
      className={
        isSelected
          ? "ttyd-settings__theme ttyd-settings__theme--selected"
          : "ttyd-settings__theme"
      }
      aria-pressed={isSelected}
      aria-label={`${theme.name} theme`}
      onClick={() => setTheme(theme.id)}
    >
      <span className="ttyd-settings__theme-name">{theme.name}</span>
      {theme.description && (
        <span className="ttyd-settings__theme-description">
          {theme.description}
        </span>
      )}
      {theme.variants.dark && (
        <ChromeSwatchRow variant={theme.variants.dark} mode="dark" />
      )}
      {terminalPreview("dark")}
      {theme.variants.light && (
        <ChromeSwatchRow variant={theme.variants.light} mode="light" />
      )}
      {terminalPreview("light")}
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
            className="ttyd-settings__icon-theme-glyph"
          />
        ))}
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
  const [query, setQuery] = useState("");

  const themes = catalog.themes?.themes ?? [];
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
          <input
            type="search"
            className="ttyd-settings__input ttyd-settings__theme-filter"
            placeholder="Filter themes by name or description"
            aria-label="Filter themes"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="ttyd-settings__themes">
            {filteredThemes.map((theme) => (
              <ThemeCard key={theme.id} theme={theme} />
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
            {(catalog.iconThemes?.iconThemes ?? []).map((theme) => (
              <IconThemeCard key={theme.id} theme={theme} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function FeaturesSection({
  railSurfaces,
  railHoverPreview,
}: {
  railSurfaces?: RailSurfacesSettings;
  railHoverPreview?: RailHoverPreviewSettings;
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
      {railSurfaces ? <RailSurfacesSection {...railSurfaces} /> : null}
    </>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
  railSurfaces,
  railHoverPreview,
  finalFocus,
  initialSection,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  railSurfaces?: RailSurfacesSettings;
  railHoverPreview?: RailHoverPreviewSettings;
  /** The control that opened the dialog; focus returns here on close. */
  finalFocus?: RefObject<HTMLElement | null>;
  /** Section an open intent asked for; applied each time the dialog opens. */
  initialSection?: SettingsSectionId;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(
    initialSection ?? "appearance",
  );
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
              <div
                className="ttyd-settings__tabs"
                aria-label="Settings sections"
                role="tablist"
                aria-orientation="vertical"
              >
                {SETTINGS_SECTIONS.map((section, index) => {
                  const selected = activeSection === section.id;
                  const startsGroup =
                    index === 0 ||
                    SETTINGS_SECTIONS[index - 1].group !== section.group;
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
                  />
                ) : null}
                {activeSection === "server" ? <ServerSection /> : null}
                {activeSection === "hotkeys" ? <HotkeysSection /> : null}
                {activeSection === "files" ? <FilesSection /> : null}
                {activeSection === "lsp" ? <LspSection /> : null}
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
