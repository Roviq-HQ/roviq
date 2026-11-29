import { isImageContentType } from '@roviq/common-types';

export type FileOpensIn = 'tab' | 'download';

/** Where a stored file of this type opens. */
export function fileOpensIn(contentType: string): FileOpensIn {
  return isImageContentType(contentType) ? 'tab' : 'download';
}
