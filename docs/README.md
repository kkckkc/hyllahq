# HyllaHQ documentation

See the [project README](../README.md) for an overview and a quick start with the demo catalog.

## Catalog and publishing

- [Catalog and records](catalog.md) covers attributes, families, variants, record editing and taxonomies.
- [Import and export](transfers.md) covers CSV transfers, BMEcat imports and import sources.
- [Channels and publishing](channels.md) covers transformations, deliveries, releases and channel connectors.
- [Feeds for AI shopping agents](agent-feeds.md) covers OpenAI and Google feeds.
- [AI suggestions](ai.md) covers provider setup, proposals and assisted editing.
- [Battery passport template](battery-passport.md) explains the fields and access rules for battery passports.
- [Feature map](../feature-maps/hyllahq.md) lists HyllaHQ capabilities.

## Setup and operations

- [Development](development.md) covers local setup, demo data, packages, UI conventions and tests.
- [Deployment](deployment.md) covers Docker Compose, configuration, file storage and thumbnails.
- [Authentication and access](authentication.md) covers sign-in, email, roles, and the audit log.
- [Background jobs](jobs.md) covers the worker, its configuration, and quality and readiness checks.

## Integrations and internals

- [REST API and MCP](api.md) covers API conventions, authentication, webhooks and agent access.
- [Data model](data-model.md) describes how catalog and workspace data is stored.
- [Plugins](plugins.md) explains how to add capabilities through extensions.
- [Attribute types](attribute-types.md) explains how to implement an attribute type.
- [Sandbox isolation](sandbox-isolation.md) describes the isolation of external connectors and rules.
- [Performance](performance.md) lists performance targets, load tests and results.
