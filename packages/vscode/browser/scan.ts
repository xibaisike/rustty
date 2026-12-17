import { asObject } from "@ttyx/vscode-protocol";

/**
 * What ttyx's scan route reports: the runtime's own remote authority, the
 * environment data it answered with, and the extension descriptions it
 * scanned. One scan is the source of truth for every host and for the dialog.
 */
export interface ExtensionScan {
  readonly authority: string;
  readonly environment: Record<string, unknown>;
  readonly extensions: readonly unknown[];
}

/** The reason a failed request carries, or the status it failed with. */
async function failureOf(response: Response): Promise<string> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // A proxy that answers without JSON leaves only the status to report.
  }
  const record = asObject(body);
  if (typeof record?.message === "string" && record.message !== "")
    return record.message;
  if (typeof record?.error === "string" && record.error !== "")
    return record.error;
  return `the request failed with status ${response.status}`;
}

/** Reads a JSON request, reporting the server's own reason when it refuses. */
export async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(await failureOf(response));
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new Error("the response carried no JSON");
  }
}

/** Fetches the scan the hosts are initialized from. */
export async function fetchExtensionScan(url: string): Promise<ExtensionScan> {
  const payload = asObject(await readJson(await fetch(url)));
  if (!payload) throw new Error("the scan response is malformed");
  const { authority, extensions } = payload;
  const environment = asObject(payload.environment);
  if (typeof authority !== "string" || authority === "")
    throw new Error("the scan carries no remote authority");
  if (!environment) throw new Error("the scan carries no environment data");
  if (!Array.isArray(extensions))
    throw new Error("the scan carries no extension descriptions");
  return { authority, environment, extensions };
}

/**
 * The scan without the runtime's own built-in extensions. They live in the
 * runtime package rather than the extensions directory the resource route
 * serves, so no kind can load their code; only operator-installed extensions
 * are hosted, and the dialog lists the same set.
 */
export function operatorInstalled(scan: ExtensionScan): ExtensionScan {
  return {
    ...scan,
    extensions: scan.extensions.filter((description) => {
      const record = asObject(description);
      return record?.isBuiltin !== true && record?.isUserBuiltin !== true;
    }),
  };
}
