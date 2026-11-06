/**
 * Cell event contract version (change add-agent-notebook-mvp, task 2.2).
 *
 * "v0" is frozen against the REAL DSH fixture bytes committed under
 * tests/fixtures/ (engineVersion 0.2.1-rc.2, sampled 2026-10-23 — see the
 * README there). Any change to an event shape is a contract change: bump
 * this version and update guards, adapters, and fixture-driven tests
 * together.
 */
export const CELL_EVENT_CONTRACT_VERSION = "v0";

export type CellEventContractVersion = typeof CELL_EVENT_CONTRACT_VERSION;
