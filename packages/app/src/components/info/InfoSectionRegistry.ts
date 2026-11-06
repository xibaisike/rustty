import type { ComponentType } from "react";

/** A titled section inside the Info panel. Sections render in registration
 * order — the built-in Session section registers first — and each section
 * owns its own loading/empty/error presentation within its frame, so a
 * failing contributed section never breaks the others. */
export interface InfoSectionRegistration {
  id: string;
  title: string;
  content: ComponentType;
  /** Explicit order hint; sections sort by (order, registration index).
   * The Session section uses 0; contributions default to 100. */
  order?: number;
}

interface OrderedRegistration extends InfoSectionRegistration {
  seq: number;
}

let registrations: OrderedRegistration[] = [];
let nextSeq = 0;

export function registerInfoSection(
  registration: InfoSectionRegistration,
): void {
  if (registrations.some((r) => r.id === registration.id)) {
    console.warn(
      `[info-sections] duplicate section id "${registration.id}" ignored`,
    );
    return;
  }
  registrations = [...registrations, { ...registration, seq: nextSeq++ }];
}

export function getInfoSections(): readonly InfoSectionRegistration[] {
  return [...registrations]
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.seq - b.seq)
    .map(({ seq: _seq, ...rest }) => rest);
}

/** Tests only. */
export function resetInfoSectionRegistry(): void {
  registrations = [];
  nextSeq = 0;
}
