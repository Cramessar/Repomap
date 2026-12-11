# Full-stack diagnostic acceptance

Target: [fastapi/full-stack-fastapi-template](https://github.com/fastapi/full-stack-fastapi-template), pinned at `a79cf1cd4c4b3884b24a9361844726736ae423fb`.

React/TypeScript calls a generated SDK, FastAPI applies injected permissions, and SQLModel stages database operations. This snapshot requires Python 3.14. The report was generated with Python 3.14.10 and Node 24.24.0. No target code, dependencies or tests were run.

## Follow the account request

| Step | Independently checked source | Recorded relationship |
| --- | --- | --- |
| React query callback | `frontend/src/routes/_layout/admin.tsx:15` | Calls `UsersService.readUsers` through the local alias/barrel |
| Generated SDK | `frontend/src/client/sdk.gen.ts:106` and `:109` | Sends `GET /api/v1/users/`; options remain source defaults |
| Mounted API route | `backend/app/api/routes/users.py:32` | HTTP contract reaches the `read_users` handler with prefix evidence |
| Permission guard | `backend/app/api/routes/users.py:34` | Injects `get_current_active_superuser` |
| Identity provider | `backend/app/api/deps.py:49` | Annotated `CurrentUser` injects `get_current_user` |
| Permission field | `backend/app/api/deps.py:53` | Reads inherited `User.is_superuser` |
| Database access | `backend/app/api/deps.py:41`, `backend/app/api/routes/users.py:48` | Typed Session reads User |
| User creation | `backend/app/crud.py:14` | Stages a typed User write; commit success is not inferred |
| Endpoint test | `backend/tests/api/routes/test_users.py:192` | Typed TestClient request reaches the same route |

`scripts/fullstack_acceptance.py` checks the actual source text first, then asserts these graph connections. It also asserts that HTTP routing never becomes an ordinary function-call edge.

## Removal-impact example

In **Diagnostics**, choose **Trace a shared dependency**. `get_current_active_superuser` reaches exactly these six protected routes:

- `GET /api/v1/users/`
- `POST /api/v1/users/`
- `PATCH /api/v1/users/{user_id}`
- `DELETE /api/v1/users/{user_id}`
- `POST /api/v1/utils/test-email/`
- `POST /api/v1/password-recovery-html-content/{email}`

The reverse trace continues into all six generated requests, their SDK methods and React consumers, including the admin screen. Choose four or eight graph hops; the complete path list is available below the bounded canvas. Endpoint-test evidence has its own toggle. Function references and diagnostic links can also be switched independently.

To investigate a model change, filter Diagnostics to **Model fields**, search `is_superuser`, and trace its connections. Each edge exposes its relationship type, source line, resolver, confidence and supporting evidence.

## Measured evidence

| Evidence | Current report |
| --- | ---: |
| Readable files / file relationships | 226 / 385 |
| Functions and methods / call-reference sites | 734 / 1,027 |
| Client requests connected / indexed | 23 / 23 |
| API routes | 23 |
| Injection sites | 40 |
| SQLModel tables / fields | 2 / 14 |
| Typed model reads / staged writes | 25 / 20 |
| Field reads / assignments | 108 / 2 |
| Endpoint test request sites | 53 |
| Python parse gaps | 0 |
| Review items | 2 |

Counts measure source evidence, not complete coverage or runtime health. The two review items are an implicit external OAuth2 form provider and a development-only private route. Conditional registration is represented explicitly; it does not establish availability in production.

The initial audit used Python 3.12 and had one unsupported-syntax gap in the authorization file. `docs/fixtures/fullstack-baseline.json` retains that historical result. Current differences include both resolver improvements and compatible parser support, so those totals are not a controlled comparison of resolver quality alone.

## Current boundaries

- API prefixes, SDK options and client/base-URL configuration can be overridden at runtime. Connections describe matching source contracts, not observed network traffic.
- Competing route mounts/applications remain ambiguous. Declaration order resolves overlapping paths only within the same known, unconditional router registration. Unsupported route mutation, redirects and middleware remain outside this adapter.
- Implicit external providers, dynamic dependencies and runtime dependency overrides need review. Permission links do not establish security correctness.
- Typed SQLModel access is supported; arbitrary ORM inference, bulk field updates, raw SQL, migrations, transaction outcomes and database schema compatibility are not.
- Endpoint-test links describe source reachability, not executed coverage.
- Browser scans index JS/TS client requests but cannot parse Python server functions. Load a CLI JSON report with **Open report** for server diagnostics. Older Python runtimes disclose parse gaps instead of inventing missing definitions.
- Other frameworks retain existing file/function analysis. Missing edges never prove a proposed removal safe.

## Reproduce

Use a clean checkout of the pinned target and a Python 3.14 environment with Repomap's `requirements.txt` installed. Node 18+ is needed for JS/TS analysis; no target dependencies are needed.

```bash
git clone https://github.com/fastapi/full-stack-fastapi-template ../fullstack-acceptance
git -C ../fullstack-acceptance checkout --detach a79cf1cd4c4b3884b24a9361844726736ae423fb
python3.14 scripts/fullstack_acceptance.py --repo ../fullstack-acceptance --output ../acceptance-reports
python3.14 -m unittest discover -s tests -v
node --test tests/*.cjs
```

The acceptance writes a saved JSON map, standalone HTML and machine-readable audit. `scripts/build_showcase.py` combines these with the Relay, Flask and LARP reports into the review site. Saved maps retain both function and diagnostic graphs; diagnostic Markdown exports retain source evidence and the review queue.
