"use strict";

const vscode = require("vscode");

const ITEMS = [
  {
    id: "group-build",
    label: "Build",
    icon: "gear",
    children: [
      {
        id: "build/compile",
        label: "Compile",
        icon: "check",
        command: "ttyxOutputTree.write",
      },
      { id: "build/test", label: "Run tests", icon: "beaker", checkbox: false },
    ],
  },
  {
    id: "group-deploy",
    label: "Deploy",
    icon: "rocket",
    children: [{ id: "deploy/staging", label: "Staging", icon: "cloud" }],
  },
];

function findItem(id) {
  for (const group of ITEMS) {
    if (group.id === id) return group;
    for (const child of group.children) if (child.id === id) return child;
  }
  return null;
}

class ItemsProvider {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }

  refresh() {
    this.emitter.fire();
  }

  getTreeItem(element) {
    const item = new vscode.TreeItem(
      element.label,
      element.children
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None,
    );
    item.id = element.id;
    item.contextValue = element.children ? "group" : "entry";
    item.iconPath = new vscode.ThemeIcon(element.icon);
    if (element.children) item.description = `${element.children.length} items`;
    if (element.command) {
      item.command = {
        command: element.command,
        title: element.label,
        arguments: [element.id],
      };
    }
    if (typeof element.checkbox === "boolean") {
      item.checkboxState = element.checkbox
        ? vscode.TreeItemCheckboxState.Checked
        : vscode.TreeItemCheckboxState.Unchecked;
    }
    return item;
  }

  getChildren(element) {
    return element ? (element.children ?? []) : ITEMS;
  }
}

function activate(context) {
  const channel = vscode.window.createOutputChannel("ttyx Output");
  const log = vscode.window.createOutputChannel("ttyx Log", { log: true });
  const provider = new ItemsProvider();
  const view = vscode.window.createTreeView("ttyxOutputTree.items", {
    treeDataProvider: provider,
    showCollapseAll: true,
  });

  let lines = 0;
  const write = (what) => {
    lines += 1;
    channel.appendLine(`[${lines}] ${what}`);
    log.info(what);
  };

  write("extension host ready");

  context.subscriptions.push(
    channel,
    log,
    view,
    view.onDidChangeCheckboxState((event) => {
      for (const change of event.items) {
        const model = findItem(change.item.id);
        if (model) {
          model.checkbox =
            change.state === vscode.TreeItemCheckboxState.Checked;
        }
      }
      write(`checkbox changed (${event.items.length})`);
      provider.refresh();
    }),
    vscode.commands.registerCommand("ttyxOutputTree.write", (id) => {
      write(id ? `activated ${id}` : "hello from the command");
      channel.show(true);
    }),
    vscode.commands.registerCommand("ttyxOutputTree.refresh", () => {
      provider.refresh();
      view.badge = { value: lines, tooltip: "Lines written" };
      view.message = `Last refresh after ${lines} lines.`;
      write("view refreshed");
    }),
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
