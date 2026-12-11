import { Injectable } from '@nestjs/common';
import type { ExportFormat, ExportTable } from '@evals/shared';
import { csvText } from './csv.js';
import { exportFileName, exportJson, exportTable } from './export.js';
import { ReportService } from './report.service.js';

export interface ExportFile {
  body: string;
  contentType: string;
  filename: string;
}

@Injectable()
export class ExportService {
  constructor(private readonly reports: ReportService) {}

  /** A run as a download: the JSON export, or one CSV table. 404 when the run does not exist. */
  async build(runId: string, options: { format: ExportFormat; table: ExportTable }): Promise<ExportFile> {
    const input = await this.reports.load(runId);
    const name = (table: string, ext: string) =>
      exportFileName(input.snapshot.experiment.name, input.run.id, input.report.partial, table, ext);
    if (options.format === 'json') {
      return {
        body: `${JSON.stringify(exportJson(input, new Date()), null, 2)}\n`,
        contentType: 'application/json; charset=utf-8',
        filename: name('report', 'json'),
      };
    }
    return {
      body: csvText(exportTable(input, options.table)),
      contentType: 'text/csv; charset=utf-8',
      filename: name(options.table, 'csv'),
    };
  }
}
