import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";

// set before the config is loaded: these tests check what production returns
process.env.NODE_ENV = "production";
const { errorHandler, notFound } = await import("../src/middleware/errorHandler.js");
const { AppError } = await import("../src/utils/AppError.js");

const SECRET = "PASSWORD-MARKER-9f3a";
const JSON_TYPE = { "content-type": "application/json" };

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.post("/echo", (_q, r) => void r.json({ ok: true }));
  app.get("/app-400", () => {
    throw new AppError("Name is required", 400);
  });
  app.get("/app-500", () => {
    throw new AppError("Storage is not configured", 500);
  });
  app.get("/boom", () => {
    throw new Error("internal detail");
  });
  app.get("/status-only", () => {
    throw Object.assign(new Error("upstream detail"), { status: 400 });
  });
  app.get("/wrong-status", () => {
    throw Object.assign(new Error("odd detail"), { status: 502, type: "entity.parse.failed" });
  });
  app.get("/unlisted-with-body", () => {
    throw Object.assign(new Error(`bad ${SECRET}`), { status: 403, type: "entity.verify.failed", body: SECRET });
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
};

/** Calls the app and captures everything written to console.error meanwhile. */
const call = async (path: string, init?: RequestInit) => {
  const server = buildApp().listen(0);
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.map((a) => inspect(a, { depth: 5 })).join(" "));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
    return { status: res.status, body: await res.json(), logged: logged.join("\n") };
  } finally {
    console.error = orig;
    server.close();
  }
};

const post = (body: string, headers: Record<string, string> = JSON_TYPE, path = "/echo") => call(path, { method: "POST", headers, body });
const failure = (message: string) => ({ success: false, message, data: null });

const rejected = [
  { name: "malformed JSON", body: `{"password":"${SECRET}",}`, status: 400, message: "Invalid request body" },
  { name: "unquoted value", body: `{"password":${SECRET}}`, status: 400, message: "Invalid request body" },
  { name: "bare null", body: "null", status: 400, message: "Invalid request body" },
  { name: "malformed JSON to an unknown route", body: `{"password":"${SECRET}"`, path: "/nope", status: 400, message: "Invalid request body" },
  { name: "oversized payload", body: JSON.stringify({ password: SECRET, pad: "x".repeat(200_000) }), status: 413, message: "Request is too large" },
  { name: "unsupported charset", body: `{"password":"${SECRET}"}`, headers: { "content-type": "application/json; charset=koi8-r" }, status: 415, message: "Unsupported request format" },
  { name: "unsupported content encoding", body: `{"password":"${SECRET}"}`, headers: { ...JSON_TYPE, "content-encoding": "compress" }, status: 415, message: "Unsupported request format" },
];

for (const c of rejected) {
  test(`parser: ${c.name} -> ${c.status}, nothing logged`, async () => {
    const r = await post(c.body, c.headers, c.path);
    assert.equal(r.status, c.status);
    assert.deepEqual(r.body, failure(c.message));
    assert.equal(r.logged, "");
  });
}

test("AppError keeps its status and message", async () => {
  const r = await call("/app-400");
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, failure("Name is required"));
  assert.equal(r.logged, "");
});

test("production hides a 500 AppError message and logs the error", async () => {
  const r = await call("/app-500");
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, failure("Internal server error"));
  assert.match(r.logged, /Storage is not configured/);
});

test("production hides an unexpected error message and logs the error", async () => {
  const r = await call("/boom");
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, failure("Internal server error"));
  assert.match(r.logged, /internal detail/);
});

test("a 4xx status alone, or a listed type with another status, is still a 500", async () => {
  for (const path of ["/status-only", "/wrong-status"]) {
    const r = await call(path);
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, failure("Internal server error"));
  }
});

test("an unlisted error carrying a request body is logged without it", async () => {
  const r = await call("/unlisted-with-body");
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, failure("Internal server error"));
  assert.match(r.logged, /details withheld/);
  assert.ok(!r.logged.includes(SECRET));
});

test("unknown route is still 404", async () => {
  const r = await call("/nope");
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, failure("Route not found: GET /nope"));
});
