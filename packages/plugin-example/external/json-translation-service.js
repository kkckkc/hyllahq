// The guest side of a JSON translation service as a bundle a workspace uploads and runs in the
// sandbox. It posts the segments of a call to `config.url` and reads one translation per segment
// from the answer: `{ "translations": [{ "key": "...", "value": "...", "details": { ... } }] }`.
// The host adds the bearer token of the installation. The same function serves jobs sent to the
// service and the suggestion shown beside the editor, so keep it fast.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "json_translate",
//   "label": "JSON translation over HTTP",
//   "version": "1.0.0",
//   "directions": ["translate"],
//   "translate_batch_size": 50,
//   "allowed_hosts": ["translate.example.com"],
//   "config_fields": [{ "key": "url", "label": "Address", "required": true }]
// }
globalThis.translate = async ({ source_locale, target_locale, segments, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      source: source_locale,
      target: target_locale,
      texts: segments.map(segment => ({
        key: segment.key,
        text: segment.source,
        format: segment.type === 'rich_text' ? 'html' : 'plain',
        max_length: segment.max_length,
        // Terms and earlier translations the service may use to keep wording consistent
        glossary: segment.glossary ?? [],
        memory: segment.memory ?? []
      }))
    })
  });
  // Throwing fails the call; the job is not retried for a limit or a guest error, but is for a
  // broken connection
  if (response.status !== 200) throw new Error(`The service answered ${response.status}`);
  const { texts } = JSON.parse(response.body);
  return {
    translations: texts.map(text => ({
      key: text.key,
      value: text.translation,
      details: { engine: text.engine ?? 'json' }
    }))
  };
};
