import assert from "node:assert/strict";

// A token scoped to individual Workers cannot read the account-wide subdomain.
export async function deliveryWorkerUrl(name, env, request = fetch) {
  const response = await request(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/workers/${name}`,
    {
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000)
    }
  );
  assert(response.ok, `Worker lookup failed (${response.status})`);
  const { result } = await response.json();
  assert(result?.name === name && result.subdomain?.enabled, "Expected Worker route is disabled or missing");
  const url = new URL(result.subdomain.url);
  const [worker, account, ...domain] = url.hostname.split(".");
  assert(url.protocol === "https:" && worker === name && account && domain.join(".") === "workers.dev" && !url.port,
    "Unexpected workers.dev URL");
  return url.origin;
}
