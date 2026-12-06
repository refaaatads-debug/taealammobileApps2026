import assert from "node:assert/strict";
import test from "node:test";

import {
  clearCachedThreads,
  getCachedThreadMessages,
  hasCachedThread,
  mergeIntoCachedThread,
} from "../chatThreadCache.ts";

const row = (id, createdAt) => ({ id, created_at: createdAt });

test.beforeEach(() => {
  clearCachedThreads();
});

test("mergeIntoCachedThread stores history and reports the thread cached", () => {
  assert.equal(hasCachedThread("t1"), false);
  const merged = mergeIntoCachedThread("t1", [row("1", "2026-01-01T00:00:00Z"), row("2", "2026-01-01T00:01:00Z")]);
  assert.equal(hasCachedThread("t1"), true);
  assert.deepEqual(merged.map((message) => message.id), ["1", "2"]);
});

test("getCachedThreadMessages returns an empty list for unknown keys", () => {
  assert.deepEqual(getCachedThreadMessages("missing"), []);
});

test("later fetches merge without duplicates and stay oldest-first", () => {
  mergeIntoCachedThread("t1", [row("1", "2026-01-01T00:00:00Z"), row("2", "2026-01-01T00:01:00Z")]);
  const merged = mergeIntoCachedThread("t1", [row("3", "2026-01-01T00:02:00Z"), row("2", "2026-01-01T00:01:00Z")]);
  assert.deepEqual(merged.map((message) => message.id), ["1", "2", "3"]);
});

test("a realtime row merges into the cached thread", () => {
  mergeIntoCachedThread("t1", [row("1", "2026-01-01T00:00:00Z")]);
  const merged = mergeIntoCachedThread("t1", [row("9", "2026-01-01T00:09:00Z")]);
  assert.deepEqual(merged.map((message) => message.id), ["1", "9"]);
});

test("cache holds at most 20 threads, evicting the oldest", () => {
  for (let index = 0; index < 25; index += 1) {
    mergeIntoCachedThread(`t${index}`, [row(String(index), "2026-01-01T00:00:00Z")]);
  }
  assert.equal(hasCachedThread("t0"), false);
  assert.equal(hasCachedThread("t1"), false);
  assert.equal(hasCachedThread("t2"), false);
  assert.equal(hasCachedThread("t24"), true);
});

test("touching a cached thread keeps it from early eviction", () => {
  for (let index = 0; index < 20; index += 1) {
    mergeIntoCachedThread(`t${index}`, [row(String(index), "2026-01-01T00:00:00Z")]);
  }
  mergeIntoCachedThread("t0", [row("fresh", "2026-01-01T00:05:00Z")]);
  for (let index = 20; index < 25; index += 1) {
    mergeIntoCachedThread(`t${index}`, [row(String(index), "2026-01-01T00:00:00Z")]);
  }
  assert.equal(hasCachedThread("t0"), true);
  assert.equal(hasCachedThread("t1"), false);
});

test("clearCachedThreads empties the cache", () => {
  mergeIntoCachedThread("t1", [row("1", "2026-01-01T00:00:00Z")]);
  clearCachedThreads();
  assert.equal(hasCachedThread("t1"), false);
});
