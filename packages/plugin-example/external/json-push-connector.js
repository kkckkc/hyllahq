// The guest side of a JSON push connector as a bundle a workspace uploads and runs in the sandbox.
// It posts each batch of records to `config.url` and reads one result per record from the answer:
// `{ "results": [{ "id": "...", "status": "ok" }, { "id": "...", "status": "error", "message": "..." }] }`.
// The host adds the bearer token of the installation. A run is sent again from the last committed
// batch after a failure, so the record id is sent as an idempotency key for the other system.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "json_push",
//   "label": "JSON push over HTTP",
//   "version": "1.0.0",
//   "directions": ["push"],
//   "push_batch_size": 50,
//   "allowed_hosts": ["connector.example.com"],
//   "config_fields": [{ "key": "url", "label": "Address", "required": true }]
// }
globalThis.push = async ({ records, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      records: records.map(record => ({
        key: record.id,
        status: record.status,
        identifiers: record.identifiers,
        values: record.values
      }))
    })
  });
  if (response.status >= 500) throw new Error(`The other system answered ${response.status}`);
  if (response.status !== 200) {
    // The batch is refused as a whole; the run goes on without it
    return {
      results: records.map(record => ({
        id: record.id,
        status: 'error',
        message: `The other system answered ${response.status}`
      }))
    };
  }
  return JSON.parse(response.body);
};
