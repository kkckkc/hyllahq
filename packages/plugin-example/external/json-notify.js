// The guest side of a notification channel as a bundle a workspace uploads and runs in the
// sandbox. `notify` gets one message, already worded for its reader, and posts it to a webhook;
// return an object when it is delivered, and throw when it is not. A crash of the sandbox is
// retried with the same `message.idempotency_key`, so pass it on for the receiver to deduplicate.
//
// Manifest to upload with it:
// {
//   "manifest_version": 1,
//   "code": "chat",
//   "label": "Chat webhook",
//   "version": "1.0.0",
//   "directions": ["notify"],
//   "channels": [{ "code": "team", "label": "Team chat" }],
//   "allowed_hosts": ["hooks.example.com"],
//   "config_fields": [{ "key": "url", "label": "Webhook URL", "required": true }]
// }
// The installation approves `hooks.example.com`; its credential is sent as a bearer token.
globalThis.notify = async ({ channel, message, config }) => {
  const response = await host.fetch({
    url: config.url,
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': message.idempotency_key },
    body: JSON.stringify({
      channel,
      to: message.recipient.name,
      text: `${message.title}\n${message.body}${message.url ? `\n${message.url}` : ''}`
    })
  });
  if (response.status >= 400) throw new Error(`The webhook answered ${response.status}`);
  return { delivered: true };
};
