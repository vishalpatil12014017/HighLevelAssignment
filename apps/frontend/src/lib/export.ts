import type { ExportFormat, ExportTable } from '@evals/shared';

/** Where to download a run: plain links, so the browser saves the file under the server's name. */
export function exportUrl(runId: string, format: ExportFormat, table: ExportTable = 'trials'): string {
  const query = new URLSearchParams(format === 'csv' ? { format, table } : { format });
  return `/api/runs/${encodeURIComponent(runId)}/export?${query}`;
}

/** The CSV tables offered besides the trials, with their link text. */
export const EXTRA_TABLES: Array<{ table: ExportTable; label: string }> = [
  { table: 'configs', label: 'configs' },
  { table: 'comparisons', label: 'comparisons' },
  { table: 'tasks', label: 'tasks' },
];
