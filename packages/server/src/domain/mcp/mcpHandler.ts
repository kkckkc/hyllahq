import { createMcpHandler } from '@modelcontextprotocol/server';
import { defineHandler, HTTPError } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, isTokenCall } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';
import { createCatalogServer } from './mcpServer';
import { createToolContext } from './toolContext';

const PATH = /^\/api\/workspaces\/([^/]+)\/mcp$/;

const logger = createLogger('mcp');

/**
 * The MCP server of a workspace, over stateless Streamable HTTP. It is mounted after the
 * workspace access check, and takes API tokens only: a browser's session cookie would let any
 * page it has open call the tools.
 */
export const createMcpRoute = (db: DatabaseAdapter, storage: FileStorage) =>
  defineHandler(async event => {
    const match = PATH.exec(event.url.pathname);
    if (!match) return;
    const caller = event as AuthenticatedEvent;
    if (!isTokenCall(caller)) {
      throw new HTTPError({ status: 403, message: 'The MCP server is used with an API token' });
    }
    const context = createToolContext(db, caller, storage, decodeURIComponent(match[1] as string));
    const handler = createMcpHandler(() => createCatalogServer(context), {
      onerror: error => logger.warn(error.message)
    });
    return handler.fetch(event.req);
  });
