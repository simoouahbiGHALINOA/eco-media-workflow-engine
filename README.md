# eco-media-workflow-engine

A dependency-aware media release workflow API built with Node.js 22 and the built-in HTTP server. It validates release assets and prerequisites, records editorial and rights decisions, and blocks publication until every gate is satisfied.

## Run and validate

```powershell
npm ci
npm start
```

In another terminal:

```powershell
npm run lint
npm test
npm run build
```

The service listens on `127.0.0.1:4173` by default. Configure `PORT` and `ECO_DATA_DIR` to change the listener and JSON state location.

## API

- `GET /health`
- `GET /releases`
- `POST /releases` with `id`, `title`, one or more `assets`, and optional existing `dependencies`
- `GET /releases/{id}`
- `POST /releases/{id}/submit`
- `POST /releases/{id}/approvals` with `role` (`editorial` or `rights`), `approver`, and `decision` (`approved` or `rejected`)
- `POST /releases/{id}/publish`

Create a draft and submit it for review:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"episode-42\",\"title\":\"Episode 42\",\"assets\":[\"master.mov\",\"captions.vtt\"]}" http://127.0.0.1:4173/releases
curl.exe -X POST http://127.0.0.1:4173/releases/episode-42/submit
```

Record each required approval separately, then publish:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"role\":\"editorial\",\"approver\":\"editor-1\",\"decision\":\"approved\"}" http://127.0.0.1:4173/releases/episode-42/approvals
curl.exe -H "Content-Type: application/json" -d "{\"role\":\"rights\",\"approver\":\"reviewer-1\",\"decision\":\"approved\"}" http://127.0.0.1:4173/releases/episode-42/approvals
curl.exe -X POST http://127.0.0.1:4173/releases/episode-42/publish
```

## Design and scope

See [architecture](docs/architecture.md) for state transitions, route details, and persistence behavior. The API is a single-process starter using atomic local JSON storage; it does not provide authentication, shared multi-instance storage, or a hosted release system.
