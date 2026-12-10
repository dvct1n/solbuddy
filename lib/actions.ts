// Helpers for the Solana Actions spec (what powers Blinks).
// Spec: https://solana.com/docs/advanced/actions

export const ACTION_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4",
  // Solana mainnet CAIP-2 id
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  "Content-Type": "application/json",
};

export function actionJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: ACTION_HEADERS });
}

export function actionError(message: string, status = 400): Response {
  return actionJson({ message }, status);
}

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: ACTION_HEADERS });
}

export type ActionGetResponse = {
  type: "action";
  icon: string;
  title: string;
  description: string;
  label: string;
  disabled?: boolean;
  error?: { message: string };
  links?: {
    actions: {
      type?: "transaction";
      label: string;
      href: string;
      parameters?: { name: string; label: string; type?: string; required?: boolean; min?: number; max?: number }[];
    }[];
  };
};
