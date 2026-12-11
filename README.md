# Repomap Atlas

**Find your bearings. Follow the evidence.**

Repomap turns a repository into a portable, interactive map for the next person who has to understand or change it. Start with a suggested reading path, explore a file's dependencies, and trace what connects back before making a change.

The map is built from source files, with import locations and commit-pinned links you can verify. No AI account, database, or target application setup is required.

## A map with a job to do

- **Explore:** searchable file inventory, role filters, a bounded overview, and focused neighborhoods. Every relationship has a source file, line, specifier, and resolver method.
- **Reading path:** start with project documentation, then follow likely entry points into implementation and related tests. Suggestions are explained and remain editable through your notes.
- **Change impact:** reverse dependency paths show direct and transitive dependents, including reachable test files. This is a review aid, not measured test coverage.
- **Handoff:** add browser-local notes and export a Markdown reading guide with the selected change context.
- **Scan details:** inspect unresolved references, external imports, exclusions, and parser limits. Ambiguous targets stay unresolved.

An offline HTML report contains its own interface and Atlas data. Open it directly in a browser, or serve it locally. Use **Open report** to explore another generated JSON report without uploading it.

## Get started

Requires Python 3.10+, Git for remote scans, and Click. The report viewer has no build step or external dependencies.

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
| Python | AST imports resolved against exact local module paths, relative imports, and `src/` layouts | Includes conditional/type-checking imports; does not infer runtime dispatch or arbitrary `sys.path` changes |
| JS / TS | Lexed static imports, literal `import()`, `require()`, and reexports; `.mjs` / `.cjs` included | No computed imports, bundler aliases, package exports resolution, or full JS/TS grammar |
| HTML | Local script, stylesheet, icon, and anchor references | Template-generated URLs remain unresolved |
| CSS / Markdown | CSS imports and inline Markdown links | Pattern-based, intentionally limited |
| Other inventoried languages | File metadata | No invented dependency edges |

Arrows point **from the referencing file to its dependency**. Documentation links are optional on the map and excluded from change impact. Named-symbol reports resolve bindings to the imported file; they do not match unrelated definitions by name. Reexport chains and namespace/default bindings stay at the file level instead of claiming an unverified symbol origin. The compatibility `call_sites` field now contains import-site evidence, identified by `site_kind: "import"`.

The overview shows up to six representative files per column; focus mode shows up to six neighbors in each direction. Counts disclose the visible subset. The file explorer, evidence list, and impact analysis use the complete scanned graph.

## Real-repository acceptance

Validated in sequence against two commit-pinned public snapshots:

| Project | Readable files | Resolved relationships | Unresolved local references |
| --- | ---: | ---: | ---: |
| Relay, inside the portfolio | 10 | 6 | 0 |
| Pallets Flask | 223 | 299 | 11 template-generated URLs |

For Relay, changing `engine.js` reaches the UI, its `.mjs` tests, and the HTML entry. For Flask, `app.py` has 68 reachable dependents, including 39 test files. These counts describe static dependency reachability, not a claim that all behavior or tests were executed.

[Acceptance evidence and reproduction](docs/ACCEPTANCE.md) · [Commands](COMMANDS.md) · [Architecture](docs/ARCHITECTURE.md)

```bash
python -m unittest discover -s tests -v
node --check web/atlas.js  # Optional syntax check when Node is installed
```

## AI and legacy reports

The existing CLI analyses and optional LLM integrations remain available. AI is off by default. `--llm` can send entry-point source to the selected provider; choose it deliberately for private repositories. Legacy scores are heuristic suggestions and are not shown as measured quality in Atlas. Older JSON reports still open in the legacy dashboard.

The Atlas HTML embeds graph metadata, paths, definition names, and import specifiers, not source file bodies. JSON/Markdown reports may additionally include legacy findings and requested AI summaries. Review reports before sharing private repositories. Browser notes are scoped to the repository, subdirectory, and revision; private browsing or blocked storage may prevent persistence, so export important notes.
