#!/usr/bin/env node
// Deterministic tech-stack detector for any repository (Node >= 18, zero dependencies).
// Usage: node detect_stack.mjs [projectDir] [--json]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const targetArg = args.find((a) => !a.startsWith('--')) || process.cwd();
const root = path.resolve(targetArg);

if (!fs.existsSync(root)) {
  console.error(`Directory not found: ${root}`);
  process.exit(2);
}

const exists = (rel) => fs.existsSync(path.join(root, rel));
const readJson = (rel) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  } catch {
    return null;
  }
};
const readText = (rel) => {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return '';
  }
};

function collectPackageJsons() {
  const pkgs = [];
  const rootPkg = readJson('package.json');
  if (rootPkg) pkgs.push({ dir: '.', pkg: rootPkg });

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const sub = path.join(entry.name, 'package.json');
    const pkg = readJson(sub);
    if (pkg) pkgs.push({ dir: entry.name, pkg });

    if (['apps', 'packages', 'mobile', 'services'].includes(entry.name)) {
      for (const nested of fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
        if (!nested.isDirectory() || nested.name.startsWith('.') || nested.name === 'node_modules') continue;
        const nestedPkg = readJson(path.join(entry.name, nested.name, 'package.json'));
        if (nestedPkg) pkgs.push({ dir: `${entry.name}/${nested.name}`, pkg: nestedPkg });
      }
    }
  }
  return pkgs;
}

const pkgs = collectPackageJsons();
const deps = new Set();
for (const { pkg } of pkgs) {
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const name of Object.keys(pkg[section] || {})) deps.add(name);
  }
}

const hasDep = (pattern) => [...deps].some((d) => (typeof pattern === 'string' ? d === pattern : pattern.test(d)));
const hasFile = (candidates) => candidates.some((c) => exists(c));

const languages = new Set();
if (pkgs.length > 0) languages.add('JavaScript');
if (hasDep('typescript') || hasFile(['tsconfig.json', 'frontend/tsconfig.json'])) languages.add('TypeScript');
if (hasFile(['pyproject.toml', 'requirements.txt', 'setup.py'])) languages.add('Python');
if (hasFile(['go.mod'])) languages.add('Go');
if (hasFile(['Cargo.toml'])) languages.add('Rust');
if (hasFile(['pubspec.yaml'])) languages.add('Dart');

const frameworks = new Set();
if (hasDep('react')) frameworks.add('React');
if (hasDep('next')) frameworks.add('Next.js');
if (hasDep('vite')) frameworks.add('Vite');
if (hasDep('react-native') || hasDep('expo')) frameworks.add('React Native');
if (hasDep('@angular/core')) frameworks.add('Angular');
if (hasDep('vue')) frameworks.add('Vue');
if (hasDep('express') || hasDep('fastify') || hasDep('@nestjs/core') || hasDep('nestjs')) frameworks.add('Node.js Backend');
if (exists('pubspec.yaml')) frameworks.add('Flutter');
if (exists('android/app/build.gradle') || exists('mobile/android') || pkgs.some((p) => exists(`${p.dir}/android/app/build.gradle`))) {
  frameworks.add('Android');
}
if (exists('ios') || pkgs.some((p) => exists(`${p.dir}/ios`))) frameworks.add('iOS');

const cloudAndDb = new Set();
if (hasFile(['firebase.json', 'frontend/firebase.json', 'firestore.rules', 'frontend/firestore.rules']) || hasDep(/firebase/)) {
  cloudAndDb.add('Firebase');
}
if (hasDep('@google/genai') || hasDep('google-generativeai') || readText('requirements.txt').includes('google-genai')) {
  cloudAndDb.add('Gemini API');
}
if (hasDep('prisma') || hasDep('drizzle-orm') || hasDep('pg')) cloudAndDb.add('SQL/PostgreSQL');
if (hasFile(['Dockerfile', 'docker-compose.yml', 'docker-compose.yaml'])) cloudAndDb.add('Docker');
if (hasFile(['apphosting.yaml'])) cloudAndDb.add('Firebase App Hosting');

const testing = new Set();
if (hasDep('vitest')) testing.add('Vitest');
if (hasDep('jest')) testing.add('Jest');
if (hasDep('@playwright/test') || hasDep('playwright')) testing.add('Playwright');
if (hasDep('cypress')) testing.add('Cypress');

const mediaAndUi = new Set();
if (hasDep('tailwindcss')) mediaAndUi.add('Tailwind CSS');
if (hasDep(/^@radix-ui/) || hasDep('shadcn')) mediaAndUi.add('shadcn/ui');
if (hasDep('remotion')) mediaAndUi.add('Remotion');
if (hasDep('hyperframes')) mediaAndUi.add('HyperFrames');

const ciCd = new Set();
if (exists('.github/workflows')) ciCd.add('GitHub Actions');

const googleCatalog = new Set();
if (cloudAndDb.has('Firebase')) googleCatalog.add('firebase');
if (cloudAndDb.has('Gemini API')) googleCatalog.add('gemini');
if (frameworks.has('Android')) googleCatalog.add('android');
if (frameworks.has('Flutter')) googleCatalog.add('flutter');
if (cloudAndDb.has('Docker')) googleCatalog.add('cloud-run');

const marketplace = new Set();
if (frameworks.has('React') || frameworks.has('Next.js') || frameworks.has('Vite')) marketplace.add('web');
if (cloudAndDb.has('Firebase')) marketplace.add('firebase');
if (frameworks.has('Android')) marketplace.add('android');
if (testing.has('Playwright')) marketplace.add('playwright');

const skillsSh = new Set();
if (frameworks.has('React')) skillsSh.add('react best practices');
if (frameworks.has('Next.js')) skillsSh.add('nextjs');
if (frameworks.has('React Native')) skillsSh.add('react native');
if (testing.has('Playwright')) skillsSh.add('playwright');
if (mediaAndUi.has('Tailwind CSS')) skillsSh.add('tailwind');
if (languages.has('Python')) skillsSh.add('python');
if (cloudAndDb.has('Docker')) skillsSh.add('docker');

let knowledgeGraph = {
  cacheStatus: 'SKIPPED',
  canonicalHash: null,
  communities: 0,
  owlConsistent: true,
  shaclStatus: 'SKIPPED',
  shaclViolations: 0,
  shaclWarnings: 0,
};
try {
  const { ensureKnowledgeBase } = await import('../../knowledge-graph/scripts/qe_knowledge.mjs');
  const kb = ensureKnowledgeBase(root);
  knowledgeGraph = {
    cacheStatus: kb.cacheStatus,
    canonicalHash: kb.canonicalHash,
    communities: Array.isArray(kb.graph?.communities) ? kb.graph.communities.length : 0,
    owlConsistent: Boolean(kb.ontologyReport?.owlConsistency?.consistent),
    shaclStatus: kb.ontologyReport?.shacl?.status || 'UNKNOWN',
    shaclViolations: Array.isArray(kb.ontologyReport?.shacl?.violations) ? kb.ontologyReport.shacl.violations.length : 0,
    shaclWarnings: Array.isArray(kb.ontologyReport?.shacl?.warnings) ? kb.ontologyReport.shacl.warnings.length : 0,
  };
} catch (err) {
  knowledgeGraph = {
    cacheStatus: 'UNAVAILABLE',
    canonicalHash: null,
    communities: 0,
    owlConsistent: null,
    shaclStatus: 'UNAVAILABLE',
    shaclViolations: 0,
    shaclWarnings: 0,
    error: err.message,
  };
}

const report = {
  projectDir: root,
  workspaces: pkgs.map((p) => p.dir),
  languages: [...languages],
  frameworks: [...frameworks],
  cloudAndDb: [...cloudAndDb],
  testing: [...testing],
  mediaAndUi: [...mediaAndUi],
  ciCd: [...ciCd],
  knowledgeGraph,
  recommendedQueries: {
    googleCatalog: [...googleCatalog],
    marketplace: [...marketplace],
    skillsSh: [...skillsSh],
  },
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`## Stack Fingerprint: ${path.basename(root)}\n`);
  console.log(`- **Workspaces**: ${report.workspaces.join(', ') || '(none)'}`);
  console.log(`- **Languages**: ${report.languages.join(', ') || '(none)'}`);
  console.log(`- **Frameworks**: ${report.frameworks.join(', ') || '(none)'}`);
  console.log(`- **Cloud & DB**: ${report.cloudAndDb.join(', ') || '(none)'}`);
  console.log(`- **Testing**: ${report.testing.join(', ') || '(none)'}`);
  console.log(`- **UI & Media**: ${report.mediaAndUi.join(', ') || '(none)'}`);
  console.log(`- **CI/CD**: ${report.ciCd.join(', ') || '(none)'}`);
  console.log(`- **Knowledge Graph**: ${knowledgeGraph.cacheStatus}, ${knowledgeGraph.communities} communities, OWL ${knowledgeGraph.owlConsistent === null ? 'n/a' : knowledgeGraph.owlConsistent ? 'consistent' : 'INCONSISTENT'}, ${knowledgeGraph.shaclViolations} SHACL violation(s)`);
}
