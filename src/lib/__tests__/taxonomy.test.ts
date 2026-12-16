import { describe, expect, it } from "vitest";
import {
  SPECIALTY_KEYS,
  TAXONOMY,
  getConditionOrProcedureLabel,
  getSpecialtyLabel,
  resolveSpecialtyKey,
} from "../taxonomy";

describe("Shared Taxonomy (Phase A)", () => {
  it("loads all 20 required medical specialties", () => {
    expect(SPECIALTY_KEYS.length).toBeGreaterThanOrEqual(20);
    expect(SPECIALTY_KEYS).toContain("orthopedics");
    expect(SPECIALTY_KEYS).toContain("general_medicine");
    expect(SPECIALTY_KEYS).toContain("ayush");
  });

  it("resolves English and Hinglish labels cleanly", () => {
    expect(resolveSpecialtyKey("Orthopedics")).toBe("orthopedics");
    expect(resolveSpecialtyKey("haddi ka doctor")).toBe("orthopedics");
    expect(resolveSpecialtyKey("Gynecology")).toBe("gynecology_obstetrics");
    expect(getSpecialtyLabel("gynecology_obstetrics")).toBe("Gynecology & Obstetrics");
    expect(getConditionOrProcedureLabel("knee_replacement")).toBe("Knee replacement (TKR)");
    expect(TAXONOMY.conditions["knee_pain"].hinglish).toContain("ghutne me dard");
  });
});
