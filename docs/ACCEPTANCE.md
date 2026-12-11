# Real-repository acceptance

Validated on December 11, 2026, in the requested order: Relay first, then an independent public repository, Pallets Flask. Targets were analyzed as source; their applications, dependencies, and test suites were not installed or executed by Repomap.

## Pinned inputs

| Target | Repository | Commit | Scope |
| --- | --- | --- | --- |
| Relay | [Cramessar/cramessar.github.io](https://github.com/Cramessar/cramessar.github.io) | `d586f76d514086466fd0043f625c45857b29769b` | `relay/` |
| Flask | [pallets/flask](https://github.com/pallets/flask) | `49943b5a94413a530761350f04e896f76e8d620e` | Repository root |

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

223 readable files, 299 resolved relationships, 99 named imported symbols, and no Python parser notices. The scanner's broader legacy inventory counts 236 files; Atlas excludes 12 unsupported files and one sensitive filename from its readable inventory.

Checks verify these source facts:

- `src/flask/__init__.py:2` imports `Flask` from `src/flask/app.py`.
- `src/flask/app.py:43` imports `App` from `src/flask/sansio/app.py`, distinguishing files with identical basenames.
- `tests/test_basic.py:24` imports the local `src/flask/__init__.py` package through the `src/` module index.
- `examples/tutorial/flaskr/__init__.py:3` reaches the same package.
- The `Flask` class definition is `src/flask/app.py:108`; it is not confused with other functions or example modules.
- The package public surface ranks above tutorial entry candidates, and the reading path reaches the application implementation.
- `tests/test_basic.py → src/flask/__init__.py → src/flask/app.py` is a shortest reverse dependency path.
- External Werkzeug imports are not reassigned to local definitions.

Changing `src/flask/app.py` reaches 68 dependent files, including 39 test files. This is static reachability, not executed tests or measured coverage. All 11 unresolved references are template-generated URLs and are classified `dynamic-template`; the scanner does not invent their runtime destinations.

## Reproduce

Use fresh target directories. If these repositories already exist locally, check out the pinned commits in isolated clones so you do not disturb ongoing work.

```bash
git clone https://github.com/Cramessar/cramessar.github.io.git ../relay-acceptance
git -C ../relay-acceptance checkout --detach d586f76d514086466fd0043f625c45857b29769b
git clone https://github.com/pallets/flask.git ../flask-acceptance
git -C ../flask-acceptance checkout --detach 49943b5a94413a530761350f04e896f76e8d620e

python -m unittest discover -s tests -v
python scripts/acceptance.py --relay ../relay-acceptance --flask ../flask-acceptance --output ../atlas-acceptance
python scripts/build_showcase.py --reports ../atlas-acceptance --output ../atlas-showcase
```

The acceptance script checks each commit and independently selected source lines before checking graph results. It writes JSON, standalone HTML, and a compact `acceptance.json`. The showcase contains the two actual generated reports with a switcher and JSON downloads.

## Verification scope

Regression tests cover ambiguous modules, duplicate symbol names, Python relative/src imports, JS multiline aliases and literal imports, comment/string exclusion, HTML/CSS/Markdown evidence, cycles and shortest paths, exclusions and symlinks, dirty source provenance, HTML embedding, CLI subdirectory boundaries, and compatibility flow output.

The acceptance check is a targeted set of falsifiable source assertions. It is not an exhaustive proof of correctness for every language feature in either repository. Resolver limitations remain visible in every report.

## Browser verification

Checked the generated reports in a browser at desktop width and in a 390px mobile frame (375px content area with its scrollbar). No page-level horizontal overflow was present. File search/selection, focused maps, the reading path, change-impact paths, source permalink targets, keyboard tab navigation and graph selection, and note persistence across reload all worked.

Opening the generated Flask JSON replaced the current report and displayed the expected 223/299/11 counts. An invalid report was rejected while preserving the current graph. Export handoff produced the success state; automated retrieval of the downloaded file was not verified because the browser download wait timed out.
