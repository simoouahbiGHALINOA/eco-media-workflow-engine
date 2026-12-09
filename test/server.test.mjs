import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createApp } from "../src/server.mjs";

async function withServer(run) {
  const dataDirectory = path.join("test", `.runtime-test-data-${randomUUID()}`);
  await mkdir(dataDirectory, { recursive: true });
  const server = createApp({ dataDirectory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json() };
}

const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

test("release dependencies, two approvals, and publication are enforced", async () => {
  await withServer(async (base) => {
    const dependency = await json(`${base}/releases`, post({ id: "cut-1", title: "Master cut", assets: ["master.mov"] }));
    assert.equal(dependency.status, 201);
    const dependent = await json(`${base}/releases`, post({
      id: "launch-1", title: "Global launch", assets: ["trailer.mp4"], dependencies: ["cut-1"],
    }));
    assert.equal(dependent.status, 201);

    assert.equal((await json(`${base}/releases/launch-1/submit`, post({}))).status, 409);
    await json(`${base}/releases/cut-1/submit`, post({}));
    await json(`${base}/releases/cut-1/approvals`, post({ role: "editorial", approver: "editor", decision: "approved" }));
    assert.equal((await json(`${base}/releases/cut-1/publish`, post({}))).status, 409);
    const rights = await json(`${base}/releases/cut-1/approvals`, post({
      role: "rights", approver: "rights-reviewer", decision: "approved",
    }));
    assert.equal(rights.body.status, "approved");
    await json(`${base}/releases/cut-1/publish`, post({}));

    assert.equal((await json(`${base}/releases/launch-1/submit`, post({}))).body.status, "in_review");
    const editorial = await json(`${base}/releases/launch-1/approvals`, post({
      role: "editorial", approver: "editor", decision: "approved",
    }));
    assert.equal(editorial.body.status, "in_review");
    const approved = await json(`${base}/releases/launch-1/approvals`, post({
      role: "rights", approver: "rights-reviewer", decision: "approved",
    }));
    assert.equal(approved.body.status, "approved");
    const published = await json(`${base}/releases/launch-1/publish`, post({}));
    assert.equal(published.body.status, "published");
    assert.equal(published.body.history.filter((event) => event.type === "approval_recorded").length, 2);
  });
});

test("release input is validated and rejected approvals request changes", async () => {
  await withServer(async (base) => {
    assert.equal((await json(`${base}/releases`, post({ id: "bad", title: "Missing assets" }))).status, 400);
    const created = await json(`${base}/releases`, post({ id: "release", title: "Episode 1", assets: ["episode.mov"] }));
    assert.equal(created.status, 201);
    await json(`${base}/releases/release/submit`, post({}));
    const rejected = await json(`${base}/releases/release/approvals`, post({
      role: "rights", approver: "reviewer", decision: "rejected",
    }));
    assert.equal(rejected.body.status, "changes_requested");
    assert.equal((await json(`${base}/releases/release/publish`, post({}))).status, 409);
  });
});
