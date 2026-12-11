# Repomap Atlas architecture

## Pipeline

`repomap.py` accepts a local directory or clones a remote repository. An optional commit SHA is fetched and checked out only in the temporary clone. The requested subdirectory must resolve inside that checkout. The temporary clone is removed after the run.

`atlas.py` inventories readable files, extracts Python AST imports and JS lexical references, then resolves them against local file/module indexes. It emits `repomap.atlas.v1` in the report's `atlas` field. Self edges are omitted; duplicate evidence at the same file/line/kind/target is combined. Every edge preserves its resolver and source location. Unresolved and external imports are separate inventories.

Python imports prefer the nearest inventoried `pyproject.toml` or `setup.cfg` project root, including its `src/` layout, then fall back to the existing repository-root index. Sibling nested projects do not share shorthand package names. Relative imports retain their explicit paths. The running Python interpreter supplies the AST parser; unsupported syntax produces a file/line/version notice and no fabricated definitions.

`atlas_view.py` bundles the HTML, styles, viewer, shared scanner, GitHub client, search dialog, and graph data into one HTML file. The data block escapes HTML delimiters and JavaScript line separators. Rendering escapes report strings, and source links allow only commit-pinned GitHub URLs. Opening a saved report makes no network requests. Explicit GitHub searches and scans fetch public metadata and source; the viewer never runs target code or calls AI services.

`report_server.py` serves Atlas reports on loopback and retains the legacy renderer for older report formats. `symbol_graph.py` uses the same resolved graph to map named imports to exact-file definitions. The legacy `flow_trace` analyzer now uses Atlas edges instead of ambiguous basename matching.

## Public GitHub scanning

`web/github-client.js` uses anonymous GitHub REST repository search/metadata/commit/tree calls and immutable `raw.githubusercontent.com` file URLs. It refuses truncated trees and requires a complete selected scope within 800 files / 32 MB / 512 KB per file. Six bounded workers fetch source with timeouts, abort propagation, file-size checks, and Git blob SHA-1 verification when Web Crypto is available. A failed request aborts the scan rather than publishing a partial graph. Binary/non-UTF8 sources and excluded files are counted. The client never requests credentials, follows symlinks, downloads submodules, or executes source.

`web/github-ui.js` owns search, snapshot inspection, scope selection, progress, cancellation, and transactional report replacement. A Web Worker runs the trusted static scanner; source enters it as message data. Cancellation terminates the worker and invalidates stale results. The current graph is replaced only after download, analysis, and schema validation succeed. Save map downloads graph metadata without source bodies.

`web/scan-core.js` is a dependency-free shared resolver for Rust Cargo path dependencies, module trees, qualified module prefixes, and quoted C/C++/HLSL includes. The browser also uses its JS/web-file lexical resolvers. The Python CLI invokes this same trusted module through `native_graph.py`, passing target text over stdin with a timeout; it never imports target modules or invokes Cargo. Node.js 18+ is required for native-language file relationships and Rust/JS function analysis; existing Python AST and JS file imports remain available without it. Missing Node or a resolver failure is explicitly disclosed.

The shared JS resolver handles literal `compilerOptions.paths` in the nearest `tsconfig.json` or `jsconfig.json`, with JSON comments/trailing commas, a literal `baseUrl`, and at most one wildcard. Both file and function graphs use it. Exact paths win; multiple extension candidates remain ambiguous. Config inheritance and package exports are not expanded. A malformed nested config blocks parent alias inference, and inherited configs disclose the unsupported boundary. The CLI passes all inventoried paths, with source text only for relevant language/config files, so imported assets can resolve without sending unnecessary content to Node.

## Function graph

`web/call-graph.js` shares the lexer and Cargo module contexts across browser and CLI scans. It indexes definitions, lexical bindings, class/impl owners, and source ranges before resolving direct calls and function references. `function_graph.py` adds Python AST definitions and bindings in CLI reports. Neither adapter resolves by a repository-wide name match. Unknown receiver types, ambiguous definitions, and unsupported dynamic behavior remain unresolved.

JS imports use token ranges rather than a terminating semicolon. Generic class methods are indexed, and class-qualified calls resolve only to static methods. Named and star barrel exports are followed to exported functions/static methods with cycle protection and a 20-step bound; ambiguous targets and type-only imports never become calls. This function-origin tracing is separate from the legacy named-import report, which still reports import-site bindings.

`atlas.call_graph` is optional for backward compatibility. Version 1 contains `symbols`, `edges`, `unresolved`, `unresolved_counts`, `omitted_unresolved`, and `coverage`. A definition ID combines file, line, and column; module initialization nodes use a separate ID. Edges distinguish `call` from `reference` and carry expression, line, column, and resolver evidence. Per-function unknown counts are complete within the scanner's supported syntax; stored expressions are bounded samples. Report validation checks identifiers, endpoint membership, file membership, source ranges, and collection bounds before replacing current data.

`web/functions-ui.js` indexes incoming/outgoing relationships separately from file imports. It lists every detected definition in source order, supports name/ordinal search and repository-wide search, and renders at most 36 connected nodes in a deterministic force layout. Graph depth is one or two hops; the impact panel performs full reverse reachability with cycle protection and shortest paths. Solid calls and dashed references can be filtered independently. Dragging, panning, zooming, keyboard selection, and selection history support exploration. Every source link uses the scanned commit, and exports include selected function impact context.

Function views show parser/analysis notices globally and for the selected file. A file with unavailable analysis cannot silently appear complete because its function list is empty. Optional `file`, `function`, and `view` query parameters support audit deep links; selections are checked against report membership and a fixed view allowlist.

## Navigation

The interface uses a deterministic column layout with bounded node counts. Full data remains in the file inventory, evidence list, and impact panel. Graph nodes and file rows share selection; filtering narrows the inventory without silently removing relationships. Keyboard users can select nodes, move between tabs with arrows/Home/End, and press `/` to search. On small screens the file navigator collapses and the graph scrolls within its own container.

Change impact is breadth-first reverse reachability over import, module, manifest, include, load, and style edges. Cycles are visited once; the first recorded route is a shortest path. This includes static type-only and conditional imports and therefore intentionally overapproximates some runtime dependencies. It cannot discover dependencies the resolver does not represent.

## Storage and sharing

Notes are browser-local and revision-scoped. Export produces Markdown, including reading suggestions, the current impact paths, and user notes. Loading a report reads a user-selected JSON file locally (up to 50 MB), validates the schema, and replaces the current graph. Failed validation keeps the current report. Saved maps retain function evidence but do not persist the current UI selection. Bundled HTML and showcase JSON use compact serialization to keep the larger LARP map below static-host file-size limits.

`requirements.txt` contains the only runtime package dependency, Click. Python's standard library performs Python/web analysis and serving; the shared native resolver uses Node without npm dependencies. `scripts/acceptance.py` scans pinned external checkouts and verifies independently selected source facts. `scripts/build_showcase.py` assembles the generated acceptance reports into a static review site.

`scripts/fullstack_acceptance.py` adds a pinned FastAPI/React source audit, checking independently selected lines before evaluating the graph. `docs/fixtures/fullstack-baseline.json` records measurements from the preceding scanner commit against that same source. `scripts/fullstack_review.py` renders the findings and remaining gaps, with source links and deep links to functions. The acceptance requires Python 3.14 and asserts complete typed paths against independently selected source facts, including the six protected routes. Historical baseline metrics use Python 3.12 and are not a controlled parser-version comparison.

## Deliberate limits

This is an evidence-backed repository navigator, not a compiler, vulnerability scanner, code execution sandbox, or runtime call profiler. It does not install target dependencies, evaluate build configuration, infer arbitrary aliases, or claim test coverage. A future parser adapter can replace JS lexing without changing the viewer schema. Runtime traces or coverage can be added as separately identified evidence rather than mixed into static edges.

## Diagnostic graph

`diagnostics.py` consumes the already parsed Python ASTs, explicit file-import bindings and function IDs. `web/diagnostic-core.js` indexes client request expressions without evaluating them. `atlas.diagnostics` version 1 adds endpoint, request, provider, model and field nodes. Edges (`requests`, `http`, `handles`, `injects`, `reads`, `writes`, `field_read`, `field_write`, `contains`, `tests`) retain source file/line/column, resolver, confidence and supporting evidence. Existing `call_graph` edges retain their original meaning.

FastAPI mounts are traversed with cycle/depth/registration bounds and review items for incomplete expansion. Literal prefixes and local settings defaults retain their provenance. Source order breaks path ties only within a single known, unconditional router registration; competing applications and mounts remain ambiguous. HTTP matching preserves trailing slashes and method distinctions. Runtime origins, redirects, proxies, registration mutation and dependency overrides are outside the adapter.

SQLModel tables and inherited fields resolve through explicit imports. Session operations require an annotation or a directly bound Session constructor. Model instances use annotations, simple assignments, explicit constructors or return annotations. Rebindings and unknown receivers are not guessed. Writes mean source intent to stage changes, not transaction success; bulk field updates, raw SQL and migrations are outside this scope.

The viewer validates the optional diagnostic schema before merging nodes for navigation. `diagnostics-ui.js` owns the inventory, review queue and Markdown export; `functions-ui.js` uses cycle-safe typed reachability with independent reference, full-stack and endpoint-test filters. Only the canvas is bounded; complete paths remain available below. Saved maps retain both graphs. Browser-only scans clearly disclose that Python server analysis requires a CLI report.
