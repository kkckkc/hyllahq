// The guest side of a DAM connector as a bundle a workspace uploads and runs in the sandbox.
// `search` and `get` describe assets over HTTP. `read` and `preview` do not return bytes: they
// return a download descriptor `{ url, headers?, content_type?, size? }` and the host downloads
// the file itself, from an approved host only, with the credential of the installation (a
// descriptor needs no authorization header). Return null from `get` for an asset that is gone and
// from `preview` for an asset with no preview. Throw when the DAM cannot be reached.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "files",
//   "label": "Files DAM",
//   "version": "1.0.0",
//   "directions": ["dam"],
//   "dam_preview": true,
//   "allowed_hosts": ["dam.example.com"],
//   "config_fields": [{ "key": "url", "label": "DAM URL", "required": true }]
// }
const get = async (config, path) => {
  const response = await host.fetch({ url: `${config.url}/${path}`, method: 'GET' });
  if (response.status === 404) return null;
  if (response.status >= 400) throw new Error(`The DAM answered ${response.status}`);
  return JSON.parse(response.body);
};

const asset = a => ({
  id: a.id,
  name: a.name,
  content_type: a.content_type,
  size: a.size,
  revision: String(a.version),
  tags: a.tags ?? []
});

globalThis.search = async ({ text, cursor, config }) => {
  const query = new URLSearchParams();
  if (text) query.set('q', text);
  if (cursor) query.set('cursor', cursor);
  const page = await get(config, `assets?${query}`);
  return { assets: page.items.map(asset), next_cursor: page.next ?? undefined };
};

globalThis.get = async ({ id, config }) => {
  const found = await get(config, `assets/${encodeURIComponent(id)}`);
  return found === null ? null : asset(found);
};

globalThis.read = async ({ id, config }) => ({
  url: `${config.url}/assets/${encodeURIComponent(id)}/file`
});

globalThis.preview = async ({ id, config }) => ({
  url: `${config.url}/assets/${encodeURIComponent(id)}/preview`,
  content_type: 'image/jpeg'
});
