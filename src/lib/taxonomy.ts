import taxonomyJson from "../../shared/taxonomy.json";

export interface SpecialtyDef {
  label: string;
  aliases_en: string[];
  aliases_hi: string[];
  aliases_hinglish: string[];
  degrees: string[];
  conditions: string[];
  procedures: string[];
}

export interface ConditionOrProcedureDef {
  label: string;
  hinglish: string[];
  specialties: string[];
}

export interface TaxonomySchema {
  version: string;
  specialties: Record<string, SpecialtyDef>;
  conditions: Record<string, ConditionOrProcedureDef>;
  procedures: Record<string, ConditionOrProcedureDef>;
}

export const TAXONOMY: TaxonomySchema = taxonomyJson as TaxonomySchema;

export const SPECIALTY_KEYS = Object.keys(TAXONOMY.specialties);

export function getSpecialtyLabel(keyOrLabel: string | null | undefined): string {
  if (!keyOrLabel) return "General Physician";
  const spec = TAXONOMY.specialties[keyOrLabel];
  if (spec) return spec.label;
  // Also allow legacy label lookup
  const match = Object.values(TAXONOMY.specialties).find(
    (s) => s.label.toLowerCase() === keyOrLabel.toLowerCase()
  );
  return match ? match.label : keyOrLabel;
}

export function resolveSpecialtyKey(input: string | null | undefined): string | null {
  if (!input) return null;
  const clean = input.trim().toLowerCase();
  if (TAXONOMY.specialties[clean]) return clean;

  for (const [key, def] of Object.entries(TAXONOMY.specialties)) {
    if (def.label.toLowerCase() === clean) return key;
    if (
      def.aliases_en.some((a) => clean.includes(a.toLowerCase())) ||
      def.aliases_hinglish.some((a) => clean.includes(a.toLowerCase()))
    ) {
      return key;
    }
  }
  return null;
}

export function getConditionOrProcedureLabel(tag: string): string {
  return (
    TAXONOMY.conditions[tag]?.label ??
    TAXONOMY.procedures[tag]?.label ??
    tag.replace(/_/g, " ")
  );
}
