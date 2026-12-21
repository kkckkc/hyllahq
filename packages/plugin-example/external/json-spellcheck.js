// The guest side of a spell checker as a bundle a workspace uploads and runs in the sandbox.
// `spellcheck` gets one plain text and the locale it is written in, and asks a checking service
// over HTTP. Return `{ status: 'unsupported' }` for a language it does not know, `{ status: 'too_long' }`
// for a text it refuses, or `{ status: 'checked', issues }` where each issue is the `offset` and
// `length` (UTF-16 code units) of a misspelled word in `text` and up to 5 `suggestions`. Throw when
// the service cannot be reached: the text is checked again later.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "words",
//   "label": "Words spell checker",
//   "version": "1.0.0",
//   "directions": ["spellcheck"],
//   "allowed_hosts": ["spell.example.com"],
//   "config_fields": [{ "key": "url", "label": "Service URL", "required": true }]
// }
globalThis.spellcheck = async ({ text, locale, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, locale })
  });
  if (response.status === 422) return { status: 'unsupported' };
  if (response.status === 413) return { status: 'too_long' };
  if (response.status >= 400) throw new Error(`The service answered ${response.status}`);
  const { misspellings } = JSON.parse(response.body);
  return {
    status: 'checked',
    issues: misspellings.map(m => ({
      offset: m.offset,
      length: m.length,
      suggestions: m.suggestions.slice(0, 5)
    }))
  };
};
