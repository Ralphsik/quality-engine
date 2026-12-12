# Lens: Mobile Release Readiness & CI/CD

- **Store Compliance & Manifests**: Check `AndroidManifest.xml` / `Info.plist` for unnecessary sensitive permissions, `usesCleartextTraffic="false"`, valid signing/keystore handling (never committed), and target SDK compliance.
- **Build Portability**: Ensure `gradle.properties` / Xcode configs contain no machine-specific hardcoded paths (`org.gradle.java.home`, local `/Users/...` or `/home/...`).
- **CI/CD Gate**: Verify automated lint, unit/rules tests, build, and deployment pipelines run on PRs/main without skipped checks or silent `|| true` bypasses.
