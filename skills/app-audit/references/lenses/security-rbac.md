# Lens: Security, RBAC & Data Access Rules

- **Auth & Role Matrix**: Verify every API route, callable function, and HTTP webhook enforces authentication and role checks (`admin`, `staff`, `manager`, etc.) server-side.
- **Database & Storage Rules**: Audit `firestore.rules`, `storage.rules`, or SQL RLS policies for privilege escalation, `create` vs `update` asymmetries, missing `hasOnly` / schema validation, and cross-tenant data leaks.
- **Secrets & Leakage**: Ensure zero hardcoded API keys, tokens, or passwords; verify error responses, logs, and URLs never leak `customToken`, `oobCode`, PII, or stack traces.
- **Input & Network Hardening**: Check strict schema validation (e.g. Zod) on every user input/API/RPC boundary, typed error rejections (`invalid-argument`, `failed-precondition`), zero permissive `any` or silent overwrites, SSRF/redirect guards, webhook signature verification, rate limiting, and security headers (`HSTS`, `CSP`, `X-Frame-Options`).
