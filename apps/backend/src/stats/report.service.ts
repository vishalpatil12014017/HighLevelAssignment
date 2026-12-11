import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { RunSnapshotSchema, type RunComparisonReport, type RunReport } from '@evals/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildReport } from './report.js';
import { compareRuns, type LoadedRun } from './run-comparison.js';

const CompareQuerySchema = z.object({
  // An empty value is refused rather than read as 0.
  minDrop: z
    .string()
    .trim()
    .min(1, 'minDrop must be a number from 0 to 1')
    .transform(Number)
    .pipe(z.number().min(0).max(1))
    .optional(),
  allowPartial: z.enum(['true', 'false']).default('false'),
});

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async forRun(runId: string): Promise<RunReport> {
    const run = await this.loadRun(runId);
    return buildReport(run.id, run.status, run.snapshot, run.trials);
  }

  /**
   * Regression gate: is run `candidateId` worse than the earlier run `baselineId` of the same
   * experiment, config by config? Refuses runs that cannot be compared fairly.
   */
  async forComparison(
    candidateId: string,
    baselineId: string,
    query: { minDrop?: string; allowPartial?: string },
  ): Promise<RunComparisonReport> {
    const parsed = CompareQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid comparison options',
        problems: [z.prettifyError(parsed.error)],
      });
    }
    if (candidateId === baselineId) throw new BadRequestException('Compare a run with a different run.');
    const [cand, base] = await Promise.all([this.loadRun(candidateId), this.loadRun(baselineId)]);
    for (const run of [cand, base]) {
      if (run.status === 'queued' || run.status === 'running') {
        throw new ConflictException(`Run ${run.id} is still ${run.status}; compare it once it has finished.`);
      }
      if (run.status !== 'completed' && parsed.data.allowPartial !== 'true') {
        throw new ConflictException(
          `Run ${run.id} is ${run.status}, so some trials are missing. Pass allowPartial=true to compare anyway (a pass is then reported as insufficient data).`,
        );
      }
    }
    if (cand.experimentId !== base.experimentId) {
      throw new BadRequestException('The runs belong to different experiments.');
    }
    if (cand.snapshot.experiment.profileScope !== base.snapshot.experiment.profileScope) {
      throw new BadRequestException('The runs used different profile scopes, so their results are not comparable.');
    }
    if (!base.snapshot.configs.some((b) => cand.snapshot.configs.some((c) => c.slug === b.slug))) {
      throw new BadRequestException('The runs have no configuration in common.');
    }
    return compareRuns(base, cand, { minDrop: parsed.data.minDrop ?? 0 });
  }

  private async loadRun(runId: string): Promise<LoadedRun> {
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
    return {
      id: run.id,
      status: run.status,
      experimentId: run.experimentId,
      hermesVersion: run.hermesVersion,
      createdAt: run.createdAt,
      snapshot: RunSnapshotSchema.parse(run.snapshot),
      trials: run.trials.map(({ scores, ...t }) => ({
        ...t,
        scorerError: scores.some((s) => isScorerError(s.details)),
      })),
    };
  }
}

function isScorerError(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { scorerError?: unknown }).scorerError === true;
}
