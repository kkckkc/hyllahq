import SftpClient from 'ssh2-sftp-client';
import { scrubMessage } from '../deliveryErrors';
import { type AssetUploader, FileRefusedError } from './assetUploader';
import { remotePathOf, withSftp } from './sftpSender';

/** The part of the client an upload uses, so that tests can replace it. */
export type SftpFiles = Pick<
  SftpClient,
  'connect' | 'put' | 'rename' | 'posixRename' | 'exists' | 'mkdir' | 'delete' | 'cwd' | 'end'
>;

/** Uploads files over one SFTP connection, under a temporary name until each is complete. */
export const createSftpUploader =
  (createClient: () => SftpFiles = () => new SftpClient()): AssetUploader =>
  async ({ target, secret: stored, network, signal }, use) => {
    const client = createClient();
    const secret = stored ?? '';
    const { config } = target;

    /** Gives a file its name, also when there is one by it. */
    const rename = async (from: string, to: string) => {
      try {
        await client.posixRename(from, to);
      } catch {
        // Not every server can replace a file. One by this name has the same content
        if ((await client.exists(to)) !== false) await client.delete(to);
        await client.rename(from, to);
      }
    };

    await withSftp({ config, secret, network, signal }, client, async () => {
      const folder = remotePathOf(config.path, target.assets_folder);
      if ((await client.exists(folder)) === false) await client.mkdir(folder, true);
      await use(async ({ path }, content) => {
        signal.throwIfAborted();
        const name = remotePathOf(config.path, path);
        const part = `${name}.part`;
        try {
          await client.put(content, part);
          await rename(part, name);
        } catch (error) {
          const connected = await client.cwd().then(
            () => true,
            () => false
          );
          if (signal.aborted || !connected) throw error;
          await client.delete(part, true).catch(() => undefined);
          throw new FileRefusedError(scrubMessage((error as Error).message, [secret]));
        }
      });
    });
  };

export const uploadOverSftp = createSftpUploader();
