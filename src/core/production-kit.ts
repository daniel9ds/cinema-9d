import { readFile } from "node:fs/promises";

/** Editable working guides; these never represent approvals or paid authority. */
export async function loadProductionKit() {
  const mappings = [
    ["production-process.md", "briefing/production-process_v001.md"],
    ["shot-review.yaml", "qc/shot-review-template_v001.yaml"],
    ["external-cost-record.yaml", "briefing/external-cost-template_v001.yaml"],
  ] as const;
  return Promise.all(
    mappings.map(async ([source, target]) => ({
      target,
      content: await readFile(
        new URL(`../../templates/${source}`, import.meta.url),
        "utf8",
      ),
    })),
  );
}
