import { Fragment, type ReactNode } from 'react';

/**
 * Puts elements into a translated text, where it has `[name]` placeholders, so that a sentence
 * with a link or emphasis in it stays one message and each language can order its words.
 */
export const rich = (text: string, parts: Record<string, ReactNode>): ReactNode =>
  text.split(/(\[\w+\])/).map((piece, index) => {
    const name = /^\[(\w+)\]$/.exec(piece)?.[1];
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never move
      <Fragment key={index}>{name !== undefined && name in parts ? parts[name] : piece}</Fragment>
    );
  });
