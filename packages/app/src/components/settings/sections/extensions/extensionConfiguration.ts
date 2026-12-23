/**
 * The settings an installed extension contributes, read from the scan's
 * manifest description. A property with a declared default keeps it; one
 * without a default gets an empty value of its declared type so the item is
 * still present in the user settings file for editing.
 */

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function placeholder(property: Record<string, unknown>): unknown {
  if (Object.hasOwn(property, "default")) return property.default;
  if (Array.isArray(property.enum) && property.enum.length > 0) {
    return property.enum[0];
  }
  const type = Array.isArray(property.type) ? property.type[0] : property.type;
  switch (type) {
    case "string":
      return "";
    case "boolean":
      return false;
    case "number":
    case "integer":
      return 0;
    case "array":
      return [];
    case "object":
      return {};
    default:
      return null;
  }
}

export function contributedConfiguration(
  description: unknown,
): Record<string, unknown> {
  const contributes = record(record(description)?.contributes);
  const contributed = contributes?.configuration;
  const entries = Array.isArray(contributed)
    ? contributed
    : contributed
      ? [contributed]
      : [];
  const items: Record<string, unknown> = {};
  for (const entry of entries) {
    const properties = record(record(entry)?.properties);
    if (properties === null) continue;
    for (const [key, value] of Object.entries(properties)) {
      const property = record(value);
      if (key === "" || property === null) continue;
      items[key] = placeholder(property);
    }
  }
  return items;
}
