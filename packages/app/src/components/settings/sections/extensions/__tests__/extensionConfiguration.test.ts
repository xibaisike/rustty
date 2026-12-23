import { describe, expect, it } from "vitest";
import { contributedConfiguration } from "../extensionConfiguration";

const description = (contributes: unknown): unknown => ({
  identifier: { value: "acme.ui" },
  contributes,
});

describe("the contributed configuration", () => {
  it("reads each property's declared default", () => {
    expect(
      contributedConfiguration(
        description({
          configuration: {
            properties: {
              "acme.ui.theme": { type: "string", default: "dark" },
              "acme.ui.enabled": { type: "boolean", default: false },
              "acme.ui.width": { type: "number", default: 24 },
            },
          },
        }),
      ),
    ).toEqual({
      "acme.ui.theme": "dark",
      "acme.ui.enabled": false,
      "acme.ui.width": 24,
    });
  });

  it("fills properties without a default from their enum or type", () => {
    expect(
      contributedConfiguration(
        description({
          configuration: {
            properties: {
              "acme.ui.mode": { type: "string", enum: ["fast", "safe"] },
              "acme.ui.label": { type: "string" },
              "acme.ui.strict": { type: "boolean" },
              "acme.ui.count": { type: "integer" },
              "acme.ui.ratio": { type: "number" },
              "acme.ui.extra": { type: "array" },
              "acme.ui.headers": { type: "object" },
              "acme.ui.unknown": { type: "null" },
            },
          },
        }),
      ),
    ).toEqual({
      "acme.ui.mode": "fast",
      "acme.ui.label": "",
      "acme.ui.strict": false,
      "acme.ui.count": 0,
      "acme.ui.ratio": 0,
      "acme.ui.extra": [],
      "acme.ui.headers": {},
      "acme.ui.unknown": null,
    });
  });

  it("reads array-form configuration sections", () => {
    expect(
      contributedConfiguration(
        description({
          configuration: [
            {
              title: "Appearance",
              properties: {
                "acme.ui.theme": { type: "string", default: "dark" },
              },
            },
            {
              title: "Advanced",
              properties: {
                "acme.ui.debug": { type: "boolean" },
              },
            },
          ],
        }),
      ),
    ).toEqual({
      "acme.ui.theme": "dark",
      "acme.ui.debug": false,
    });
  });

  it("reports no settings when no configuration is contributed", () => {
    expect(contributedConfiguration(description(undefined))).toEqual({});
    expect(contributedConfiguration(description({ views: {} }))).toEqual({});
    expect(contributedConfiguration(undefined)).toEqual({});
  });
});
