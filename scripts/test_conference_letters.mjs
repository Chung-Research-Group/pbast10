#!/usr/bin/env node
import assert from "node:assert/strict";
import handle, { config } from "../netlify/functions/conference-letters.mjs";

const site = "https://pbast10.org";
const worker = "https://pbast10-admin.drygchung.workers.dev";
const requestPath = "/api/letters/request";
const redeemPath = "/api/letters/redeem";
const requestData = { submissionId: "pbast10-123456-abcd", lastName: "O’Neill" };
const redeemData = { token: "x_y-".repeat(10) };
const letters = {
  ok: true,
  fullName: "Example Participant",
  affiliation: "Example University",
  invitation: Buffer.from("%PDF-1.7 mock invitation").toString("base64"),
  expense: Buffer.from("%PDF-1.7 mock expenses").toString("base64"),
};
const privateFields = {
  email: "submitter@example.org", notes: "Private notes", payment: true, token: redeemData.token,
};

assert.deepEqual(config.path, [requestPath, redeemPath, "/api/letters/status"]);
assert.deepEqual(config.rateLimit, { windowLimit: 8, windowSize: 60, aggregateBy: ["ip", "domain"] });

const calls = [];
let upstream;
globalThis.fetch = async (url, options) => {
  calls.push({ url, options });
  if (upstream instanceof Error) throw upstream;
  return upstream;
};

async function post(path, data, status, expected = { ok: false }, overrides = {}) {
  const response = await handle(new Request((overrides.site || site) + path, {
    method: "POST",
    headers: {
      origin: site,
      "content-type": "application/json; charset=utf-8",
      authorization: "Bearer untrusted",
      cookie: "session=untrusted",
      "x-forwarded-for": "192.0.2.1",
      ...overrides.headers,
    },
    body: typeof data === "string" ? data : JSON.stringify(data),
  }));
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), expected);
}

assert.equal((await handle(new Request(site + requestPath))).status, 405);
await post("/api/letters/approve", requestData, 404);
await post(requestPath + "?action=approve", requestData, 404);
await post("/.netlify/functions/conference-letters", requestData, 404);
await post(requestPath, requestData, 403, undefined, { site: "https://other.example" });
await post(requestPath, requestData, 403, undefined, { headers: { origin: "https://other.example" } });
await post(requestPath, requestData, 403, undefined, { headers: { origin: "null" } });
await post(requestPath, requestData, 415, undefined, { headers: { "content-type": "text/plain" } });
await post(requestPath, "x".repeat(2049), 413);
await post(requestPath, "{", 400);
for (const bad of [
  null, [], {}, redeemData,
  { ...requestData, action: "approve" },
  { ...requestData, email: "someone@example.org" },
  { ...requestData, token: redeemData.token },
  { ...requestData, submissionId: ["id"] },
  { ...requestData, submissionId: "a".repeat(121) },
  { ...requestData, lastName: " " },
  { ...requestData, lastName: "a".repeat(151) },
  { ...requestData, lastName: "First\nOther" },
]) await post(requestPath, bad, 400);
await post(redeemPath, { ...redeemData, action: "list" }, 410);
await post(redeemPath, { ...redeemData, email: "other@example.org" }, 410);
await post(redeemPath, { token: "bad" }, 410);
assert.equal(calls.length, 0);

upstream = Response.json({ ok: true, ...privateFields }, { status: 202 });
await post(requestPath, { ...requestData, lastName: "  O’Neill  " }, 202, { ok: true });
upstream = Response.json({ ...letters, ...privateFields });
await post(redeemPath, redeemData, 200, letters);
assert.equal(calls.length, 2);
for (const [i, path, data] of [[0, requestPath, requestData], [1, redeemPath, redeemData]]) {
  const { url, options } = calls[i];
  assert.equal(url, worker + path);
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.deepEqual(options.headers, { "content-type": "application/json" });
  assert.deepEqual(JSON.parse(options.body), data);
  assert.ok(options.signal instanceof AbortSignal);
}

for (const status of [410, 429, 500, 502, 503]) {
  upstream = Response.json(privateFields, { status });
  await post(redeemPath, redeemData, status >= 500 ? 503 : status);
}
upstream = Response.json(privateFields, { status: 429 });
await post(requestPath, requestData, 429);
upstream = Response.json({ ...letters, expense: null });
await post(redeemPath, redeemData, 503);
upstream = new Response("Unexpected upstream response");
await post(requestPath, requestData, 503);
const beforeFailure = calls.length;
upstream = new Error("Private diagnostic");
await post(requestPath, requestData, 503);
assert.equal(calls.length, beforeFailure + 1, "Never retry a failed email request");

const statusUrl = site + "/api/letters/status";
const status = () => handle(new Request(statusUrl));
assert.equal((await status()).status, 503);
upstream = Response.json({ ready: true, ...privateFields });
assert.deepEqual(await (await status()).json(), { ready: true });
upstream = Response.json({ ready: "true" });
assert.deepEqual(await (await status()).json(), { ready: false });
upstream = Response.json({ ready: true }, { status: 503 });
assert.deepEqual(await (await status()).json(), { ready: false });
assert.equal((await handle(new Request(statusUrl, { method: "POST" }))).status, 405);
console.log("Conference letters relay tests passed.");
