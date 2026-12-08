import type { FileSweeper, SweepSummary } from '../file-sweeper.ts';

export function createFileSweeperActivities(sweeper: FileSweeper) {
  return {
    sweepFiles(): Promise<SweepSummary> {
      return sweeper.sweep(new Date());
    },
  };
}

export type FileSweeperActivities = ReturnType<typeof createFileSweeperActivities>;
