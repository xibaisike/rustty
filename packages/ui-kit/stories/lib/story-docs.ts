import type { Parameters } from "@storybook/react";
import type { ElementType } from "react";

/**
 * Show consumer-facing usage code in the Docs "Show code" panel.
 *
 * A story's `render` function is workbench code (demo wrappers, sample state).
 * Overriding `docs.source.code` keeps the page a reference for an app author
 * instead of a transcript of the story file.
 */
export function source(code: string): { parameters: Parameters } {
  return { parameters: { docs: { source: { code, language: "tsx" } } } };
}

export interface DocsOptions {
  /**
   * Compound parts to document alongside the root: Storybook gives each one
   * its own props table on the Docs page.
   */
  subcomponents?: Record<string, ElementType>;
}

/**
 * The shared Docs-page metadata: a component description, an optional
 * canonical usage snippet, and optional subcomponent tables.
 */
export function docs(
  component: string,
  code?: string,
  options?: DocsOptions,
): Parameters {
  return {
    docs: {
      description: { component },
      ...(code ? { source: { code, language: "tsx" } } : {}),
      ...(options?.subcomponents
        ? { subcomponents: options.subcomponents }
        : {}),
    },
  };
}
