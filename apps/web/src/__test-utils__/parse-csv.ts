/** Reads the text `buildCsv` writes (BOM, every field quoted) back into rows of cells. */
export function parseCsv(csv: string): string[][] {
  return csv
    .replace(/^﻿/, '')
    .split('\n')
    .map((line) =>
      [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match) => match[1].replaceAll('""', '"')),
    );
}
