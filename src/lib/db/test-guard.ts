/**
 * Guards write-based automated tests against accidentally targeting the
 * production database (including pooled vs. unpooled URLs for the same Neon endpoint).
 */
export function canonicalizeDatabaseIdentity(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  const normalizedHost = parsed.hostname
    .toLowerCase()
    .replace(/-pooler\./, ".");
  const port = parsed.port || "5432";
  const dbName = parsed.pathname.replace(/^\/+/, "").toLowerCase();
  return `${normalizedHost}:${port}/${dbName}`;
}

export function assertDistinctTestDatabaseUrl(
  testDatabaseUrl: string,
  productionUrls: readonly (string | undefined)[],
): void {
  let testId: string;
  try {
    testId = canonicalizeDatabaseIdentity(testDatabaseUrl);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid PostgreSQL URL.");
  }

  for (const prodUrl of productionUrls) {
    if (!prodUrl?.trim()) continue;
    let prodId: string;
    try {
      prodId = canonicalizeDatabaseIdentity(prodUrl);
    } catch {
      continue;
    }
    if (testId === prodId) {
      throw new Error(
        "Refusing to run write-based tests: TEST_DATABASE_URL resolves to the same database as production (pooled or unpooled).",
      );
    }
  }
}
