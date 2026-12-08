import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workflowsPathBeside } from '../workflows-path.ts';

describe('workflowsPathBeside', () => {
  it('names the file beside the caller with the caller’s extension', () => {
    const caller = { dirname: '/app/dist/src/audit', filename: '/app/dist/src/audit/x.js' };

    expect(workflowsPathBeside({ ...import.meta, ...caller }, 'partition.workflow')).toBe(
      '/app/dist/src/audit/partition.workflow.js',
    );
  });

  it('finds a real source file from a source caller', () => {
    const path = workflowsPathBeside(import.meta, 'workflows-path.spec');

    expect(path).toBe(import.meta.filename);
    expect(existsSync(path)).toBe(true);
  });
});
