import { Button, Switch } from "@ttyx/ui-kit";
import { useEffect, useState } from "react";

import { detectPlatform } from "../../../../hotkeys/types";
import {
  type CursorStyle,
  DEFAULT_FONT_FAMILY,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  resetGeneralPreferences,
  setGeneralPreference,
  useGeneralPreferences,
} from "../../../../settings/general/store";

/**
 * Settings → General: the terminal's cursor, font, and Option-key behavior.
 * Every change applies immediately to all open terminals and persists for
 * this device; text and numeric fields commit on blur/Enter so a half-typed
 * value never reaches the terminal.
 */

const CURSOR_STYLES: ReadonlyArray<{ value: CursorStyle; label: string }> = [
  { value: "block", label: "Block" },
  { value: "bar", label: "Bar" },
  { value: "underline", label: "Underline" },
];

const FONT_WEIGHTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "normal", label: "Normal" },
  { value: "bold", label: "Bold" },
  ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map((weight) => ({
    value: String(weight),
    label: String(weight),
  })),
];

function fieldId(label: string): string {
  return `general-${label.toLowerCase().replace(/\s+/g, "-")}`;
}

/**
 * A draft input: typing stays local, and the store only sees a commit the
 * parser accepts. A rejected commit snaps back to the stored value.
 */
function CommitInput({
  label,
  value,
  onCommit,
  type = "text",
  min,
  max,
  step,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (raw: string) => boolean;
  type?: "text" | "number";
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (!onCommit(draft)) setDraft(value);
  };
  return (
    <div className="ttyd-settings__field">
      <label className="ttyd-settings__field-label" htmlFor={fieldId(label)}>
        {label}
      </label>
      <input
        id={fieldId(label)}
        className="ttyd-settings__input"
        type={type}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </div>
  );
}

function commitNumber(
  raw: string,
  min: number,
  max: number,
  apply: (value: number) => void,
): boolean {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) return false;
  if (value < min || value > max) return false;
  apply(value);
  return true;
}

export function GeneralSection() {
  const prefs = useGeneralPreferences();
  const mac = detectPlatform() === "mac";

  return (
    <section className="ttyd-settings__section" data-testid="settings-general">
      <h3 className="ttyd-settings__section-label">Cursor</h3>
      <div className="ttyd-settings__field">
        <label
          className="ttyd-settings__field-label"
          htmlFor={fieldId("Style")}
        >
          Style
        </label>
        <select
          id={fieldId("Style")}
          className="ttyd-settings__select"
          value={prefs.cursorStyle}
          onChange={(event) =>
            setGeneralPreference(
              "cursorStyle",
              event.target.value as CursorStyle,
            )
          }
        >
          {CURSOR_STYLES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="ttyd-settings__row">
        <label className="ttyd-settings__row-label" htmlFor={fieldId("Blink")}>
          <span className="ttyd-settings__row-title">Blink</span>
          <span className="ttyd-settings__row-description">
            The cursor flashes while the terminal is focused.
          </span>
        </label>
        <Switch
          id={fieldId("Blink")}
          checked={prefs.cursorBlink}
          onCheckedChange={(checked) =>
            setGeneralPreference("cursorBlink", checked)
          }
          aria-label="Blink"
        />
      </div>

      <h3 className="ttyd-settings__section-label">Font</h3>
      <CommitInput
        label="Family"
        value={prefs.fontFamily}
        placeholder={DEFAULT_FONT_FAMILY}
        onCommit={(raw) => {
          if (raw.trim() === "") return false;
          setGeneralPreference("fontFamily", raw);
          return true;
        }}
      />
      <div className="ttyd-settings__field">
        <label
          className="ttyd-settings__field-label"
          htmlFor={fieldId("Weight")}
        >
          Weight
        </label>
        <select
          id={fieldId("Weight")}
          className="ttyd-settings__select"
          value={String(prefs.fontWeight)}
          onChange={(event) => {
            const raw = event.target.value;
            setGeneralPreference(
              "fontWeight",
              raw === "normal" || raw === "bold" ? raw : Number(raw),
            );
          }}
        >
          {FONT_WEIGHTS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <CommitInput
        label="Size"
        type="number"
        min={FONT_SIZE_MIN}
        max={FONT_SIZE_MAX}
        value={String(prefs.fontSize)}
        onCommit={(raw) =>
          commitNumber(raw, FONT_SIZE_MIN, FONT_SIZE_MAX, (value) =>
            setGeneralPreference("fontSize", value),
          )
        }
      />
      <CommitInput
        label="Line height"
        type="number"
        min={LINE_HEIGHT_MIN}
        max={LINE_HEIGHT_MAX}
        step={0.1}
        value={String(prefs.lineHeight)}
        onCommit={(raw) =>
          commitNumber(raw, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, (value) =>
            setGeneralPreference("lineHeight", value),
          )
        }
      />

      {mac ? (
        <>
          <h3 className="ttyd-settings__section-label">Keyboard</h3>
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor={fieldId("Option key")}
            >
              Option key
            </label>
            <select
              id={fieldId("Option key")}
              className="ttyd-settings__select"
              value={prefs.macOptionIsMeta ? "alt" : "none"}
              onChange={(event) =>
                setGeneralPreference(
                  "macOptionIsMeta",
                  event.target.value === "alt",
                )
              }
            >
              <option value="none">None</option>
              <option value="alt">Sends Alt</option>
            </select>
          </div>
        </>
      ) : null}

      <p className="ttyd-settings__hint">
        Changes apply to every open terminal immediately and persist on this
        device.
      </p>
      <div className="ttyd-settings__actions">
        <Button size="sm" onClick={() => resetGeneralPreferences()}>
          Reset to defaults
        </Button>
      </div>
    </section>
  );
}
