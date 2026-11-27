import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Overrides } from '@consent-kit/schema';
import { EMPTY_REVIEW, type LockFile, type ReviewFile } from './report.ts';

export const DEFAULT_REGISTRY_FILE = 'privacy.registry.yaml';
export const LOCK_FILE = 'privacy.lock.json';
export const REVIEW_FILE = 'privacy.review.json';

/** A problem with an input file that the user has to fix before anything can run. Exit code 2. */
export class InputError extends Error {}

/** File contents, or null when the file does not exist. */
export function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new InputError(`cannot read ${path}: ${(error as Error).message}`);
  }
}

export function writeFile(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

export function formatJsonFile(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function parseJson(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InputError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks the envelope only. The stored registry was validated when it was released and is not
 * re-validated: a later, stricter validator must not make an old release unreadable.
 */
export function parseLock(text: string, path: string): LockFile {
  const value = parseJson(text, path);
  if (!isRecord(value)) throw new InputError(`${path} must contain a JSON object`);
  if (value.lockVersion !== 1) {
    throw new InputError(`${path} has lockVersion ${JSON.stringify(value.lockVersion)}; this consent-kit reads lockVersion 1`);
  }
  const { revision, policyHash, releasedAt, registry } = value;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new InputError(`${path}: "revision" must be a non-negative integer`);
  }
  if (typeof policyHash !== 'string') throw new InputError(`${path}: "policyHash" must be a string`);
  if (typeof releasedAt !== 'string') throw new InputError(`${path}: "releasedAt" must be a string`);
  if (!isRecord(registry) || !Array.isArray(registry.purposes)) {
    throw new InputError(`${path}: "registry" must be the released registry`);
  }
  return { lockVersion: 1, revision, policyHash, releasedAt, registry: registry as unknown as LockFile['registry'] };
}

/** Both keys are optional. Override values are not checked here: `diffRegistry` rejects bad ones. */
export function parseReview(text: string, path: string): ReviewFile {
  const value = parseJson(text, path);
  if (!isRecord(value)) throw new InputError(`${path} must contain a JSON object`);
  const overrides = value.overrides ?? {};
  const acknowledged = value.acknowledged ?? [];
  if (!isRecord(overrides)) throw new InputError(`${path}: "overrides" must be an object of change key to classification`);
  if (!Array.isArray(acknowledged) || !acknowledged.every((key) => typeof key === 'string')) {
    throw new InputError(`${path}: "acknowledged" must be an array of change keys`);
  }
  return { overrides: overrides as Overrides, acknowledged: acknowledged as string[] };
}

export function loadLock(path: string): LockFile | null {
  const text = readIfExists(path);
  return text === null ? null : parseLock(text, path);
}

export function loadReview(path: string): ReviewFile {
  const text = readIfExists(path);
  return text === null ? EMPTY_REVIEW : parseReview(text, path);
}

/**
 * The review file after a release, or null when it needs no rewrite. Everything in it referred to
 * changes that are now released, so both lists are emptied; other top-level keys are kept.
 */
export function consumedReview(text: string, path: string): string | null {
  const review = parseReview(text, path);
  if (Object.keys(review.overrides).length === 0 && review.acknowledged.length === 0) return null;
  return formatJsonFile({ ...(parseJson(text, path) as object), overrides: {}, acknowledged: [] });
}
