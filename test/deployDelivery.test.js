import test from "node:test";
import assert from "node:assert/strict";
import { deliveryWorkerUrl } from "../scripts/delivery-worker-url.js";

const env = { CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "fixture" };
const reply = (name, url) => Response.json({ result: { name, subdomain: { enabled: true, url } } });

test("deployment verifies each Worker with only its own metadata", async () => {
  for (const name of ["rss-digest-delivery-staging", "rss-digest-delivery"]) {
    const origin = `https://${name}.example.workers.dev`;
    const url = await deliveryWorkerUrl(name, env, async (endpoint, options) => {
      assert.equal(endpoint, `https://api.cloudflare.com/client/v4/accounts/account/workers/workers/${name}`);
      assert.equal(options.headers.Authorization, "Bearer fixture");
      return reply(name, origin);
    });
    assert.equal(url, origin);
  }
});

test("a staging probe cannot fall back to production or an unrelated host", async () => {
  const name = "rss-digest-delivery-staging";
  for (const url of ["https://rss-digest-delivery.example.workers.dev", `https://${name}.example.workers.dev.invalid`, `http://${name}.example.workers.dev`]) {
    await assert.rejects(deliveryWorkerUrl(name, env, () => reply(name, url)), /Unexpected workers.dev URL/);
  }
  await assert.rejects(deliveryWorkerUrl(name, env, () => new Response(null, { status: 403 })), /Worker lookup failed \(403\)/);
});
