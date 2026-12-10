import { ACTION_HEADERS } from "@/lib/actions";

// Tells Blink clients which URLs on this domain are Solana Actions.
export function GET() {
  return new Response(
    JSON.stringify({
      rules: [
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }
      ],
    }),
    { headers: ACTION_HEADERS },
  );
}
export const OPTIONS = GET;
