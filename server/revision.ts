import type { Format } from '../shared/model.ts';
import { Problem } from './validation.ts';

export interface Revision {
  version: number;
  draftRevision: string;
}

export interface Draft extends Revision {
  format: Format;
  note: string;
  changes: number;
  updated: number;
}

export function checkVersion(current: number, expected: number) {
  if (current !== expected)
    throw new Problem(
      409,
      `The latest edition is now version ${current}. Review the draft and latest edition before retrying.`,
    );
}

export function draftConflict() {
  return new Problem(
    409,
    'Draft changed or no longer exists. Call search_chapters with draft=true to review the latest version and draftRevision.',
  );
}

export function checkDraft(draft: Draft | null, revision?: string) {
  if (draft?.draftRevision !== revision) throw draftConflict();
}
