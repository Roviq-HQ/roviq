import { extname, join } from 'node:path';

/**
 * The workflow file `stem` in the caller's folder, with the caller's own extension: `.ts` when
 * the app runs from source, `.js` when it runs from the build. Pass the caller's `import.meta`.
 */
export function workflowsPathBeside(caller: ImportMeta, stem: string): string {
  return join(caller.dirname, `${stem}${extname(caller.filename)}`);
}
