/**
 * AgentCellSettings — the chat cell's per-cell settings popover.
 *
 * A small gear in the prompt card's top-right corner opens two overrides that
 * belong to THIS cell: the model id and the workspace (cwd). Both are optional
 * and persist in the document frontmatter; an empty field means "follow the
 * notebook default", which is shown as the placeholder and as the effective
 * value line. Model/cwd affect the next run only — past runs keep the values
 * recorded at their start (UIUX.md §5.9).
 *
 * The popover is view-local chrome, never a modal: Escape closes it and
 * returns focus to the gear, and pointer-down outside dismisses it.
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Icon,
} from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook, useNotebookUI } from "../controllers/NotebookProvider";
import type {
  AgentCellState,
  NotebookConfigState,
} from "../models/NotebookModel";
import { cellLabelOf } from "../models/outline";

export interface AgentCellSettingsProps {
  cellId: string;
  cell: AgentCellState;
  config: NotebookConfigState;
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  hint: string;
  onChange: (value: string) => void;
}

function SettingField({
  id,
  label,
  value,
  placeholder,
  hint,
  onChange,
}: FieldProps) {
  return (
    <label className="xk-cell-setting" htmlFor={id}>
      <span className="xk-cell-setting-label">{label}</span>
      <input
        id={id}
        className="xk-cell-setting-input"
        type="text"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="xk-cell-setting-hint">{hint}</span>
    </label>
  );
}

export function AgentCellSettings({
  cellId,
  cell,
  config,
}: AgentCellSettingsProps) {
  const {
    setCellModel,
    setCellCwd,
    setCellTitle,
    summarizeCellTitle,
  } = useNotebook();
  const [summarizing, setSummarizing] = React.useState(false);
  const [titleError, setTitleError] = React.useState("");

  const modelDefault = config.model !== "" ? config.model : "engine default";
  const cwdDefault = config.cwd !== "" ? config.cwd : "notebook default";
  const customized =
    cell.title !== undefined ||
    cell.model !== undefined ||
    cell.cwd !== undefined;

  return (
    <div className="xk-cell-settings">
  
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="xk-cell-settings-trigger"
            aria-label={`settings for ${cellId}`}
            aria-haspopup="menu"
            data-customized={customized ? "true" : "false"}
          >
            <Icon name="settings" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="xk-cell-settings-menu">
          <DropdownMenuLabel>Cell settings</DropdownMenuLabel>
          <div className="xk-cell-settings-fields">
            <label className="xk-cell-setting" htmlFor={`xk-cell-title-${cellId}`}>
              <span className="xk-cell-setting-label">Title</span>
              <input
                id={`xk-cell-title-${cellId}`}
                className="xk-cell-setting-input"
                type="text"
                aria-label="Cell title"
                value={cell.title ?? ""}
                placeholder={cellLabelOf(cell)}
                autoComplete="off"
                spellCheck={false}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") event.stopPropagation();
                }}
                onChange={(event) =>
                  setCellTitle(
                    cellId,
                    event.target.value === "" ? undefined : event.target.value,
                  )
                }
              />
            </label>
            <SettingField
              id={`xk-cell-model-${cellId}`}
              label="Model"
              value={cell.model ?? ""}
              placeholder={modelDefault}
              hint={
                cell.model === undefined
                  ? `Following notebook default (${modelDefault}).`
                  : "Overrides the notebook default for this cell."
              }
              onChange={(value) =>
                setCellModel(cellId, value === "" ? undefined : value)
              }
            />
            <SettingField
              id={`xk-cell-cwd-${cellId}`}
              label="Workspace"
              value={cell.cwd ?? ""}
              placeholder={cwdDefault}
              hint={
                cell.cwd === undefined
                  ? `Following notebook default (${cwdDefault}).`
                  : "Runs this cell from this directory."
              }
              onChange={(value) =>
                setCellCwd(cellId, value === "" ? undefined : value)
              }
            />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={summarizing}
            onSelect={(event) => {
              event.preventDefault();
              setTitleError("");
              setSummarizing(true);
              void summarizeCellTitle(cellId)
                .catch((error: unknown) =>
                  setTitleError(
                    error instanceof Error ? error.message : String(error),
                  ),
                )
                .finally(() => setSummarizing(false));
            }}
          >
            {summarizing ? "Summarizing title..." : "Summarize title with AI"}
          </DropdownMenuItem>
          {titleError ? (
            <div className="xk-cell-settings-error" role="status">
              {titleError}
            </div>
          ) : null}
          <DropdownMenuItem
            disabled={!customized}
            onSelect={() => {
              setCellTitle(cellId, undefined);
              setCellModel(cellId, undefined);
              setCellCwd(cellId, undefined);
            }}
          >
            Use notebook defaults
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
