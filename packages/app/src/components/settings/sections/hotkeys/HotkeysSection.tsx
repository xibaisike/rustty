import { Button } from "@ttyx/ui-kit";
import { useEffect, useState } from "react";

import {
  type CaptureResult,
  captureChord,
  captureMessage,
} from "../../../../hotkeys/capture";
import {
  getDefaultChord,
  isOverridden,
  resetAllChords,
  resetChord,
  setChord,
  setRecording,
  useEffectiveChords,
  useRecording,
} from "../../../../hotkeys/store";
import {
  actionLabel,
  detectPlatform,
  formatChord,
  HOTKEY_ACTIONS,
  type HotkeyActionId,
} from "../../../../hotkeys/types";

/**
 * The Hotkeys tab: grouped actions, each with its default and effective
 * chord, a recorder, and a reset. A conflicting chord is refused inline and
 * names the action that owns it; recording pauses the global matcher so the
 * press can't fire a shell action on its way in.
 */
export function HotkeysSection() {
  const bindings = useEffectiveChords();
  const recording = useRecording();
  const [activeId, setActiveId] = useState<HotkeyActionId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const platform = detectPlatform();

  useEffect(() => {
    if (activeId === null) return;
    setRecording(true);
    setError(null);

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const result: CaptureResult = captureChord(event);
      if (result.kind === "cancel") {
        setActiveId(null);
        return;
      }
      if (result.kind === "invalid") {
        setError(captureMessage(result.reason));
        return;
      }
      const outcome = setChord(activeId, result.chord);
      if (!outcome.ok) {
        setError(
          `That shortcut is already used by "${actionLabel(outcome.owner)}".`,
        );
        return;
      }
      setActiveId(null);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      setRecording(false);
    };
  }, [activeId]);

  const groups = [...new Set(HOTKEY_ACTIONS.map((action) => action.group))];

  const startRecording = (id: HotkeyActionId): void => {
    setError(null);
    setActiveId((current) => (current === id ? null : id));
  };

  const currentLabel = (id: HotkeyActionId): string => {
    if (activeId === id) return recording ? "Press a shortcut…" : "Waiting…";
    return formatChord(bindings[id], platform);
  };

  return (
    <div className="ttyd-settings__section" data-testid="settings-hotkeys">
      <p className="ttyd-settings__hint">
        Shortcuts apply to the shell and the terminal on this device. Press
        Escape while recording to cancel.
      </p>
      {error ? (
        <p className="ttyd-settings__error" role="alert">
          {error}
        </p>
      ) : null}
      <table className="ttyd-settings__hotkeys">
        <thead>
          <tr>
            <th scope="col">Action</th>
            <th scope="col">Default</th>
            <th scope="col">Current</th>
            <th scope="col">
              <span className="ttyd-settings__sr-only">Controls</span>
            </th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group}>
            <tr>
              <th scope="colgroup" colSpan={4}>
                {group}
              </th>
            </tr>
            {HOTKEY_ACTIONS.filter((action) => action.group === group).map(
              (action) => (
                <tr key={action.id} data-testid={`hotkey-row-${action.id}`}>
                  <td>{action.label}</td>
                  <td className="ttyd-settings__item-meta">
                    {formatChord(getDefaultChord(action.id), platform)}
                  </td>
                  <td>
                    <span
                      className={
                        activeId === action.id
                          ? "ttyd-settings__input ttyd-settings__input--key"
                          : "ttyd-settings__input--key"
                      }
                      aria-live="polite"
                    >
                      {currentLabel(action.id)}
                    </span>
                  </td>
                  <td>
                    <div className="ttyd-settings__actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ttyd-settings__button"
                        aria-label={`Change ${action.label}`}
                        onClick={() => startRecording(action.id)}
                      >
                        {activeId === action.id ? "Cancel" : "Change"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ttyd-settings__button"
                        aria-label={`Reset ${action.label}`}
                        disabled={!isOverridden(action.id)}
                        onClick={() => resetChord(action.id)}
                      >
                        Reset
                      </Button>
                    </div>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        ))}
      </table>
      <div className="ttyd-settings__actions ttyd-settings__actions--footer">
        <Button
          size="sm"
          variant="ghost"
          className="ttyd-settings__button ttyd-settings__button--destructive"
          onClick={() => {
            resetAllChords();
            setActiveId(null);
            setError(null);
          }}
        >
          Reset all shortcuts
        </Button>
      </div>
    </div>
  );
}
