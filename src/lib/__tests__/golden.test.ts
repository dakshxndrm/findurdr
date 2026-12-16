import { describe, expect, it } from "vitest";
import goldenQueries from "../../../fixtures/golden_queries.json";
import { runClinicalTriage, type BodyAreaId } from "../clinical-triage";

describe("Golden Queries Regression Suite (Section 11)", () => {
  it.each(goldenQueries)(
    'routes "$query" -> $expectedSpecialty (emergency=$expectedEmergency)',
    async ({ query, bodyArea, expectedSpecialty, expectedEmergency }) => {
      const res = await runClinicalTriage({
        city: "Kota, Rajasthan",
        bodyArea: bodyArea as BodyAreaId,
        symptoms: [],
        freeText: query,
        urgency: "few_days",
        careSetting: "any",
        priority: "overall",
      });

      expect(Boolean(res.emergencyAlert?.triggered)).toBe(expectedEmergency);
      expect(res.primarySpecialty).toBe(expectedSpecialty);
    }
  );
});
