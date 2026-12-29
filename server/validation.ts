import { z } from 'zod';
import { formats, uniqueTags } from '../shared/model.ts';

export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const invalid = (message: string) => new Problem(400, message);

export const line = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .refine((s) => !/[\p{Cc}\uFFFE\uFFFF]/u.test(s), 'Use a single line of text.');
export const tagName = line(48).refine(
  (s) => !!s && !s.includes(','),
  'Use a non-empty tag without commas.',
);
export const tagsSchema = z.array(tagName).max(32).transform(uniqueTags);
export const publicationSchema = z
  .object({
    title: line(240).optional(),
    author: line(180).optional(),
    tags: tagsSchema.optional(),
    format: z.enum(formats),
    content: z.string().min(1).max(28_000_000),
    cover: z.string().max(4_200_000).optional(),
    note: line(320).optional(),
  })
  .strict();

export const positive = z.number().int().positive().max(2147483647);
export const progressSchema = z
  .object({
    page: positive,
    part: z.number().int().min(0).max(10000).default(0),
    finished: z.boolean().default(false),
  })
  .strict();

export function friendlyError(error: unknown) {
  if (error instanceof Problem) return error.message;
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return [issue.path.join('.'), issue.message].filter(Boolean).join(' — ');
  }
  console.error(error);
  return 'Videre could not complete that request.';
}
