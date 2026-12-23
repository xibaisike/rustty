"use strict";

const vscode = require("vscode");

function activate(context) {
  const item = vscode.window.createStatusBarItem(
    "ttyxStatusBar.hello",
    vscode.StatusBarAlignment.Left,
    100,
  );
  item.name = "ttyx Status Bar";
  item.text = "$(rocket) ttyx";
  item.tooltip = "Click to say hello from the extension host";
  item.command = "ttyxStatusBar.hello";
  item.show();

  const command = vscode.commands.registerCommand("ttyxStatusBar.hello", () => {
    item.text = "$(check) hello";
    vscode.window.showInformationMessage("Hello from ttyx Status Bar");
  });

  context.subscriptions.push(item, command);
}

function deactivate() {}

module.exports = { activate, deactivate };
