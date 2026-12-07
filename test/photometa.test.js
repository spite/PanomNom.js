import { test } from "node:test";
import assert from "node:assert/strict";

const { fetchPhotometa } = await import("../src/photometa.js");
const { ErrorCodes } = await import("../src/errors.js");

test("a photometa request that never reaches Google is NETWORK, not a bare TypeError", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(fetchPhotometa("anything", 2), (e) => {
    assert.equal(e.code, ErrorCodes.NETWORK);
    assert.ok(e.cause instanceof TypeError);
    return true;
  });
});

test("a photometa request that stalls fails as NETWORK after the timeout", async () => {
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  await assert.rejects(fetchPhotometa("anything", 2, undefined, 20), (e) => {
    assert.equal(e.code, ErrorCodes.NETWORK);
    assert.match(e.message, /took longer than 20 ms/);
    return true;
  });
});

test("a cancelled photometa request rejects with the caller's reason", async () => {
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const controller = new AbortController();
  const reason = new Error("stop");
  const request = fetchPhotometa("anything", 2, controller.signal);
  controller.abort(reason);
  await assert.rejects(request, (e) => e === reason);
});

test("a throttled photometa request is RATE_LIMITED, not BAD_METADATA", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 429 });
  await assert.rejects(fetchPhotometa("anything", 2), (e) => {
    assert.equal(e.code, ErrorCodes.RATE_LIMITED);
    assert.equal(e.status, 429);
    return true;
  });
});
