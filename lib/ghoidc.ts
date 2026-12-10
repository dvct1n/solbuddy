import "server-only";
// Lets the hourly GitHub Actions run call /api/calls/tick without any shared secret: the workflow requests a
// GitHub OIDC token (signed by GitHub) and we verify it here, pinned to this repository's main branch.
import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
export const OIDC_AUDIENCE = "solbuddy-calls";

export async function isTrustedGithubRun(token: string): Promise<boolean> {
  const repo = process.env.CALLS_GITHUB_REPO || "dvct1n/solbuddy";
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: ISSUER, audience: OIDC_AUDIENCE });
    return payload.repository === repo && payload.ref === "refs/heads/main";
  } catch {
    return false;
  }
}
