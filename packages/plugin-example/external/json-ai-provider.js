// The guest side of a JSON AI provider as a bundle a workspace uploads and runs in the sandbox.
// `suggest` posts the request to `config.url` and reads `{ "value": ..., "model": "...",
// "usage": { "input_tokens": 12, "output_tokens": 4 } }` from the answer. The host adds the bearer
// token of the installation. `host.emit` shows text in the editor while the answer is made; the
// result is still what the function returns. Tokens and cost are reported with `usage`, which the
// workspace sees in the usage table; leave it out when the service does not say.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "json_ai",
//   "label": "JSON AI over HTTP",
//   "version": "1.0.0",
//   "directions": ["ai"],
//   "ai_operations": ["suggest", "describe"],
//   "allowed_hosts": ["ai.example.com"],
//   "config_fields": [{ "key": "url", "label": "Address", "required": true }]
// }
const ask = async (config, operation, request) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation, request })
  });
  if (response.status !== 200) throw new Error(`The service answered ${response.status}`);
  return JSON.parse(response.body);
};

globalThis.suggest = async ({ request, config }) => {
  const answer = await ask(config, 'suggest', request);
  host.emit(String(answer.value));
  return { value: answer.value, model: answer.model, usage: answer.usage };
};

globalThis.describe = async ({ request, config }) => {
  const answer = await ask(config, 'describe', {
    name: request.name,
    locale: request.locale.code,
    image: request.image
  });
  return { text: answer.text, model: answer.model, usage: answer.usage };
};
