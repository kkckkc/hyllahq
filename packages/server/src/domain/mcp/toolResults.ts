import type { CallToolResult } from '@modelcontextprotocol/server';
import { ORPCError } from '@orpc/server';
import { HTTPError } from 'h3';
import { createLogger } from '../../utils/logger';

const logger = createLogger('mcp');

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });

/** What the caller got wrong or may not do is told; anything else is only logged. */
const messageOf = (error: unknown) => {
  if (error instanceof ORPCError && error.status < 500) {
    return error.data === undefined
      ? error.message
      : `${error.message}: ${JSON.stringify(error.data)}`;
  }
  if (HTTPError.isError(error) && (error.status ?? 500) < 500) return error.message;
  logger.error('Tool call failed', error);
  return 'Something went wrong on the server';
};

export const toolResult = async (work: () => Promise<unknown>): Promise<CallToolResult> => {
  try {
    return text(JSON.stringify(await work()));
  } catch (error) {
    return { ...text(messageOf(error)), isError: true };
  }
};
