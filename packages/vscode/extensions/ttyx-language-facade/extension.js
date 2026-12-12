"use strict";

const vscode = require("vscode");

const { startFacade } = require("./activate.js");
const { version } = require("./package.json");

async function activate(context) {
  await startFacade({ vscode, context, version });
}

function deactivate() {}

module.exports = { activate, deactivate };
