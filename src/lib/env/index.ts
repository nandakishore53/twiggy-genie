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

/** Validate AI provider keys only when LLM features are requested. */
export function getAiEnv() {
  const parsed = aiEnvSchema.safeParse({
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
    GROQ_API_KEY: process.env.GROQ_API_KEY || undefined,
  });
  if (!parsed.success) throw formatEnvError("ai", parsed.error);
  return parsed.data;
}
