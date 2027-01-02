import { createHash, randomBytes } from "node:crypto";

/** A new secret key for the Gmail script. Only its hash is stored. */
export const newInboundKey = () => `bf_${randomBytes(24).toString("base64url")}`;
export const hashKey = (key: string) => createHash("sha256").update(key.trim()).digest("hex");
