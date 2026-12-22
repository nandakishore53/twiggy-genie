import crypto from "node:crypto";
import { getPendingActionEncryptionKey } from "@/lib/env";
import type { PendingActionTypeValue } from "@/lib/agent/conversation-types";

const CIPHER_ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const VERSION = 1;

export interface PendingSecretEnvelope {
  v: number;
  iv: string;
  tag: string;
  ct: string;
}

export interface SecretBindingContext {
  userId: string;
  conversationId: string;
  actionType: PendingActionTypeValue;
}

function buildAad(ctx: SecretBindingContext): Buffer {
  return Buffer.from(
    `${VERSION}|${ctx.userId}|${ctx.conversationId}|${ctx.actionType}`,
    "utf8",
  );
}

/**
 * Encrypts opaque MCP approval/confirmation secrets using AES-256-GCM with a
 * dedicated server-only key (`PENDING_ACTION_ENCRYPTION_KEY`, distinct from `JWT_SECRET`).
 * AAD cryptographically binds the ciphertext to `(userId, conversationId, actionType)`
 * so copying an encrypted blob across users, conversations, or action types fails auth.
 */
export function encryptPendingSecret(
  payload: Record<string, string>,
  binding: SecretBindingContext,
): string {
  const key = getPendingActionEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(CIPHER_ALGORITHM, key, iv);
  cipher.setAAD(buildAad(binding));

  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: PendingSecretEnvelope = {
    v: VERSION,
    iv: iv.toString("base64url"),
    tag: tag.toString("base64url"),
    ct: encrypted.toString("base64url"),
  };
  return JSON.stringify(envelope);
}

export function decryptPendingSecret(
  serializedEnvelope: string,
  binding: SecretBindingContext,
): Record<string, string> {
  const key = getPendingActionEncryptionKey();
  const envelope = JSON.parse(serializedEnvelope) as PendingSecretEnvelope;
  if (
    !envelope ||
    envelope.v !== VERSION ||
    typeof envelope.iv !== "string" ||
    typeof envelope.tag !== "string" ||
    typeof envelope.ct !== "string"
  ) {
    throw new Error("Invalid encrypted pending action envelope.");
  }

  const iv = Buffer.from(envelope.iv, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ct = Buffer.from(envelope.ct, "base64url");

  const decipher = crypto.createDecipheriv(CIPHER_ALGORITHM, key, iv);
  decipher.setAAD(buildAad(binding));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
  const parsed = JSON.parse(decrypted.toString("utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Decrypted pending action secret is malformed.");
  }
  return parsed as Record<string, string>;
}
