import assert from "node:assert/strict";
import test from "node:test";
import { createResilientFetch } from "../resilientFetch.ts";

const ok = { ok: true, status: 200 };
function headerOf(init, name) { return new Headers(init?.headers).get(name); }

test("normal requests reuse connections (no Connection: close)", async () => {
  const calls = [];
  const f = createResilientFetch(async (url, init) => { calls.push(init); return ok; });
  await f("https://x/rest/v1/a", { method: "GET", headers: { apikey: "k" } });
  assert.equal(headerOf(calls[0], "Connection"), null);
  assert.equal(headerOf(calls[0], "Cache-Control"), null);
  assert.equal(headerOf(calls[0], "apikey"), "k");
});

test("GET that fails is retried once on a fresh connection", async () => {
  const calls = [];
  const f = createResilientFetch(async (url, init) => {
    calls.push(init);
    if (calls.length === 1) throw new TypeError("Network request failed");
    return ok;
  });
  const res = await f("https://x/a", { method: "GET" });
  assert.equal(res, ok);
  assert.equal(calls.length, 2);
  assert.equal(headerOf(calls[1], "Connection"), "close");
});

test("POST is not replayed, but the next requests use a fresh connection for a while", async () => {
  let t = 1000;
  const calls = [];
  const f = createResilientFetch(async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) throw new TypeError("Network request failed");
    return ok;
  }, { now: () => t, freshWindowMs: 60_000 });
  await assert.rejects(() => f("https://x/insert", { method: "POST", body: "{}" }));
  assert.equal(calls.length, 1);
  await f("https://x/insert", { method: "POST", body: "{}" });
  assert.equal(headerOf(calls[1].init, "Connection"), "close");
  t += 61_000;
  await f("https://x/insert", { method: "POST", body: "{}" });
  assert.equal(headerOf(calls[2].init, "Connection"), null);
});

test("a GET with no response is aborted after the stall limit and retried fresh", async () => {
  const calls = [];
  const f = createResilientFetch((url, init) => {
    calls.push(init);
    if (calls.length === 1) {
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    return Promise.resolve(ok);
  }, { stallMs: 20 });
  const res = await f("https://x/slow", { method: "GET" });
  assert.equal(res, ok);
  assert.equal(calls.length, 2);
  assert.equal(headerOf(calls[1], "Connection"), "close");
});

test("a caller abort is passed through without retry or fresh-connection mode", async () => {
  const calls = [];
  const controller = new AbortController();
  const f = createResilientFetch((url, init) => {
    calls.push(init);
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  }, { stallMs: 5_000 });
  const p = f("https://x/a", { method: "GET", signal: controller.signal });
  controller.abort();
  await assert.rejects(() => p);
  assert.equal(calls.length, 1);
  const g = createResilientFetch(async (u, init) => { calls.push(init); return ok; });
  await g("https://x/b", { method: "GET" });
  assert.equal(headerOf(calls[1], "Connection"), null);
});

test("onSuccess fires for successful responses", async () => {
  let n = 0;
  const f = createResilientFetch(async () => ok, { onSuccess: () => { n += 1; } });
  await f("https://x/a");
  assert.equal(n, 1);
});
