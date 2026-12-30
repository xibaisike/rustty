/**
 * One install or removal at a time per extension, each reported on its own
 * row: a refusal the server answered is that row's failure, and only a
 * mutation that succeeded re-bootstraps the hosts.
 */
import { useCallback, useState } from "react";

import type { appExtensionHosts } from "../../../../extensionHost/appHosts";
import {
  installExtension,
  uninstallExtension,
} from "../../../../utils/vscodeGalleryApi";

export type Mutation = "install" | "remove";

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useExtensionMutation(
  hosts: ReturnType<typeof appExtensionHosts>,
) {
  const [pending, setPending] = useState<Record<string, Mutation>>({});
  const [failures, setFailures] = useState<Record<string, string>>({});

  const mutate = useCallback(
    async (id: string, version: string | undefined, mutation: Mutation) => {
      setPending((current) => ({ ...current, [id]: mutation }));
      setFailures((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      try {
        const answered =
          mutation === "remove"
            ? await uninstallExtension(id)
            : await installExtension(id, version);
        const failed = answered.results.find((result) => !result.ok);
        if (failed !== undefined) {
          setFailures((current) => ({
            ...current,
            [id]: failed.error ?? "the extension could not be changed",
          }));
          return;
        }
        // What the hosts run describes the installed set after the mutation.
        await hosts.rebootstrap();
      } catch (error) {
        setFailures((current) => ({ ...current, [id]: reasonOf(error) }));
      } finally {
        setPending((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        });
      }
    },
    [hosts],
  );

  return { pending, failures, mutate };
}
