import { Injectable, NotFoundException } from '@nestjs/common';
import { RunSnapshotSchema, type RunReport } from '@evals/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { warmPairStats } from './pair-stats.js';
import { buildReport, pairInputs, type ReportTrial } from './report.js';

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
    const trials: ReportTrial[] = run.trials.map(({ scores, ...t }) => ({
      ...t,
      scorerError: scores.some((s) => isScorerError(s.details)),
    }));
    // The pair statistics are the slow part: computed first, a pair at a time, without holding
    // the event loop; buildReport then finds them cached.
    await warmPairStats(pairInputs(snapshot, trials));
    return buildReport(run.id, run.status, snapshot, trials);
  }
}

function isScorerError(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { scorerError?: unknown }).scorerError === true;
}
