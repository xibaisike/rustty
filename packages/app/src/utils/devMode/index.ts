

export class GlobalDevMode {
  #_models: Record<string, any> = {};

  set(key: string, value: any) {
    this.#_models[key] = value;
  } 

}

(() => {
  if (import.meta.env.DEV) {
    window.__dev_models = new GlobalDevMode();
  }
})();