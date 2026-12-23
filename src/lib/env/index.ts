import { z } from "zod";

const nonEmpty = z.string().trim().min(1);

const databaseEnvSchema = z.object({
  DATABASE_URL: nonEmpty.refine(
    (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
    "DATABASE_URL must be a postgres:// or postgresql:// connection string",
  ),
  DIRECT_URL: nonEmpty
    .refine(
      (val) =>
        val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "DIRECT_URL must be a postgres:// or postgresql:// connection string",
    )
    .optional(),
  DATABASE_URL_UNPOOLED: nonEmpty
    .refine(
      (val) =>
        val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "DATABASE_URL_UNPOOLED must be a postgres:// or postgresql:// connection string",
    )
    .optional(),
  TEST_DATABASE_URL: nonEmpty
    .refine(
      (val) =>
        val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "TEST_DATABASE_URL must be a postgres:// or postgresql:// connection string",
    )
    .optional(),
});

const authEnvSchema = z.object({
  JWT_SECRET: z
    .string()
    .trim()
    .min(32, "JWT_SECRET must be at least 32 characters long"),
});

const appEnvSchema = z.object({
  APP_URL: z.string().trim().url().default("http://localhost:3000"),
  ORDER_SIMULATION_SCALE: z.coerce.number().positive().default(1),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});

const aiEnvSchema = z.object({
  GEMINI_API_KEY: nonEmpty.optional(),
  GROQ_API_KEY: nonEmpty.optional(),
});

const agentCryptoEnvSchema = z.object({
  PENDING_ACTION_ENCRYPTION_KEY: nonEmpty,
});

const internalMcpEnvSchema = z.object({
  MCP_INTERNAL_BASE_URL: z.string().trim().url().optional(),
  VERCEL_AUTOMATION_BYPASS_SECRET: nonEmpty.optional(),
  VERCEL_URL: nonEmpty.optional(),
});

function formatEnvError(service: string, error: z.ZodError): Error {
  const details = error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return new Error(`Invalid environment configuration for ${service}: ${details}`);
}

/** Validate general app config (no secrets required). */
export function getAppEnv() {
  const parsed = appEnvSchema.safeParse({
    APP_URL: process.env.APP_URL || undefined,
    ORDER_SIMULATION_SCALE: process.env.ORDER_SIMULATION_SCALE || undefined,
    NODE_ENV: process.env.NODE_ENV || undefined,
  });
  if (!parsed.success) throw formatEnvError("app", parsed.error);
  return parsed.data;
}

/** Validate database connection config only when database access is requested. */
export function getDatabaseEnv() {
  const parsed = databaseEnvSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL || undefined,
    DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED || undefined,
  });
  if (!parsed.success) throw formatEnvError("database", parsed.error);
  return {
    ...parsed.data,
    directUrl:
      parsed.data.DIRECT_URL ||
      parsed.data.DATABASE_URL_UNPOOLED ||
      parsed.data.DATABASE_URL,
  };
}

/** Validate JWT secret only when auth/token issuance is requested. */
export function getAuthEnv() {
  const parsed = authEnvSchema.safeParse({
    JWT_SECRET: process.env.JWT_SECRET,
  });
  if (!parsed.success) throw formatEnvError("auth", parsed.error);
  return parsed.data;
}

/**
 * Validate AES-256-GCM key used exclusively to encrypt pending-action secrets.
 * Must be 32 raw bytes encoded as base64url (43 chars) and distinct from JWT_SECRET.
 */
export function getPendingActionEncryptionKey(): Buffer {
  const parsed = agentCryptoEnvSchema.safeParse({
    PENDING_ACTION_ENCRYPTION_KEY: process.env.PENDING_ACTION_ENCRYPTION_KEY,
  });
  if (!parsed.success) {
    throw formatEnvError("pending-action-crypto", parsed.error);
  }
  const raw = parsed.data.PENDING_ACTION_ENCRYPTION_KEY;
  if (process.env.JWT_SECRET && raw === process.env.JWT_SECRET.trim()) {
    throw new Error(
      "Invalid environment configuration for pending-action-crypto: PENDING_ACTION_ENCRYPTION_KEY must be distinct from JWT_SECRET.",
    );
  }
  const key = Buffer.from(raw, "base64url");
  if (key.length !== 32) {
    throw new Error(
      "Invalid environment configuration for pending-action-crypto: PENDING_ACTION_ENCRYPTION_KEY must decode to exactly 32 bytes (base64url).",
    );
  }
  return key;
}

/**
 * Resolves trusted server-side base URL for Genie's internal `/mcp` client.
 * Never accepts arbitrary URLs from user input, LLM output, or Host headers.
 */
export function getInternalMcpConfig(): {
  endpointUrl: string;
  bypassSecret?: string;
} {
  const parsed = internalMcpEnvSchema.safeParse({
    MCP_INTERNAL_BASE_URL: process.env.MCP_INTERNAL_BASE_URL || undefined,
    VERCEL_AUTOMATION_BYPASS_SECRET:
      process.env.VERCEL_AUTOMATION_BYPASS_SECRET || undefined,
    VERCEL_URL: process.env.VERCEL_URL || undefined,
  });
  if (!parsed.success) throw formatEnvError("internal-mcp", parsed.error);

  const baseUrl =
    parsed.data.MCP_INTERNAL_BASE_URL ??
    (parsed.data.VERCEL_URL ? `https://${parsed.data.VERCEL_URL}` : undefined) ??
    getAppEnv().APP_URL;

  const cleanBase = baseUrl.replace(/\/+$/, "");

  // Never allow Vercel production deployments to call back into localhost/loopback.
  if (process.env.VERCEL_ENV === "production") {
    let parsedHost = "";
    try {
      parsedHost = new URL(cleanBase).hostname.toLowerCase();
    } catch {
      throw new Error(
        "Invalid environment configuration for internal-mcp: resolved MCP base URL is not a valid URL.",
      );
    }
    if (
      parsedHost === "localhost" ||
      parsedHost === "127.0.0.1" ||
      parsedHost === "::1"
    ) {
      throw new Error(
        "Invalid environment configuration for internal-mcp: MCP_INTERNAL_BASE_URL cannot point to localhost in Vercel production.",
      );
    }
  }

  return {
    endpointUrl: `${cleanBase}/mcp`,
    bypassSecret: parsed.data.VERCEL_AUTOMATION_BYPASS_SECRET,
  };
}

/** Validate AI provider keys only when LLM features are requested. */
export function getAiEnv() {
  const parsed = aiEnvSchema.safeParse({
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
    GROQ_API_KEY: process.env.GROQ_API_KEY || undefined,
  });
  if (!parsed.success) throw formatEnvError("ai", parsed.error);
  return parsed.data;
}
