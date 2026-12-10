import {
  CASE_STATE_TRANSITIONS,
  CHECK_STATE_TRANSITIONS,
  CaseState,
  CheckState,
} from '../../src/shared/types.js';

export class InvalidStateTransitionError extends Error {
  public readonly statusCode = 409;
  constructor(entity: string, fromState: string, toState: string, reason?: string) {
    super(
      `Invalid ${entity} state transition from ${fromState} to ${toState}${reason ? `: ${reason}` : ''}`,
    );
    this.name = 'InvalidStateTransitionError';
  }
}

export function canTransitionCaseState(from: CaseState, to: CaseState): boolean {
  if (from === to) return true;
  return CASE_STATE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertCaseStateTransition(from: CaseState, to: CaseState): void {
  if (!canTransitionCaseState(from, to)) {
    throw new InvalidStateTransitionError('verification_case', from, to);
  }
}

export function canTransitionCheckState(from: CheckState, to: CheckState): boolean {
  if (from === to) return true;
  return CHECK_STATE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertCheckStateTransition(from: CheckState, to: CheckState): void {
  if (!canTransitionCheckState(from, to)) {
    throw new InvalidStateTransitionError('verification_check', from, to);
  }
}
