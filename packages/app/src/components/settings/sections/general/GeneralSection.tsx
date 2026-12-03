import {
  Button,
  NumberInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@ttyx/ui-kit";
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

const OPTION_KEY_MODES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "none", label: "None" },
  { value: "alt", label: "Sends Alt" },
];

function fieldId(label: string): string {
  return `general-${label.toLowerCase().replace(/\s+/g, "-")}`;
}

function PreferenceSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ttyd-settings__field">
      <label className="ttyd-settings__field-label" htmlFor={fieldId(label)}>
        {label}
      </label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={fieldId(label)} className="w-full">
          <SelectValue>
            {(current) =>
              options.find((option) => option.value === current)?.label ??
              current
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * A draft text input: typing stays local, and the store only sees a commit on
 * blur/Enter. A rejected commit snaps back to the stored value.
 */
function CommitInput({
  label,
  value,
  onCommit,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (raw: string) => boolean;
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
        type="text"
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

/**
 * A numeric preference on the kit stepper. Typing stays a draft until
 * blur/Enter (`deferExternalValueWhileFocused`), so a half-typed value never
 * reaches the terminal; settling clamps into the preference's range.
 */
function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="ttyd-settings__field">
      <label className="ttyd-settings__field-label" htmlFor={fieldId(label)}>
        {label}
      </label>
      <NumberInput
        id={fieldId(label)}
        value={value}
        min={min}
        max={max}
        step={step}
        deferExternalValueWhileFocused
        onValueChange={onChange}
        containerClassName="ttyd-settings__number"
        className="text-left"
      />
    </div>
  );
}

export function GeneralSection() {
  const prefs = useGeneralPreferences();
  const mac = detectPlatform() === "mac";

  return (
    <section className="ttyd-settings__section" data-testid="settings-general">
      <h3 className="ttyd-settings__section-label">Cursor</h3>
      <div className="ttyd-settings__grid ttyd-settings__grid--pair">
        <PreferenceSelect
          label="Style"
          value={prefs.cursorStyle}
          options={CURSOR_STYLES}
          onChange={(value) =>
            setGeneralPreference("cursorStyle", value as CursorStyle)
          }
        />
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
      <div className="ttyd-settings__grid ttyd-settings__grid--trio">
        <PreferenceSelect
          label="Weight"
          value={String(prefs.fontWeight)}
          options={FONT_WEIGHTS}
          onChange={(raw) =>
            setGeneralPreference(
              "fontWeight",
              raw === "normal" || raw === "bold" ? raw : Number(raw),
            )
          }
        />
        <NumberField
          label="Size"
          min={FONT_SIZE_MIN}
          max={FONT_SIZE_MAX}
          value={prefs.fontSize}
          onChange={(value) => setGeneralPreference("fontSize", value)}
        />
        <NumberField
          label="Line height"
          min={LINE_HEIGHT_MIN}
          max={LINE_HEIGHT_MAX}
          step={0.1}
          value={prefs.lineHeight}
          onChange={(value) => setGeneralPreference("lineHeight", value)}
        />
      </div>

      {mac ? (
        <>
          <h3 className="ttyd-settings__section-label">Keyboard</h3>
          <div className="ttyd-settings__grid ttyd-settings__grid--pair">
            <PreferenceSelect
              label="Option key"
              value={prefs.macOptionIsMeta ? "alt" : "none"}
              options={OPTION_KEY_MODES}
              onChange={(value) =>
                setGeneralPreference("macOptionIsMeta", value === "alt")
              }
            />
          </div>
        </>
      ) : null}

      <p className="ttyd-settings__hint">
        Changes apply to every open terminal immediately and persist on this
        device.
      </p>
      <div className="ttyd-settings__actions ttyd-settings__actions--footer">
        <Button
          size="sm"
          variant="destructive"
          onClick={() => resetGeneralPreferences()}
        >
          Reset to defaults
        </Button>
      </div>
    </section>
  );
}
