/**
 * SettingsDialog (UIUX.md §5.9) — the one legitimate modal in the notebook.
 *
 * Why this is a dialog and not the old on-surface config bar / context row:
 * notebook-level configuration (engine default, model, key reference,
 * workspace, shared context block, appearance) is a mode you enter
 * deliberately and leave. The document surface carries no configuration
 * chrome (§2.1); the only entry point is the header's gear button (§5.9.1).
 *
 * The fields are grouped behind THREE TABS (§5.9): AGENT (engine, model, key
 * reference, workspace root), CONTEXT (the shared context block), and
 * Appearance (theme). Only the active tab's panel renders; the draft is
 * shared, so switching tabs never loses an edit.
 *
 * Semantics:
 *  - DRAFT-THEN-COMMIT. Every field edits a local draft; Save commits ONE
 *    `setConfig(patch)` with only the changed keys. Cancel / Esc / close
 *    discard. Closing with unsaved edits asks once INSIDE the dialog
 *    ("Discard changes?" / Keep editing) — never a browser confirm.
 *  - keyRef is a reference label, never key material: there is no field,
 *    tooltip, or message in here that can render a secret.
 *  - Each field marks whether the notebook's value is explicit (`set`) or a
 *    default (empty / inherit). Changing a default applies to future runs
 *    only; past runs keep the model recorded at run start.
 *  - Focus moves to the first field (the engine select on the AGENT tab) on
 *    open and returns to the gear button on close (`returnFocusTo`, with a
 *    captured previously-focused fallback for hosts that have not wired it
 *    yet). Keep-editing from the discard prompt returns to the AGENT tab.
 */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Icon,
  Input,
  Tab,
  Tabs,
  Textarea,
} from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook } from "../controllers/NotebookProvider";
import type { NotebookConfigState } from "../models/NotebookModel";
import {
  getThemeSnapshot,
  setTheme,
  subscribeTheme,
  type ThemeMode,
} from "./theme";

export interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The gear button; focus returns here when the dialog closes. */
  returnFocusTo?: React.RefObject<HTMLElement | null>;
}

interface SettingsDraft {
  engine: string;
  model: string;
  keyRef: string;
  cwd: string;
  contextBlock: string;
  theme: ThemeMode;
}

/** The three tab groups (UIUX.md §5.9). */
type SettingsTab = "agent" | "context" | "appearance";

function themeModeOf(value: string): ThemeMode {
  return value === "light" || value === "dark" ? value : "";
}

function draftFromConfig(config: NotebookConfigState): SettingsDraft {
  return {
    engine: config.engine,
    model: config.model,
    keyRef: config.keyRef,
    cwd: config.cwd,
    contextBlock: config.contextBlock,
    theme: themeModeOf(config.theme),
  };
}

/** Only the fields that actually changed — one patch, one commit. */
function changedPatch(
  config: NotebookConfigState,
  draft: SettingsDraft,
): Partial<NotebookConfigState> {
  const patch: Partial<NotebookConfigState> = {};
  if (draft.engine !== config.engine) patch.engine = draft.engine;
  if (draft.model !== config.model) patch.model = draft.model;
  if (draft.keyRef !== config.keyRef) patch.keyRef = draft.keyRef;
  if (draft.cwd !== config.cwd) patch.cwd = draft.cwd;
  if (draft.contextBlock !== config.contextBlock)
    patch.contextBlock = draft.contextBlock;
  if (draft.theme !== themeModeOf(config.theme)) patch.theme = draft.theme;
  return patch;
}

/** Explicit-vs-inherited marker. Not an action, so never the accent color. */
function StateChip({ explicit }: { explicit: boolean }) {
  return (
    <span
      className="xk-settings-chip"
      data-state={explicit ? "set" : "default"}
    >
      {explicit ? "set" : "default"}
    </span>
  );
}

export function SettingsDialog({
  open,
  onOpenChange,
  returnFocusTo,
}: SettingsDialogProps) {
  const { config, engines, setConfig } = useNotebook();
  const resolvedTheme = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getThemeSnapshot,
  );

  const [draft, setDraft] = React.useState<SettingsDraft>(() =>
    draftFromConfig(config),
  );
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const [activeTab, setActiveTab] = React.useState<SettingsTab>("agent");

  const engineRef = React.useRef<HTMLSelectElement>(null);
  const keepEditingRef = React.useRef<HTMLButtonElement>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);
  const wasOpenRef = React.useRef(false);
  const wasConfirmingRef = React.useRef(false);

  // Apply the PERSISTED appearance on mount and whenever the notebook config
  // changes. This is the only place config.theme reaches the document; the
  // header toggle only writes the shared store.
  React.useEffect(() => {
    setTheme(themeModeOf(config.theme));
  }, [config.theme]);

  // Seed the draft when the dialog opens; drop it when the dialog closes.
  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(draftFromConfig(config));
      setConfirmDiscard(false);
      setActiveTab("agent");
    } else if (!open) {
      setDraft(draftFromConfig(config));
      setConfirmDiscard(false);
      setActiveTab("agent");
    }
    wasOpenRef.current = open;
  }, [open, config]);

  // Remember what was focused before opening so focus can return to the gear
  // even when the host has not passed `returnFocusTo`.
  React.useEffect(() => {
    if (open) return undefined;
    const capture = (): void => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body)
        previousFocusRef.current = active;
    };
    capture();
    document.addEventListener("focusin", capture);
    return () => document.removeEventListener("focusin", capture);
  }, [open]);

  // The discard prompt takes focus on "Keep editing"; returning to the form
  // puts focus back on the first field (the AGENT tab's engine select — the
  // panel remounts, so the focus waits a frame for it).
  React.useEffect(() => {
    if (confirmDiscard) {
      wasConfirmingRef.current = true;
      keepEditingRef.current?.focus();
    } else if (wasConfirmingRef.current) {
      wasConfirmingRef.current = false;
      setActiveTab("agent");
      requestAnimationFrame(() => engineRef.current?.focus());
    }
  }, [confirmDiscard]);

  const patch = React.useMemo(
    () => changedPatch(config, draft),
    [config, draft],
  );
  const dirty = Object.keys(patch).length > 0;

  const finalFocus = React.useCallback(
    (): HTMLElement | true =>
      returnFocusTo?.current ?? previousFocusRef.current ?? true,
    [returnFocusTo],
  );

  const updateDraft = <K extends keyof SettingsDraft>(
    key: K,
    value: SettingsDraft[K],
  ): void => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  /** Every close request funnels here: unsaved edits ask once, in-dialog. */
  const requestClose = React.useCallback((): void => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  }, [dirty, confirmDiscard, onOpenChange]);

  const keepEditing = (): void => {
    setConfirmDiscard(false);
  };

  const discard = (): void => {
    setDraft(draftFromConfig(config));
    setConfirmDiscard(false);
    onOpenChange(false);
  };

  const save = (): void => {
    if (!dirty) return;
    // Appearance applies on Save (never per keystroke), then the notebook
    // document records the preference; the effect above re-applies it.
    if (patch.theme !== undefined) setTheme(themeModeOf(draft.theme));
    setConfig(patch);
    setConfirmDiscard(false);
    onOpenChange(false);
  };

  const engineOptions = React.useMemo(() => {
    const list = [...engines];
    if (config.engine !== "" && !list.includes(config.engine))
      list.unshift(config.engine);
    if (!list.includes(draft.engine)) list.unshift(draft.engine);
    return list;
  }, [engines, config.engine, draft.engine]);

  const contextLength = draft.contextBlock.length;
  const charLabel = `${contextLength} ${contextLength === 1 ? "character" : "characters"}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) onOpenChange(true);
        else requestClose();
      }}
    >
      <DialogContent
        className="xk-settings-dialog"
        initialFocus={engineRef}
        finalFocus={finalFocus}
      >
        {/* The dialog is portaled to <body>, so this wrapper re-establishes
            the notebook's --xk-* token scope for the form. */}
        <div className="xk-notebook xk-settings-form flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Notebook settings</DialogTitle>
            <DialogDescription>
              Notebook configuration: changes apply only to future runs, never
              to past runs.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            className="xk-settings-tabs"
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as SettingsTab)}
            aria-label="Settings sections"
            overflow="fade"
          >
            <Tab value="agent" id="xk-settings-tab-agent">
              AGENT
            </Tab>
            <Tab value="context" id="xk-settings-tab-context">
              CONTEXT
            </Tab>
            <Tab value="appearance" id="xk-settings-tab-appearance">
              Appearance
            </Tab>
          </Tabs>

          {activeTab === "agent" ? (
            <section
              className="xk-settings-group"
              role="tabpanel"
              aria-labelledby="xk-settings-tab-agent"
            >
              <label className="xk-settings-field" htmlFor="xk-settings-engine">
                <span className="xk-settings-label">Default engine</span>
                <span className="xk-settings-select-wrap">
                  <select
                    ref={engineRef}
                    id="xk-settings-engine"
                    className="xk-settings-select"
                    aria-label="engine"
                    value={draft.engine}
                    onChange={(event) =>
                      updateDraft("engine", event.target.value)
                    }
                  >
                    {engineOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <Icon name="arrow-down-s" aria-hidden />
                </span>
                <span className="xk-settings-help">
                  Notebook default; per-cell overrides live in the cell header.
                </span>
              </label>

              <label className="xk-settings-field" htmlFor="xk-settings-model">
                <span className="xk-settings-label">
                  Default model
                  <StateChip explicit={draft.model !== ""} />
                </span>
                <Input
                  id="xk-settings-model"
                  aria-label="model"
                  value={draft.model}
                  placeholder="Engine default"
                  onChange={(event) => updateDraft("model", event.target.value)}
                />
                <span className="xk-settings-help">
                  Empty uses the engine's default model.
                </span>
              </label>

              <label
                className="xk-settings-field"
                htmlFor="xk-settings-key-reference"
              >
                <span className="xk-settings-label">
                  Key reference
                  <StateChip explicit={draft.keyRef !== ""} />
                </span>
                <Input
                  id="xk-settings-key-reference"
                  aria-label="key reference"
                  value={draft.keyRef}
                  placeholder="No reference set"
                  onChange={(event) =>
                    updateDraft("keyRef", event.target.value)
                  }
                />
                <span className="xk-settings-help">
                  Resolved server-side; never leaves the server.
                </span>
              </label>

              <label
                className="xk-settings-field"
                htmlFor="xk-settings-workspace-root"
              >
                <span className="xk-settings-label">
                  Workspace root
                  <StateChip explicit={draft.cwd !== ""} />
                </span>
                <Input
                  id="xk-settings-workspace-root"
                  aria-label="workspace directory"
                  value={draft.cwd}
                  placeholder="Notebook workspace"
                  onChange={(event) => updateDraft("cwd", event.target.value)}
                />
                <span className="xk-settings-help">
                  Runs are pinned to this directory.
                </span>
              </label>
            </section>
          ) : null}

          {activeTab === "context" ? (
            <section
              className="xk-settings-group"
              role="tabpanel"
              aria-labelledby="xk-settings-tab-context"
            >
              <label
                className="xk-settings-field"
                htmlFor="xk-settings-context-block"
              >
                <span className="xk-settings-label">
                  Context block
                  <StateChip explicit={draft.contextBlock !== ""} />
                </span>
                <Textarea
                  id="xk-settings-context-block"
                  aria-label="context block"
                  className="w-full"
                  value={draft.contextBlock}
                  rows={8}
                  placeholder="Project conventions, tone, constraints — the shared brief every run receives."
                  onChange={(event) =>
                    updateDraft("contextBlock", event.target.value)
                  }
                />
                <span className="flex items-center justify-between gap-2">
                  <span className="xk-settings-help">
                    Composed into every run's prompt, before references and the
                    cell prompt.
                  </span>
                  <span
                    className="xk-settings-count shrink-0"
                    aria-live="polite"
                  >
                    {charLabel}
                  </span>
                </span>
              </label>
            </section>
          ) : null}

          {activeTab === "appearance" ? (
            <section
              className="xk-settings-group"
              role="tabpanel"
              aria-labelledby="xk-settings-tab-appearance"
            >
              <div
                className="xk-settings-field"
                role="group"
                aria-label="theme"
              >
                <span className="xk-settings-label">
                  Theme
                  <StateChip explicit={draft.theme !== ""} />
                </span>
                <div className="xk-settings-theme flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={
                      draft.theme === "light" ||
                      (draft.theme === "" && resolvedTheme === "light")
                    }
                    onClick={() => updateDraft("theme", "light")}
                  >
                    <Icon name="sun" aria-hidden /> Light
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={
                      draft.theme === "dark" ||
                      (draft.theme === "" && resolvedTheme === "dark")
                    }
                    onClick={() => updateDraft("theme", "dark")}
                  >
                    <Icon name="moon" aria-hidden /> Dark
                  </Button>
                </div>
                <span className="xk-settings-help">
                  Applies on save; unset follows the host.
                </span>
              </div>
            </section>
          ) : null}

          <DialogFooter className="xk-settings-footer">
            {confirmDiscard ? (
              <div
                className="xk-settings-discard w-full"
                role="group"
                aria-label="Discard changes?"
              >
                <p className="xk-settings-discard-text">Discard changes?</p>
                <div className="flex items-center gap-2">
                  <Button
                    ref={keepEditingRef}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={keepEditing}
                  >
                    Keep editing
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-[var(--xk-err-text)]"
                    onClick={discard}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="xk-settings-help" aria-live="polite">
                  {dirty ? "Unsaved changes" : "No unsaved changes"}
                </span>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => requestClose()}
                  >
                    Cancel
                  </Button>
                  <Button type="button" disabled={!dirty} onClick={save}>
                    Save
                  </Button>
                </div>
              </div>
            )}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
