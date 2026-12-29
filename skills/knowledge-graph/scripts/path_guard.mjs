// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// Shared path-confinement, symlink-safe file checks, atomic file writes, and ontology cache digest helpers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TBOX_PATH = path.resolve(HERE, '../references/core-tbox.json');
const SHAPES_PATH = path.resolve(HERE, '../references/pillar-shapes.json');

export const SCHEMA_VERSION = '2.1.0';

export function isOutsideRoot(base, target) {
  const rel = path.relative(base, target);
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * Verifies `targetPath` stays inside `rootDir` both lexically and after resolving
 * the deepest existing ancestor's realpath (blocking symlink escapes for both
 * existing and not-yet-created subdirectories).
 */
export function assertRealpathWithinRoot(rootDir, targetPath, { allowEqual = false, label = 'path' } = {}) {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(absRoot, String(targetPath || ''));
  if ((!allowEqual && absTarget === absRoot) || isOutsideRoot(absRoot, absTarget)) {
    throw new Error(`Path traversal rejected: ${label} "${targetPath}" escapes allowed root "${absRoot}"`);
  }
  if (fs.existsSync(absRoot)) {
    const realRoot = fs.realpathSync(absRoot);
    let probe = absTarget;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      if (isOutsideRoot(realRoot, realProbe) || (!allowEqual && probe === absTarget && realProbe === realRoot)) {
        throw new Error(`Symlink escape rejected: ${label} "${targetPath}" resolves outside "${absRoot}"`);
      }
    }
  }
  return absTarget;
}

/**
 * Returns true only when `absFile` is a regular non-symlink file inside `absRoot`
 * (preventing host-file exfiltration or FIFO/device hangs from git-tracked symlinks).
 */
export function isSafeRepoFile(absRoot, absFile) {
  try {
    const lst = fs.lstatSync(absFile);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    if (isOutsideRoot(absRoot, absFile)) return false;
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

/** Writes text atomically via a same-directory temp file + rename to prevent torn reads. */
export function atomicWriteFileSync(filePath, content, encoding = 'utf8') {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, content, encoding);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (cleanupErr) { void cleanupErr; }
    throw err;
  }
}

/** Deterministic digest of engine schemaVersion, T-Box, SHACL shapes, and effective profile rules. */
export function computeOntologyMetaDigest(profile = {}) {
  const h = crypto.createHash('sha256');
  h.update(`schema:${SCHEMA_VERSION}\n`);
  for (const p of [TBOX_PATH, SHAPES_PATH]) {
    if (fs.existsSync(p)) h.update(fs.readFileSync(p));
    h.update('\0');
  }
  const normalizedProfile = {
    financialCollections: [...(profile.financialCollections || [])].map(String).sort(),
    sensitiveCollections: [...(profile.sensitiveCollections || [])].map(String).sort(),
    ebrThreshold: profile.ebrThreshold ?? 0.38,
    treatScriptsAsLibrary: Boolean(profile.treatScriptsAsLibrary),
  };
  h.update(JSON.stringify(normalizedProfile));
  return h.digest('hex');
}
