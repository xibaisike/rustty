import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../uri.js";

/** The positional arguments of a call, whatever the extension host sent. */
export const argsOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : [];

/** The list a call carries, or an empty one. */
export const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : [];

/** A number the call carries, or the value to use when it carries none. */
export const numberOf = (value: unknown, fallback: number): number =>
  typeof value === "number" ? value : fallback;

/** The URI a call names, as the components the port and the mirror key on. */
export function uriOf(value: unknown): UriComponents {
  const record = asObject(value);
  if (!record || typeof record.scheme !== "string") {
    throw new Error("the call names a resource without a URI");
  }
  return {
    $mid: 1,
    scheme: record.scheme,
    authority: typeof record.authority === "string" ? record.authority : "",
    path: typeof record.path === "string" ? record.path : "",
    query: typeof record.query === "string" ? record.query : "",
    fragment: typeof record.fragment === "string" ? record.fragment : "",
  };
}
