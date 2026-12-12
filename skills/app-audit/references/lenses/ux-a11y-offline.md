# Lens: UX, Accessibility (a11y) & Offline Resilience

- **Accessibility (WCAG AA)**: Check interactive touch targets (`>= 44pt` iOS / `>= 48dp` Android), `accessibilityLabel` / `aria-label` on icon-only controls, keyboard navigation, and contrast.
- **Layout & Truncation**: Flag clipped prices, overlapping text, and missing responsive breakpoints on mobile (`360px` width).
- **Offline & Sync**: Verify graceful offline banners, retry/backoff behavior, local cache invalidation, and no silent data loss when connectivity drops.
