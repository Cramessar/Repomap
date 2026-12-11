# Repomap Atlas architecture

## Pipeline

`repomap.py` accepts a local directory or clones a remote repository. An optional commit SHA is fetched and checked out only in the temporary clone. The requested subdirectory must resolve inside that checkout. The temporary clone is removed after the run.

`atlas.py` inventories readable files, extracts Python AST imports and JS lexical references, then resolves them against local file/module indexes. It emits `repomap.atlas.v1` in the report's `atlas` field. Self edges are omitted; duplicate evidence at the same file/line/kind/target is combined. Every edge preserves its resolver and source location. Unresolved and external imports are separate inventories.

`atlas_view.py` bundles `web/atlas.html`, `atlas.css`, `atlas.js`, and graph data into one HTML file. The data block escapes HTML delimiters and JavaScript line separators. Rendering escapes report strings, and source links allow only commit-pinned GitHub URLs. The standalone viewer does not fetch assets, run repository code, or call AI services.

`report_server.py` serves Atlas reports on loopback and retains the legacy renderer for older report formats. `symbol_graph.py` uses the same resolved graph to map named imports to exact-file definitions. The legacy `flow_trace` analyzer now uses Atlas edges instead of ambiguous basename matching.

## Navigation

The interface uses a deterministic column layout with bounded node counts. Full data remains in the file inventory, evidence list, and impact panel. Graph nodes and file rows share selection; filtering narrows the inventory without silently removing relationships. Keyboard users can select nodes, move between tabs with arrows/Home/End, and press `/` to search. On small screens the file navigator collapses and the graph scrolls within its own container.

Change impact is breadth-first reverse reachability over import/load/style edges. Cycles are visited once; the first recorded route is a shortest path. This includes static type-only and conditional imports and therefore intentionally overapproximates some runtime dependencies. It cannot discover dependencies the resolver does not represent.

## Storage and sharing

Notes are browser-local and revision-scoped. Export produces Markdown, including reading suggestions, the current impact paths, and user notes. Loading a report reads a user-selected JSON file locally, validates the schema, and replaces the current graph. Failed validation keeps the current report.

`requirements.txt` contains the only runtime package dependency, Click. Python's standard library performs analysis and serving. `scripts/acceptance.py` scans pinned external checkouts and verifies independently selected source facts. `scripts/build_showcase.py` assembles the generated acceptance reports into a static review site.

## Deliberate limits

This is an evidence-backed repository navigator, not a compiler, vulnerability scanner, code execution sandbox, or runtime call profiler. It does not install target dependencies, evaluate build configuration, infer arbitrary aliases, or claim test coverage. A future parser adapter can replace JS lexing without changing the viewer schema. Runtime traces or coverage can be added as separately identified evidence rather than mixed into static edges.
