import { guardRuntime } from './runtime.ts';
import type { GuardHandle, GuardOptions, GuardViolationError } from './types.ts';

export type {
  GuardHandle,
  GuardKind,
  GuardMarker,
  GuardMode,
  GuardObservation,
  GuardOptions,
  GuardOutcome,
  GuardReason,
  GuardViolationError,
  InlineGuardOptions,
  MissingService,
} from './types.ts';
export { renderInlineGuard } from './inline.ts';

/**
 * Wraps the browser's storage and injection entry points and checks every
 * write against the manifest and the current consent (spec 6b, layer 3).
 * Install it before any other script runs. See `runtime.ts` for the limits.
 */
export function installGuard(options: GuardOptions): GuardHandle {
  return guardRuntime(options);
}

/** True for the error the guard throws in `throw` mode. */
export function isGuardViolation(error: unknown): error is GuardViolationError {
  return error instanceof Error && error.name === 'ConsentGuardError';
}
