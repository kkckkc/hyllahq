/**
 * Whether the reader is one that asks for a page, as browsers do. Anything else, such as the EU
 * registry, is given data: a reader that takes whatever there is does not name HTML.
 */
export const wantsPage = (request: Request) =>
  /\b(text\/html|application\/xhtml\+xml)\b/i.test(request.headers.get('accept') ?? '');
