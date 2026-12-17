import { McpServer } from '@modelcontextprotocol/server';
import { registerCatalogTools } from './catalogTools';
import { registerProposalTools } from './proposalTools';
import type { ToolContext } from './toolContext';

const INSTRUCTIONS =
  'HyllaHQ is a product information system. Call describe_model first to learn the codes. ' +
  'You can search and read records, but not change them: propose_changes asks a person to ' +
  'approve new values. Say so when you report what you did.';

export const createCatalogServer = (context: ToolContext) => {
  const server = new McpServer(
    { name: 'hyllahq', version: '1.0.0' },
    { instructions: INSTRUCTIONS }
  );
  registerCatalogTools(server, context);
  registerProposalTools(server, context);
  return server;
};
