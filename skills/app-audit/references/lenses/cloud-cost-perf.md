# Lens: Cloud Performance, Real-Time Costs & Scalability

- **Listener & Query Discipline**: Count real-time subscriptions (`onSnapshot`, WebSockets), verify cleanup on unmount, enforce derived state during render (no manual `useEffect` state syncing), check route/heavy-chunk code-splitting, and flag unbounded collection queries missing `.limit()` or pagination.
- **Waterfall Elimination**: Identify sequential `await` chains for independent reads that should use `Promise.all` or batch reads.
- **Contention & Hotspots**: Detect high-frequency writes to single counter/session documents under concurrent traffic; verify rate-limit/lock contention.
- **Error Observability**: Check real-time error tracking (Sentry/Crashlytics/logging), React ErrorBoundaries, and client-facing error sanitization.
