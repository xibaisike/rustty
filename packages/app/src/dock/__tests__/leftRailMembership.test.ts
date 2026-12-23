import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  getLeftRailMembers,
  hydrateLeftRailMembers,
  isLeftRailMember,
  parkOnLeftRail,
  resetLeftRailMembers,
  subscribeLeftRailMembers,
  unparkFromLeftRail,
} from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
): SidebarPanelDef => ({
  id,
  icon: null as never,
  label: id,
  content: (() => null) as never,
  position,
});

describe("left-rail membership", () => {
  beforeEach(() => {
    resetSidebarRegistry();
    resetLeftRailMembers();
    registerSidebarPanel(makePanel("sessions", "left"));
    registerSidebarPanel(makePanel("info"));
    registerSidebarPanel(makePanel("git"));
    registerSidebarPanel(makePanel("editor"));
  });

  test("parked panels join in order and leave on return", () => {
    expect(parkOnLeftRail("git")).toBe(true);
    expect(parkOnLeftRail("info")).toBe(true);

    expect(getLeftRailMembers()).toEqual(["git", "info"]);
    expect(isLeftRailMember("git")).toBe(true);

    expect(unparkFromLeftRail("git")).toBe(true);
    expect(getLeftRailMembers()).toEqual(["info"]);
    expect(unparkFromLeftRail("git")).toBe(false);
  });

  test("parking twice keeps one member", () => {
    expect(parkOnLeftRail("git")).toBe(true);
    expect(parkOnLeftRail("git")).toBe(false);
    expect(getLeftRailMembers()).toEqual(["git"]);
  });

  test("the rail rejects what it cannot host", () => {
    expect(parkOnLeftRail("editor")).toBe(false);
    expect(parkOnLeftRail("sessions")).toBe(false);
    expect(parkOnLeftRail("ghost")).toBe(false);
    expect(getLeftRailMembers()).toEqual([]);
  });

  test("hydration drops what the rail cannot host and keeps join order", () => {
    hydrateLeftRailMembers(["ghost", "info", "editor", "sessions", "info"]);

    expect(getLeftRailMembers()).toEqual(["info"]);
  });

  test("listeners hear real changes only", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLeftRailMembers(listener);

    parkOnLeftRail("git");
    parkOnLeftRail("git");
    parkOnLeftRail("ghost");
    unparkFromLeftRail("info");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    unparkFromLeftRail("git");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("the members keep one reference between changes", () => {
    const before = getLeftRailMembers();
    parkOnLeftRail("ghost");
    expect(getLeftRailMembers()).toBe(before);

    parkOnLeftRail("git");
    expect(getLeftRailMembers()).not.toBe(before);
  });
});
