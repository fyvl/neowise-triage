import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

let server;
let url;

before(async () => {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  url = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, PORT: String(port) },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error("Server exited before starting");
    try {
      await fetch(url);
      return;
    } catch {
      await delay(50);
    }
  }
  throw new Error("Server failed to start");
});

after(() => server?.kill());

async function post(body) {
  const response = await fetch(`${url}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, body: await response.json() };
}

test("valid input returns a topic and a draft", async () => {
  const result = await post(JSON.stringify({ text: "Какова стоимость доставки?" }));
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "ready");
  assert.equal(result.body.topic, "pricing");
  assert.ok(result.body.draft.trim());
});

test("invalid input returns 400", async () => {
  for (const body of ["{", "null", "{}", '{"text":null}', '{"text":42}', '{"text":"  "}']) {
    assert.deepEqual(await post(body), { status: 400, body: { status: "invalid_input" } });
  }
});

test("model failures require manual review", async () => {
  for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]", "[timeout]"]) {
    const start = performance.now();
    const result = await post(JSON.stringify({ text: marker }));
    assert.deepEqual(result, {
      status: 200,
      body: { status: "manual_review", topic: null, draft: null },
    }, marker);
    if (marker === "[timeout]") {
      assert.ok(performance.now() - start < 1000, "timeout should not wait for the full model delay");
    }
  }
});
