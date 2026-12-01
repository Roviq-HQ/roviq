/** The server's limit for one page. */
const MAX_PAGE_SIZE = 100;

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

/** Reads the first `count` rows of a list again, so the rows on screen stay where they are. */
export async function rereadPages(
  count: number,
  readPage: (page: { first: number; after?: string }) => Promise<PageInfo | undefined>,
): Promise<void> {
  let missing = count;
  let after: string | undefined;
  do {
    const first = Math.min(missing, MAX_PAGE_SIZE);
    const info = await readPage({ first, ...(after && { after }) });
    missing -= first;
    after = info?.hasNextPage ? (info.endCursor ?? undefined) : undefined;
  } while (missing > 0 && after);
}
