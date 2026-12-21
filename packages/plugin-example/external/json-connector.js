// The guest side of the example JSON connector: the same pull as `src/server.ts`, as a bundle a
// workspace uploads and runs in the sandbox. It reads `config.url`, follows `cursor` and returns
// the page the other system sends. The host adds the bearer token of the installation.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "json",
//   "label": "JSON over HTTP",
//   "version": "1.0.0",
//   "allowed_hosts": ["connector.example.com"],
//   "config_fields": [{ "key": "url", "label": "Address", "required": true }]
// }
globalThis.pull = async ({ cursor, config }) => {
  const url = new URL(config.url);
  if (typeof cursor === 'string') url.searchParams.set('cursor', cursor);
  const response = await host.fetch({ url: url.href });
  if (response.status !== 200) {
    throw new Error(`The other system answered ${response.status}`);
  }
  return JSON.parse(response.body);
};
