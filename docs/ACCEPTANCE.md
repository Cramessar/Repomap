# Real-repository acceptance

Validated on December 11, 2026, in the requested order: Relay first, then Pallets Flask, followed by the requested Rust/HLSL repository LARP and a full-stack FastAPI/React application. Targets were analyzed as source; their applications, dependencies, and test suites were not installed or executed by Repomap.

## Pinned inputs

| Target | Repository | Commit | Scope |
| --- | --- | --- | --- |
| Relay | [Cramessar/cramessar.github.io](https://github.com/Cramessar/cramessar.github.io) | `d586f76d514086466fd0043f625c45857b29769b` | `relay/` |
| LARP | [larpcity/larp](https://github.com/larpcity/larp) | `e2123dc75c32af4c8ecf2e87f56f3d5c790072e0` | Repository root |
| Flask | [pallets/flask](https://github.com/pallets/flask) | `49943b5a94413a530761350f04e896f76e8d620e` | Repository root |
| Full Stack FastAPI | [fastapi/full-stack-fastapi-template](https://github.com/fastapi/full-stack-fastapi-template) | `a79cf1cd4c4b3884b24a9361844726736ae423fb` | Repository root |

## Relay: exact expected graph

All six relationships matched independently read source lines:

| Referencing file | Target | Evidence |
| --- | --- | --- |
| `index.html` | `favicon.svg` | HTML link, line 9 |
| `index.html` | `styles.css` | Stylesheet, line 10 |
| `index.html` | `app.js` | Module script, line 17 |
| `app.js` | `engine.js` | Named import, line 1 |
| `tests/engine.test.mjs` | `engine.js` | Named import, line 3 |
| `README.md` | `docs/PRODUCTION_DESIGN.md` | Documentation link, line 63 |

The previous flow graph contained `app.js → engine.js`, with two graph nodes. Atlas inventories all 10 readable files and recognizes HTML resources, `.mjs` tests, and the documentation link. It reports zero unresolved local references and 31 named imported symbols before optional minimum-importer filtering.

The suggested path is README → HTML entry → UI → engine → engine tests. The change-impact result for `engine.js` is exactly `app.js` and `tests/engine.test.mjs` at one hop, and `index.html` at two hops. The `approve` definition resolves to `engine.js:121` with import evidence from both consumers. Every source link includes the pinned SHA and the `relay/` prefix.

## Flask: independent acceptance

223 readable files, 308 resolved relationships, 102 named imported symbols, and no Python parser notices. The scanner's broader legacy inventory counts 236 files; Atlas excludes 12 unsupported files and one sensitive filename from its readable inventory.

Checks verify these source facts:

- `src/flask/__init__.py:2` imports `Flask` from `src/flask/app.py`.
- `src/flask/app.py:43` imports `App` from `src/flask/sansio/app.py`, distinguishing files with identical basenames.
- `tests/test_basic.py:24` imports the local `src/flask/__init__.py` package through the `src/` module index.
- `examples/tutorial/flaskr/__init__.py:3` reaches the same package.
- The `Flask` class definition is `src/flask/app.py:108`; it is not confused with other functions or example modules.
- The package public surface ranks above tutorial entry candidates, and the reading path reaches the application implementation.
- `tests/test_basic.py → src/flask/__init__.py → src/flask/app.py` is a shortest reverse dependency path.
- External Werkzeug imports are not reassigned to local definitions.

Changing `src/flask/app.py` reaches 74 dependent files, including 44 test files. This is static reachability, not executed tests or measured coverage. All 11 unresolved references are template-generated URLs and are classified `dynamic-template`; the scanner does not invent their runtime destinations.

## LARP: Cargo, Rust, and shader evidence

546 readable files, 5,945 resolved relationships, and 11 unresolved local references at the pinned commit. Relationships comprise 323 Rust module declarations, 5,422 qualified Rust module-prefix references, 46 Cargo manifest links, 68 quoted includes, and 86 documentation links. Multiple source lines between the same files are distinct evidence records, not distinct architectural components.

The acceptance script independently verifies `main.rs:6 → advisor.rs`, the `larp_gpu::Counting` reference at `main.rs:62 → crates/larp-gpu/src/lib.rs`, the workspace dependency at `apps/larp/Cargo.toml:18`, and `lib.rs:18 → submitzones.rs`. Shader `07c93bfb77fecebb.compute.hlsl` includes `view_heap_layout.hlsli` at line 23 and `trace_shadow_rays.hlsli` at line 46.

The reading path starts at README, Cargo.toml, and `apps/larp/src/main.rs`. The core library has 216 reachable dependents. Twenty-eight files exceed the 512 KB limit and 90 file types are unsupported. In particular, excluded `host.rs` and `lower.rs` remain unresolved module targets; children outside their resolved module trees receive parser notices. This is a bounded static map, not full Cargo/compiler coverage.

## Reproduce

Use fresh target directories. If these repositories already exist locally, check out the pinned commits in isolated clones so you do not disturb ongoing work.

```bash
git clone https://github.com/Cramessar/cramessar.github.io.git ../relay-acceptance
git -C ../relay-acceptance checkout --detach d586f76d514086466fd0043f625c45857b29769b
git clone https://github.com/pallets/flask.git ../flask-acceptance
git -C ../flask-acceptance checkout --detach 49943b5a94413a530761350f04e896f76e8d620e

git clone https://github.com/larpcity/larp.git ../larp-acceptance
git -C ../larp-acceptance checkout --detach e2123dc75c32af4c8ecf2e87f56f3d5c790072e0

python -m unittest discover -s tests -v
node --test tests/test_scan_core.cjs tests/test_github_client.cjs tests/test_calls.cjs
python scripts/acceptance.py --relay ../relay-acceptance --flask ../flask-acceptance --larp ../larp-acceptance --output ../atlas-acceptance
python scripts/build_showcase.py --reports ../atlas-acceptance --output ../atlas-showcase
```

The acceptance script checks each commit and independently selected source lines before checking graph results. It writes JSON, standalone HTML, and a compact `acceptance.json`. The showcase contains the actual generated reports with a switcher and JSON downloads. Add the full-stack report and visibility audit using the commands in [FULLSTACK_AUDIT.md](FULLSTACK_AUDIT.md).

## Verification scope

Regression tests cover ambiguous modules, duplicate symbol names, Python relative/src imports, JS multiline aliases and literal imports, comment/string exclusion, HTML/CSS/Markdown evidence, cycles and shortest paths, exclusions and symlinks, dirty source provenance, HTML embedding, CLI subdirectory boundaries, and compatibility flow output.

The acceptance check is a targeted set of falsifiable source assertions. It is not an exhaustive proof of correctness for every language feature in either repository. Resolver limitations remain visible in every report.

## Browser verification

Checked the generated reports in a browser at desktop width and in a 390px mobile frame (375px content area with its scrollbar). No page-level horizontal overflow was present. File search/selection, focused maps, the reading path, change-impact paths, source permalink targets, keyboard tab navigation and graph selection, and note persistence across reload all worked.

The earlier Flask JSON upload check displayed the then-current 223/299/11 counts. The current resolver recovers nested example-project imports, increasing its generated report to 223/308/11. An invalid report was rejected while preserving the current graph. Export handoff produced the success state; automated retrieval of the downloaded file was not verified because the browser download wait timed out.

## Public search and live scan verification

On December 11, 2026, the actual browser flow searched for `https://github.com/larpcity/larp`, inspected its default branch, downloaded 546 eligible files (24.1 MB), and generated a map in a worker. The upstream branch had advanced to `2447376c3800e553599b5b6ec4f2ad8c5fa2e3d9`; that live map contained 5,952 relationships and 11 unresolved references. The pinned acceptance example above intentionally remains reproducible at its earlier commit.

A live keyword search for `larpcity` returned six GitHub results. Cancelling an in-progress scan preserved the current map. A non-GitHub URL was rejected. The generated map was downloaded through Save map and reopened through Open report, preserving the live 546/5,952/11 counts. Shader include evidence linked to the live commit at lines 23 and 46.

The earlier acceptance included 32 Python tests and 30 Node tests: the shared native resolver, explicit path attributes, workspace aliases, root-package tests, ambiguity, comments/raw strings/lifetimes, quoted includes, public input validation, immutable downloads, size limits, binary exclusions, rate limits, cancellation, failed-download handling, and the function-resolution cases below.

The search dialog was checked in a 390 px frame (375 px content area); both the page and dialog had equal client and scroll widths, with no horizontal overflow.

## Function and method acceptance

The source-checked acceptance script now verifies function calls independently of file imports:

| Snapshot | Verified connection |
| --- | --- |
| Relay | UI callback calls `approve` at `app.js:208`; `approve` calls `evaluate` at `engine.js:126` |
| Flask | `Flask.wsgi_app` calls `Flask.full_dispatch_request` at line 1658; that method calls `Flask.dispatch_request` at line 1051 |
| LARP | All 145 definitions in `crates/larp-gpu/src/resource.rs` are indexed; ordinal 32 is `Memory::for_resource` at line 1104 |
| LARP | `committed` calls `Memory::for_resource` at line 2796; its resolved dependencies are `Memory::new` (1106) and `resource_attributes` (1110) |
| LARP | `view_stride` in `descriptor/host.rs` calls `resource::element` at line 208 |

Browser checks cover the numbered function list, `#32` search, caller/dependency modes, two-hop impact, evidence links, graph-node navigation and Back, keyboard selection, zoom/reset, and repository-wide function search. The pinned method has one direct caller, five further reachable dependents, and two potentially affected files when function references are included.

The function workspace was also checked in a 390px mobile frame: page scroll width matched its 375px content width, the function index stacked above the graph, and graph coordinates adapted to the available width to keep text readable.

A fresh live LARP scan also built function evidence in its browser worker. Its newer `2447376c3800e553599b5b6ec4f2ad8c5fa2e3d9` snapshot contains 146 resource-file definitions; `#32` still selects the same method. Saving and reopening that map retained the function graph and commit-pinned source links.

Function regressions check scoped imports, type-specific methods with identical names, ambiguous cfg definitions, lexical shadowing, callback/reference distinctions, recursion, source ranges, Rust lifetimes/return types, nested functions, JS arrow receiver scope, Python class namespaces and rebound receivers, and malformed graph rejection. These checks do not establish complete compiler coverage or prove a proposed removal safe. Unresolved call counts and bounded samples remain visible in the function inspector.


## Initial full-stack audit (historical, Python 3.12)

The [full-stack audit](FULLSTACK_AUDIT.md) records the pinned source, before/after metrics, exact call sites, remaining gaps, and reproduction commands. Its independent checks pass: 226 files, 381 file relationships, 731 functions/methods, 1,025 call/reference sites, and all 23 generated SDK methods. The authorization file's Python 3.14 syntax produces an explicit parser notice on the Python 3.12 audit host. HTTP, dependency injection, model/table impact, and endpoint-test relationships remain outside the automatic graph.

Desktop browser checks verified all three audit deep links: `UsersService.readUsers` with its React caller and six reachable UI dependents, backend `create_user` with four direct dependencies, and the unavailable authorization file with its actionable parser notice. The two-hop graph, source links, and Review scan details navigation worked.

A fresh Search GitHub scan downloaded all 226 eligible files (0.7 MB) at the same `a79cf1cd4c4b` snapshot, built its graph in the browser worker, and reproduced the frontend `readUsers` trace. It explicitly reports 43 Python files as inventory-only. The bundled example is a CLI report and includes Python function analysis except for the disclosed parser gap.

New regressions cover nested Python project isolation and root fallback, TypeScript alias assets, generic static methods, semicolonless imports, barrel cycles/ambiguity, type-only imports, instance-method exclusions, JSONC numeric values, malformed or inherited configs, and actionable Python parse failures.

The full-stack audit and its function deep link also passed a 390px mobile-frame check (375px content width): document scroll width matched client width, the function index stacked above the graph, and impact controls remained usable. No application console errors were observed.

## Full-stack diagnostic acceptance

The current diagnostic acceptance uses Python 3.14.10 on the same pinned target. It passes independently sourced assertions for SDK → request → mounted route → permission dependency → Annotated identity provider → User model, plus a field read, staged CRUD write and typed TestClient request. The permission helper reaches exactly six specified protected routes, six generated client requests and the React admin screen. HTTP evidence remains outside ordinary call edges.

Measured: 226 files, 385 file relationships, 734 functions/methods, 1,027 call/reference sites, 23/23 generated requests connected, 40 injection sites, two models, 14 fields, 25 model reads, 20 staged writes, 108 field reads, two field assignments and 53 endpoint test sites. No eligible Python file has a parse gap. Two review items disclose the implicit external form provider and conditional private route. These are source checks; the target and its tests were not executed.

Diagnostic regressions cover conflicting applications/routes, same-router ordering, dynamic paths, inherited fields, annotated providers, rebound receivers, conditional registration, mount cycles, request overrides, strict path converters, same-line test sites, generic client calls, shadowed globals, unrelated get methods, graph filters/cycles and malformed saved data. Existing Relay, Flask and LARP checks remain required.

```bash
python3.14 scripts/fullstack_acceptance.py --repo ../fullstack-acceptance --output ../acceptance-reports
```

Desktop and 390px mobile-frame diagnostics passed UI checks (375px content width, no page overflow). Guard impact, model-field search, review filters, endpoint-test toggles and audit deep links worked. Diagnostic Markdown and saved-map downloads completed, and reopening the downloaded map retained 23 routes, 23 linked requests and both models. A fresh 226-file public GitHub scan built the browser worker graph with all 23 client requests and explicit server-parser limits. No application console errors were observed. The current regression suite contains 47 Python tests and 37 Node tests.
