import type { GdsnMessage, GdsnStatus } from '@hyllahq/api-types/gdsn';
import { SaxesParser } from 'saxes';

/** An answer about what was sent, found by one of the ids of the messages or by the GTIN. */
export type GdsnAnswer = {
  match:
    | { transactionId: string }
    | { messageId: string }
    | { gtin: string; targetMarket: string | null };
  /** `''` for the data pool. */
  recipient: string;
  status: Exclude<GdsnStatus, 'sent'>;
  messages: GdsnMessage[];
};

/** A file that is not a response of a data pool; the message can be shown to the user. */
export class GdsnResponseError extends Error {}

type Node = { name: string; children: Node[]; text: string };

/** The largest response file that is read. */
export const MAX_RESPONSE_BYTES = 10 * 1048576;

const MAX_DEPTH = 100;

const parse = (xml: string) => {
  const root: Node = { name: '', children: [], text: '' };
  const open = [root];
  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', error => {
    throw new GdsnResponseError(`The file is not valid XML: ${error.message}`);
  });
  parser.on('opentag', tag => {
    if (open.length > MAX_DEPTH) throw new GdsnResponseError('The file is nested too deeply');
    const node = { name: tag.name.replace(/^.*:/, ''), children: [], text: '' };
    open.at(-1)!.children.push(node);
    open.push(node);
  });
  const collect = (text: string) => {
    open.at(-1)!.text += text;
  };
  parser.on('text', collect);
  parser.on('cdata', collect);
  parser.on('closetag', () => {
    open.pop();
  });
  parser.write(xml);
  parser.close();
  return root;
};

const childrenOf = (node: Node | undefined, name: string) =>
  node?.children.filter(child => child.name === name) ?? [];

const childOf = (node: Node | undefined, ...path: string[]) =>
  path.reduce<Node | undefined>(
    (current, name) => current?.children.find(child => child.name === name),
    node
  );

const textOf = (node: Node | undefined, ...path: string[]) =>
  childOf(node, ...path)?.text.trim() ?? '';

const descendants = (node: Node, name: string): Node[] =>
  node.children.flatMap(child => [
    ...(child.name === name ? [child] : []),
    ...descendants(child, name)
  ]);

/** The errors anywhere below a node, each once, with the attribute they are about. */
const errorsIn = (node: Node, attribute = ''): GdsnMessage[] =>
  node.children.flatMap(child => {
    if (child.name !== 'gS1Error') {
      return errorsIn(child, textOf(child, 'attributeName') || attribute);
    }
    const text = textOf(child, 'errorDescription') || textOf(child, 'errorCode');
    return [
      {
        code: textOf(child, 'errorCode') || null,
        text: attribute === '' ? text : `${attribute}: ${text}`
      }
    ];
  });

const responseAnswers = (response: Node): GdsnAnswer[] => {
  const messageId = textOf(response, 'originatingMessageIdentifier', 'entityIdentification');
  const exceptions = childrenOf(response, 'gS1Exception');
  const byTransaction = new Map<string, GdsnMessage[]>();
  const ofMessage: GdsnMessage[] = [];
  let messageRejected = false;
  for (const exception of exceptions) {
    const transaction = childOf(exception, 'transactionException');
    if (transaction === undefined) {
      messageRejected = true;
      ofMessage.push(...errorsIn(exception));
      continue;
    }
    const id = textOf(transaction, 'entityIdentification', 'entityIdentification');
    const key = id || textOf(transaction, 'entityIdentification');
    byTransaction.set(key, [...(byTransaction.get(key) ?? []), ...errorsIn(transaction)]);
  }
  const answered = childrenOf(response, 'transactionResponse').map(item => {
    const id = textOf(item, 'transactionIdentifier', 'entityIdentification');
    const messages = byTransaction.get(id) ?? [];
    byTransaction.delete(id);
    return {
      match: { transactionId: id },
      recipient: '',
      status: textOf(item, 'responseStatusCode') === 'REJECTED' ? 'rejected' : 'accepted',
      messages
    } satisfies GdsnAnswer;
  });
  return [
    ...answered,
    ...[...byTransaction].map(([transactionId, messages]) => ({
      match: { transactionId },
      recipient: '',
      status: 'rejected' as const,
      messages
    })),
    ...(messageRejected
      ? [{ match: { messageId }, recipient: '', status: 'rejected' as const, messages: ofMessage }]
      : [])
  ];
};

const STATES: Record<string, GdsnAnswer['status']> = {
  RECEIVED: 'received',
  REVIEW: 'review',
  SYNCHRONISED: 'synchronised',
  REJECTED: 'rejected'
};

const confirmationAnswers = (confirmation: Node): GdsnAnswer[] => {
  const state = childOf(confirmation, 'catalogueItemConfirmationState');
  const status = STATES[textOf(state, 'catalogueItemConfirmationStateCode')];
  const recipient = textOf(state, 'recipientGLN');
  const reference = childOf(confirmation, 'catalogueItemReference');
  const gtin = textOf(reference, 'gtin');
  if (status === undefined || gtin === '') {
    throw new GdsnResponseError('A confirmation lacks its state or its GTIN');
  }
  const targetMarket = textOf(reference, 'targetMarketCountryCode') || null;
  const messages = new Map<string, GdsnMessage[]>([[gtin, []]]);
  for (const detail of childrenOf(confirmation, 'catalogueItemConfirmationStatusDetail')) {
    const about = textOf(detail, 'confirmationStatusCatalogueItem', 'gtin') || gtin;
    messages.set(about, [
      ...(messages.get(about) ?? []),
      ...childrenOf(detail, 'catalogueItemConfirmationStatus').map(item => ({
        code: textOf(item, 'confirmationStatusCode') || null,
        text:
          textOf(item, 'additionalConfirmationStatusLongDescription') ||
          textOf(item, 'confirmationStatusCodeDescription') ||
          textOf(item, 'confirmationStatusCode')
      }))
    ]);
  }
  return [...messages].map(([about, found]) => ({
    match: { gtin: about, targetMarket },
    recipient,
    status,
    messages: found
  }));
};

/** Reads the answers of a GS1 response or of catalogue item confirmations. */
export const parseGdsnResponse = (xml: string): GdsnAnswer[] => {
  const root = parse(xml);
  const answers = [
    ...descendants(root, 'gS1Response').flatMap(responseAnswers),
    ...descendants(root, 'catalogueItemConfirmation').flatMap(confirmationAnswers)
  ];
  if (answers.length === 0) {
    throw new GdsnResponseError(
      'The file holds no GS1 response and no catalogue item confirmation'
    );
  }
  return answers;
};
