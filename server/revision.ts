import type { Layout } from '../shared/model.ts';
import { Problem } from './validation.ts';

export interface Revision {
  version: number;
  validate: (layout: Layout) => void;
}

export function checkVersion(current: number, expected: number) {
  if (current !== expected)
    throw new Problem(
      409,
      `Edition changed to version ${current}. Search the latest chapters and retry with the new version and index.`,
    );
}
