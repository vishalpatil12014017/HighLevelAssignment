import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** Parses a request body or query with a zod schema; a mismatch is a 400 that lists the problems. */
export function parse<S extends z.ZodType>(schema: S, input: unknown, message: string): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException({ message, problems: [z.prettifyError(parsed.error)] });
  return parsed.data;
}
