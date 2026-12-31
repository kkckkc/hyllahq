# HyllaHQ

HyllaHQ is a product information management (PIM) system. Teams use it to model, enrich, check and
publish product data from one place, so every sales channel gets complete and consistent content.

![Workspace dashboard showing completeness by family, channel and locale](docs/screenshots/home.png)

## What it does

- Model products, variants and related records with custom attributes, families and category trees.
- Find records with faceted search and saved views, edit them in bulk, and track where values came from.
- Manage translations and assets, and check product data for completeness and quality by market and channel.
- Review proposed changes from colleagues, suppliers or AI before applying them.
- Publish approved releases and deliver channel-specific feeds. Integrate with other systems through
  the REST API, webhooks or MCP.

See the [feature map](feature-maps/hyllahq.md) for the full list.

![Product list with faceted filters, status tabs and search](docs/screenshots/products.png)

![Product record with grouped attributes, locale and channel selectors, coverage, provenance and comments](docs/screenshots/product.png)

## Getting started

Use Node.js 26 (see [`.nvmrc`](.nvmrc)) and pnpm 11. The default setup uses SQLite.

```bash
pnpm install
cp packages/server/.env.example packages/server/.env
cp packages/server/.env.bootstrap.example packages/server/.env.bootstrap
```

Set `JWT_SECRET` in `packages/server/.env` using `openssl rand -hex 32`. Set `ADMIN_PASSWORD`
in `packages/server/.env.bootstrap` to at least 12 characters with a number or symbol.

**Bootstrap resets the configured database.** Use a development database and stop any running
`pnpm dev` before bootstrapping.

```bash
NODE_ENV=development pnpm bootstrap
pnpm dev
```

Open [localhost:5180](http://localhost:5180) and sign in with the administrator credentials from
`packages/server/.env.bootstrap` to explore the demo workspace.

See the [development guide](docs/development.md#local-setup) for demo accounts and setup options,
or browse the [documentation](docs/README.md).

[ISC license](LICENSE)
