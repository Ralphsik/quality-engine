# Lens: Architecture, Shared Code & Repository Hygiene

- **AST Graph Signals**: Run `ast/inventory.mjs`, `ast/import-graph.mjs`, `ast/duplicates.mjs`, and `ast/data-writes.mjs` to surface dead files, cascade-dead code, unresolved/gitignored imports, circular dependencies, oversized files (`> 600–800` lines), long functions (`> 50` lines), and duplicated logic.
- **Clean Architecture & Shared Source of Truth**: Verify business logic lives in headless hooks and shared core services (`shared/`) while UI components remain purely declarative, with domain constants, validation schemas, and financial/formatting helpers never copy-pasted across apps.
- **Repository Hygiene & Testability**: Check `.git` bloat, tracked binaries (`.apk`, `.aab`, `.ipa`, `.zip`), empty silent `catch` blocks, CI test coverage (`>= 80%` target on domain logic), and safety guards on destructive maintenance scripts (`--dry-run` default + explicit `--apply --confirm=...`).
