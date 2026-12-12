# Lens: Architecture, Shared Code & Repository Hygiene

- **AST Graph Signals**: Run `ast/inventory.mjs`, `ast/import-graph.mjs`, `ast/duplicates.mjs`, and `ast/data-writes.mjs` to surface dead files, cascade-dead code, unresolved/gitignored imports, circular dependencies, oversized files (`> 500–800` lines), and duplicated logic.
- **Shared Package Adoption**: Verify domain constants, validation schemas, and financial/formatting helpers live in a single shared source of truth instead of being copy-pasted across apps.
- **Repository Hygiene**: Check `.git` bloat, tracked binaries (`.apk`, `.aab`, `.ipa`, `.zip`), CI test coverage (`>= 80%` target), and safety guards on destructive maintenance scripts (`--dry-run` default + explicit `--apply --confirm=...`).
