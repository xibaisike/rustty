"use strict";

function isPosition(value) {
  return (
    !!value &&
    typeof value.line === "number" &&
    typeof value.character === "number"
  );
}

function isRange(value) {
  return isPosition(value?.start) && isPosition(value?.end);
}

function toLspRange(range) {
  if (!isRange(range)) return undefined;
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

function toDocumentation(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.value === "string") {
    return { kind: "markdown", value: value.value };
  }
  return undefined;
}

function toTextEdit(edit) {
  const range = toLspRange(edit?.range);
  if (range === undefined) return undefined;
  return {
    range,
    newText: typeof edit.newText === "string" ? edit.newText : "",
  };
}

function toLocation(entry) {
  const range = toLspRange(entry?.range);
  if (!entry?.uri || range === undefined) return undefined;
  return { uri: entry.uri.toString(), range };
}

function toLocationLink(entry) {
  const targetRange = toLspRange(entry?.targetRange);
  if (!entry?.targetUri || targetRange === undefined) return undefined;
  const link = { targetUri: entry.targetUri.toString(), targetRange };
  const targetSelectionRange = toLspRange(entry.targetSelectionRange);
  if (targetSelectionRange !== undefined) {
    link.targetSelectionRange = targetSelectionRange;
  }
  const originSelectionRange = toLspRange(entry.originSelectionRange);
  if (originSelectionRange !== undefined) {
    link.originSelectionRange = originSelectionRange;
  }
  return link;
}

function convertHover(hovers) {
  const values = [];
  let range;
  for (const hover of Array.isArray(hovers) ? hovers : []) {
    if (!hover) continue;
    if (range === undefined) range = toLspRange(hover.range);
    for (const content of hover.contents ?? []) {
      const value = typeof content === "string" ? content : content?.value;
      if (typeof value === "string" && value !== "") values.push(value);
    }
  }
  if (values.length === 0) return null;
  const result = { contents: { kind: "markdown", value: values.join("\n\n") } };
  if (range !== undefined) result.range = range;
  return result;
}

function insertText(value) {
  if (typeof value === "string") return { text: value, snippet: false };
  if (value && typeof value.value === "string") {
    return { text: value.value, snippet: true };
  }
  return undefined;
}

function insertReplaceEdit(range, newText) {
  const insert = toLspRange(range?.inserting);
  const replace = toLspRange(range?.replacing);
  if (insert === undefined || replace === undefined) return undefined;
  return { newText, insert, replace };
}

function convertCompletionItem(item) {
  const result = { label: typeof item.label === "string" ? item.label : "" };
  if (typeof item.kind === "number") result.kind = item.kind + 1;
  if (typeof item.detail === "string") result.detail = item.detail;
  const documentation = toDocumentation(item.documentation);
  if (documentation !== undefined) result.documentation = documentation;
  if (typeof item.sortText === "string") result.sortText = item.sortText;
  if (typeof item.filterText === "string") result.filterText = item.filterText;
  if (item.preselect === true) result.preselect = true;
  const commitCharacters = Array.isArray(item.commitCharacters)
    ? item.commitCharacters.filter((value) => typeof value === "string")
    : [];
  if (commitCharacters.length > 0) result.commitCharacters = commitCharacters;
  const insert = insertText(item.insertText);
  if (insert !== undefined) {
    result.insertText = insert.text;
    if (insert.snippet) result.insertTextFormat = 2;
  }
  const textEdit =
    toTextEdit(item.textEdit) ??
    insertReplaceEdit(item.range, insert?.text ?? result.label);
  if (textEdit !== undefined) {
    result.textEdit = textEdit;
  } else {
    const range = toLspRange(item.range);
    if (range !== undefined) result.range = range;
  }
  const additionalTextEdits = Array.isArray(item.additionalTextEdits)
    ? item.additionalTextEdits
        .map(toTextEdit)
        .filter((edit) => edit !== undefined)
    : [];
  if (additionalTextEdits.length > 0) {
    result.additionalTextEdits = additionalTextEdits;
  }
  if (Array.isArray(item.tags) && item.tags.length > 0) {
    result.tags = [...item.tags];
  }
  if (item.command && typeof item.command.command === "string") {
    result.command = {
      title:
        typeof item.command.title === "string"
          ? item.command.title
          : item.command.command,
      command: item.command.command,
    };
    if (Array.isArray(item.command.arguments)) {
      result.command.arguments = item.command.arguments;
    }
  }
  return result;
}

function convertCompletion(result) {
  return {
    isIncomplete: result?.isIncomplete === true,
    items: Array.isArray(result?.items)
      ? result.items.map(convertCompletionItem)
      : [],
  };
}

function convertSignatureHelp(help) {
  if (!help || !Array.isArray(help.signatures)) return null;
  const signatures = help.signatures.map((signature) => {
    const converted = {
      label: typeof signature.label === "string" ? signature.label : "",
      parameters: [],
    };
    const documentation = toDocumentation(signature.documentation);
    if (documentation !== undefined) converted.documentation = documentation;
    if (Array.isArray(signature.parameters)) {
      converted.parameters = signature.parameters.map((parameter) => {
        const entry = { label: parameter?.label };
        const parameterDocumentation = toDocumentation(
          parameter?.documentation,
        );
        if (parameterDocumentation !== undefined) {
          entry.documentation = parameterDocumentation;
        }
        return entry;
      });
    }
    if (typeof signature.activeParameter === "number") {
      converted.activeParameter = signature.activeParameter;
    }
    return converted;
  });
  const result = { signatures };
  if (typeof help.activeSignature === "number") {
    result.activeSignature = help.activeSignature;
  }
  if (typeof help.activeParameter === "number") {
    result.activeParameter = help.activeParameter;
  }
  return result;
}

function convertDefinition(result) {
  if (!Array.isArray(result)) return [];
  return result
    .map((entry) =>
      entry?.targetUri ? toLocationLink(entry) : toLocation(entry),
    )
    .filter((entry) => entry !== undefined);
}

function convertReferences(result) {
  if (!Array.isArray(result)) return [];
  return result.map(toLocation).filter((entry) => entry !== undefined);
}

function convertDocumentSymbol(symbol) {
  const range = toLspRange(symbol?.range ?? symbol?.location?.range);
  if (range === undefined) return undefined;
  const result = {
    name: typeof symbol.name === "string" ? symbol.name : "",
    kind: typeof symbol.kind === "number" ? symbol.kind + 1 : 1,
    range,
  };
  if (typeof symbol.detail === "string" && symbol.detail !== "") {
    result.detail = symbol.detail;
  }
  result.selectionRange = toLspRange(symbol.selectionRange) ?? range;
  const children = Array.isArray(symbol.children)
    ? symbol.children
        .map(convertDocumentSymbol)
        .filter((child) => child !== undefined)
    : [];
  if (children.length > 0) result.children = children;
  return result;
}

function convertDocumentSymbols(result) {
  if (!Array.isArray(result)) return [];
  return result
    .map(convertDocumentSymbol)
    .filter((symbol) => symbol !== undefined);
}

function convertFormatting(result) {
  if (!Array.isArray(result)) return [];
  return result.map(toTextEdit).filter((edit) => edit !== undefined);
}

function diagnosticCode(code) {
  if (typeof code === "string" || typeof code === "number") return code;
  if (
    code &&
    (typeof code.value === "string" || typeof code.value === "number")
  ) {
    return code.value;
  }
  return undefined;
}

function convertRelatedInformation(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => {
      const location = toLocation(entry?.location);
      if (location === undefined) return undefined;
      return {
        location,
        message: typeof entry.message === "string" ? entry.message : "",
      };
    })
    .filter((entry) => entry !== undefined);
}

function convertDiagnostic(diagnostic) {
  const range = toLspRange(diagnostic?.range);
  if (range === undefined) return undefined;
  const result = {
    range,
    message: typeof diagnostic.message === "string" ? diagnostic.message : "",
  };
  if (typeof diagnostic.severity === "number") {
    result.severity = diagnostic.severity + 1;
  }
  if (typeof diagnostic.source === "string") result.source = diagnostic.source;
  const code = diagnosticCode(diagnostic.code);
  if (code !== undefined) result.code = code;
  if (Array.isArray(diagnostic.tags) && diagnostic.tags.length > 0) {
    result.tags = [...diagnostic.tags];
  }
  const relatedInformation = convertRelatedInformation(
    diagnostic.relatedInformation,
  );
  if (relatedInformation.length > 0) {
    result.relatedInformation = relatedInformation;
  }
  return result;
}

module.exports = {
  convertCompletion,
  convertDefinition,
  convertDiagnostic,
  convertDocumentSymbols,
  convertFormatting,
  convertHover,
  convertReferences,
  convertSignatureHelp,
};
