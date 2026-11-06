// Workbench stand-in for the monaco runtime. The real runtime only loads
// when `dist/monaco` is built AND served, which Storybook's static pipeline
// does not do; the stub lets stories exercise every surface scenario the spec
// cares about (loading → ready, edits, external updates, themes, errors)
// without the 25 MB artifact. It deliberately renders a readable mock of the
// editor experience inside the mounted host so stories stay visual.
import type { MonacoRuntime } from "../../src/monaco/loader";

function bindModel(value: string, language?: string) {
  let current = value;
  const listeners = new Set<() => void>();
  return {
    getValue: () => current,
    setValue: (next: string) => {
      current = next;
      listeners.forEach((l) => l());
    },
    _onContent(cb: () => void) {
      listeners.add(cb);
    },
    getLanguage: () => language,
    dispose() {},
  };
}

export function createStoryRuntime(): MonacoRuntime {
  return {
    editor: {
      createModel: (value: string, language?: string) =>
        bindModel(value, language),
      create: (host: HTMLElement, options: { model?: ReturnType<typeof bindModel>; readOnly?: boolean } = {}) => {
        const model = options.model!;
        const pre = document.createElement("pre");
        pre.style.cssText =
          "margin:0;padding:12px;height:100%;overflow:auto;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;";
        pre.contentEditable = options.readOnly ? "false" : "true";
        pre.textContent = model.getValue();
        const contentListeners = new Set<() => void>();
        model._onContent(() => {
          if (pre.textContent !== model.getValue()) pre.textContent = model.getValue();
        });
        const commands = new Map<number, () => void>();
        pre.addEventListener("input", () => {
          model.setValue(pre.textContent ?? "");
          contentListeners.forEach((l) => l());
        });
        pre.addEventListener("keydown", (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "s") {
            event.preventDefault();
            commands.forEach((fn) => fn());
          }
        });
        host.appendChild(pre);
        return {
          getModel: () => model,
          getValue: () => model.getValue(),
          updateOptions: (next: { readOnly?: boolean }) => {
            if (next.readOnly !== undefined) pre.contentEditable = String(!next.readOnly);
          },
          addCommand: (keybinding: number, handler: () => void) => commands.set(keybinding, handler),
          onDidChangeModelContent: (cb: () => void) => {
            contentListeners.add(cb);
            return { dispose: () => contentListeners.delete(cb) };
          },
          dispose: () => pre.remove(),
        };
      },
      createDiffEditor: (host: HTMLElement, _options?: { readOnly?: boolean; renderSideBySide?: boolean }) => {
        const wrapper = document.createElement("div");
        wrapper.style.cssText = "display:flex;height:100%;overflow:hidden;";
        const blocks: [HTMLPreElement, HTMLPreElement] = [
          document.createElement("pre"),
          document.createElement("pre"),
        ];
        blocks.forEach((pre) => {
          pre.style.cssText =
            "flex:1 1 0;margin:0;padding:12px;overflow:auto;font:13px/1.5 ui-monospace,monospace;opacity:.85;";
          wrapper.appendChild(pre);
        });
        blocks[0].style.opacity = "0.6";
        host.appendChild(wrapper);
        let models: { original: ReturnType<typeof bindModel>; modified: ReturnType<typeof bindModel> } | null = null;
        const render = () => {
          if (!models) return;
          blocks[0].textContent = models.original.getValue();
          blocks[1].textContent = models.modified.getValue();
        };
        return {
          setModel: (next: typeof models) => {
            models = next;
            models!.original._onContent(render);
            models!.modified._onContent(render);
            render();
          },
          updateOptions: (next: { renderSideBySide?: boolean }) => {
            wrapper.style.flexDirection = next.renderSideBySide ? "row" : "column";
          },
          dispose: () => wrapper.remove(),
        };
      },
      setModelLanguage: () => {},
      defineTheme: () => {},
      setTheme: () => {},
    },
    KeyMod: { CtrlCmd: 2048 },
    KeyCode: { KeyS: 49 },
  } as unknown as MonacoRuntime;
}

export const stubLoader = () => Promise.resolve(createStoryRuntime());

export const failingLoader = () =>
  new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("story-only failure")), 400),
  );
