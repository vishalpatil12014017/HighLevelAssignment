import { Injectable, NotFoundException } from '@nestjs/common';
import { RunSnapshotSchema, type RunReport } from '@evals/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildReport } from './report.js';

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async forRun(runId: string): Promise<RunReport> {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        trials: {
          select: {
            taskId: true,
            agentConfigId: true,
            status: true,
            score: true,
            costUsd: true,
            judgeCostUsd: true,
            durationMs: true,
            scores: { select: { details: true } },
          },
        },
      },
    });
    if (!run) throw new NotFoundException(`Run ${runId} not found`);
    const snapshot = RunSnapshotSchema.parse(run.snapshot);
    return buildReport(
      run.id,
      run.status,
      snapshot,
      run.trials.map(({ scores, ...t }) => ({
        ...t,
        scorerError: scores.some((s) => isScorerError(s.details)),
        judgeSkipped: scores.some((s) => isSkipped(s.details)),
      })),
    );
  }
}

function isSkipped(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { skipped?: unknown }).skipped === true;
}

function isScorerError(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { scorerError?: unknown }).scorerError === true;
}
