import assert from 'node:assert';
import { FilePurpose, UserDocumentType } from '@roviq/common-types';
import { gql } from './gql-client';

interface Ticket {
  fileId: string;
  uploadUrl: string;
  headers: { name: string; value: string }[];
}

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** Uploads a one-page document for a student as the institute of the token, and returns its id. */
export async function createStudentDocument(
  token: string,
  student: { userId: string; profileId: string },
): Promise<string> {
  const requested = await gql<{ requestFileUpload: Ticket }>(
    `mutation ($input: RequestFileUploadInput!) {
      requestFileUpload(input: $input) { fileId uploadUrl headers { name value } }
    }`,
    {
      input: {
        purpose: FilePurpose.USER_DOCUMENT,
        fileName: 'report-card.pdf',
        contentType: 'application/pdf',
        sizeBytes: PDF.length,
        subjectUserId: student.userId,
      },
    },
    token,
  );
  const ticket = requested.data?.requestFileUpload;
  assert(ticket, `requestFileUpload failed: ${JSON.stringify(requested.errors)}`);
  const put = await fetch(ticket.uploadUrl, {
    method: 'PUT',
    body: new Uint8Array(PDF),
    headers: Object.fromEntries(ticket.headers.map((h) => [h.name, h.value])),
  });
  assert(put.ok, `the page was not stored: ${put.status}`);
  const saved = await gql<{ uploadStudentDocument: { id: string } }>(
    `mutation ($input: UploadStudentDocumentInput!) { uploadStudentDocument(input: $input) { id } }`,
    {
      input: {
        studentProfileId: student.profileId,
        type: UserDocumentType.REPORT_CARD,
        fileIds: [ticket.fileId],
      },
    },
    token,
  );
  const id = saved.data?.uploadStudentDocument.id;
  assert(id, `uploadStudentDocument failed: ${JSON.stringify(saved.errors)}`);
  return id;
}
