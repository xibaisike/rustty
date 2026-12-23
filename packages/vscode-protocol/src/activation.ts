import { asObject } from "./protocol.js";

/**
 * The events an extension activates on: the ones its manifest declares and the
 * implicit `onCommand:` events the runtime generates for every command the
 * extension contributes. A manifest that declares no activation event at all
 * — which the runtime allows — still activates when one of its commands is
 * invoked, so a contributed command is always runnable.
 */
export function activationEventsOf(description: unknown): string[] {
  const record = asObject(description);
  if (!record) return [];
  const events = Array.isArray(record.activationEvents)
    ? record.activationEvents.filter(
        (event): event is string => typeof event === "string",
      )
    : [];
  const commands = asObject(record.contributes)?.commands;
  for (const entry of Array.isArray(commands) ? commands : []) {
    const command = asObject(entry)?.command;
    if (typeof command === "string" && command.length > 0) {
      events.push(`onCommand:${command}`);
    }
  }
  return [...new Set(events)];
}
