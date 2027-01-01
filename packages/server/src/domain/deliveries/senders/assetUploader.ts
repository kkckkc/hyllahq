import type { Readable } from 'node:stream';
import type { SendOptions } from '../../webhooks/webhookSender';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';

/** The destination did not take this one file; others may go through. */
export class FileRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileRefusedError';
  }
}

/** A file to upload; its path is from the folder of the data file. */
export type UploadedFile = { path: string; content_type: string };

/**
 * Uploads a file, which is under its name only once it is complete. Throws a `FileRefusedError` when
 * only this one cannot be, and anything else when nothing can be uploaded.
 */
export type PutFile = (file: UploadedFile, content: Readable) => Promise<void>;

export type UploadRequest = {
  target: DeliveryTargetDb;
  /** Null for a method that takes none. */
  secret: string | null;
  /** The folder of the installation that the local method writes below. */
  localRoot: string | undefined;
  runId: string;
  network: SendOptions;
  signal: AbortSignal;
};

/**
 * Connects to where a target is sent, and lets files be uploaded over the one connection, several at
 * a time. What it throws is a `DeliveryError` that holds no credential.
 */
export type AssetUploader = (
  request: UploadRequest,
  use: (put: PutFile) => Promise<void>
) => Promise<void>;

export type AssetUploaders = Record<'s3' | 'sftp' | 'local', AssetUploader>;
