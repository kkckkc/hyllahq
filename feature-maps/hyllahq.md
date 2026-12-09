# HyllaHQ Feature Map

- @id:hh
  HyllaHQ is a product information management (PIM) system for modelling, enriching and publishing product data.
  - @id:hh.access
    Users sign in and work within workspaces, with access controlled per workspace.
    - @id:hh.access.login
      Users can sign in with a username and password and keep a session; the authentication provider is pluggable.

    - @id:hh.access.login-protection
      Sign-in is protected by per-account lockout with growing lock durations and per-IP limits; sign-in security
      events are recorded and expire after a retention period.

    - @id:hh.access.user-management
      Platform administrators can create, edit, deactivate and set passwords for users; everyone can change their own
      password.

    - @id:hh.access.dev-user-switch @experimental
      In development only, a menu in the user menu lets a developer sign in as any user without a password; it cannot
      be enabled in production.

    - @id:hh.access.workspace-members
      Workspace administrators add existing users to a workspace and give them roles (workspace admin, editor,
      viewer) that determine what they can see and change.

  - @id:hh.model
    Administrators define what can be recorded about products and how records are structured.
    - @id:hh.model.attributes
      Administrators can define attributes of many types (text, rich text, number, measurement, select, multi-select,
      boolean, date, price, asset reference, table, entity reference), archive them rather than delete them, and
      organize them into attribute groups.

    - @id:hh.model.attribute-scope
      Attributes and groups can be global or local to an entity type or family, and can be promoted or demoted
      between scopes.

    - @id:hh.model.entity-types
      Administrators can define entity types (such as product or brand) with base attribute groups, and families
      within each type that add their own groups.

    - @id:hh.model.requirements
      Administrators can require attributes per channel on an entity type or family; a family can tighten but not
      loosen the requirements of its type.

    - @id:hh.model.variant-definitions
      Administrators can define variant levels (model, colour, size, ...) for a family, the axes that distinguish
      siblings, the attributes owned by each level, and migrate an existing tree to changed levels.

    - @id:hh.model.guarded-migrations
      Changing the locale or channel settings of an attribute that has values, or its type, is previewed first: the
      report shows which stored values are converted and which cannot be kept, and nothing changes unless the
      administrator confirms. Changing the type is available through the API only. @status:partial

    - @id:hh.model.relation-types
      Administrators can define relation types between entity types.

    - @id:hh.model.category-trees
      Administrators can maintain category trees (a master taxonomy and channel-specific trees) for navigation and
      classification.

  - @id:hh.localization
    Values can differ by language and sales channel.
    - @id:hh.localization.locales
      Administrators can manage locales, each with a fallback locale, so missing translations resolve along a
      fallback chain.

    - @id:hh.localization.channels
      Administrators can manage channels, choose which locales and category trees each uses, and set the variant
      level a channel's export flattens to.

    - @id:hh.localization.value-addressing
      Localizable and scopable attributes hold separate values per locale and channel, with fallback resolution.

    - @id:hh.localization.outdated-translations
      Translations are flagged as outdated when their source value changes, and records with outdated translations
      can be found.

  - @id:hh.catalog
    Users browse, create and edit product records.
    - @id:hh.catalog.list
      Users can list, search and filter records, including by catalog.

    - @id:hh.catalog.create
      Users with edit rights can create records of any entity type and family, and add them to catalogs as they are
      created.

    - @id:hh.catalog.detail
      Users can view and edit a record's values by attribute group for a chosen locale and channel; invalid values
      are reported on the attribute concerned.

    - @id:hh.catalog.lifecycle
      Users can set a record's status (draft, active, archived), change its family, and delete it.

    - @id:hh.catalog.variants
      Records can form variant trees with inherited values, a matrix for creating missing combinations, per-variant
      overrides of overridable attributes, and moving variants between parents.

    - @id:hh.catalog.classification
      Users can assign categories, add relations to other records, and manage external identifiers on a record.

    - @id:hh.catalog.change-history
      Changes to records are kept, including after a record is deleted.

    - @id:hh.catalog.audit-log
      Workspace administrators can search and filter a log of who changed what and when, with the old and new value,
      covering attribute, group, entity type, family and variant definition changes (each as a numbered version of its
      definition), record create, update, move and delete (including which catalogs a record is in), and value
      changes.

  - @id:hh.catalogs
    Catalogs group channels and category trees within a workspace.
    - @id:hh.catalogs.management
      Administrators can create and manage catalogs and assign channels and category trees to them.

    - @id:hh.catalogs.assortment
      Users with edit rights can add a record to any number of catalogs and remove it again; its variants follow the
      record. A record shows its catalogs, the record list can be filtered by catalog, and a catalog that still has
      records cannot be deleted.

    - @id:hh.catalogs.scoped-content @status:planned
      A catalog can carry catalog-scoped content, and roles can be limited to a catalog.

    - @id:hh.catalogs.derived-workspaces @status:planned
      A workspace can receive a published selection of data from another workspace and manage its own data from there.

  - @id:hh.integration
    Product data can be exchanged with other systems.
    - @id:hh.integration.channel-export
      A channel's records can be exported flattened to its syndication level.

    - @id:hh.integration.external-identifiers
      Records can carry identifiers from external systems (ERP, GTIN, supplier SKU) that are unique per system.

  - @id:hh.operations
    Background processing and administration.
    - @id:hh.operations.jobs
      Background and recurring jobs run on one or more job servers with retries; platform administrators can inspect
      servers, schedules and runs, trigger or enable schedules and cancel queued runs.

    - @id:hh.operations.logging
      The server writes structured JSON logs with a request id on every response and log line, and one access log line
      per request; level and format are configurable.

    - @id:hh.operations.health-checks
      Liveness and readiness endpoints let orchestrators tell a running server from one that can serve traffic; readiness
      checks the database and fails during shutdown.

    - @id:hh.operations.metrics
      The server exposes Prometheus metrics for request counts, durations and the process, optionally protected by a
      bearer token.

    - @id:hh.operations.container-deployment
      HyllaHQ ships as a container image that serves the web app and API, with a compose example, SQLite or PostgreSQL
      storage and a command for creating the first admin user.

  - @id:hh.extensibility
    Plugins can extend the data model.
    - @id:hh.extensibility.plugin-types @status:partial
      Plugins can register entity types, attributes and groups under a namespaced code.
