import { describe, expect, it } from 'vitest';
import { EXTRA_TABLES, exportUrl } from '../src/lib/export';

describe('exportUrl', () => {
  it('builds the CSV link with its table, encoding the run id', () => {
    expect(exportUrl('a b/c', 'csv', 'trials')).toBe('/api/runs/a%20b%2Fc/export?format=csv&table=trials');
    expect(exportUrl('r1', 'csv')).toBe('/api/runs/r1/export?format=csv&table=trials');
    expect(exportUrl('r1', 'csv', 'configs')).toBe('/api/runs/r1/export?format=csv&table=configs');
  });

  it('leaves the table out of the JSON link', () => {
    expect(exportUrl('r1', 'json')).toBe('/api/runs/r1/export?format=json');
  });

  it('offers every CSV table other than trials as an extra link', () => {
    expect(EXTRA_TABLES.map((t) => t.table)).toEqual(['configs', 'comparisons', 'tasks']);
  });
});
