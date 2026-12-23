import { afterEach, describe, expect, it, vi } from "vitest";

import { VscodeApiError } from "../vscodeApi";
import {
  fetchGalleryDetail,
  fetchGallerySearch,
  galleryIconUrl,
  installExtension,
  parseGalleryDetail,
  parseGalleryPage,
  parseGalleryResults,
  uninstallExtension,
} from "../vscodeGalleryApi";

function entry(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "acme.ui",
    namespace: "acme",
    name: "ui",
    version: "1.2.0",
    displayName: "Acme UI",
    description: "A UI",
    publisher: "acme",
    publisherDisplayName: "Acme",
    verified: true,
    downloadCount: 12,
    averageRating: 4.5,
    timestamp: "2026-01-01T00:00:00Z",
    iconPath: "/api/acme/ui/1.2.0/file/icon.png",
    deprecated: false,
    license: "MIT",
    categories: ["Other"],
    tags: ["ui"],
    runnable: true,
    compatible: true,
    engineRange: "^1.100.0",
    dependencies: ["acme.core"],
    ...overrides,
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gallery payloads", () => {
  it("parses a search page, unknown facts included", () => {
    const page = parseGalleryPage({
      registry: "https://open-vsx.org",
      offset: 0,
      totalSize: 2,
      extensions: [
        entry(),
        entry({
          id: "acme.node",
          name: "node",
          runnable: false,
          compatible: null,
        }),
      ],
    });

    expect(page.registry).toBe("https://open-vsx.org");
    expect(page.totalSize).toBe(2);
    expect(page.extensions[0].displayName).toBe("Acme UI");
    expect(page.extensions[0].iconPath).toBe(
      "/api/acme/ui/1.2.0/file/icon.png",
    );
    expect(page.extensions[0].dependencies).toEqual(["acme.core"]);
    expect(page.extensions[1].runnable).toBe(false);
    expect(page.extensions[1].compatible).toBeNull();
  });

  it("parses a detail", () => {
    const detail = parseGalleryDetail({
      registry: "https://open-vsx.org",
      extension: entry({ license: "EPL-2.0" }),
    });

    expect(detail.extension.id).toBe("acme.ui");
    expect(detail.extension.license).toBe("EPL-2.0");
    expect(detail.extension.runnable).toBe(true);
  });

  it("parses mutation results, a refusal included", () => {
    const results = parseGalleryResults({
      registry: "https://open-vsx.org",
      results: [
        { id: "acme.core", version: "1.0.0", ok: true },
        {
          id: "acme.ui",
          version: "1.2.0",
          ok: false,
          error:
            "Cannot uninstall 'acme.ui' extension. 'acme.app' extension depends on this.",
        },
      ],
    });

    expect(results.results[0].ok).toBe(true);
    expect(results.results[0].error).toBeNull();
    expect(results.results[1].ok).toBe(false);
    expect(results.results[1].error).toContain("depends on this");
  });

  it("rejects a payload it cannot read", () => {
    expect(() =>
      parseGalleryPage({ registry: "https://open-vsx.org" }),
    ).toThrow(/malformed/);
    expect(() =>
      parseGalleryDetail({
        registry: "https://open-vsx.org",
        extension: { id: 7 },
      }),
    ).toThrow(/malformed/);
    expect(() => parseGalleryResults({ registry: "x", results: [{}] })).toThrow(
      /malformed/,
    );
  });
});

describe("gallery requests", () => {
  it("asks the search route with its query, offset and size", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return json({
          registry: "https://open-vsx.org",
          offset: 25,
          totalSize: 60,
          extensions: [entry()],
        });
      }),
    );

    const page = await fetchGallerySearch("java lang", 25, 25);

    expect(calls).toEqual([
      "/api/vscode/gallery/search?query=java+lang&offset=25&size=25",
    ]);
    expect(page.offset).toBe(25);
    expect(page.extensions).toHaveLength(1);
  });

  it("asks the detail route for a version when one is named", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return json({ registry: "https://open-vsx.org", extension: entry() });
      }),
    );

    await fetchGalleryDetail("acme", "ui");
    await fetchGalleryDetail("acme", "ui", "1.2.0");

    expect(calls).toEqual([
      "/api/vscode/gallery/extensions/acme/ui",
      "/api/vscode/gallery/extensions/acme/ui/1.2.0",
    ]);
  });

  it("reports an error envelope as a typed error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: "gallery_unreachable",
            message: "the registry could not be reached",
          },
          502,
        ),
      ),
    );

    const failure = await fetchGallerySearch("acme", 0, 25).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(VscodeApiError);
    expect((failure as VscodeApiError).status).toBe(502);
    expect((failure as VscodeApiError).code).toBe("gallery_unreachable");
    expect((failure as VscodeApiError).message).toContain(
      "could not be reached",
    );
  });

  it("posts an install and a removal with the identifier they name", async () => {
    const calls: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({
          url,
          method: init.method ?? "GET",
          body: String(init.body ?? ""),
        });
        return json({
          registry: "https://open-vsx.org",
          results: [{ id: "acme.ui", version: "1.2.0", ok: true }],
        });
      }),
    );

    const installed = await installExtension("acme.ui", "1.2.0");
    const removed = await uninstallExtension("acme.ui");

    expect(calls).toEqual([
      {
        url: "/api/vscode/extensions/install",
        method: "POST",
        body: '{"id":"acme.ui","version":"1.2.0"}',
      },
      {
        url: "/api/vscode/extensions/uninstall",
        method: "POST",
        body: '{"id":"acme.ui"}',
      },
    ]);
    expect(installed.results[0].ok).toBe(true);
    expect(removed.results[0].id).toBe("acme.ui");
  });

  it("addresses an icon through the proxy", () => {
    expect(galleryIconUrl("/api/acme/ui/1.2.0/file/icon.png")).toBe(
      "/api/vscode/gallery/icon?path=%2Fapi%2Facme%2Fui%2F1.2.0%2Ffile%2Ficon.png",
    );
  });
});
