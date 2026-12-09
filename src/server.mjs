import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.PORT ?? 4173);
const defaultDataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data");
const requiredApprovals = ["editorial", "rights"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function dataFile(directory) {
  return path.join(directory, "media-workflow-engine.json");
}

export async function loadRecords(directory = defaultDataDirectory) {
  try {
    return JSON.parse(await readFile(dataFile(directory), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export async function saveRecords(records, directory = defaultDataDirectory) {
  await mkdir(directory, { recursive: true });
  const file = dataFile(directory);
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(records, null, 2), "utf8");
  await rename(temporary, file);
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 64 * 1024) throw new HttpError(413, "request body is too large");
  }
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "request body must be a JSON object");
  }
}

function requiredText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `${field} is required`);
  }
  return value.trim();
}

function uniqueTextList(value, field, { required = false } = {}) {
  if (value === undefined && !required) return [];
  if (!Array.isArray(value) || (required && value.length === 0)) {
    throw new HttpError(400, `${field} must be ${required ? "a non-empty" : "an"} array`);
  }
  const list = value.map((item) => requiredText(item, field));
  if (new Set(list).size !== list.length) throw new HttpError(400, `${field} must not contain duplicates`);
  return list;
}

function recordEvent(record, type, details = {}) {
  record.history.push({ type, at: new Date().toISOString(), ...details });
}

function getRelease(records, id) {
  const release = records.find((item) => item.id === id);
  if (!release) throw new HttpError(404, "release not found");
  return release;
}

function dependenciesPublished(records, release) {
  return release.dependencies.every((id) => getRelease(records, id).status === "published");
}

export function createApp({ dataDirectory = defaultDataDirectory } = {}) {
  let writes = Promise.resolve();
  const mutate = (operation) => {
    const next = writes.then(async () => {
      const records = await loadRecords(dataDirectory);
      const result = await operation(records);
      await saveRecords(records, dataDirectory);
      return result;
    });
    writes = next.catch(() => {});
    return next;
  };

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-media-workflow-engine" });
      }
      if (parts[0] !== "releases") throw new HttpError(404, "not found");

      if (parts.length === 1 && request.method === "GET") {
        return send(response, 200, { releases: await loadRecords(dataDirectory) });
      }
      if (parts.length === 1 && request.method === "POST") {
        const body = await readBody(request);
        const id = requiredText(body.id, "id");
        const title = requiredText(body.title, "title");
        const assets = uniqueTextList(body.assets, "assets", { required: true });
        const dependencies = uniqueTextList(body.dependencies, "dependencies");
        if (dependencies.includes(id)) throw new HttpError(400, "a release cannot depend on itself");
        return send(response, 201, await mutate((records) => {
          if (records.some((item) => item.id === id)) throw new HttpError(409, "release id already exists");
          for (const dependency of dependencies) getRelease(records, dependency);
          const release = {
            id,
            title,
            assets,
            dependencies,
            status: "draft",
            approvals: { editorial: null, rights: null },
            history: [{ type: "created", at: new Date().toISOString() }],
          };
          records.push(release);
          return release;
        }));
      }
      if (parts.length < 2) throw new HttpError(404, "not found");
      let id;
      try {
        id = decodeURIComponent(parts[1]);
      } catch {
        throw new HttpError(400, "invalid release id");
      }

      if (parts.length === 2 && request.method === "GET") {
        const records = await loadRecords(dataDirectory);
        return send(response, 200, getRelease(records, id));
      }
      if (parts.length === 3 && parts[2] === "submit" && request.method === "POST") {
        return send(response, 200, await mutate((records) => {
          const release = getRelease(records, id);
          if (!["draft", "changes_requested"].includes(release.status)) {
            throw new HttpError(409, "only draft releases can be submitted");
          }
          if (!dependenciesPublished(records, release)) {
            throw new HttpError(409, "all dependencies must be published first");
          }
          release.status = "in_review";
          release.approvals = { editorial: null, rights: null };
          recordEvent(release, "submitted");
          return release;
        }));
      }
      if (parts.length === 3 && parts[2] === "approvals" && request.method === "POST") {
        const body = await readBody(request);
        const role = requiredText(body.role, "role");
        const approver = requiredText(body.approver, "approver");
        const decision = requiredText(body.decision, "decision");
        if (!requiredApprovals.includes(role)) throw new HttpError(400, "role must be editorial or rights");
        if (!["approved", "rejected"].includes(decision)) {
          throw new HttpError(400, "decision must be approved or rejected");
        }
        return send(response, 200, await mutate((records) => {
          const release = getRelease(records, id);
          if (release.status !== "in_review") throw new HttpError(409, "release is not under review");
          release.approvals[role] = { approver, decision, at: new Date().toISOString() };
          if (decision === "rejected") {
            release.status = "changes_requested";
          } else if (requiredApprovals.every((item) => release.approvals[item]?.decision === "approved")) {
            release.status = "approved";
          }
          recordEvent(release, "approval_recorded", { role, approver, decision, status: release.status });
          return release;
        }));
      }
      if (parts.length === 3 && parts[2] === "publish" && request.method === "POST") {
        return send(response, 200, await mutate((records) => {
          const release = getRelease(records, id);
          if (release.status !== "approved") throw new HttpError(409, "both required approvals are needed before publishing");
          if (!dependenciesPublished(records, release)) {
            throw new HttpError(409, "all dependencies must be published first");
          }
          release.status = "published";
          release.publishedAt = new Date().toISOString();
          recordEvent(release, "published");
          return release;
        }));
      }
      throw new HttpError(404, "not found");
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      send(response, status, { error: error instanceof Error ? error.message : "internal error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-media-workflow-engine listening on http://127.0.0.1:${port}`);
  });
}
