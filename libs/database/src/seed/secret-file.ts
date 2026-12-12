import { type FileHandle, open, unlink } from 'node:fs/promises';

export class SecretFileExistsError extends Error {
  constructor(readonly path: string) {
    super(`${path} exists; it is never overwritten`);
  }
}

/**
 * Writes a secret to a new file of mode 600. `wx` fails when the path exists (a link included),
 * so nothing is ever overwritten; a failed write leaves no file.
 */
export async function writeNewSecretFile(path: string, secret: string): Promise<void> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'wx', 0o600);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new SecretFileExistsError(path);
    }
    throw error;
  }
  try {
    // The umask can only narrow the mode; this keeps it 600 whatever was asked before.
    await handle.chmod(0o600);
    await handle.writeFile(`${secret}\n`);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(path);
    throw error;
  }
  await handle.close();
}
