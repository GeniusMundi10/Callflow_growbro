import { describe, expect, it } from "vitest";
import { APPEARANCE_KEY, applyAppearance, readAppearance, saveAppearance } from "./appearance";

describe("workspace appearance", () => {
  it("keeps white mode by default and restores only a valid stored preference", () => {
    expect(readAppearance(undefined)).toBe("light");
    expect(readAppearance({ getItem: () => "dark" })).toBe("dark");
    expect(readAppearance({ getItem: () => "unknown" })).toBe("light");
  });
  it("does not fail if persistent storage is restricted", () => {
    expect(readAppearance({ getItem: () => { throw new Error("blocked"); } })).toBe("light");
    expect(() => saveAppearance({ setItem: () => { throw new Error("blocked"); } }, "dark")).not.toThrow();
  });
  it("saves the preference separately from auth and call settings", () => {
    let saved: string[] = [];
    saveAppearance({ setItem: (key, value) => { saved = [key, value]; } }, "dark");
    expect(saved).toEqual([APPEARANCE_KEY, "dark"]);
  });
  it("applies only visual attributes without replacing app elements", () => {
    const root = { classList: { toggle: (name: string, active: boolean) => { classes[name] = active; } }, style: { colorScheme: "" }, dataset: {} as Record<string, string> };
    const classes: Record<string, boolean> = {};
    applyAppearance(root as unknown as HTMLElement, "dark");
    expect(classes.dark).toBe(true);
    expect(root.style.colorScheme).toBe("dark");
    expect(root.dataset.appearance).toBe("dark");
    expect(root.dataset.theme).toBe("dark");
    applyAppearance(root as unknown as HTMLElement, "light");
    expect(classes.dark).toBe(false);
  });
});
