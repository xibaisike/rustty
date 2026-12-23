import * as vscode from "vscode";

import manifest from "../package.json" with { type: "json" };

import { startFacade } from "./activate.mts";

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  await startFacade({ vscode, context, version: manifest.version });
}

export function deactivate(): void {}
