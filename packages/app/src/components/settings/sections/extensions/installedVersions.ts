/**
 * The installed extensions the hosts' own scan reported, by identifier, and
 * the state shape the marketplace and the compatible list both read.
 */
import type { appExtensionHosts } from "../../../../extensionHost/appHosts";
import {
  extensionHostBuiltinRoot,
  extensionHostExtensionsRoot,
} from "../../../../extensionHost/hostSessions";
import { type ExtensionRoots, extensionDisplay } from "./extensionDisplay";

/** What the hosts know, as these views read it. */
export type HostsState = ReturnType<
  ReturnType<typeof appExtensionHosts>["state"]
>;

/** The roots the resource route serves extension files from. */
const roots = (): ExtensionRoots => ({
  extensionsRoot: extensionHostExtensionsRoot(),
  builtinRoot: extensionHostBuiltinRoot(),
});

export function installedVersions(
  partition: HostsState["partition"],
): Map<string, string> {
  const versions = new Map<string, string>();
  if (partition === null) return versions;
  const descriptions = [
    ...partition.worker,
    ...partition.node,
    ...partition.unhosted.map((entry) => entry.description),
  ];
  for (const description of descriptions) {
    const display = extensionDisplay(description, roots());
    if (display.id !== "") versions.set(display.id, display.version);
  }
  return versions;
}
