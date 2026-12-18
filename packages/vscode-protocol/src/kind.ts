import { asObject } from "./protocol.js";

/** The two kinds the shipped runtime provides. */
export type HostKind = "worker" | "node";

/** The sides an extension declares in `extensionKind`. */
type Side = "ui" | "workspace";

/** The entry point each kind's runtime loads an extension from. */
const ENTRY_POINT: Record<HostKind, "browser" | "main"> = {
  worker: "browser",
  node: "main",
};

const KIND_OF_SIDE: Record<Side, HostKind> = {
  ui: "worker",
  workspace: "node",
};

export type HostKindResolution =
  | { readonly hosted: true; readonly kind: HostKind; readonly entry: string }
  | { readonly hosted: false; readonly reason: string };

/**
 * Resolves the kind an extension is hosted in. The sides an extension declares
 * decide the kind, in the order it prefers them, and a kind is only usable when
 * the extension ships the entry point that kind's runtime loads. An extension
 * with no entry point for any kind it declares is not hosted, and neither is
 * one the host overrides to a kind it has no entry point for.
 */
export function resolveHostKind(
  description: unknown,
  override?: HostKind,
): HostKindResolution {
  const record = asObject(description) ?? {};
  if (override) {
    return (
      resolveEntry(record, override) ?? {
        hosted: false,
        reason: `the extension has no ${ENTRY_POINT[override]} entry point for the ${override} kind`,
      }
    );
  }
  const sides = declaredSides(record.extensionKind);
  for (const side of sides) {
    const resolved = resolveEntry(record, KIND_OF_SIDE[side]);
    if (resolved) return resolved;
  }
  return {
    hosted: false,
    reason:
      sides.length === 0
        ? "the extension declares no extension kind"
        : "the extension has no entry point for a kind it declares",
  };
}

function resolveEntry(
  record: Record<string, unknown>,
  kind: HostKind,
): HostKindResolution | null {
  const entry = record[ENTRY_POINT[kind]];
  return typeof entry === "string" && entry.length > 0
    ? { hosted: true, kind, entry }
    : null;
}

function declaredSides(value: unknown): Side[] {
  // The manifest schema defaults an undeclared `extensionKind` to workspace.
  if (value === undefined) return ["workspace"];
  const declared = Array.isArray(value) ? value : [value];
  return declared.filter(
    (side): side is Side => side === "ui" || side === "workspace",
  );
}
