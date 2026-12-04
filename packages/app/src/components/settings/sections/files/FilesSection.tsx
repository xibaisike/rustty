import { useState } from "react";
import {
  FILE_EDITORS,
  type FileEditor,
  OPEN_AREAS,
  type OpenArea,
} from "../../../../files/routing";
import {
  addRoutingRule,
  removeRoutingRule,
  resetFileRouting,
  setDefaultOpenArea,
  updateRoutingRule,
  useFileRouting,
} from "../../../../files/store";

const AREA_LABELS: Record<OpenArea, string> = {
  center: "Center",
  right: "Right zone",
  left: "Left zone",
  bottom: "Bottom zone",
  float: "Floating zone",
};

const EDITOR_LABELS: Record<FileEditor, string> = {
  monaco: "Monaco",
  vim: "Vim (terminal)",
  notebook: "Notebook",
};

/**
 * The Files tab: suffix → editor rules (longest suffix wins) and the default
 * open area. Rules apply to the next activation; open tabs are untouched.
 */
export function FilesSection() {
  const { rules, defaultArea } = useFileRouting();
  const [suffix, setSuffix] = useState("");
  const [editor, setEditor] = useState<FileEditor>("vim");
  const [error, setError] = useState<string | null>(null);

  const add = (): void => {
    const result = addRoutingRule(suffix, editor);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    setSuffix("");
  };

  return (
    <div className="ttyd-settings__section" data-testid="settings-files">
      <div className="ttyd-settings__field">
        <label
          className="ttyd-settings__field-label"
          htmlFor="files-default-area"
        >
          Default open area
        </label>
        <select
          id="files-default-area"
          className="ttyd-settings__select"
          value={defaultArea}
          onChange={(event) =>
            setDefaultOpenArea(event.target.value as OpenArea)
          }
        >
          {OPEN_AREAS.map((area) => (
            <option key={area} value={area}>
              {AREA_LABELS[area]}
            </option>
          ))}
        </select>
        <p className="ttyd-settings__hint">
          New editors, vim terminals, and notebooks open here unless a caller
          asks for a specific area.
        </p>
      </div>

      <div className="ttyd-settings__group">
        <h3 className="ttyd-settings__section-label">Editor by file suffix</h3>
        {rules.length === 0 ? (
          <p className="ttyd-settings__hint">
            No rules yet. Files open in Monaco.
          </p>
        ) : (
          <div className="ttyd-settings__list">
            {rules.map((rule) => (
              <div
                className="ttyd-settings__item"
                key={rule.suffix}
                data-testid={`rule-${rule.suffix}`}
              >
                <span className="ttyd-settings__item-main">
                  <span className="ttyd-settings__item-title">
                    .{rule.suffix}
                  </span>
                </span>
                <select
                  className="ttyd-settings__select"
                  aria-label={`Editor for ${rule.suffix}`}
                  value={rule.editor}
                  onChange={(event) =>
                    updateRoutingRule(
                      rule.suffix,
                      event.target.value as FileEditor,
                    )
                  }
                >
                  {FILE_EDITORS.map((value) => (
                    <option key={value} value={value}>
                      {EDITOR_LABELS[value]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ttyd-settings__button"
                  aria-label={`Remove ${rule.suffix}`}
                  onClick={() => removeRoutingRule(rule.suffix)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="ttyd-settings__group">
        <h3 className="ttyd-settings__section-label">Add a rule</h3>
        <div className="ttyd-settings__grid">
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-suffix"
            >
              Suffix or file name
            </label>
            <input
              id="files-suffix"
              className="ttyd-settings__input"
              placeholder="py or spec.md"
              value={suffix}
              onChange={(event) => setSuffix(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") add();
              }}
            />
          </div>
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-editor"
            >
              Editor
            </label>
            <select
              id="files-editor"
              className="ttyd-settings__select"
              value={editor}
              onChange={(event) => setEditor(event.target.value as FileEditor)}
            >
              {FILE_EDITORS.map((value) => (
                <option key={value} value={value}>
                  {EDITOR_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {error ? (
          <p className="ttyd-settings__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="ttyd-settings__actions">
          <button type="button" className="ttyd-settings__button" onClick={add}>
            Add rule
          </button>
        </div>
      </div>

      <div className="ttyd-settings__actions ttyd-settings__actions--footer">
        <button
          type="button"
          className="ttyd-settings__button ttyd-settings__button--destructive"
          onClick={() => {
            resetFileRouting();
            setError(null);
            setSuffix("");
          }}
        >
          Reset file settings
        </button>
      </div>
    </div>
  );
}
