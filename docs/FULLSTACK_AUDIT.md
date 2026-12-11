# Full-stack visibility audit

Tested December 11, 2026 against [FastAPI's full-stack application template](https://github.com/fastapi/full-stack-fastapi-template) at `a79cf1cd4c4b3884b24a9361844726736ae423fb`. It combines React/TypeScript, a generated API client, FastAPI/Python, SQLModel/PostgreSQL, and frontend/backend tests in a manageable source snapshot. No target dependencies were installed and no target code or tests were executed.

**Result: source assertions pass; full-stack visibility is partial.** The test exposed and helped fix local import and generated-method blind spots. It also identified explicit boundaries that a function-call graph alone cannot bridge.

## Same snapshot, before and after

The baseline comes from scanner commit `44f4f2eb857569f5ab3519efde782a4a7b9a4bb0`, recorded in [the baseline fixture](fixtures/fullstack-baseline.json). Both CLI runs used Python 3.12.16 and Node, with the same default file limits.

| Evidence | Before | After |
| --- | ---: | ---: |
| Readable files | 226 | 226 |
| File relationships | 103 | 381 |
| Functions and methods, excluding file initialization | 708 | 731 |
| Call/reference sites | 688 | 1,025 |
| Generated SDK methods | 0 | 23 |
| Local `@/` imports classified as external | 203 | 0 |
| Local backend `app` imports classified as external | 60 | 0 |
| Python parse notices | 1 | 1 |

Counts measure recorded source evidence, not coverage percentages. An edge does not prove that a call executes. The generated HTML includes a **Visibility audit** with before/after results, source links, and direct links to the functions below.

## Independently checked account flow

| Step | Source evidence in the pinned snapshot | Current graph behavior |
| --- | --- | --- |
| React query | `frontend/src/routes/_layout/admin.tsx:15` calls `UsersService.readUsers` | Resolves through the `@/client` alias and barrel to the exact SDK method |
| Alias and barrel | `frontend/tsconfig.json:22` defines `@/*`; `frontend/src/client/index.ts:3` reexports `UsersService` | Both local file edges and unambiguous function origin are represented |
| Generated client | `frontend/src/client/sdk.gen.ts:105` defines the generic static method; line 109 supplies `/api/v1/users/` | Method, signature, range, callers, and potential UI impact are visible |
| HTTP route | `backend/app/api/routes/users.py:29` sets `/users`; line 37 defines `read_users`; `backend/app/core/config.py:22` supplies the API prefix | Handler definition is indexed, but no automatic SDK-to-handler edge exists |
| Authorization | `backend/app/api/routes/users.py:34` registers `Depends(get_current_active_superuser)` | Dependency injection is not an ordinary handler-body call |
| Database | `backend/app/api/routes/users.py:46` selects `User`; line 48 executes the query; `backend/app/models.py:51` declares the table model | Model/table/field read-write impact is outside the function graph |
| Backend creation | `backend/app/api/routes/users.py:68` calls `crud.create_user` | Resolves to `backend/app/crud.py` through the nested Python project root |
| API test | `backend/tests/api/routes/test_users.py:192` calls a URL through `TestClient` | No automatic test-to-route edge or executed coverage claim |

These checks are encoded in `scripts/fullstack_acceptance.py`, separately from the scanner's resolution rules. The script verifies the commit, clean checkout, and selected source lines before checking the graph. The audit page links to the exact GitHub lines. Effective API URLs can change with runtime configuration; the described path uses the checked source defaults.

## Fixes delivered

- Resolve literal nearest `tsconfig.json` / `jsconfig.json` paths with optional `baseUrl`, JSON comments and trailing commas. Missing or ambiguous local targets stay unresolved; config inheritance remains unsupported and disclosed.
- Index generic static TypeScript methods. Preserve statements following semicolonless imports. Follow unambiguous named/star barrel exports with cycle bounds, and exclude type-only imports from call edges.
- Resolve Python imports relative to nested `pyproject.toml` / `setup.cfg` roots without conflating sibling projects that each have an `app` package. Retain repository-root and `src/` fallback behavior.
- Surface missing analysis in the function workspace and selected file. Add validated file/function/view deep links for review.

## Remaining gaps and next steps

| Gap | Consequence | Scoped improvement |
| --- | --- | --- |
| Python version | `backend/app/api/deps.py:36` uses valid Python 3.14 exception syntax; the Python 3.12 host cannot parse it, so its definitions and relationships are unavailable | Run CLI scans with the target's declared Python version; add version detection and compatible parser selection |
| HTTP boundary | Changing `UsersService.readUsers` cannot yet trace across the network into `read_users` | Add distinct HTTP-contract edges using method, route, router registration, and base-path evidence; keep dynamic/ambiguous matches unresolved |
| Injected guards | Removing the permission check does not expose all protected endpoint impact | Add FastAPI `Depends`, `Annotated`, and router-level dependency edges, distinct from direct calls |
| Database usage | Model fields, tables, migrations, and reads/writes have no impact graph | Add model/table/field nodes and conservative SQLModel read/write adapters |
| Endpoint tests | URL-based tests do not connect to the handler they exercise | Reuse contract matching for test-request evidence, clearly separate from executed coverage |
| Python browser scans | Fresh browser maps inventory Python files without parsing functions/imports | Add a compatible browser parser or a separate opt-in scanning service; keep CLI reports usable offline |

The next capability should connect **API contracts and injected guards**, followed by model reads/writes. A compatible Python parser is a prerequisite for this snapshot's authorization file. Every new edge type should retain source evidence, unresolved cases, and a visible distinction from runtime observations.

## Reproduce

Use an isolated clone; do not change a working checkout to the acceptance commit.

```bash
git clone https://github.com/fastapi/full-stack-fastapi-template.git ../fullstack-acceptance
git -C ../fullstack-acceptance checkout --detach a79cf1cd4c4b3884b24a9361844726736ae423fb
python scripts/fullstack_acceptance.py --repo ../fullstack-acceptance --output ../atlas-acceptance
python scripts/build_showcase.py --reports ../atlas-acceptance --output ../atlas-showcase
```

Run the existing [Relay/Flask/LARP acceptance command](ACCEPTANCE.md#reproduce) into the same report directory before building the combined showcase. Python 3.12 reproduces the published parser-gap result; Python 3.14 is required to analyze all valid syntax in the target. Different parser versions can change the metrics.

The acceptance script also exercises the shared browser scanner against the same source fixture and asserts that all 23 SDK methods are present, Python analysis is disclosed as unavailable, and no HTTP or database-function connections are invented. In a separate live browser check, Search GitHub downloaded the same 226-file pinned snapshot and reproduced the `readUsers` caller/impact chain. This verifies Repomap's source-scanning workflow, not the target application's runtime correctness.
