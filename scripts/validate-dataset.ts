import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type DatasetValidationResult,
  validateOfficialDataset,
} from "../src/lib/validation/dataset";

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

export async function loadAndValidateOfficialDataset(
  datasetDir: string = path.resolve(process.cwd(), "dataset"),
): Promise<DatasetValidationResult> {
  const [restaurants, dishes, intents] = await Promise.all([
    readJsonFile(path.join(datasetDir, "restaurants.json")),
    readJsonFile(path.join(datasetDir, "dishes.json")),
    readJsonFile(path.join(datasetDir, "intents.json")),
  ]);
  return validateOfficialDataset({ restaurants, dishes, intents });
}

async function main(): Promise<void> {
  const result = await loadAndValidateOfficialDataset();

  if (!result.valid) {
    console.error("Dataset validation FAILED:");
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  const { stats } = result;
  console.log("Dataset validation PASSED.");
  if (stats) {
    console.log(JSON.stringify(stats, null, 2));
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isDirectRun) {
  main().catch((err: unknown) => {
    console.error(
      "Dataset validation encountered an unexpected error:",
      err instanceof Error ? err.message : String(err),
    );
    process.exitCode = 1;
  });
}
