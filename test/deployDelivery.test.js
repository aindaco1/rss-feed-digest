import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { deliveryWorkerUrl } from "../scripts/delivery-worker-url.js";

const { name } = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const env = { CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "fixture" };
const reply = url => Response.json({ result: { name, subdomain: { enabled: true, url } } });

test("a retired or missing target cannot deploy to production", () => {
  for (const config of [{ DELIVERY_TARGET: "staging" }, {}]) {
    assert.throws(() => execFileSync(process.execPath, ["scripts/deploy-delivery.js"], {
      env: config, stdio: "pipe"
    }), /Explicit production deployment required/);
  }
});

test("deployment verifies production using only its own metadata", async () => {
  const origin = `https://${name}.example.workers.dev`;
  const url = await deliveryWorkerUrl(name, env, async (endpoint, options) => {
    assert.equal(endpoint, `https://api.cloudflare.com/client/v4/accounts/account/workers/workers/${name}`);
    assert.equal(options.headers.Authorization, "Bearer fixture");
    return reply(origin);
  });
  assert.equal(url, origin);
});

test("the production probe rejects a different Worker or insecure URL", async () => {
  for (const url of ["https://other.example.workers.dev", `https://${name}.example.workers.dev.invalid`, `http://${name}.example.workers.dev`]) {
    await assert.rejects(deliveryWorkerUrl(name, env, () => reply(url)), /Unexpected workers.dev URL/);
  }
  await assert.rejects(deliveryWorkerUrl(name, env, () => new Response(null, { status: 403 })), /Worker lookup failed \(403\)/);
});
