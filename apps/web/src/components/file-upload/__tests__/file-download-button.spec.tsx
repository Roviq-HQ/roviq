import assert from 'node:assert';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type DocumentNode, getOperationAST, print } from 'graphql';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__test-utils__/render-with-providers';
import { FileDownloadButton } from '../file-download-button';

const request = vi.fn();
const mutationDocs: DocumentNode[] = [];
vi.mock('@roviq/graphql', async () => {
  const actual = await vi.importActual<typeof import('@roviq/graphql')>('@roviq/graphql');
  return {
    ...actual,
    useMutation: (doc: DocumentNode) => {
      mutationDocs.push(doc);
      return [request, { loading: false }];
    },
  };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ATTACHMENT_URL =
  'https://storage.test/f1.pdf?response-content-disposition=attachment%3B%20filename%3D%22f1.pdf%22&X-Amz-Expires=60';
const INLINE_URL =
  'https://storage.test/f1.jpg?response-content-disposition=inline%3B%20filename%3D%22f1.jpg%22&X-Amz-Expires=60';

describe('FileDownloadButton', () => {
  const open = vi.fn();
  const assign = vi.fn();
  const tab: { opener: unknown; location: { replace: typeof assign } } = {
    opener: {},
    location: { replace: vi.fn() },
  };

  beforeEach(() => {
    request.mockReset();
    open.mockReset().mockReturnValue(tab);
    assign.mockReset();
    tab.opener = {};
    tab.location.replace.mockReset();
    mutationDocs.length = 0;
    vi.stubGlobal('open', open);
    vi.stubGlobal('location', { href: 'http://localhost/en/people', assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderButton() {
    renderWithProviders(
      <FileDownloadButton fileId="file-1" label="Page 1" scope="institute" testId="doc-file-1" />,
    );
    return userEvent.setup();
  }

  it('should download a document without opening a tab', async () => {
    request.mockResolvedValue({ data: { url: ATTACHMENT_URL } });
    const user = renderButton();

    await user.click(screen.getByRole('button', { name: 'Page 1' }));

    expect(request).toHaveBeenCalledWith({ variables: { fileId: 'file-1' } });
    await waitFor(() => expect(assign).toHaveBeenCalledWith(ATTACHMENT_URL));
    expect(open).not.toHaveBeenCalled();
  });

  it('should show an image in a new tab cut off from this page', async () => {
    request.mockResolvedValue({ data: { url: INLINE_URL } });
    const user = renderButton();

    await user.click(screen.getByRole('button', { name: 'Page 1' }));

    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(INLINE_URL));
    expect(tab.opener).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it('should show an image in this tab when the browser blocks the new one', async () => {
    request.mockResolvedValue({ data: { url: INLINE_URL } });
    open.mockReturnValue(null);
    const user = renderButton();

    await user.click(screen.getByRole('button', { name: 'Page 1' }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith(INLINE_URL));
  });

  it('should open nothing and say so when the link is refused', async () => {
    request.mockRejectedValue(new Error('FILE_NOT_FOUND'));
    const user = renderButton();

    await user.click(screen.getByRole('button', { name: 'Page 1' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not open the file. Try again.'),
    );
    expect(open).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    [
      'institute',
      'FileDownloadUrl',
      'mutation FileDownloadUrl($fileId: ID!) {\n  url: fileDownloadUrl(fileId: $fileId)\n}',
    ],
    [
      'admin',
      'AdminUserDocumentDownloadUrl',
      'mutation AdminUserDocumentDownloadUrl($fileId: ID!) {\n  url: adminUserDocumentDownloadUrl(fileId: $fileId)\n}',
    ],
    [
      'adminExport',
      'AdminExportReportDownloadUrl',
      'mutation AdminExportReportDownloadUrl($fileId: ID!) {\n  url: adminExportReportDownloadUrl(fileId: $fileId)\n}',
    ],
  ] as const)('should ask for the %s link with %s', (scope, operationName, document) => {
    renderWithProviders(
      <FileDownloadButton fileId="file-1" label="Download" scope={scope} testId="download-1" />,
    );

    const [doc] = mutationDocs;
    assert(doc);
    expect(getOperationAST(doc)?.name?.value).toBe(operationName);
    expect(print(doc).trim()).toBe(document);
  });
});
