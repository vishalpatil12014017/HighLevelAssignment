import {
  DRAFT_LIMITS,
  type DraftTaskRequestSchema,
  type ScorerDefinitionInput,
  type TaskDraft,
  type TaskDraftResponse,
  TaskFileSchema,
  WorkspacePath,
} from '@evals/shared';
import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../config/app-config.js';
import { costUsd } from '../providers/pricing.js';
import { ModelListService } from '../providers/model-list.service.js';
import { isProviderName } from '../providers/providers.js';
import { JudgeClientFactory } from '../scoring/judge/judge-client.factory.js';
import { forStructuredOutput, type JsonClient, type JsonRequest } from '../scoring/judge/judge-client.js';
import {
  buildDraftPrompt,
  buildRepairPrompt,
  DRAFT_SYSTEM_PROMPT,
  type DraftOutput,
  DraftOutputSchema,
} from './task-draft-prompt.js';

/** Drafts include starting files and the model may think first, so they get more room than a grade. */
export const DRAFT_TIMEOUT_MS = 120_000;
const DRAFT_MAX_TOKENS = 32_000;

/**
 * The reply format is described, not enforced: Anthropic's structured outputs reject this schema as
 * too complex (many optional scorer fields). Every reply is validated, with one repair attempt.
 */
const DRAFT_JSON_SCHEMA = forStructuredOutput(z.toJSONSchema(DraftOutputSchema));

const JSON_INSTRUCTION = `Reply with only one JSON object, no other text, that matches this JSON Schema:\n${JSON.stringify(DRAFT_JSON_SCHEMA)}`;

type DraftRequest = z.output<typeof DraftTaskRequestSchema>;

interface Attempt {
  output: DraftOutput | null;
  /** The raw reply, sent back for a repair when it is not valid. */
  raw: unknown;
  draft: TaskDraft | null;
  problems: string[];
}

/**
 * Turns a plain-language description into a suggested task. Nothing is written or run here: the
 * draft goes back to the browser, where the author reviews it before saving it like any other task.
 */
@Injectable()
export class TaskDraftService {
  constructor(
    private readonly config: AppConfig,
    private readonly clients: JudgeClientFactory,
    private readonly models: ModelListService,
  ) {}

  async draft(request: DraftRequest): Promise<TaskDraftResponse> {
    const { provider, model, message } = request;
    if (!isProviderName(provider)) throw new BadRequestException(`Unknown provider "${provider}"`);
    const status = this.config.providerStatus(provider);
    if (!status.available) throw new BadRequestException(`${provider} is not available: ${status.reason}`);
    const client = this.clients.create(provider);

    const usage = { inputTokens: 0, outputTokens: 0 };
    let servedBy = model;
    const ask = async (prompt: string): Promise<Attempt> => {
      const reply = await this.call(client, { ...this.request(model), prompt });
      usage.inputTokens += reply.usage.inputTokens;
      usage.outputTokens += reply.usage.outputTokens;
      servedBy = reply.servedBy ?? servedBy;
      return check(reply.json);
    };

    let attempt = await ask(buildDraftPrompt(message));
    if (attempt.problems.length > 0) attempt = await ask(buildRepairPrompt(message, attempt.raw, attempt.problems));
    if (!attempt.output || !attempt.draft) {
      throw new BadGatewayException({
        message: 'The model did not return a usable task draft. Try again or pick another model.',
        problems: attempt.problems,
      });
    }

    const price = await this.models.price(provider, servedBy);
    return {
      draft: attempt.draft,
      notes: attempt.output.notes.filter((n) => n.trim()),
      problems: attempt.problems,
      usage: {
        ...usage,
        costUsd: costUsd(price, { input: usage.inputTokens, output: usage.outputTokens, cacheRead: 0, cacheWrite: 0 }),
      },
      model: servedBy,
    };
  }

  private request(model: string): Omit<JsonRequest, 'prompt'> {
    return {
      model,
      system: DRAFT_SYSTEM_PROMPT,
      jsonInstruction: JSON_INSTRUCTION,
      role: 'Task drafter',
      act: 'draft this task',
      product: 'draft',
      timeoutMs: DRAFT_TIMEOUT_MS,
      maxTokens: DRAFT_MAX_TOKENS,
    };
  }

  private async call(client: JsonClient, request: JsonRequest) {
    try {
      return await client.completeJson(request);
    } catch (err) {
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }
}

/** Validates one reply: first its shape, then the task it describes, by the same rules as POST /api/tasks. */
export function check(raw: unknown): Attempt {
  const parsed = DraftOutputSchema.safeParse(raw);
  if (!parsed.success) return { output: null, raw, draft: null, problems: issuesOf(parsed.error) };
  const output = parsed.data;
  const draft = toDraft(output);
  return { output, raw, draft, problems: [...taskProblems(draft), ...fixtureProblems(draft)] };
}

/** Maps the flat reply onto the task schema, keeping only the fields each scorer type has. */
export function toDraft(out: DraftOutput): TaskDraft {
  return {
    task: {
      name: out.name.trim(),
      prompt: out.prompt,
      timeoutSec: out.timeoutSec,
      ...(out.difficulty?.trim() ? { difficulty: out.difficulty.trim().slice(0, 40) } : {}),
      tags: out.tags.map((t) => t.trim()).filter(Boolean),
      scorers: out.scorers.map(toScorer),
    },
    fixtures: out.fixtures.map((f) => ({ path: f.path.trim(), content: f.content })),
  };
}

const defined = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

function toScorer(s: DraftOutput['scorers'][number]): ScorerDefinitionInput {
  const common = defined({ name: s.name?.trim() || undefined, required: s.required });
  switch (s.type) {
    case 'exact':
      return { ...common, type: 'exact', expected: s.expected ?? '', ...defined({ caseSensitive: s.caseSensitive }) };
    case 'regex':
      return { ...common, type: 'regex', pattern: s.pattern ?? '', ...defined({ flags: s.flags || undefined }) };
    case 'tool_call':
      return { ...common, type: 'tool_call', tool: s.tool ?? '', ...defined({ min: s.min, max: s.max }) };
    case 'file':
      return {
        ...common,
        type: 'file',
        path: s.path ?? '',
        ...defined({ equals: s.equals, matches: s.matches || undefined }),
      };
    case 'command':
      return {
        ...common,
        type: 'command',
        run: s.run ?? '',
        ...defined({ expectExitCode: s.expectExitCode, timeoutSec: s.timeoutSec }),
      };
    case 'llm_judge':
      return {
        ...common,
        type: 'llm_judge',
        rubric: s.rubric ?? '',
        ...defined({
          passThreshold: s.passThreshold,
          includeToolCalls: s.includeToolCalls,
          referenceFiles: s.referenceFiles,
        }),
      };
  }
}

function taskProblems(draft: TaskDraft): string[] {
  const parsed = TaskFileSchema.safeParse(draft.task);
  const problems = parsed.success ? [] : issuesOf(parsed.error);
  const paths = new Set(draft.fixtures.map((f) => f.path));
  draft.task.scorers.forEach((s, i) => {
    // Valid by the schema, but an empty expected answer would fail every correct agent.
    if (s.type === 'exact' && !s.expected.trim()) problems.push(`scorers.${i}.expected: the expected answer is empty`);
    if (s.type !== 'llm_judge') return;
    for (const ref of s.referenceFiles ?? []) {
      if (!paths.has(ref)) problems.push(`scorers.${i}.referenceFiles: "${ref}" is not one of the starting files`);
    }
  });
  return problems;
}

function fixtureProblems({ fixtures }: TaskDraft): string[] {
  const problems: string[] = [];
  if (fixtures.length > DRAFT_LIMITS.fixtures) {
    problems.push(`fixtures: at most ${DRAFT_LIMITS.fixtures} starting files (got ${fixtures.length})`);
  }
  const seen = new Set<string>();
  fixtures.forEach((f, i) => {
    if (!WorkspacePath.safeParse(f.path).success) {
      problems.push(`fixtures.${i}.path: "${f.path}" must be a relative path inside the workspace`);
    }
    if (seen.has(f.path)) problems.push(`fixtures.${i}.path: "${f.path}" is used twice`);
    seen.add(f.path);
    if (f.content.length > DRAFT_LIMITS.fixtureChars) {
      problems.push(`fixtures.${i}.content: at most ${DRAFT_LIMITS.fixtureChars} characters (got ${f.content.length})`);
    }
  });
  return problems;
}

/** "scorers.0.rubric: Too small: expected string to have >=1 characters" */
function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
}
