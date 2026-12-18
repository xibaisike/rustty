import type { ServiceHandler } from "../services/registry.js";

export interface PerformanceMark {
  readonly name: string;
  readonly startTime: number;
}

/** The marks the extension host reports once it has finished starting up. */
export class PerformanceMarks {
  #marks: PerformanceMark[] = [];

  record(marks: readonly PerformanceMark[]): void {
    this.#marks.push(...marks);
  }

  list(): readonly PerformanceMark[] {
    return [...this.#marks];
  }
}

/** Answers `$setPerformanceMarks`, whose marks arrive as the call's argument. */
export function performanceMarksHandler(
  marks: PerformanceMarks,
): ServiceHandler {
  return (_method, args) => {
    const [reported] = Array.isArray(args) ? (args as unknown[]) : [];
    marks.record(
      Array.isArray(reported) ? (reported as PerformanceMark[]) : [],
    );
    return undefined;
  };
}
