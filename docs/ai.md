# AI suggestions

AI output is never applied directly: it is stored as a proposal, and a person accepts or rejects it.

## Providers

The built-in provider `llm` asks a language model. It writes text, rich text, number, yes/no, select
and multi-select values. Plugins add their own providers (see [plugins](plugins.md#ai-providers));
their codes have a dot, so the two never clash.

## Configuration

Each workspace is configured under Settings → AI (`/api/workspaces/{workspace}/ai/config`, for those
who manage members, not for API tokens). Settings the workspace leaves out come from the
installation:

| Variable                    | Default               | Meaning                                                         |
| --------------------------- | --------------------- | --------------------------------------------------------------- |
| `AI_ENCRYPTION_KEY`         | none                  | At least 32 characters; needed for workspaces to store API keys |
| `AI_ENCRYPTION_SALT`        | `hyllahq-ai`          | Salt of the key derivation                                      |
| `OPENAI_API_KEY`            | none                  | Used by workspaces without a key of their own                   |
| `OPENAI_MODEL`              | `gpt-4o`              |                                                                 |
| `OPENAI_BASE_URL`           | OpenAI                | An OpenAI-compatible endpoint for the installation key          |
| `OPENROUTER_API_KEY`        | none                  | As above, for OpenRouter                                        |
| `OPENROUTER_MODEL`          | `openrouter/auto`     |                                                                 |
| `AI_ALLOW_PRIVATE_NETWORKS` | `false` in production | Lets a workspace's base URL point at a private address          |
| `AI_TIMEOUT_MS`             | `60000`               | How long a suggestion may take                                  |

The installation key is only ever sent to the installation's base URL: a workspace that sets a base
URL needs a key of its own, and must enter it again when the base URL or provider changes. Keys are
encrypted with AES-256-GCM. Changing `AI_ENCRYPTION_KEY` makes stored keys unreadable, and they have
to be entered again.

The `openai` provider uses the Chat Completions API, which most compatible servers implement. To use
a model on your own network, such as Ollama, set its base URL and allow private networks.

What is sent to the model: the attribute's definition, the locale and channel, the values of the
record that the user asking may read, their instructions and the workspace's instructions.

## Proposals

A proposal is kept in `ai_proposal` with its value, model, input, who asked and who decided. A
provider has at most one open proposal per value; asking again replaces it.

Accepting writes the value with the source `ai:<provider>`, under the attribute's [ownership
policy](data-model.md#ownership-10):

- A value set by hand, or accepted from another provider, that would still be shown is set aside.
- A rule or import with precedence stands, and the proposal is refused.
- If the record shows something else than when the value was proposed, accepting is refused unless
  `overwrite_stale` is given.

An `ai:` source is not an upstream source: it raises no [conflicts](data-model.md#conflict-review-14).

`GET .../ai/proposals` lists what the caller may read, and `POST .../ai/proposals/review` accepts or
rejects up to 100 at once, each on its own.

## Delivery credentials

Channel delivery targets that need a credential (the signing secret of an HTTP push, the secret access
key of S3, the password or private key of SFTP) are encrypted the same way, with `AI_ENCRYPTION_KEY`.
Without it, only the downloadable file method can be saved. Changing the key makes stored credentials
unreadable, and they have to be entered again.
