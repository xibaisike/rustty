import { useEffect, useMemo } from "react";
import {
  bodyFromDraft,
  type EngineDraft,
  errorsByEngine,
} from "../../../../agents/draft";
import {
  addEngineDraft,
  discardAgentsDraft,
  isAgentsDirty,
  loadEngines,
  removeEngineDraft,
  renameEngineDraft,
  saveAgents,
  updateEngineDraft,
  useAgents,
} from "../../../../agents/store";
import { registerDirtySource } from "../../../../settings/dirty";

/** Comma/space separated text ↔ list, keeping the order the user typed. */
function parseList(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function joinList(list: readonly string[]): string {
  return list.join(", ");
}

/** One-line summary of the argv an engine will actually spawn. */
function commandPreview(draft: EngineDraft): string {
  const body = bodyFromDraft(draft);
  return [body.cmd, ...body.args].join(" ");
}

function EngineCard({
  draftKey,
  draft,
  errors,
  disabled,
  saving,
}: {
  draftKey: string;
  draft: EngineDraft;
  errors: string[];
  disabled: boolean;
  saving: boolean;
}) {
  const id = `engine-${draftKey}`;
  const patch = (next: Partial<EngineDraft>) =>
    updateEngineDraft(draftKey, next);
  const setEnvRow = (
    index: number,
    next: Partial<EngineDraft["env"][number]>,
  ) => {
    const env = draft.env.map((row, i) =>
      i === index ? { ...row, ...next } : row,
    );
    patch({ env });
  };
  const removeEnvRow = (index: number) => {
    patch({ env: draft.env.filter((_, i) => i !== index) });
  };

  return (
    <section
      className="ttyd-settings__card"
      aria-label={`Engine ${draft.name || "new"}`}
    >
      <header className="ttyd-settings__card-head">
        <div className="ttyd-settings__field ttyd-settings__field--grow">
          <label className="ttyd-settings__field-label" htmlFor={`${id}-name`}>
            Name
          </label>
          <input
            id={`${id}-name`}
            className="ttyd-settings__input"
            value={draft.name}
            disabled={disabled || saving}
            spellCheck={false}
            onChange={(event) =>
              renameEngineDraft(draftKey, event.target.value)
            }
          />
        </div>
        <button
          type="button"
          className="ttyd-settings__button"
          disabled={disabled || saving}
          onClick={() => removeEngineDraft(draftKey)}
          aria-label={`Remove engine ${draft.name || "new"}`}
        >
          Remove
        </button>
      </header>

      <div className="ttyd-settings__grid">
        <div className="ttyd-settings__field">
          <label className="ttyd-settings__field-label" htmlFor={`${id}-cmd`}>
            Command
          </label>
          <input
            id={`${id}-cmd`}
            className="ttyd-settings__input"
            value={draft.cmd}
            disabled={disabled || saving}
            spellCheck={false}
            onChange={(event) => patch({ cmd: event.target.value })}
          />
        </div>
        <div className="ttyd-settings__field">
          <label
            className="ttyd-settings__field-label"
            htmlFor={`${id}-prompt`}
          >
            Prompt delivery
          </label>
          <select
            id={`${id}-prompt`}
            className="ttyd-settings__select"
            value={draft.promptVia}
            disabled={disabled || saving}
            onChange={(event) =>
              patch({
                promptVia: event.target.value as EngineDraft["promptVia"],
              })
            }
          >
            <option value="stdin">stdin</option>
            <option value="argv-last">argv-last</option>
          </select>
        </div>
      </div>

      <div className="ttyd-settings__field">
        <label className="ttyd-settings__field-label" htmlFor={`${id}-args`}>
          Arguments (one per line)
        </label>
        <textarea
          id={`${id}-args`}
          className="ttyd-settings__input ttyd-settings__input--area"
          rows={3}
          value={draft.args.join("\n")}
          disabled={disabled || saving}
          spellCheck={false}
          onChange={(event) =>
            patch({ args: event.target.value.split("\n").filter(Boolean) })
          }
        />
      </div>

      <div className="ttyd-settings__grid">
        <div className="ttyd-settings__field">
          <label
            className="ttyd-settings__field-label"
            htmlFor={`${id}-models`}
          >
            Models (comma separated; first is the default)
          </label>
          <input
            id={`${id}-models`}
            className="ttyd-settings__input"
            value={joinList(draft.models)}
            disabled={disabled || saving}
            spellCheck={false}
            placeholder="{model} is substituted in arguments"
            onChange={(event) =>
              patch({ models: parseList(event.target.value) })
            }
          />
        </div>
        <div className="ttyd-settings__field">
          <label className="ttyd-settings__field-label" htmlFor={`${id}-base`}>
            Base URL (optional)
          </label>
          <input
            id={`${id}-base`}
            className="ttyd-settings__input"
            value={draft.baseUrl}
            disabled={disabled || saving}
            spellCheck={false}
            placeholder="https://api.example.com"
            onChange={(event) => patch({ baseUrl: event.target.value })}
          />
        </div>
      </div>

      <div className="ttyd-settings__grid">
        <div className="ttyd-settings__field">
          <label
            className="ttyd-settings__field-label"
            htmlFor={`${id}-key-env`}
          >
            API key variable
          </label>
          <input
            id={`${id}-key-env`}
            className="ttyd-settings__input"
            value={draft.apiKeyEnv}
            disabled={disabled || saving}
            spellCheck={false}
            placeholder="ANTHROPIC_API_KEY"
            onChange={(event) => {
              const next = event.target.value;
              patch({
                apiKeyEnv: next,
                apiKeyVar: draft.apiKeyVar || next,
              });
            }}
          />
        </div>
        <div className="ttyd-settings__field">
          <span className="ttyd-settings__field-label">
            Key value on the server
          </span>
          <span
            className="ttyd-settings__badge"
            data-state={draft.apiKeySet ? "set" : "unset"}
          >
            {draft.apiKeyEnv
              ? draft.apiKeySet
                ? "set"
                : "unset"
              : "no key configured"}
          </span>
        </div>
      </div>
      <p className="ttyd-settings__hint">
        The dialog stores only the reference <code>{"${secret:NAME}"}</code> and
        the server reads the value from its environment. Secrets are never shown
        here.
      </p>

      <div className="ttyd-settings__field">
        <span className="ttyd-settings__field-label">Other environment</span>
        {draft.env.length === 0 ? (
          <p className="ttyd-settings__hint">No other variables.</p>
        ) : (
          <ul className="ttyd-settings__list">
            {draft.env.map((row, index) => (
              <li className="ttyd-settings__item" key={`${row.key}-${index}`}>
                <input
                  aria-label="Environment entry name"
                  className="ttyd-settings__input"
                  value={row.key}
                  disabled={disabled || saving}
                  spellCheck={false}
                  onChange={(event) =>
                    setEnvRow(index, { key: event.target.value })
                  }
                />
                <input
                  aria-label="Server variable name"
                  className="ttyd-settings__input"
                  value={row.variable}
                  disabled={disabled || saving}
                  spellCheck={false}
                  onChange={(event) =>
                    setEnvRow(index, { variable: event.target.value })
                  }
                />
                <span
                  className="ttyd-settings__badge"
                  data-state={row.set ? "set" : "unset"}
                >
                  {row.set ? "set" : "unset"}
                </span>
                <button
                  type="button"
                  className="ttyd-settings__button"
                  disabled={disabled || saving}
                  onClick={() => removeEnvRow(index)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="ttyd-settings__button"
          disabled={disabled || saving}
          onClick={() =>
            patch({
              env: [...draft.env, { key: "", variable: "", set: false }],
            })
          }
        >
          Add variable
        </button>
      </div>

      <p className="ttyd-settings__hint">
        Spawns: <code>{commandPreview(draft) || "(no command)"}</code>
      </p>

      {errors.length > 0 ? (
        <ul className="ttyd-settings__error" role="alert">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * The Agents tab: the server engine registry as an explicit draft (task 6.2).
 * Everything here edits a copy; Save validates the whole map and writes it,
 * Cancel restores the loaded registry, and leaving with edits asks first
 * through the dialog's dirty guard.
 */
export function AgentsSection() {
  const state = useAgents();
  const {
    status,
    order,
    draft,
    dirty,
    saving,
    saveError,
    fieldErrors,
    editable,
  } = state;
  const grouped = useMemo(() => errorsByEngine(fieldErrors), [fieldErrors]);

  useEffect(() => {
    void loadEngines();
  }, []);

  useEffect(
    () =>
      registerDirtySource("agents", {
        isDirty: isAgentsDirty,
        discard: discardAgentsDraft,
      }),
    [],
  );

  return (
    <div className="ttyd-settings__section" data-testid="settings-agents">
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">Agent engines</h3>
          <p className="ttyd-settings__hint">
            Stored in the server's <code>--engines-config</code> document. Runs
            started before a save keep the engine they started with.
          </p>
        </div>
        <div className="ttyd-settings__actions">
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={saving || status !== "ready" || !editable}
            onClick={() => {
              void saveAgents();
            }}
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={saving || !dirty}
            onClick={() => discardAgentsDraft()}
          >
            Cancel
          </button>
        </div>
      </header>

      {!editable ? (
        <p className="ttyd-settings__error" role="alert">
          This server was started without an engines config, so engines cannot
          be edited here.
        </p>
      ) : null}

      {status === "loading" ? (
        <p className="ttyd-settings__hint">Loading engines…</p>
      ) : null}

      {status === "error" ? (
        <div className="ttyd-settings__error" role="alert">
          <span>{state.error}</span>
          <button
            type="button"
            className="ttyd-settings__button"
            onClick={() => {
              void loadEngines();
            }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {status === "ready" && order.length === 0 ? (
        <p className="ttyd-settings__hint">
          This server has no engines configured yet.
        </p>
      ) : null}

      {status === "ready" ? (
        <>
          {order.map((key) => {
            const engine = draft[key];
            if (!engine) return null;
            return (
              <EngineCard
                key={key}
                draftKey={key}
                draft={engine}
                errors={grouped[engine.name.trim()] ?? []}
                disabled={!editable}
                saving={saving}
              />
            );
          })}
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={saving || !editable}
            onClick={() => addEngineDraft()}
          >
            Add engine
          </button>
        </>
      ) : null}

      {saveError ? (
        <p className="ttyd-settings__error" role="alert">
          {saveError}
        </p>
      ) : null}
      {status === "ready" && dirty ? (
        <p className="ttyd-settings__hint" data-testid="agents-dirty">
          Unsaved changes.
        </p>
      ) : null}
    </div>
  );
}
