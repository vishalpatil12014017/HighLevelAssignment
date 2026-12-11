import { Injectable, NotFoundException } from '@nestjs/common';
import { RunSnapshotSchema, type RunReport } from '@evals/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ExportInput } from './export.js';
import { buildReport } from './report.js';

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async forRun(runId: string): Promise<RunReport> {
    return (await this.load(runId)).report;
  }

  /** One read of a run: its trials and the report built from them (the export uses all of it). */
  async load(runId: string): Promise<ExportInput> {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        trials: {
          select: {
            id: true,
            taskId: true,
            agentConfigId: true,
            repetition: true,
            status: true,
            passed: true,
            score: true,
            costUsd: true,
            judgeCostUsd: true,
            durationMs: true,
            startedAt: true,
            finishedAt: true,
            error: true,
            scores: { select: { details: true } },
          },
        },
      },
    });
    if (!run) throw new NotFoundException(`Run ${runId} not found`);
    const snapshot = RunSnapshotSchema.parse(run.snapshot);
    const trials = run.trials.map(({ scores, ...t }) => ({
      ...t,
      scorerError: scores.some((s) => isScorerError(s.details)),
    }));
    return {
      run: {
        id: run.id,
        status: run.status,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        hermesVersion: run.hermesVersion,
        error: run.error,
      },
      snapshot,
      trials,
      report: buildReport(run.id, run.status, snapshot, trials),
    };
  }
}

function isScorerError(details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { scorerError?: unknown }).scorerError === true;
}
