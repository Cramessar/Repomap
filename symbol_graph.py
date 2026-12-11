"""Cross-file named imports, resolved to definitions in the exact imported file.

Python uses AST imports; JavaScript/TypeScript uses the Atlas lexical resolver.
Import sites are not runtime calls. Namespace/default bindings and reexport
chains are represented by file edges without guessing their symbol origin.
"""
from __future__ import annotations
import json
from collections import defaultdict
from pathlib import Path

ANSI = {
    "reset":   "\033[0m",
    "bold":    "\033[1m",
    "dim":     "\033[2m",
    "green":   "\033[32m",
    "yellow":  "\033[33m",
    "cyan":    "\033[36m",
    "red":     "\033[31m",
    "blue":    "\033[34m",
    "magenta": "\033[35m",
}

def _c(text, *keys):
    return "".join(ANSI[k] for k in keys) + str(text) + ANSI["reset"]


def build_symbol_graph(repo_path: Path, atlas: dict | None = None) -> dict:
    """Resolve named import bindings to their exact target file, never a global name guess.

    Sites are import statements, not runtime calls. Namespace/default imports and
    reexport chains are kept in the file graph, without inventing symbol origins.
    """
    from atlas import build_atlas
    atlas = atlas or build_atlas(repo_path)
    definitions = {(node['id'], sym['name']): sym for node in atlas['nodes'] for sym in node['symbols']}
    refs = {}
    for edge in atlas['edges']:
        if edge['kind'] not in {'imports', 'reexports'}: continue
        for binding in edge.get('bindings', []):
            key = (edge['target'], binding['name'])
            if key not in definitions or binding['name'] in {'*', 'default'}: continue
            sym = definitions[key]
            ref = refs.setdefault(key, {'name': sym['name'], 'kind': sym['kind'], 'defined_in': key[0],
                'line': sym['line'], 'signature': sym['name'], 'exported': True, 'used_in': [],
                'file_count': 0, 'use_count': 0, 'call_sites': [], 'import_sites': []})
            if edge['source'] not in ref['used_in']: ref['used_in'].append(edge['source'])
            site = {'file': edge['source'], 'line': edge['line'], 'context': f"imports {binding['name']} as {binding['local']} from {edge['specifier']}"}
            if site not in ref['import_sites']: ref['import_sites'].append(site)
    symbols = sorted(refs.values(), key=lambda ref: (-len(ref['used_in']), ref['defined_in'], ref['name']))
    by_kind, by_file = defaultdict(int), defaultdict(list)
    for sym in symbols:
        sym['used_in'].sort(); sym['file_count'] = len(sym['used_in']); sym['use_count'] = len(sym['import_sites'])
        # Compatibility field. Its meaning is explicitly identified in the report.
        sym['call_sites'] = sym['import_sites']
        by_kind[sym['kind']] += 1; by_file[sym['defined_in']].append(sym)
    return {'generated_at': atlas['generated_at'], 'repo_path': str(repo_path),
        'total_symbols': len(symbols), 'total_files': sum(node['language'] in {'Python', 'JavaScript', 'TypeScript'} for node in atlas['nodes']),
        'by_kind': dict(by_kind), 'top_exporters': [{'file': path, 'symbol_count': len(items)} for path, items in sorted(by_file.items(), key=lambda pair: (-len(pair[1]), pair[0]))[:20]],
        'symbols': symbols, 'by_file': dict(by_file), 'site_kind': 'import',
        'limitations': 'Named imports resolved to local target definitions. No inferred runtime calls or reexport origin traversal.'}


def print_symbol_summary(graph: dict):
    total  = graph["total_symbols"]
    by_kind = graph["by_kind"]

    print()
    print(_c("  ┌─────────────────────────────────────────────────────┐", "dim"))
    print(_c("  │", "dim") + _c("  repomap", "bold", "cyan") +
          _c(" — cross-file symbol map", "dim") +
          _c("                    │", "dim"))
    print(_c("  └─────────────────────────────────────────────────────┘", "dim"))

    print(_c(f"\n  ◆ Summary", "bold", "cyan"))
    print(f"    {_c('Total cross-file symbols:', 'dim')}  {_c(str(total), 'bold')}")
    for kind, count in sorted(by_kind.items()):
        bar = "█" * min(count, 30)
        print(f"    {_c(kind.ljust(12), 'dim')}  {_c(bar, 'cyan')}  {count}")

    print(_c(f"\n  ◆ Top exporting files", "bold", "cyan"))
    for entry in graph["top_exporters"][:10]:
        n = entry["symbol_count"]
        print(f"    {_c(str(n).rjust(4), 'yellow')}  {entry['file']}")

    print(_c(f"\n  ◆ Most-used symbols  (by number of files that import them)", "bold", "cyan"))
    for sym in graph["symbols"][:20]:
        reach   = sym["file_count"]
        kind_col = (
            "green"   if sym["kind"] == "function" else
            "cyan"    if sym["kind"] == "class"    else
            "yellow"  if sym["kind"] in ("constant", "variable") else
            "magenta"
        )
        print(
            f"    {_c(sym['kind'].ljust(10), kind_col)}"
            f"  {_c(sym['name'].ljust(35), 'bold')}"
            f"  {_c(str(reach)+' files', 'yellow')}"
            f"  ← {_c(sym['defined_in'], 'dim')}"
        )

    print()


def write_symbol_json(graph: dict, output_path: str):
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(graph, f, indent=2, ensure_ascii=False)
    print(_c(f"  ✓ Symbol JSON  → {output_path}", "green"))


KIND_EMOJI = {
    "function": "🔧",
    "method":   "🔩",
    "class":    "🏛️",
    "constant": "📌",
    "variable": "📦",
    "type":     "🔷",
}

def write_symbol_markdown(graph: dict, repo_url: str, output_path: str):
    lines: list[str] = []
    total  = graph["total_symbols"]
    by_kind = graph["by_kind"]

    lines += [
        "# Cross-File Symbol Map",
        "",
        f"> Generated by **repomap** on {graph['generated_at']}  ",
        f"> Repository: {repo_url}",
        "",
        "This document lists resolved functions, classes, variables, and types that is **defined in one file "
        "and explicitly imported by name in at least one other file**. It shows you the public API surface "
        "of each module and where each symbol travels across the codebase.",
        "",
        "---",
        "",
    ]

    lines += ["## Overview", ""]
    lines += [f"| Metric | Value |", f"|--------|-------|"]
    lines += [f"| Total cross-file symbols | **{total}** |"]
    lines += [f"| Source files scanned | {graph['total_files']} |"]
    for kind, count in sorted(by_kind.items()):
        emoji = KIND_EMOJI.get(kind, "•")
        lines += [f"| {emoji} {kind.capitalize()}s | {count} |"]
    lines += [""]

    lines += ["## Top Exporting Files", "",
              "Files that contribute the most symbols used elsewhere in the codebase.", "",
              "| File | Symbols exported cross-file |",
              "|------|-----------------------------|"]
    for entry in graph["top_exporters"]:
        lines.append(f"| `{entry['file']}` | {entry['symbol_count']} |")
    lines += [""]

    lines += [
        "## Symbol Index  _(sorted by cross-file reach)_",
        "",
        "| Symbol | Kind | Defined in | Used in (files) | Import sites |",
        "|--------|------|-----------|-----------------|-----------|",
    ]
    for sym in graph["symbols"][:50]:
        emoji = KIND_EMOJI.get(sym["kind"], "•")
        anchor = sym["name"].lower().replace(".", "").replace("_", "-")
        files_str = str(sym["file_count"])
        lines.append(
            f"| [{emoji} `{sym['name']}`](#{anchor}) "
            f"| {sym['kind']} "
            f"| `{sym['defined_in']}` "
            f"| {files_str} "
            f"| {sym['use_count']} |"
        )
    if total > 50:
        lines.append(f"\n_… and {total - 50} more symbols in the full JSON report._")
    lines += [""]

    lines += ["---", "", "## By File", "",
              "Each section shows the cross-file symbols a file defines, "
              "the files that consume them, and specific import sites.", ""]

    for defining_file, syms in graph["by_file"].items():
        lines += [f"### `{defining_file}`", ""]
        lines.append(f"Exports **{len(syms)}** symbol(s) used across the codebase.", )
        lines += [""]

        for sym in sorted(syms, key=lambda s: (-s["file_count"], s["name"])):
            emoji = KIND_EMOJI.get(sym["kind"], "•")
            anchor = sym["name"].lower().replace(".", "").replace("_", "-")
            lines += [
                f'<a name="{anchor}"></a>',
                f"#### {emoji} `{sym['name']}` _{sym['kind']}_",
                "",
            ]
            if sym.get("signature"):
                lines += [f"```", sym["signature"], "```", ""]

            lines += [
                f"- **Defined at:** `{sym['defined_in']}` line {sym['line']}",
                f"- **Used in {sym['file_count']} file(s):** "
                + ", ".join(f"`{f}`" for f in sym["used_in"][:8])
                + (f" _+{len(sym['used_in'])-8} more_" if len(sym["used_in"]) > 8 else ""),
                f"- **Total references:** {sym['use_count']}",
                "",
            ]

            if sym.get("call_sites"):
                lines.append("<details>")
                lines.append("<summary>Import sites</summary>")
                lines.append("")
                lines += ["| File | Line | Context |", "|------|------|---------|"]
                for cs in sym["call_sites"]:
                    ctx = cs["context"].replace("|", "\\|")
                    lines.append(f"| `{cs['file']}` | {cs['line']} | `{ctx}` |")
                lines += ["", "</details>", ""]

        lines.append("---")
        lines.append("")

    lines += [
        "_Generated by [repomap](https://github.com/) — cross-file symbol map._",
    ]

    with open(output_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(_c(f"  ✓ Symbol Markdown → {output_path}", "green"))


if __name__ == "__main__":
    import sys, tempfile
    if len(sys.argv) < 2:
        print("Usage: python symbol_graph.py <repo_path> [output_dir]")
        sys.exit(1)
    repo = Path(sys.argv[1])
    out  = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(".")
    out.mkdir(parents=True, exist_ok=True)

    print(_c(f"\n  ◆ Building symbol graph for {repo}…", "bold", "cyan"))
    graph = build_symbol_graph(repo)
    print_symbol_summary(graph)
    write_symbol_json(graph,     str(out / "symbols.json"))
    write_symbol_markdown(graph, str(repo), str(out / "symbols.md"))
