# Repomap Atlas

**Find your bearings. Follow the evidence.**

Repomap turns a repository into a portable, interactive map for the next person who has to understand or change it. Start with a suggested reading path, choose a file, then follow individual functions and methods to see what calls them and what they depend on.

The map is built from source files, with import locations and commit-pinned links you can verify. No AI account, database, or target application setup is required.

## A map with a job to do

- **Search GitHub:** paste a public repo URL, `owner/repo`, or keywords. Inspect the pinned snapshot, choose a directory, and build its map in your browser. **Save map** downloads the current graph for later reopening.
- **Explore:** searchable file inventory, role filters, a bounded overview, and focused neighborhoods. Every relationship has a source file, line, specifier, and resolver method.
- **Functions:** every detected function/method in source order, with signatures and definition links. Search by name or `#32`, then explore a draggable node graph, direct calls, function references, and transitive impact paths. Search across the repository to jump directly to a definition.
- **Reading path:** start with project documentation, then follow likely entry points into implementation and related tests. Suggestions are explained and remain editable through your notes.
- **Change impact:** reverse dependency paths show direct and transitive dependents, including reachable test files. This is a review aid, not measured test coverage.
- **Handoff:** add browser-local notes and export a Markdown reading guide with the selected change context.
- **Scan details:** inspect unresolved references, external imports, exclusions, and parser limits. Ambiguous targets stay unresolved.

An offline HTML report contains its own interface and Atlas data. Open it directly in a browser, or serve it locally. Use **Open report** to explore another generated JSON report without uploading it.

## Try a public repository in the app

Choose **Search GitHub**, paste `https://github.com/larpcity/larp`, then select **Search → Inspect repository → Build map**. Keyword searches work too. Download progress is cancellable, and a failed scan preserves the current map. **Save map** exports the current graph; **Open report** reloads it offline.

Public scans contact GitHub directly without credentials or a proxy. Repository code is never run. The browser downloads source at one pinned commit, checks file size and Git blob hashes when Web Crypto is available, and analyzes it in a worker. No source body is saved in the report or uploaded to Repomap.

The browser limit is 800 readable files, 512,000 bytes per file, and 32 MB total. Choose a smaller directory when a scope is too large. GitHub rate limits, truncated trees, failed downloads, and excluded files are surfaced explicitly. Browser scans use built-in exclusions; `.repomapignore` applies to local CLI scans only. For Rust workspaces, scan the workspace root to include Cargo manifests and cross-crate targets.

Browser analysis supports Rust, JS/TS, HTML/CSS/Markdown references, and quoted C/C++/HLSL includes. Python files appear in the inventory; use the CLI for Python AST relationships or for private repositories. A saved report opens without network access; new searches and scans require GitHub connectivity.

### Follow an individual method

In the pinned LARP example, find `crates/larp-gpu/src/resource.rs` and select **Browse all 145 functions**. Search `#32` to choose `Memory::for_resource`. **Neighborhood** shows its caller and dependencies; **Trace impact** follows callers back; **Dependencies** follows calls forward. Choose one or two hops, drag nodes, pan, zoom, or select a neighbor to continue. The impact list includes longer resolved paths beyond the bounded graph.

For this method, `committed` calls it at line 2796; it calls `Memory::new` at 1106 and `resource_attributes` at 1110. Each evidence link opens the exact pinned source. Function references, such as callback registration, use dashed edges and can be excluded. These are potential change paths, not proof that every reachable function will break.

## Get started

Requires Python 3.10+, Git for remote scans, and Click. Install Node.js 18+ for Rust/JS/TS function graphs and Rust/C/C++/HLSL file relationships in CLI scans. Without Node, Python AST and existing JS file imports still work; unavailable analysis is explicitly disclosed. The report viewer has no build step or external dependencies.

```bash
git clone https://github.com/Cramessar/Repomap.git
cd Repomap
python -m venv .venv
# Activate the environment for your platform, then:
python -m pip install -r requirements.txt

# Scan an existing checkout. Write reports outside the scanned directory.
python repomap.py ../my-project -o ../my-project-reports

# Or clone and scan a public repository automatically.
python repomap.py https://github.com/pallets/flask -o ../flask-reports

# Open a local dashboard after scanning.
python repomap.py ../my-project --serve --symbols -o ../my-project-reports
```

Open the generated `repomap_<slug>.html`. The JSON contains the machine-readable graph; the Markdown includes the reading path and retained legacy analysis.

On Windows, activate with `.venv\Scripts\activate`; on macOS/Linux, use `source .venv/bin/activate`.

## Scan exactly what you mean

```bash
# A project inside a larger repository
python repomap.py ../portfolio --subdir relay -o ../relay-reports

# Reproducible public snapshot
python repomap.py https://github.com/pallets/flask \
  --ref 49943b5a94413a530761350f04e896f76e8d620e -o ../flask-reports

# Local checkout with explicit public source provenance
python repomap.py ../my-project --source-url https://github.com/owner/project

# Skip older heuristic passes; Atlas is still generated.
python repomap.py ../my-project --no-analyze -o ../my-project-reports
```

`--ref` takes a full commit SHA for remote scans. Local scans use the current working tree and never change branches. Source permalinks are disabled for modified working trees and unavailable when a public GitHub URL or commit cannot be established. A local `--source-url` override must describe the checkout you actually scanned.

Atlas skips common generated/dependency directories, symlinks, binary or oversized files, and selected sensitive filenames. Add `.repomapignore` at the scan root with one glob per line; `private/` excludes that subtree. Negation patterns and Git's full ignore syntax are not supported. The default limits are 4,000 readable files and 512,000 bytes per file. Ignored and unsupported files are outside the graph. These boundaries apply to Atlas; the retained legacy analyzers have their own inventories.

## What the edges mean

| Source | Evidence | Important boundary |
| --- | --- | --- |
| Python | AST imports resolved against exact local module paths, relative imports, `src/` layouts, and nested `pyproject.toml` / `setup.cfg` project roots | Includes conditional/type-checking imports; syntax support follows the running Python version; no runtime dispatch or arbitrary `sys.path` changes |
| JS / TS | Lexed static imports, literal `import()`, `require()`, reexports, and literal nearest `tsconfig` / `jsconfig` paths; `.mjs` / `.cjs` included | Alias resolution requires Node in CLI scans. No config inheritance, computed imports, package exports resolution, or full JS/TS grammar |
| HTML | Local script, stylesheet, icon, and anchor references | Template-generated URLs remain unresolved |
| CSS / Markdown | CSS imports and inline Markdown links | Pattern-based, intentionally limited |
| Rust | Cargo local path dependencies, `mod` declarations, `#[path]`, and qualified module prefixes | Lexical analysis; includes conditional branches, no macro expansion, cfg evaluation, reexport origin tracing, or external crate resolution. Cargo parsing covers common inline dependencies, not every TOML form |
| C / C++ / HLSL | Quoted local `#include` references | Resolves beside the including file; no compiler include paths or system headers |
| Other inventoried languages | File metadata | No invented dependency edges |

Arrows point **from the referencing file to its dependency**. Documentation links are optional on the map and excluded from change impact. Named-symbol reports resolve bindings to the imported file; they do not match unrelated definitions by name. Reexport chains and namespace/default bindings stay at the file level instead of claiming an unverified symbol origin. The compatibility `call_sites` field now contains import-site evidence, identified by `site_kind: "import"`.

The overview shows up to six representative files per column; focus mode shows up to six neighbors in each direction. Counts disclose the visible subset. The file explorer, evidence list, and impact analysis use the complete scanned graph.

### Function connections

Function evidence is stored separately in `atlas.call_graph`; imports alone never become function calls. Stable definition IDs contain the file, line, and column. Same-named methods remain separate by lexical type/scope.

| Language | Resolved function evidence | Boundaries |
| --- | --- | --- |
| Rust | Direct scoped paths, local `use` aliases, inherent `Self`/`self` calls, and simple explicitly typed receivers | No inferred receiver types, trait dispatch, macro expansion, cfg evaluation, or reexport tracing |
| JS / TS | Lexical functions, arrows, callbacks, generic class methods, direct named/namespace ES imports, unambiguous named/star reexports, and class `this` calls | Exported static methods resolve through class imports; no inferred object types, dynamic dispatch, or full TypeScript grammar |
| Python (CLI) | AST functions/methods, nested lexical bindings, direct imports, and local `self`/`cls` methods | No inheritance resolution, decorators, lambda bodies, or inferred receiver types |

Unresolved calls never become guessed impact edges. Reports keep per-function unresolved counts and bounded samples (Rust/JS: five distinct expressions per function, up to 50,000 samples; Python: up to 20,000 sites). Same-name samples elsewhere are search leads only. Absence of callers does **not** establish safe removal. HTTP routing, dependency injection, model/table usage, and endpoint-test reachability are not ordinary call edges. Parser gaps are shown in the function workspace. Other languages retain their file-level view. Older Atlas reports remain usable and explain when function data is unavailable.

## Real-repository acceptance

Validated in sequence against four commit-pinned public snapshots:

| Project | Readable files | Resolved relationships | Unresolved local references |
| --- | ---: | ---: | ---: |
| Relay, inside the portfolio | 10 | 6 | 0 |
| Pallets Flask | 223 | 308 | 11 template-generated URLs |
| LARP | 546 | 5,945 | 11 (including two excluded Rust module targets) |
| Full Stack FastAPI | 226 | 381 | 15; plus one Python 3.14 syntax gap on the Python 3.12 audit host |

For Relay, changing `engine.js` reaches the UI, its `.mjs` tests, and the HTML entry. For Flask, `app.py` has 74 reachable dependents, including 44 test files. Nested Python project roots recovered imports in its example applications. These counts describe static dependency reachability, not a claim that all behavior or tests were executed.

The **Full stack** example and **Visibility audit** follow the account flow through React, a generated TypeScript SDK, FastAPI, and SQLModel/PostgreSQL. Against the same pinned source, resolver fixes increased file relationships from **103 to 381**, call/reference sites from **688 to 1,025**, and generated SDK methods from **0 to 23**. All 203 frontend alias imports and 60 backend `app` imports previously classified as external now resolve locally. The audit links to the exact evidence and explains the remaining HTTP, authorization, data-model, parser-version, and browser-Python gaps. It does not claim complete full-stack visibility.

[Full-stack audit and next steps](docs/FULLSTACK_AUDIT.md) · [Acceptance evidence and reproduction](docs/ACCEPTANCE.md) · [Commands](COMMANDS.md) · [Architecture](docs/ARCHITECTURE.md)

```bash
python -m unittest discover -s tests -v
node --test tests/test_scan_core.cjs tests/test_github_client.cjs tests/test_calls.cjs
```

## AI and legacy reports

The existing CLI analyses and optional LLM integrations remain available. AI is off by default. `--llm` can send entry-point source to the selected provider; choose it deliberately for private repositories. Legacy scores are heuristic suggestions and are not shown as measured quality in Atlas. Older JSON reports still open in the legacy dashboard.

The Atlas HTML embeds graph metadata, paths, definition names, and import specifiers, not source file bodies. JSON/Markdown reports may additionally include legacy findings and requested AI summaries. Review reports before sharing private repositories. Browser notes are scoped to the repository, subdirectory, and revision; private browsing or blocked storage may prevent persistence, so export important notes.
