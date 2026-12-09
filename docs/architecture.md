# Architecture

The service models each media release as a dependency-aware state machine:

`draft → in_review → approved → published`

A rejected review moves the release to `changes_requested`; it can then be resubmitted. Releases declare one or more asset identifiers and may depend on previously created releases. A release cannot enter review until all its dependencies are published. Publication requires independent `editorial` and `rights` approvals, and the dependency condition is checked again at publication time.

The HTTP layer validates input and returns JSON. A serialized write queue prevents overlapping mutations within one process from overwriting one another. Each mutation atomically replaces a JSON state file in `ECO_DATA_DIR` (default `.data`) and records timestamped history on the affected release. This is a lightweight single-process starter, not a distributed database or identity provider; deploy behind authenticated infrastructure before production use.

## Routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness check |
| `GET` | `/releases` | List releases and their dependency/approval state |
| `POST` | `/releases` | Create a draft with `id`, `title`, non-empty `assets`, and optional `dependencies` |
| `GET` | `/releases/{id}` | Read one release and its history |
| `POST` | `/releases/{id}/submit` | Submit a draft after dependencies are published |
| `POST` | `/releases/{id}/approvals` | Record an `editorial` or `rights` approval/rejection |
| `POST` | `/releases/{id}/publish` | Publish an approved release |

Approval bodies use `{ "role": "editorial", "approver": "name", "decision": "approved" }`. A rejected decision requests changes and prevents publishing.
