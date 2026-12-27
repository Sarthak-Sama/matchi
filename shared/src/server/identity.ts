// Who the reader says it is, and the proof. Web Bot Auth, in the form Cloudflare verifies:
// https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/
import { createPrivateKey, createPublicKey, sign as signBytes, type KeyObject } from "node:crypto";
import { generateNonce, jwkToKeyID, sign } from "web-bot-auth";
import { signerFromJWK } from "web-bot-auth/crypto";

export const AGENT = "MatchiBot";
export const AGENT_VERSION = "0.1";

// Cloudflare suggests about a minute, against replay.
const REQUEST_LIFE_S = 60;
const DIRECTORY_LIFE_S = 5 * 60;

export interface BotIdentity {
  // The site that serves /bot and the key directory.
  site: URL;
  key: KeyObject;
}

function privateKey(encoded: string): KeyObject {
  try {
    const key = createPrivateKey({
      key: Buffer.from(encoded, "base64"),
      format: "der",
      type: "pkcs8",
    });
    if (key.asymmetricKeyType === "ed25519") return key;
  } catch {
    // The reason could quote the key, so it is not passed on.
  }
  throw new Error("BOT_SIGNING_KEY is not a base64 Ed25519 private key");
}

function siteAddress(value: string | undefined): URL {
  const url = value && URL.canParse(value) ? new URL(value) : null;
  if (url && url.protocol === "https:" && url.pathname === "/" && !url.search) return url;
  throw new Error("BOT_SIGNING_KEY is set, so BOT_SITE_URL must be an https address with no path");
}

/** Null until a private key is set. */
export function botIdentity(env: NodeJS.ProcessEnv = process.env): BotIdentity | null {
  if (!env.BOT_SIGNING_KEY) return null;
  return { key: privateKey(env.BOT_SIGNING_KEY), site: siteAddress(env.BOT_SITE_URL) };
}

function publicJwk(key: KeyObject): { kty: string; crv: string; x: string } {
  const { kty, crv, x } = createPublicKey(key).export({ format: "jwk" });
  return { kty: kty!, crv: crv!, x: x! };
}

/** The headers a signed request adds, or replaces. None while signing is off. */
export async function identityHeaders(url: URL, now: Date): Promise<Record<string, string>> {
  const identity = botIdentity();
  if (!identity) return {};
  const agent = `"${identity.site.origin}"`;
  const fields = await sign(new Request(url, { headers: { "signature-agent": agent } }), {
    signer: await signerFromJWK(identity.key.export({ format: "jwk" })),
    created: now,
    expires: new Date(now.getTime() + REQUEST_LIFE_S * 1000),
    nonce: generateNonce(),
  });
  return {
    "user-agent": `${AGENT}/${AGENT_VERSION} (+${identity.site.origin}/bot)`,
    "signature-agent": agent,
    "signature-input": fields.signatureInput,
    signature: fields.signature,
  };
}

/**
 * The public keys, signed so that nobody else can serve them as their own. Null while signing is off.
 * The signature names the configured host, not the one asked for, so it is no use to a copy.
 */
export async function keyDirectory(
  now: Date,
): Promise<{ body: string; headers: Record<string, string> } | null> {
  const identity = botIdentity();
  if (!identity) return null;
  const jwk = publicJwk(identity.key);
  const created = Math.floor(now.getTime() / 1000);
  const params = [
    '("@authority";req)',
    `created=${created}`,
    `expires=${created + DIRECTORY_LIFE_S}`,
    `keyid="${await jwkToKeyID(jwk, (data) => crypto.subtle.digest("SHA-256", data), base64Url)}"`,
    'alg="ed25519"',
    `nonce="${generateNonce()}"`,
    'tag="http-message-signatures-directory"',
  ].join(";");
  const base = `"@authority";req: ${identity.site.host}\n"@signature-params": ${params}`;
  return {
    body: JSON.stringify({ keys: [jwk] }),
    headers: {
      "content-type": "application/http-message-signatures-directory+json",
      "cache-control": "no-store",
      "signature-input": `sig1=${params}`,
      signature: `sig1=:${signBytes(null, Buffer.from(base), identity.key).toString("base64")}:`,
    },
  };
}

const base64Url = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString("base64url");
