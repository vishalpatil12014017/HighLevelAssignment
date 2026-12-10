import { Injectable } from '@nestjs/common';
import { filter, Subject, type Observable } from 'rxjs';

/** Small change notices for the live UI. The UI re-fetches the details over REST. */
export type RunStreamEvent =
  | { type: 'run'; runId: string; status: string }
  | { type: 'trial'; runId: string; trialId: string; status: string }
  | { type: 'event'; runId: string; trialId: string; seq: number };

export const FINISHED_RUN_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'budget_exceeded',
]);

/** In-process publish/subscribe for run progress (one backend process, so no broker is needed). */
@Injectable()
export class RunEventsService {
  private readonly events = new Subject<RunStreamEvent>();

  publish(event: RunStreamEvent): void {
    this.events.next(event);
  }

  all(): Observable<RunStreamEvent> {
    return this.events.asObservable();
  }

  forRun(runId: string): Observable<RunStreamEvent> {
    return this.events.pipe(filter((e) => e.runId === runId));
  }
}
