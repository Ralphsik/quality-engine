# Lens: Routes, Navigation & Multi-App Parity

- **Router Integrity**: Verify all defined routes resolve to existing lazy/eager components, with valid 404/fallback handling and auth/role route guards.
- **Dynamic Slugs & Collisions**: Ensure reserved paths cannot collide with dynamic entity slugs (e.g. `/:slug`).
- **Cross-App Parity**: Compare Web, Mobile, and Admin/POS route maps, deep links, and shared constants so no dead links or divergent statuses exist.
