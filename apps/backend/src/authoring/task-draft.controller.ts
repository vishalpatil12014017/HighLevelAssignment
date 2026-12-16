import { DraftTaskRequestSchema } from '@evals/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';
import { TaskDraftService } from './task-draft.service.js';

@Controller()
export class TaskDraftController {
  constructor(private readonly drafts: TaskDraftService) {}

  /** Drafts a task from a plain-language description. Saves nothing; the New task form shows the draft. */
  @Post('tasks/draft')
  @HttpCode(200)
  draft(@Body() body: unknown, @Headers('content-type') contentType: string | undefined) {
    // Each call spends API credits. A JSON body cannot be sent cross-site without a CORS preflight,
    // which this app never grants, so another web page cannot trigger drafts with a plain form.
    if (!contentType?.toLowerCase().startsWith('application/json')) {
      throw new UnsupportedMediaTypeException('Send the draft request as application/json');
    }
    const parsed = DraftTaskRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid draft request', problems: [z.prettifyError(parsed.error)] });
    }
    return this.drafts.draft(parsed.data);
  }
}
