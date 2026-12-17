import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { ORPCError } from '@orpc/server';
import { UnreadableFileError } from '../ai/fileContent';
import { OwnershipError, ValueError } from '../values/valueService';
import {
  SuggestionFailedError,
  SuggestionNotFoundError,
  SuggestionStateError
} from './suggestionService';

/** A failure of a suggestion or its review as the API answers it; others are thrown as they are. */
export const suggestionHttpError = (error: unknown) => {
  if (error instanceof SuggestionNotFoundError) {
    return new ORPCError('NOT_FOUND', { message: error.message });
  }
  if (error instanceof SuggestionStateError) {
    return new ORPCError('CONFLICT', { message: error.message });
  }
  if (error instanceof SuggestionFailedError) {
    return new ORPCError('BAD_GATEWAY', { message: error.message, cause: error.cause });
  }
  if (error instanceof OwnershipError) {
    return new ORPCError('FORBIDDEN', { message: error.message });
  }
  if (
    error instanceof ValueError ||
    error instanceof AttributeValueError ||
    error instanceof UnreadableFileError
  ) {
    return new ORPCError('BAD_REQUEST', { message: error.message });
  }
  return error;
};

export const orSuggestionHttpError = async <T>(promise: Promise<T>) => {
  try {
    return await promise;
  } catch (error) {
    throw suggestionHttpError(error);
  }
};
