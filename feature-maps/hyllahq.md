# HyllaHQ Feature Map

- @id:hh
  HyllaHQ is a product information management (PIM) system for modelling, enriching and publishing product data.
  - @id:hh.access
    Users sign in and work within workspaces, with access controlled per workspace.
    - @id:hh.access.login
      Users can sign in with a username and password and keep a session; the authentication provider is pluggable.

    - @id:hh.access.sso
      A deployment can use single sign-on with an OpenID Connect provider instead of passwords. On first sign-in
      a person is linked to the account with the same verified email address, or gets a new account without access
      to any workspace.

    - @id:hh.access.invitations
      When email is set up, whoever manages a workspace's members can invite people by email with the roles they get.
      An invite works once and expires after 7 days; it can be accepted, declined, resent or revoked. Someone new
      chooses their name and password; someone with an account for that address signs in to accept. The email is
      written in the invited person's language if they have an account, else in the language of who invited them.

    - @id:hh.access.password-reset
      When email is set up, users can ask for a link that lets them choose a new password; it works once, for 30
      minutes, and asking does not reveal whether an account exists. They are told by email that it was changed.
      Both emails are in the user's language.

    - @id:hh.access.preferences
      On their account page, each user chooses what only they see. It starts from what their browser asks for.
      - @id:hh.access.preferences.language
        The interface, emails, inbox notifications and job names are in English or Swedish. Product content languages
        are not affected, and error messages from the server are in English.
      - @id:hh.access.preferences.time-zone
        Times are shown, and days counted, in the user's time zone. Job schedules are defined in UTC.
      - @id:hh.access.preferences.formats
        Numbers and dates are written, and decimals typed, in the format the user picks.

    - @id:hh.access.login-protection
      Sign-in is protected by per-account lockout with growing lock durations and per-IP limits; sign-in security
      events are recorded and expire after a retention period.

    - @id:hh.access.user-management
      Platform administrators can create, edit, deactivate and set passwords for users; everyone can change their own
      password. New passwords need 12 characters and a number or symbol, and may not contain common passwords or the
      person's own name.

    - @id:hh.access.dev-user-switch @experimental
      In local development, the user menu and workspace chooser let a developer unlock the switcher with a developer
      key and sign in as any active person without their password, even when the current user has no workspace access.
      Open tabs hide the previous user's actions and reload as the new user, even if a session refresh was pending.
      Disabling the switcher ends sessions it issued. Developers can sign in normally or start a new switcher
      session after re-enabling the feature.
      Production startup rejects the switcher settings.

    - @id:hh.access.workspace-switcher
      Every page of the app belongs to a workspace whose identifier is the first segment of its URL. A switcher at the
      top of the sidebar lists the user's workspaces and moves between them. Signing in opens the workspace used last,
      or else the first one; all workspaces are also listed on a page of their own.

    - @id:hh.access.workspace-create
      Platform administrators create workspaces with a name and a permanent URL identifier (suggested from the name);
      a new workspace starts empty and its creator becomes its workspace admin.

    - @id:hh.access.workspace-appearance
      Workspace administrators can mark a workspace as production, staging or demo and give its avatar a colour,
      when creating it or later from Settings. Both show in the workspace switcher and the list of workspaces.

    - @id:hh.access.workspace-setup
      A guided setup helps workspace administrators configure languages and fallbacks, draft a model from an ERP
      export with AI, manage the data model and channels, and invite colleagues. Optional steps can be skipped,
      and progress is saved per workspace so administrators can return from Settings.

    - @id:hh.access.workspace-members
      Workspace administrators add existing users to a workspace and give them roles (workspace admin, editor,
      viewer) that determine what they can see and change; changes to who has access are recorded in the audit log.

    - @id:hh.access.roles
      Roles are sets of capabilities (view the workspace, view records, edit records, approve changes, edit the schema,
      manage members, view the audit log) that add up when a user holds several. Every API operation declares the capability it needs
      and is refused otherwise, and the interface shows only what the user may do.

    - @id:hh.access.custom-roles
      Workspace administrators can define their own roles as a chosen set of capabilities, change or delete them, and
      give them to members next to the standard roles; a role that members still hold cannot be deleted, and the last
      member who can manage members cannot lose that ability. Role changes are recorded in the audit log.

    - @id:hh.access.catalog-scoped
      A role that is about records (viewing and editing them) can be given to a user for specific catalogs only, so
      they see and edit only the records in those catalogs, variants included. Records out of reach are missing to
      them (404) in lists, searches, exports and by id, a record they can see but not change is refused (403), and a
      related record out of reach shows only as restricted. Such users add new records only to their own catalogs.
      They change the content of their catalogs and of the channels in them, and only read shared values and those of
      other catalogs; a new record still takes its first shared values from them. A role that also allows editing the
      schema, managing members or reading the audit log cannot be limited.

    - @id:hh.access.approve
      The capability to approve changes is held next to editing: it can be limited to catalogs, locales and
      attribute groups like editing records, belongs to the workspace admin role, and can be given to custom roles
      and API tokens. Editing records does not allow approving them.

    - @id:hh.access.locale-scoped
      A role that is about records can also be given to a user for specific locales only, alone or together with
      catalogs (both must match), so a translator can work on `sv_SE` and nothing else. They see and edit only values at
      those locales and can read locale-independent values but not change them; other locales are refused (403) when
      reading, writing, exporting or asking for outdated translations, and are left out of value candidates, search
      matches and titles, and version history. They can read a record but not change, create or delete it. The limit
      is shown in the member dialog and the members list, and logged in the audit log.

    - @id:hh.access.attribute-group-scoped
      A role that is about records can also be given to a user for specific attribute groups only, alone or together
      with catalogs and locales (all must match), so a marketing editor can work on the copy attributes and nothing
      else. They see and edit only the values of attributes in those groups (an attribute in several groups is
      reachable through any of them; one in no group can be read but not changed); other attributes are refused (403)
      when reading or writing and are left out of value lists, candidates, search matches and titles, version
      history and exports, and are not offered on the record page. They can read a record but not change, create or
      delete it. The limit is shown in the member dialog and the members list, and logged in the audit log. A group
      that limits a member's access cannot be deleted.

    - @id:hh.access.combined-value-scope
      A user holding several limited roles reads a value only when one of them covers its record, locale and attribute
      together; the limits of different roles never add up. Values are resolved from what the user can read, so where a
      value is out of reach, a fallback locale they can read is shown in its place, also in exports. This applies
      wherever values appear, including candidates, precedence details, conflicts, titles, search, history and change
      events.

    - @id:hh.access.api-tokens
      Users can create API tokens for systems that sign in without a person. A token belongs to one workspace and
      carries a chosen subset of what its owner may do (optionally limited to catalogs, locales and attribute groups), never more, and it shrinks
      if the owner loses access. The token dialogs in Settings, for users and for service accounts, offer these limits
      and the permissions the owner's roles cover within them, so someone whose roles are limited can issue a token for
      their part of the workspace; token lists show the limits. Tokens can expire and be revoked, only a hash of the secret is stored and the secret
      is shown once. Settings shows the last recorded use, and its timestamp only moves forward even when requests
      overlap. Tokens cannot use account operations (password, user and token management). Creating a personal or
      service-account token succeeds only if its security event is saved with it. Revoking a token also records a
      security event, and changes made with a token are marked in the audit log. When creating a personal token, users
      receive scope validation details only for workspaces they can access. Tokens can also belong to a service
      account (see hh.access.service-accounts).
      - @id:hh.access.api-tokens.propose-only
        A token can be limited to proposing changes: it reads what it may read, submits value changes for approval,
        and every direct write is refused.

    - @id:hh.access.require-proposals
      Workspace managers can require proposals: people and roles they choose propose changes for review instead of
      saving them, and values of chosen attribute groups are proposed by everyone. The editor shows Propose instead of
      Save, bulk actions, imports and accepted AI suggestions propose the covered values and write the rest, the API
      refuses other direct writes, approvals are not affected, and changes to the policy are recorded in the audit log. A policy cannot leave the workspace without
      someone who can approve.

    - @id:hh.access.service-accounts
      Workspace administrators can create service accounts for systems such as an ERP or a webshop: members of the
      workspace that are not people, hold roles like any member, have no password and cannot sign in. Administrators
      issue and revoke their API tokens on a Service accounts page under Settings, so an integration does not depend
      on the person who set it up. Each token revocation records the administrator, service account and token ID
      in the security log. Deactivating an account stops its tokens at once; accounts are never deleted, so history
      keeps them. They are marked in the members list, are not offered to other workspaces, and cannot be managed
      with a token.

  - @id:hh.model
    Administrators define what can be recorded about products and how records are structured.
    - @id:hh.model.attributes
      Administrators can define attributes of many types (text, rich text, number, measurement, select, multi-select,
      boolean, date, price, asset reference, table, entity reference), archive them rather than delete them, and
      organize them into attribute groups. Successful concurrent API updates to different fields of the same
      attribute preserve both edits.

    - @id:hh.model.attributes.order
      Administrators can order the attributes of a group with buttons on the page of the group, or through the API.
      Forms and tables list the attributes in that order. An attribute has one place in the workspace, so one in
      several groups moves in all of them. The groups of plugins cannot be reordered.

    - @id:hh.model.attribute-scope
      Attributes and groups can be global or local to an entity type or family, and can be promoted or demoted
      between scopes.

    - @id:hh.model.entity-types
      Administrators can define entity types (such as product or brand) with base attribute groups, and families
      within each type that add their own groups. Each entity type can have a navigation icon chosen from a set
      of catalog icons. The entity type editor saves changes across its tabs together. If a change fails, the
      draft stays open for correction.

    - @id:hh.model.entity-types.group-order
      Administrators can order the attribute groups of an entity type with buttons in its attributes table. Its
      records show the groups in that order, followed by the ones their family adds. The order can also be set
      through the API and is copied with the model. The types of plugins keep the order of the plugin.

    - @id:hh.model.entity-types.hidden-attributes
      Administrators can hide single attributes of the groups of an entity type, so that its records, in every
      family, do not have them: not on the record page, in the record list, in filters and search, in completeness
      and quality, or in exports. Values that records already have are kept and return when the attribute is shown
      again. An attribute cannot be hidden while the type or one of its families requires it, while it is the
      title attribute or primary identifier, or while variant levels use it. Not available for the types of plugins.

    - @id:hh.model.families.hidden-attributes
      Administrators can hide single attributes for one family, on the family page, whether they come from the groups
      of the entity type or of the family. Records of the family then do not have them, as when the entity type hides
      them, while records of other families keep them. Values are kept and return when the attribute is shown again. An
      attribute cannot be hidden while the type or the family requires it, while it is the title attribute or primary
      identifier of the type, or while variant levels of the family use it. Not available for the types of plugins.

    - @id:hh.model.entity-types.categorized
      Administrators can choose whether the records of an entity type can be placed in categories. A new type cannot
      until it is switched on. Records of other types are refused in every category tree, whether on the record, in
      imports, proposals, AI suggestions, restored versions or received publications, and show no categories. It
      cannot be switched off while records of the type are placed in a category.

    - @id:hh.model.primary-identifier
      Administrators can choose what identifies the records of an entity type: a unique text attribute without locales
      or channels, or one of the type's external identifiers. The record list, the record page and quick search then
      show it instead of the technical id. A record that has none of its own keeps showing its id. The attribute or
      identifier type cannot be made unusable or removed while it is chosen.

    - @id:hh.model.title-attribute
      Administrators can choose the text attribute that names the records of an entity type wherever titles are
      shown, such as lists, search results, tasks, translation exports and notifications. A record without a value
      for it, or whose value the user may not read, is named by its first other text value, key attributes first, as
      are all records of a type without a choice. The attribute cannot be archived or made unusable while it is chosen.

    - @id:hh.model.requirements
      Administrators can require attributes per channel on an entity type or family; a family can tighten but not
      loosen the requirements of its type. A type cannot require an attribute that one of its families hides. The page
      of a channel lists what it requires, and the validation report and the Readiness tab tell for each missing value
      which entity type or family requires it, with a link there. They can
      also require images, videos and documents (see @id:hh.assets.requirements).

    - @id:hh.model.validation-rules
      Administrators can restrict attribute values: text length, regular expressions and built-in formats (GTIN,
      URL, email, country code), numeric, measurement (after unit conversion), price and date ranges, the number
      of options in a multi-select, visible length of rich text, and per-column rules in tables. The same rules
      apply in the UI, the API and any bulk write.

    - @id:hh.model.unique-values
      Text and number attributes can be marked unique, so no other record may hold the same value.

    - @id:hh.model.rule-severity
      A rule can only warn: the value is saved and the record is flagged instead of the value being refused.

    - @id:hh.model.required-by-channel-check
      A record lists which values its channels still require, per locale where the attribute is localized, and
      stored values that break a rule.

    - @id:hh.model.variant-definitions
      Administrators can define variant levels (model, colour, size, ...) for a family, the axes that distinguish
      siblings, the attributes owned by each level, and migrate an existing tree to changed levels. On the family
      screen the levels are shown as cards, edited through their axes, and each attribute is assigned to a level;
      when records already use the levels, the change is previewed and applied as a migration.

    - @id:hh.model.guarded-migrations
      Changing the locale or channel settings of an attribute that has values, or its type, is previewed first: the
      report shows which stored values are converted and which cannot be kept, and nothing changes unless the
      administrator confirms. When the attribute keeps its type, the same configuration rules as ordinary attribute
      edits apply, and a configuration that breaks those rules blocks the migration. The editor saves the definition
      and migration together, so a failed save preserves the original settings and stored values. When a conversion
      changes a value, its old and new values appear in record history and the change feed. Changing the type is
      available through the API only. @status:partial

    - @id:hh.model.copy-between-workspaces
      Administrators can export a workspace's data model and settings to a file and import it into another
      workspace, to try a change in a test workspace and move it to production. The file holds attributes, groups,
      entity types and families with their hidden and required attributes and required assets, variant levels, locales
      with whether their translations need approval, the names in each language and the model language, catalogs with their market, channels, category trees, relation types, asset roles, quality criteria, ignored words,
      import sources and custom roles; records, members and secrets are not included. Smart categories and catalogs keep their
      conditions, and their records follow after the import; which records are pinned or excluded is not copied. The
      preview shows changed conditions in words. Conditions that ask for certain records are left out, with a note, as
      records are not copied. Before anything is applied, a
      preview shows what is added, changed and only in the target, what cannot be done and which stored values would
      be lost. Removing what is only in the target is opt-in, losing values has to be confirmed, and the import is
      applied as a whole or not at all.
      If the planned changes differ from the confirmed preview, the import is refused and an updated report is returned.

    - @id:hh.model.attribute-ownership
      Each attribute has an ownership policy: the sources that may write it (hand edits, an import source, every
      import, rules or any source), in order of precedence. The first source owns the attribute. An attribute owned by
      an external source is read-only in the record editor, and a source the policy does not list cannot write it (an
      import reports it on the record). Values from every source are kept side by side, and the value shown comes
      from the source with the highest precedence. When another source holds a different value, for example an import
      value overridden by hand, the record shows the conflict, and an upstream change to a value set by hand is raised
      for review (see hh.integration.conflict-review). Attributes let every source write by default, with
      hand edits first, and policy changes are versioned in the audit log. An attribute without a policy of its own
      follows the one of its attribute group (see hh.model.source-precedence).

    - @id:hh.model.source-precedence
      Administrators can give an attribute group a source precedence that its attributes inherit when they have none
      of their own. An attribute that inherits can be in only one group that sets one, so which precedence applies is
      never ambiguous. The attribute editor shows whether the precedence is its own, its group's or the default.
      Which value wins is deterministic, ranked by precedence and then by source name. The record editor explains it
      under "Why this value": the precedence that applied, where it is set, and every value resolution looked at,
      with its rank and why it won or lost. Values that lose are kept. The API returns the same explanation with each
      value.

    - @id:hh.model.rules
      Administrators can define rules that set a default value, copy a value between attributes, languages or
      channels, look values up in a table (see hh.model.rules.maps), build a text from other values with a template, or
      calculate a number, measurement or price. A rule
      applies to one entity type, optionally to some of its families. What it may replace is chosen on the rule
      (see hh.model.rules.overwrite). Rules build on each other, and records that already
      exist are updated in the background when a rule is activated, changed, resumed or deleted, unless it runs at
      other times (see hh.model.rules.runs). Values a rule writes
      are marked with the rule, and rules are copied between workspaces with the data model. A rule is for the
      languages and channels chosen before its conditions (or catalogs, see hh.model.rules.catalog-defaults) and runs
      once for each combination: its conditions, what
      it reads and what it writes all use that language and channel. A new rule starts with all there are. A copy
      reads the same language and channel as it writes, or one fixed one, such as English into Swedish. A rule can also
      check values instead of writing them (see hh.model.rules.checks).
      - @id:hh.model.rules.checks
        A rule can be a check: which records it is about, what must hold of their families and values, and a message,
        such as that outdoor jackets need a water resistance of at least 10,000 mm. It is for chosen channels and is
        judged on the values each of them is sent, with inherited values and fallback languages. A record that fails
        gets the message on the record and in its readiness for those channels, with links to the value and the rule,
        until the value is corrected or the check is paused or deleted. A check warns or blocks; one that blocks keeps
        the record out of releases and channel exports and has deliveries reject it, while price and stock updates still
        go out. A check never changes a value. An activated rule cannot change between writing and checking. Users are
        not told of a check on values they cannot read.
      - @id:hh.model.rules.status
        A rule is a draft, active or paused. A draft can be saved unfinished and never writes. Pausing a rule stops it
        and keeps the values it wrote, while its open proposals are withdrawn; resuming it brings records in line
        again, at its next run if it is nightly or manual. Removing the values of a paused rule is a choice of its own. The editor says who last changed the rule
        and when. The list shows the status, the kinds of actions, how many values the rule holds, when it last ran over
        all records and how many records it had errors on, with a link to each of them. Changes to an active rule take
        effect when they are saved. Drafts are not copied between workspaces.
      - @id:hh.model.rules.runs
        A rule that writes runs when what it reads changes, every night, or only when someone starts it. Run now, in
        the editor and the list, runs any active rule that writes on all its records, and the last run shows how far it
        has come and the records with errors. Nightly rules run one after the other, each after those it reads.
        Saving a nightly or manual rule changes no records. Between runs its values can be out of date, which the
        editor says: they stay as they are, also on records that stop matching, but one that fills what is empty gives
        way at once when another source sets a value. Rules that run on change read what it last wrote, and follow
        when it runs. Checks are always up to date.
      - @id:hh.model.rules.actions
        One rule can write several attributes under the same conditions, languages and channels, such as bullet points
        and search terms. Each action has its own kind, attribute and value, template or formula; they can be
        added, removed and put in order, and one can use what those above it write. An action that cannot be applied
        says so and does not stop the others. An attribute that does not vary by language or channel is written once.
      - @id:hh.model.rules.overwrite
        A rule can fill empty values once and then leave them, keep its own values up to date where no other source
        has one, or overwrite everything, also what was set by hand. Overwriting everything is for administrators who
        manage members. What it replaces is kept in the record's history and can be restored; a value set or restored
        later stays until the rule runs again, which is when it is saved or something it reads changes, or at its next
        run if it is nightly or manual. The editor says
        when the source precedence of an attribute does not let the rule write it, or which sources rank above it.
        Older rules can still keep in step with their source and leave to precedence which value shows. A default
        only ever fills what is empty.
      - @id:hh.model.rules.output
        A rule writes its values directly, or proposes them for review. Its proposals are made in the background and
        listed on the Changes page under the rule, one request for each record, to review one by one or approve or
        reject together; approvers are told at most once a day for each rule. An approved value keeps the rule as its
        source and says who approved it. Other rules read only what is approved. When what the rule reads changes, its
        open proposal is replaced, or withdrawn when the record no longer matches, and a rejected value is not proposed
        again before that. Removing an approved value is proposed too, while deleting the rule, or removing the values
        of a paused one, removes them directly. Archived records get no proposals. A nightly or manual rule makes, replaces and
        withdraws its proposals only when it runs.
      - @id:hh.model.rules.calculated
        A rule can work out a number, a measurement or a price from number, measurement and price values with a
        formula: + - * /, parentheses and round, floor, ceil, abs, min and max. A measurement can be read in any unit
        of its family, a price in one currency, and the result is rounded to the decimals of the attribute. A price is
        written in one currency chosen on the rule, with that currency's decimals; a rule with a currency the
        attribute does not accept is refused when saved. Where a record has no value to read, divides by zero or gets
        a result the attribute refuses, the rule writes nothing there, and the background run lists the record with
        the reason.
      - @id:hh.model.rules.templates
        A template can read one option of a multi-select or one cell of a table, and join several values or a whole
        column with a chosen separator, without empty values and duplicates. The text can be limited to a number of
        characters or bytes, cut after a whole word, such as bullet points of 255 characters and search terms of 250
        bytes. An option or row a record does not have counts as a missing value. The editor lists what can be used
        and says at which character a template cannot be read.
      - @id:hh.model.rules.maps
        A rule can set an attribute from the value of another with a table of up to 500 pairs, such as a care
        instruction for each material, and optionally one value for the rest. Texts match whatever their case. Each
        option of a multi-select is looked up on its own, into another multi-select. The table can be pasted from a
        spreadsheet, with options by name or code, and says which rows it cannot read. The preview lists the values of
        all records that have no pair, to add to the table, and the background run lists the records.
      - @id:hh.model.rules.default-languages
        A default for an attribute that varies by language can be one value for all languages or one for each. The
        editor says which languages have none; nothing is written there.
      - @id:hh.model.rules.catalog-defaults
        A rule that only sets defaults can be for one or more catalogs instead of channels, such as a return policy for
        one country. Records in the catalogs get the value where they have none of their own for the catalog, before the
        shared value; one set by hand is kept, and so is that of a product on its variants. A record gets the value when
        it enters the catalog and loses it when it leaves, by hand or by conditions. The preview, pausing and proposals
        work as for other rules. A default that the conditions of the catalog look at, also through other catalogs or smart
        categories, is refused, as records would keep entering and leaving.
      - @id:hh.model.rules.conditions
        A rule can be limited to records that meet all or any of its conditions on families and attributes, with
        the tests smart categories have: any or none of some values, equal or not to a value, within limits, containing
        or not containing a text, at least or at most a number of values, empty or not empty. They are edited as those of smart categories are, and read in each language and channel the
        rule is for, without fallbacks; the editor says when a condition cannot be read because the attribute written
        does not vary by language or channel. A record that stops matching loses the value the rule wrote, or gets a
        proposal to remove it (see hh.model.rules.output), at the next run if the rule is nightly or manual. Rules whose conditions exclude each
        other, such as one per season, can write the same attribute. A rule about a family or attribute that is gone
        does not apply, and the list says why.
      - @id:hh.model.rules.preview
        Beside the rule, the editor can try it as it stands, saved or not, on the first records it applies to. It
        lists per record, for all actions, each value now and after the rule, what the rule could not work out and
        what it leaves alone and why, such as that an editor set the value and who, naming the language and channel
        of each and those where nothing changes. It then counts for all records but archived ones how many match, how
        many values would be set or removed, and how many are skipped by reason and source, with progress; the count
        can be stopped. One record can be chosen to try, and when it does not match, the conditions that fail are
        listed. When no record matches, it says in which languages and channels the conditions were read. Of a check it
        shows records that fail, where and why, and counts how many match, how many fail and how many of those a
        delivery target already holds. Users only
        see records, values and counts they can read, and are told when something is left out.
        Nothing is saved.

    - @id:hh.model.value-provenance
      Every stored value records where it came from: its source, who wrote it (a user, or the API token they used),
      when, and for imports the job and the file, row and column it was read from. A later write replaces all of
      it. The record editor shows this for the value shown and for every other source that holds a different value,
      linking to the import. A value inspector beside the fields follows the selected field: a locale by channel grid of
      where it has its own value, falls back or is missing, the sources that set it, and why the value shown won.
      Fields with an AI proposal to review, an upstream conflict or a missing required value stand out. The API
      returns it with values and candidates, and history and the audit log record the job and token of each change.

    - @id:hh.model.relation-types
      Administrators can define relation types between entity types, and change their names, allowed sources and
      targets, attributes and rules later. A change that existing relations do not fit is refused with what is in the
      way, and leaves the relations as they are.

    - @id:hh.model.asset-roles
      Administrators can mark a role as requiring alt text for completeness. Administrators can configure the roles an asset can have when it is linked to a record (main image, gallery,
      detail, lifestyle, swatch, 360° spin, product video, size chart, care instructions, certificate, test report,
      safety information, or their own), which kinds of asset each takes, and which role allows only one link per
      level, such as the main image. A role that still has links cannot be deleted. A change to a role that its links
      or the roles moving links to it do not fit is refused, such as removing a kind they use, or allowing only one
      link per level while a record has several.

    - @id:hh.model.entity-type-asset-roles
      Administrators can choose which asset roles the records of an entity type accept, and narrow the kinds of asset
      (images, video, documents) in each. Variants follow their type. Other links are refused on the record, in bulk
      linking, imports, proposals and received publications, and the Assets tab offers only the accepted roles. A new
      type accepts no assets until roles are chosen, and a role added later is accepted only once it is chosen; a
      plugin's type accepts the roles the workspace had when it was added, which cannot be changed.
      Assets that were linked before a type stopped accepting them stay in use, are marked on the Assets tab and are
      listed on the entity type for review. Assets are no longer required of a
      kind that the type stops accepting in the role.

    - @id:hh.model.category-trees
      Administrators can maintain category trees (a master taxonomy and channel-specific trees) for navigation and
      classification.
      - @id:hh.model.category-trees.create
        After creating a category, the dialog confirms it with its path and, for a smart one, how many records it holds
        right now. From there users can open the new category or create another.
      - @id:hh.model.category-trees.search
        Users can find a category by name, or by its external id in an imported taxonomy, in the sidebar. The tree
        narrows to the matches and the categories above them, and choosing one opens it with its path expanded.
      - @id:hh.model.category-trees.overview
        A category page shows how many products and variants it holds, with those below it, and how many products are
        incomplete, as far as the user may see. Open products lists them, and Rename and Move are separate actions.
      - @id:hh.model.category-trees.products
        A category page in an own tree lists the products and variants placed in the category itself, with their SKU and
        the other categories they are in, a page at a time and latest first. Users who may edit records can search for
        several to add, and remove one with an undo. In a smart category this pins and excludes records instead.
      - @id:hh.model.category-trees.smart-categories
        A category in an own tree can be smart: its records follow conditions instead of being picked by hand.
        Conditions are added, changed and removed one at a time. Each is about the product (status, family, catalog,
        text, channel range, identifiers), an attribute or readiness (completeness, outdated translations, channel signals), which
        can be changed later, and either all or any of them must match. An attribute can be asked to be any or none of
        some options, to equal or not equal a value, to be within limits, to contain or not contain a text of at least
        three characters, to have at least or at most a number of values, or to be empty or not, in one locale or
        channel or in any; status, family and catalog can be asked for or ruled out. The same can be asked more than once. A category includes the product models of a record type, or its variants at the lowest
        level, which match by the values they hold or inherit. The dialog shows how many records each condition
        matches alone, the conditions in words, and how many records match now with a few of them listed. It also
        shows how many matches have each status, the identifier and family of each record listed, and a note when some
        are drafts, which channel releases leave out. Records join and leave within a few minutes of a change.
        Smart categories count in the tree, filters, channel mappings and exports like manual ones, and are marked "By
        rule" on a record. Conditions cannot use categories. Changing them is audited. Imported taxonomies stay manual,
        and only records of types that can be categorised can be matched or pinned. Conditions are copied between
        workspaces with the data model.
      - @id:hh.model.category-trees.smart-category-problems
        When a condition refers to something that has been deleted, the category keeps its records as they are, and its
        page says which conditions to change. Criteria with such a condition cannot be saved.
      - @id:hh.model.category-trees.smart-category-overrides
        Users who may edit a record can override the criteria of a smart category for it: adding a record that does
        not match pins it, and removing one that does excludes it. The category page lists its records with why each
        is there (by rule or pinned) and those excluded, which can be restored; a record's categories show the same.
        Records found by name or SKU can also be always or never included while creating a smart category, and are so
        from the start.
        Imports, approved proposals, accepted AI suggestions and received publications pin too. Overrides survive
        changes to the criteria, are in the history of the record, and go when the category is made manual.
      - @id:hh.model.category-trees.copy-list-filters
        When creating a smart category, users can copy the filters of the record list they last visited in the browser
        tab into its conditions, also when any of them will do. Category and readiness filters, which a smart category
        cannot use, are left out and named.
      - @id:hh.model.category-trees.counts
        Every category of the master taxonomy and the workspace's own trees shows how many records are in it or below
        it, counting a record with its variants once. An Uncategorised entry for each entity type that can be
        categorised shows the records in no category of the tree and opens them in the record list. Users limited to some catalogs count only the records in them.
      - @id:hh.model.category-trees.channel-mappings
        A category page shows where each channel places its records: the full path and external id in the taxonomy the
        channel classifies by, and the places in its navigation trees, of which there can be several, such as Men and
        Women. Administrators can map, change and remove them, and subcategories inherit them. Channels that do not
        require a category are shown as optional, and one that does warns how many products it will hold back.
      - @id:hh.model.category-trees.mapped-from
        A category page lists the own categories mapped to it, in a channel tree or an imported taxonomy, each linking
        to that category, so a mapping can be followed from either end.
      - @id:hh.model.category-trees.tabs
        The category trees are switched with a labelled dropdown in a bar above the tree, next to New category (in an
        own tree), New tree and Import for those who may edit the model.
      - @id:hh.model.category-trees.reorder
        Users who may edit the model can reorder the categories of an own tree, and move them with everything below
        them under another category, by drag and drop or with Alt and the arrow keys. The order is kept for everyone.

    - @id:hh.model.external-taxonomies
      Channel-specific category structures can be imported from retailers and kept up to date.
      - @id:hh.model.external-taxonomies.import
        Administrators can import the Google product taxonomy (fetched from Google or uploaded) and Amazon browse
        tree reports (uploaded XML) as read-only category trees, and import new versions into them.
      - @id:hh.model.gpc.import
        Administrators can import a GS1 Global Product Classification release (XML, or a ZIP holding it)
        as a read-only category tree of segments, families, classes and bricks, and import new releases
        into it. Brick attributes are not imported.
      - @id:hh.model.etim.import
        Administrators can import an ETIM release (IXF XML, or a ZIP holding it) in a chosen language as a read-only
        category tree of groups and classes, and import new releases into it. The release's features, values and
        units are kept with each class.
      - @id:hh.model.etim.features
        Administrators can activate an ETIM class for a type of record, which creates an attribute for each feature
        (a selection for listed values, a measurement or number, yes/no, a pair for a range), a group of them and a
        family. Features shared by classes share the attribute.
      - @id:hh.catalog.etim-classification
        Users who can edit a record can classify it in an ETIM class and use the class's features: the record is given
        the class's family, activating the class first when it has not been. The features are then filled in like
        any attribute.
      - @id:hh.model.external-taxonomies.mappings
        Administrators can map their own categories to categories of an imported taxonomy. Subcategories and variants
        inherit the mapping, and it applies to every channel that uses the taxonomy. Channel exports carry the resulting category, which fills in Google's product
        category in a Google Shopping feed.
      - @id:hh.model.external-taxonomies.override
        A record can be given its own category in an imported taxonomy, which applies instead of the mapping.
      - @id:hh.model.external-taxonomies.updates
        Importing a new version lists removed, added, renamed, moved and likely split or merged categories, with the
        mappings and number of products affected. Removed categories stay usable until they are migrated.
      - @id:hh.model.external-taxonomies.version-check
        When Google publishes a new version of its taxonomy, administrators of workspaces that hold an earlier one are
        notified once, with a link to the tree to import it into. Platform administrators can switch the daily check
        off on the System jobs page under Settings.
      - @id:hh.model.external-taxonomies.change-list
        Administrators can upload a channel's list of old and new category ids to a taxonomy update. Splits, merges and
        replacements it states are shown as certain and pre-select the migration decisions, and rows that do not match
        the two versions are reported. The list can be replaced or removed.
      - @id:hh.model.external-taxonomies.update-banner
        While a new version of an imported taxonomy leaves mappings or placed products to decide, a banner above
        every category tree names it and how many there are, and opens the update page. Only those who may edit the
        model see it.
      - @id:hh.model.external-taxonomies.migration
        Administrators can move broken mappings, and the products placed directly, to suggested or chosen
        replacements.
      - @id:hh.model.external-taxonomies.ai-replacements
        When AI is configured, administrators can request ranked replacement categories for a changed category,
        combining name and path matching with AI recommendations. They review and apply each mapping or placement
        decision on the taxonomy update page.

  - @id:hh.localization
    Values can differ by language and sales channel.
    - @id:hh.localization.locales
      Administrators can manage locales, each with a fallback locale, so missing translations resolve along a
      fallback chain. A locale can be switched off, which stops record editors and new channel links from offering it
      without touching its values. A locale can require translations made in the translation queue to be approved
      (see `hh.localization.translation-queue.review`).
      A locale cannot be deleted while localized asset alt text (of a link or an image's default), video captions or document language versions
      still reference it.

    - @id:hh.localization.model-names
      Administrators can name entity types, families, attribute groups and attributes in every language of the
      workspace. The name field has a badge per language that shows which have a name and switches to it, and a
      dialog that lists the name in every language; all languages are saved at once. Users see the names in their interface language, in lists, forms, filters and
      reviews; exports name variant options in the language of the channel. API tokens always read the main names.
      - @id:hh.localization.model-names.model-language
        One locale is the model language, whose names are required and show where there is no translation. It can
        be changed on the Languages page, which switches over the names that are translated.

    - @id:hh.localization.channels
      Administrators can manage channels, choose which locales, currencies and category trees each uses, or have it follow the locales and
      currencies of its catalog (see hh.catalogs.market), name the
      fields a channel calls its attributes, and set the variant level a channel's export flattens to. A channel's
      export uses those field names and holds prices in its currencies only. A channel can require a category, which
      holds back records without one. A new channel asks only for its name, catalog, languages and currencies, and
      opens its page. There the Products and content tab sums up the rest in blocks that are each edited on their own:
      products, languages and currencies, required attributes, fields and values, images and files, AI content and the passport.
      Each field shows whether it is required and which delivery targets have a column for it, also before it is removed. One
      dialog adds or changes a field, whether its value comes from an attribute or a template, and previews what would be
      sent for a few records of the channel. For a template it offers the attributes to insert, and examples. How values are reshaped is described
      under `hh.integration.channel-transformations`.
      - @id:hh.localization.channels.validation-report
        The page of a channel lists what holds back its records or warns about them, as the Readiness tab of each
        record does, including what the channel rejected: the record and its variants, the issue, the attribute, the
        language and a link to where it is fixed. It can be limited to errors or warnings, a kind of issue and a
        language, with counts, and exported as CSV, in the background when it is large. The rejected count on the
        page and on the overview opens it with only rejections. The same issue is listed once with how many records
        have it, which opens those records, or once per record. Users see only records and values they can read.
        It follows changes shortly after they are made.
      - @id:hh.localization.channels.conditions
        A channel can send only the records of its catalog that match conditions, set per record type in the same
        editor as those of catalogs. They only narrow the catalog; other record types are still sent and variants
        follow their product. The editor shows how many records of the catalog match, and the overview and the page
        of the channel say what it is narrowed to. Exports, deliveries, releases, completeness and readiness leave
        the rest out, and the Readiness tab of a record says that the channel does not send it. Products that stop
        matching are taken off the targets with the next delivery. Model export and import include the conditions.

    - @id:hh.localization.value-addressing
      Localizable and scopable attributes hold separate values per locale and per catalog or channel. A channel shows
      its own value, then its catalog's, then the shared one, in each locale of the fallback chain.

    - @id:hh.localization.outdated-translations
      Translations are flagged as outdated when their source value changes, and records with outdated translations
      can be found.

    - @id:hh.localization.translation-queue
      Users work through the text and rich text values to translate one target language at a time, on a
      Translations page under Data quality. Each language is translated from its fallback locale, and only the
      records, attributes and locales the user can edit are listed.
      - @id:hh.localization.translation-queue.progress
        Each language shows how much of it is translated and up to date. A queue lists values that are missing,
        outdated, in review or at a translation service, with a filter for each status.
      - @id:hh.localization.translation-queue.side-by-side
        Each value is shown with its source next to the translation. For an outdated translation, the words
        added to or removed from the source since it was translated are marked. A translation that still holds
        can be kept as it is.
      - @id:hh.localization.translation-queue.length-limits
        The length limit of the attribute is counted while typing, and a translation over it cannot be saved.
        Keyboard shortcuts save and move to the next value, skip, or go back.
      - @id:hh.localization.translation-queue.review
        When a language requires review, a translation saved in the queue is submitted for approval as a change
        request. The record stays as it is, and the value is listed as in review until the request is decided.

    - @id:hh.localization.translation-services
      Users can send what is left to translate into a language to a translation service, the AI model or one that
      a plugin adds, from the Translations page or the API, and get the translations back without typing them in.
      - @id:hh.localization.translation-services.jobs
        A job takes the missing and outdated values the user may edit, optionally of one entity type, and they
        leave the queue while the service works on them. Each job shows its status and how many values were
        returned, are waiting or were refused; it can be checked at once or cancelled, which puts the values not
        returned back in the queue.
      - @id:hh.localization.translation-services.return
        Returned translations are written to the records as they arrive, replacing outdated translations, or
        submitted for approval when the language requires review or the AI model made them. A translation whose source changed while it
        was at the service shows as outdated.
      - @id:hh.localization.translation-services.provenance
        A returned translation shows which service and job it came from, who sent it, when it was returned,
        the source it was translated from and what the service told about it, such as the translator.

    - @id:hh.localization.ai-translation
      When the workspace has an AI model, users can have it translate the missing and outdated values of a
      language, up to 500 in one translation job. The translations are always submitted for approval, one change
      request per record, also when the language does not require review. An approved value shows that it is an
      AI translation, the model and what it was translated from.

    - @id:hh.localization.glossary
      Administrators keep a glossary of preferred terms per language and of terms not to translate, for one
      language or all of them, under Settings. It can be imported and exported as CSV.
      - @id:hh.localization.glossary.in-source
        The glossary terms found in the source text are shown while translating.
      - @id:hh.localization.glossary.services
        Translation services and AI translation are given the terms found in each value.

    - @id:hh.localization.translation-memory
      Every translation of a text or rich text value is remembered with the source it was made from,
      also after its record is deleted.
      - @id:hh.localization.translation-memory.suggestions
        While translating, up to three earlier translations of similar texts are suggested with a match
        score and can be used with a click. Only translations of values the user can read are shown.
      - @id:hh.localization.translation-memory.services
        Translation services and AI translation are given the matches of each value.

    - @id:hh.localization.completeness
      Every record is scored for each channel and locale as the share of the values its channels require that are
      filled. Only the record's own values and those inherited from its variant parents count, so a missing
      translation is not hidden by a fallback locale.
      - @id:hh.localization.completeness.missing
        The Readiness tab of a record lists what is missing for each channel, including images that lack alt text
        where an asset role requires it.
      - @id:hh.localization.completeness.alt-text
        An asset role can require alt text. Every image a record has in such a role then counts as a required value
        for each locale of each channel, and only alt text in that exact locale fills it, either the link's own or the image's default.
      - @id:hh.localization.completeness.filter
        Users can show the completeness of a channel and locale in the record list, and limit it to incomplete records
        or to those at least a chosen percentage complete.
      - @id:hh.localization.completeness.overview
        The Required values tab of the overview under Data quality shows completeness by channel and locale for an
        entity type, linking to the incomplete records.
      - @id:hh.localization.completeness.home
        The home page shows completeness as a heatmap of families by channel and locale for an entity type, with
        each cell opening the incomplete records of that family.
      - @id:hh.localization.completeness.home.categories
        The same heatmap can instead show the top categories of the master taxonomy as its rows, where a category counts
        every record placed in it or below it, with each cell opening the incomplete records of that category.

  - @id:hh.home
    The home page of a workspace shows what needs the user, beside the completeness heatmap
    (see hh.localization.completeness.home), counting only what the user may see.
    - @id:hh.home.attention
      Cards count the reviews waiting for the user (change requests they may approve and AI suggestions), open
      conflicts, records a channel rejected and assets whose licence expires within 30 days, each opening the
      items. Cards with nothing waiting are left out, and the whole block is hidden when nothing waits.
    - @id:hh.home.channel-health
      Each channel shows the share of its records that are valid (complete in every locale of the channel and not
      rejected), how many it rejected and its latest delivery.
    - @id:hh.home.activity
      Recent activity lists the 7 latest changes to records and settings, and each import, bulk edit or other
      background job as one line, opening the record or the job. Each line shows an avatar with the initials of the user
      who did it.

  - @id:hh.quality
    Content quality is measured beyond completeness.
    - @id:hh.quality.criteria
      Administrators define per entity type what records are scored on, with a weight and optionally for one
      channel: completeness, text length, number of images, required assets (the share that is met), spelling, no
      rule warnings and up-to-date translations.
    - @id:hh.quality.score
      Every record gets a content score from 0 to 100% per channel and locale, updated in the background. The record page
      shows it with the criteria that lower it.
    - @id:hh.quality.spelling @status:partial
      Localizable texts are spell-checked in the language of each locale, with suggestions on the record page.
      It needs a spell checker to be configured (LanguageTool, one a plugin adds, or a sandboxed one a workspace chooses), and only covers the
      languages that checker knows. A text the checker refuses as too long is skipped, and the record page
      says why, while the other texts and locales are still checked.
    - @id:hh.quality.dictionary
      Administrators keep words, such as brand names, that are not reported as misspelled, for one locale or all, on
      the Spelling page under Settings, where the spell checker is also chosen. Words can also be added from the record page.
    - @id:hh.quality.overview
      The Content score tab of the overview under Data quality shows the average score by channel and locale for an
      entity type, and the lowest-scoring records, and links to the criteria.
    - @id:hh.quality.anomalies
      The Suspicious values page under Data quality lists what is found every night, or when an administrator asks: numbers, measurements and prices
      far from and set apart from those of similar records (with a hint when the unit or decimal point looks wrong), short texts
      spelled differently from the usual way, and a variant that differs from all its siblings.
      - @id:hh.quality.anomalies.review
        The findings are listed with why each was flagged. Users open the record to fix it, or dismiss findings
        in bulk, which hides them until the value changes. A finding goes away when its value is changed.
      - @id:hh.quality.anomalies.fixes
        Where the mistake is obvious (a wrong unit or decimal point, an unusual spelling) the finding shows the
        value it proposes instead. Users apply fixes one at a time or many at once; nothing changes until they do.
        Those the change policy makes propose send them for approval. A fix is refused if the value has changed
        since, or if a rule or import with precedence holds it.
      - @id:hh.quality.anomalies.ai
        Administrators can have scans also ask the workspace's AI model for values of a record that contradict
        each other, such as a description that says cotton where the material says polyester. It is off by default.
        These findings are marked as AI, say why, and propose a fix when the model is sure; an applied one shows
        that it came from AI. A limit on the records per scan bounds the cost: only new and changed records are
        sent, and the rest wait for the next scan.

  - @id:hh.search
    Users find their way around a workspace from anywhere in it.
    - @id:hh.search.command-palette
      A command palette, opened from any workspace page with ⌘K (Ctrl+K), lists saved views, records, pages,
      settings and actions such as creating a record, switching workspace or theme, and signing out. A leading `>` shows actions only. It works from the keyboard and offers each user only what they may
      open or do.
    - @id:hh.search.sidebar
      The sidebar lists Home, Inbox, the entity types with Categories and Assets, and one entry each for Model,
      Data quality, Import & export, Publishing and Settings. Entity types show their configured icons in the
      main sidebar and under Model. Related pages share one entry that opens the first page
      of its group and folds out the others as a list below it: Model holds attributes, entity types, relation types and asset roles,
      Data quality holds the overview, suspicious values and translations, and Publishing holds catalogs & channels,
      deliveries and releases. Import & export is one page. Every page keeps its own address, and an entry lists only the pages the user may see. Entries can be
      folded in and out, and each browser remembers which; the entry holding the current page stays open.
      The whole sidebar can be collapsed to a narrow icon rail with a button at its foot or the `[` key: entries
      show as icons with a dot for waiting items, and grouped entries open their pages in a flyout beside the rail.
      Each browser remembers the choice; narrow screens always show the full sidebar.
    - @id:hh.search.settings-menu
      Settings lists its pages under headings: Workspace, Language & text, People & access, Approvals, Integrations,
      and All workspaces for what reaches beyond the current one. Users see only the headings and pages they have
      access to, and Settings opens on the first of them.
    - @id:hh.search.global
      Products and variants of every type are found by name or any other text value in any language, SKU, GTIN
      or other external identifier, or id. Only values the user may read are matched. Numbers are not searched.

  - @id:hh.catalog
    Users browse, create and edit product records.
    - @id:hh.catalog.list
      Users can list, search and filter records, including by catalog and channel. A channel narrows the list to
      the records of its catalog, and channels are listed below their catalog. Free-text search takes at
      least three characters and matches identifiers and the values shown. A record's main image shows as a small
      thumbnail beside its title, and its primary identifier, or else its id, below it. Values in key attribute columns
      disappear when a change to attribute group membership puts the attribute outside the record's family, and
      return if the family includes the attribute again.

    - @id:hh.catalog.faceted-search
      From the record list, users can narrow records by one or several families, catalog, one or several categories
      (with the categories below them, one category tree at a time; a record matches any of those chosen), being in no category of a tree
      (opened from the category tree), completeness
      for a channel and locale, outdated translations, and attribute values:
      choices for select, multi-select, yes/no and reference attributes (such as a product's brand, named by the
      referenced record's title), and ranges for numbers, measurements and dates. Users
      choose which filters show, both the built-in ones and attributes, from a list, and can reset the choice
      to the default. A hidden filter still shows while it narrows the list.
      A Filters button, which counts all conditions, also the search text, status and channel, opens them in a
      popup that can be docked as a sidebar.
      The shown filters and whether they are docked are remembered per browser and record type. Values can be read in
      one locale and channel. A product matches when it or one of its variants does. Status, family, category and
      choice values show how many records have them, counted with every other filter applied. Filters are kept in
      the URL and in saved views.
      - @id:hh.catalog.faceted-search.conditions
        Users can edit the filters of the list as conditions, with the editor smart categories have, and so also ask
        for any of the conditions, for what a record is not or lacks, for part of a text or a number of values, and for the same field twice. The filters are
        kept when switching between the two, and the panel can be used again when it can show all conditions. A
        filter it cannot show opens as conditions. While all conditions must match, the search box, status and
        channel above the list change their condition, and values show how many records have them.

    - @id:hh.catalog.list-columns
      Users can choose which text, number, date, select and yes/no attributes the record list shows as columns,
      instead of the key attributes. By default the list shows the key attributes except the one that names the
      records and the primary identifier, which are already shown with the record. Completeness, when scored for a channel and locale,
      is shown as a coloured bar with the percentage.

    - @id:hh.catalog.saved-views
      Users can save the list's filters and columns as a named view, private or shared with everyone in the
      workspace. Saved views are listed above the filters with how many each matches, and can be opened in the
      bulk edit grid. Only the maker changes a view; workspace administrators can also delete a shared one.
      Each user sees only the records they may read. A view can hold any filter, also one made through the API.
      - @id:hh.catalog.saved-views.watch
        Users can watch a view and are told in their inbox when records enter or leave it, checked every 15 minutes
        by a background job. The notification counts the records added and removed.

    - @id:hh.catalog.create
      Users with edit rights can create records of any entity type and family, and add them to catalogs as they are
      created.

    - @id:hh.catalog.detail
      Users can view and edit a record's values by attribute group, in the order its entity type gives the groups, for
      a chosen locale, as shared values or for one of the record's catalogs or a channel, with channels listed below the catalog whose content they take over;
      invalid values are reported on the attribute concerned. The channel and locale
      are picked in the bar at the top and are remembered per browser, so the record list and every record open with
      the last ones picked. Saving, proposing and discarding changes sit in a bar at the bottom.

    - @id:hh.catalog.lifecycle
      Users can set a record's status (draft, active, archived), change its family, and delete it, from the record or from
      the row menu in the list. Archived records can be narrowed to those that can be deleted and those waiting to be
      delisted, and restored from the row menu. A record a channel received can be deleted only once it is delisted and
      has stayed archived for the period administrators set under the deletion rules.

    - @id:hh.catalog.variants
      Records can form variant trees with inherited values, a Variants tab that lists the tree as a grid
      (what exists and what is offered but missing, with completeness per channel, override counts, filters, and an
      inspector showing where each value comes from) for creating missing combinations, per-variant
      overrides of overridable attributes, and moving variants between parents. An Inheritance tab on each variant
      shows how every attribute resolves level by level (set, inherited, overridden, missing or not allowed), with a
      filter for overrides and gaps, resetting an override, and links to where a value is defined. An override that is
      meant can be marked as reviewed, with who and when, which leaves it out of the filter and the override counts
      until it or the value it replaces changes. A button in the top bar of a record in a tree, coloured
      for the root, an intermediate level or a leaf, opens the tree to switch to another variant.

    - @id:hh.catalog.merge
      Users who may edit both records can merge two records of the same type that describe the same thing. They pick
      which one survives and which values and assets to keep, and see what will be moved or left behind before
      confirming. Variants with the same axes are merged and the rest move under the survivor, together with
      external identifiers, categories, catalogs, relations, asset links and references from other records. The old
      record's address and id lead to the survivor, and its history is listed there but cannot be restored. A merge
      cannot be undone. Records with different variant definitions cannot be merged.

    - @id:hh.catalog.classification
      Users can assign categories, add relations to other records, and manage external identifiers on a record.

    - @id:hh.catalog.bulk-grid @status:partial
      Users who may edit records can open a record type's records in a spreadsheet-style grid (with all the list's
      filters and chosen columns): records down with their variants indented, attributes across, for a chosen locale
      and catalog or channel. They edit cells in place, paste ranges from a spreadsheet, fill down and find and
      replace over text cells. Values that come from a parent are shown as inherited and attributes owned by another
      source are read-only. Text, number, date, select and yes/no attributes can be edited here; other types are
      edited on the record. The grid opens from the list's selection toolbar, on the records ticked there only, or on
      everything the filters match when all matching records are selected.

    - @id:hh.catalog.bulk-preview
      Edits made in the grid are saved only after a review: the server checks every record with the rules of a real
      save and the review lists, per record, each value before and after and what would be refused. Records that
      pass are saved, each as one version; records that fail stay in the grid with their messages.

    - @id:hh.catalog.bulk-actions
      Users who may edit records can set a value on, or find and replace text across, records ticked in the list or
      grid, or everything the list's filters match, with their variants. The action runs for the locale and channel
      chosen in the list's header or the grid. Set value either replaces existing values or sets only where no value
      shows, so records that display one through a locale or channel fallback are skipped. A preview shows sample
      values before and after and what is skipped, such as values owned by another source. The change runs as a
      background job that tells the user in their inbox when it is done. Values the change policy covers (see
      hh.access.require-proposals) are proposed for review instead; the preview and the finished job show how many.
      - @id:hh.catalog.bulk-actions.ai-fill
        When AI is configured, users can have it fill the empty titles, descriptions and bullet points of the selected
        records for one channel and locale, among the content types configured for the channel. Each content type
        shows how many values are empty, and the total is shown before starting. Users choose whether values that show
        through a fallback count as empty. Existing values are never replaced, and values with an open AI suggestion
        are left out. A preview generates values for a few records, and others on request, without saving anything.
        The run is a background job and its results are AI suggestions for review. Variants of the selected records are
        not filled.
      - @id:hh.catalog.bulk-actions.undo
        All changes of one bulk action can be reviewed together and undone for as long as the job is retained.
        What the action proposed and still waits for approval is withdrawn.
        Undo keeps later edits to each value, even when an edit returns it to what the bulk action wrote.
        When Resume and Undo are requested together for a failed or cancelled run, one request succeeds and the
        other reports a conflict.

    - @id:hh.catalog.task-assignment
      Editors can assign a task for selected products or the products matching the current catalog filters to a
      person or role with edit access to the full selection, found by searching people and roles by name. The Tasks page, opened from the Inbox, shows assignments and their progress.
      Assignees mark each product done or reopen it. Eligible holders of an assigned role share one checklist.
      Creators with edit access and workspace task administrators can reassign or cancel an open task.

    - @id:hh.catalog.product-signals
      A record with channel signals has a Signals tab: per channel, market and kind it shows the latest listing
      status, rating, number of reviews, search rank, return rate or content score, the change since the previous
      report and a trend line for the last 30 days, with the variants below the record listed beside it. The trend
      opens a larger chart, listing status included, for the last 30, 90 or 365 days or any range of dates, where each
      reported value can be read with the pointer or the keyboard. The record
      list can be narrowed to the records whose latest signal in a channel is within a range or has a listing status,
      where a variant's signal counts for its record, and sorted by it, worst value first or last, with the worst value
      shown as a column. Saved views keep the signal filter.

    - @id:hh.catalog.change-requests
      Users who may edit a record can propose edits to its values, categories, relations and asset links. The edits are kept
      as a draft that only the author sees, or submitted for approval, and the record stays as it is meanwhile.
      Changes are checked as for a real save when proposed. The author can edit a draft, withdraw a request, and
      reopen a rejected or withdrawn one as a draft, as long as they may still edit every value on the request. A
      record shows how many changes are proposed for it, and a Changes page lists requests waiting for the user's
      approval, the user's own, or all of them. Record titles in change requests and inbox notifications use
      values the recipient can read, with the record ID as a fallback.

    - @id:hh.catalog.change-approval
      Users who may approve changes for a record, a locale and an attribute group (see hh.access.approve) review a
      submitted request as before and after per value and approve or reject it, with a comment that a rejection
      requires. Applied values retain the proposal author's attribution. The record version and audit log identify
      the approver and any API token used. The request keeps the approval attribution even when no values change.
      A value set by hand that changed since it was proposed is flagged and needs an explicit overwrite. Approvers
      are told of submitted requests and authors of decisions in the inbox.
      - @id:hh.catalog.change-approval.bulk
        Approvers can select up to 100 requests that wait for them, across pages, and approve or reject them
        together. Each is checked by itself, and the result lists which were decided and which failed, with the
        reason. Requests whose values changed since they were proposed stay waiting, to be reviewed one by one.
      - @id:hh.catalog.change-approval.runs
        What a bulk action, an import or a rule (see hh.model.rules.output) proposed is listed as one entry on the
        Changes page. A bulk action or import is announced once to each approver. They review its requests one by one, or approve or reject all of them as a background job. Requests
        whose values changed since stay waiting and are reported.
        Users can also propose category assignments, relations, asset links (including roles, order, visibility,
        channels and localized alt text), catalog membership and external identifiers. Edits across tabs can be
        saved or proposed together. The review shows automatic replacements and stale structural requests must be refreshed and resubmitted by their author.

    - @id:hh.catalog.change-history
      Changes to records are kept, including after a record is deleted.

    - @id:hh.catalog.version-history
      A record's History tab lists its versions, one per change made in one go (for example a create with its first
      values, or a restore). A version shows what it changed in fields, values, catalogs, relations, categories,
      identifiers, asset links and localized alt text, and the list says in words what each version did. A version is
      compared with the saved record, or with another version. Restoring an earlier version, or only one old value from
      it, saves the changes as a new version. Values that the change policy has the user propose cannot be restored
      directly. A version can also be opened read-only, at an address of its own, to see what was set on the record
      itself then; inherited values are not included. A restore puts each asset link back on the asset it had in that version. If
      that asset has since been removed, including by a duplicate merge, the restore fails and changes nothing. Reading
      history needs access to the record. Alt-text changes are shown and counted only at locales the reader can access
      on that record. Restoring needs permission to edit the record.
      Readers with workspace-wide record access also see releases that held the record or its variants in the list,
      with their channel and the version they contain, which version is live in which channels, and for each channel
      that exports the record whether it is live through a release or a delivery, no longer live or not released yet.
      A delivery shows the version it sent, unless it was made before this was recorded. Updates of only the fast
      path, such as price and stock, leave the version as it was.
      The versions and their changes can be filtered by where a change came from (people, ERP and imports, AI, rules)
      and by the name of the field. Changes through an API token count as imports, and what a rule derived from a
      person's edit counts as the rule's.
    - @id:hh.catalog.history-export
      Anyone who can see a record can download its history from the History tab, with the filters set there, as CSV or
      JSON lines. The file holds only what they can read, and names other users only to those who manage members.

    - @id:hh.catalog.audit-log
      Workspace administrators can search and filter a log of who changed what and when, with the old and new value,
      covering attribute, group, entity type, family, variant definition, locale, channel, catalog, category tree and
      category changes (each as a numbered version of its definition), record create, update, move, merge and delete
      (including which catalogs a record is in), value changes, and changes to workspace members and roles. The log
      also shows security events about the workspace's members and API tokens, such as sign-ins, failed sign-ins,
      lockouts and use of a token from a new address. The installation can limit how long changes are kept.
      Value changes are written by the type of their attribute, such as prices with their currency, options by label
      and references by the name of the record or asset, as they are in record history and the merge dialog.
    - @id:hh.catalog.audit-export
      Users who can view the audit log can download it, filtered or for the last 90 days, as CSV or JSON lines.
      Large exports run as a job, and the inbox links to the file when it is ready.
    - @id:hh.access.security-alerts
      Workspace administrators are told in the inbox and by email when a member's sign-in is locked, a used sign-in
      token is presented again or an API token is used from a new address. Each can turn these off.

  - @id:hh.assets
    Each workspace has a library of images, videos and documents.
    - @id:hh.assets.library
      Users can browse the asset library as thumbnails, filter it by kind (image, video, document), search
      it by file name, and sort it by most recently added, largest or most used. A Filters button opens a popup, which can be docked as a sidebar, with
      the other filters (docked or not is remembered per browser): tags, missing alt text, usage rights, possible duplicates and unused assets.

    - @id:hh.assets.upload
      Users with edit rights can upload JPG, PNG, WebP, TIFF, MP4 and PDF files up to a configurable size. Each
      asset records its kind, file name, type, size, image dimensions or video duration, and who uploaded it and
      when; images get a thumbnail immediately, and newly uploaded or replaced videos and PDFs get a frame or
      first-page preview from a background job. The library and the Assets tab show the kind icon until a
      thumbnail is available, and refresh the preview automatically, also while the record has unsaved changes. The
      icon stays when no preview can be made.

    - @id:hh.assets.bulk-link
      Bulk upload and link: users with edit rights can upload and link many files at once by naming them `<identifier>_<role>-<number>`, with an
      identifier from a chosen external system, a chosen separator and a default role for names without one. A preview
      shows the record and role each name matches, where roles can be chosen and files left out, before anything is
      uploaded. Only the roles that the type of each record accepts can be chosen. A file the library already has is
      linked instead of added again, and failures are shown per file.

    - @id:hh.assets.manage
      Users with edit rights can rename and tag an asset, replace its file, and delete it, which removes the file
      from storage. Anyone who can view data can download an asset's file. Files can be kept on disk or in
      S3-compatible storage (AWS S3, R2 and other providers), where downloads can be served directly from the bucket. A file of
      a kind that a role of the asset's links, or the type of a linked record, does not take cannot replace the
      current one.

    - @id:hh.assets.links
      Users with edit rights can link an asset to a record in a role, on any level of its variant tree (model, colour,
      size), and unlink it again. A record's Assets tab groups its assets into images, video and documents, links can
      be reordered within a role and moved to another role, and one asset can be linked to any number of records, such
      as a size chart shared by a family. Files can be uploaded straight from the tab to the current level or a level
      above, choosing a role and level for each file, or picked from the library. When a user replaces the file of an
      asset that other records use too, they are told on how many records it is used and choose to replace it everywhere or
      only on this record, which then gets the file as a new asset with the same role, channels and alt text.

    - @id:hh.assets.reference-fields
      A field of the type asset reference shows the asset it points at by thumbnail (or kind icon) and name. Users can
      search the asset library to pick an asset, replace it and clear the field, when creating or editing a record and
      wherever else a value is entered, such as in bulk edits and rules. A field that is read-only shows only the asset. An asset
      that no longer exists or cannot be loaded is reported, and the stored value is kept until the user changes it.

    - @id:hh.assets.inheritance
      A record inherits the assets linked on the levels above it. A lower level can hide an inherited asset and show it
      again. A level has at most one main image, and a level without its own uses the nearest ancestor's. The tab
      shows which assets a record has once inheritance and hiding are applied. Replacing the file of an inherited asset
      only on this record hides the inherited one there and links the new file on the record.

    - @id:hh.assets.usage
      The asset library shows where each asset is used (record, level and role). Each visible record is labeled
      with a title the user can read or with its record ID if no title is readable. An asset that is still linked
      cannot be deleted. Unused assets can be listed and deleted in bulk. When a user who may delete assets saves an
      unlink that leaves an asset without links to any record, they are offered to delete it, unless it comes from an
      external DAM. The asset is kept unless they confirm.

    - @id:hh.assets.localized
      Assets carry locale-specific text and files.
      - @id:hh.assets.localized.alt-text
        Users with edit rights can write alt text for an image link in each locale, on the level that links the
        image. Readers see alt text only at locales they can access on the record, including inherited links. A locale
        without alt text shows the image's default or the first readable text in its fallback chain as a hint.
      - @id:hh.assets.localized.default-alt-text
        Users with edit rights can give an image a default alt text per locale in the asset library, which every
        link of the image without its own text uses. For the locale and then each
        fallback locale in turn, the link's own text wins over the image's default. Defaults are shown and edited
        only at locales the user can access. Merging a duplicate image keeps the original's defaults and adds those
        it lacks.
      - @id:hh.assets.localized.captions
        A video can have a WebVTT caption file per locale, which can be uploaded, replaced, downloaded and removed.
        The name of the uploaded file is kept, shown and used for the download.
      - @id:hh.assets.localized.versions
        A document can have a PDF language version per locale, such as care instructions in English, Swedish and
        German. The name of the uploaded file is kept, shown and used for the download.
      - @id:hh.assets.localized.missing
        The Assets tab shows, for each image, video and document, which locales lack alt text, captions or language
        versions. An image's default alt text counts. Users limited to some locales can only change those.
      - @id:hh.assets.localized.filter
        The asset library can be limited to images with a link that has no alt text in a chosen locale, neither its own nor
        the image's default, on records the reader can access in that locale.

    - @id:hh.assets.channels
      Assets are delivered per channel.
      - @id:hh.assets.channels.limits
        Users with edit rights can limit a link to some channels, such as a safety sheet for Amazon only or a 360° spin
        for the web shop only. A link without a limit goes to every channel. Changes to the limit are part of the
        record's history, and restoring a link brings back the channels it had. A removed link cannot be restored from a
        version written before limits were kept in history. A channel cannot be deleted while it is the only channel of
        a link.
      - @id:hh.assets.channels.renditions
        Administrators define for each channel the renditions it takes of every image, such as WebP at 2000 px or JPG at
        1200 × 1200 (fitted inside the size or cropped to fill it), and whether videos and documents are sent as files or
        as links. Renditions are generated by a background job after an upload or replacement and when the channel's
        settings change, and are kept in file storage.
      - @id:hh.assets.channels.public-links
        Administrators can give the images of a channel public links that open without signing in, such as for a
        shopping feed or for images in JSON and CSV files. The links are hard to guess, change when an image is rendered again, and stop working when the
        setting is turned off or the rights to the image end.
      - @id:hh.assets.channels.preview
        The Assets tab previews what shoppers see for a record, channel and locale: the assets delivered with their
        renditions, alt text, captions and language versions (with the fallback locale used, and whether alt text is the image's default), and those held back with
        the reason, such as hidden, limited to other channels, expired rights or renditions not generated yet. The
        preview is available at readable locales on the record and uses only readable alt-text fallbacks.
      - @id:hh.assets.channels.rules
        Administrators set rules on the assets a record delivers to a channel: no images, at least or at most some number
        of assets in a role, or a white background on images in a role. Results are shown in the preview and count towards
        the record's completeness for the channel.

    - @id:hh.assets.dam
      Assets in an external DAM can be linked instead of uploaded. It takes a DAM connector from a plugin or from a
      sandboxed bundle a workspace uploads; none for a DAM product is included.
      - @id:hh.assets.dam.link
        Users with edit rights search a connected DAM and link assets from the asset library or a record's Assets tab.
        A linked asset has roles, inheritance and channel delivery like an uploaded one, while its original stays in
        the DAM.
      - @id:hh.assets.dam.sync
        A daily job brings the file, name, tags, licence and expiry of linked assets up to date with the DAM, which
        owns them. An asset the DAM no longer has is kept and marked as missing.

    - @id:hh.assets.rights
      Assets record who may use them and until when.
      - @id:hh.assets.rights.source-licence
        Users with edit rights record an asset's source (uploaded, external DAM, migrated) and licence (owned, licensed,
        unknown), with an optional licence holder and note. New uploads start with an unknown licence.
      - @id:hh.assets.rights.expiry
        An asset can have a last day of use; for a document such as a certificate it is the date it is valid until. An
        asset counts as expiring within 30 days of that day and as expired after it.
      - @id:hh.assets.rights.filter
        The asset library flags assets with expiring, expired or unknown rights and can be limited to each of them.
      - @id:hh.assets.rights.delivery-hold
        An asset whose rights have expired is held back from channel delivery, with the reason shown in the record's
        channel preview, and does not count towards channel asset rules or completeness.
      - @id:hh.assets.rights.notifications
        A daily background job tells users with edit rights in their inbox about assets whose rights expire within 30
        days and about those that expired in the past week, once for each asset and expiry date.

    - @id:hh.assets.requirements
      Administrators can require assets per channel on an entity type or a family: at least a number of images, videos
      or documents in an asset role that takes them. The Assets tab of the entity type and the page of the family show
      them in one grid, role by channel. A family can tighten but not loosen the requirements of its type.
      - @id:hh.assets.requirements.met
        Different assets in the role count, the record's own or inherited, that are delivered to the channel and whose
        rights have not expired.
      - @id:hh.assets.requirements.enforcement
        Each requirement either blocks the record in the channel's readiness, and so keeps it out of releases, or only
        counts towards the "Required assets" quality criterion, which scores the share of all requirements that are met.
        The Readiness tab names the role with how many are linked and needed, and links to the record's assets.
      - @id:hh.assets.requirements.notifications
        The daily background job tells users with edit rights on a record in their inbox when it lacks assets that a
        blocking requirement asks for, once for each record, channel, role and kind.

    - @id:hh.assets.compliance-documents
      Records can be required to carry the documents they need as evidence, such as certificates and test reports.
      - @id:hh.assets.compliance-documents.requirements
        Documents are required as other assets are (see @id:hh.assets.requirements). One counts until its last day of
        use, the date it is valid until.
      - @id:hh.assets.compliance-documents.readiness
        A missing or expired document that blocks keeps the record back from the channel, while one that expires within
        30 days only warns.
      - @id:hh.assets.compliance-documents.notifications
        The daily background job tells users with edit rights on a record in their inbox when a required document is
        missing, expires within 30 days or expired in the past week, once for each record, channel, role and expiry
        date.

    - @id:hh.assets.duplicates
      The library is kept free of copies.
      - @id:hh.assets.duplicates.detect
        Every image gets a perceptual hash, so that the same file and visually similar images, such as a resized or
        recompressed copy, are recognised as duplicates of an older asset. A background job hashes images that were
        uploaded earlier.
      - @id:hh.assets.duplicates.warn
        An upload is never refused, but the uploader is told which asset it is likely a duplicate of, and the asset is
        flagged in the library.
      - @id:hh.assets.duplicates.merge
        A duplicate can be merged into the original when the caller can edit every record whose links or hide settings
        change. Its links move to the original, dropping links the original already has in the same role. Its tags are
        added, as are its captions and language versions in locales where the original has none, and the duplicate is
        deleted. If any affected record is outside the caller’s edit scope, the merge leaves both assets and all links
        intact. The same check applies to sessions and API tokens.
      - @id:hh.assets.duplicates.dismiss
        Users with edit rights can mark an asset as not a duplicate, so that it is not suggested as one again.
      - @id:hh.assets.duplicates.filter
        The asset library can be limited to possible duplicates, with their count.

    - @id:hh.assets.unused
      Assets that no record uses can be found and removed.
      - @id:hh.assets.unused.filter
        The asset library can be limited to unused assets, with their count.
      - @id:hh.assets.unused.bulk-delete
        Users with edit rights can select unused assets and delete them in one step; an asset that has been linked in
        the meantime is kept.

  - @id:hh.ai
    AI proposes values, and a person decides whether they are used.
    - @id:hh.ai.provider-config
      Administrators choose per workspace which model suggests values (OpenAI, an OpenAI-compatible
      endpoint or OpenRouter), with an API key that is stored encrypted and never shown again, a
      model, a temperature and instructions for every suggestion. A workspace without a key of its
      own can use the installation's.
    - @id:hh.ai.suggest
      Users who may edit a text, rich text, number, measurement, yes/no or select value can ask for a
      suggestion on the record page, with instructions of their own. The model is given only what the user may
      read. Nothing changes until the suggestion is accepted.
    - @id:hh.ai.review
      Suggestions are accepted or rejected on the record page, or many at once in the AI suggestions
      view of the Changes page. Accepting replaces a value set by hand or by an earlier suggestion,
      and is refused if the value has changed since unless the user says to replace it anyway, or if
      a rule or import with precedence holds it. A value the change policy covers is sent for approval instead, and
      keeps its AI origin when approved.
    - @id:hh.ai.provenance
      A value from a suggestion shows that it came from AI, who accepted it, the model and what the
      model was given; so does a suggested category or family, before and after it is decided.
    - @id:hh.ai.extract
      Users who may edit a record can have AI read attribute values from the images and PDF documents
      linked to it, from the record or for many selected records in a background job. By default only
      attributes without a value are filled, localizable ones in a chosen locale. Each value found is a
      suggestion that names the file it came from and what in it says so, before and after it is
      accepted. PDFs without a text layer, such as scans, can be read by PDF-capable OpenAI models
      and by OpenRouter, with managed OCR when needed. Providers that cannot read scans report the
      limitation.
    - @id:hh.ai.image-tags
      Users who may edit assets can ask AI to suggest tags for an image, or for many selected images in
      a background job. Suggested tags are accepted or rejected on the asset or in the Suggested tags
      view of the Changes page, and only accepted ones are added.
    - @id:hh.ai.image-alt-text
      Users who may edit a record's images in a locale can ask AI to write the alt text of an image link
      in that locale, in the Assets tab. The suggestion is shown under the field; accepting it fills the
      alt text of the link as an edit saved with the record, like a typed one, and rejecting it discards it. The model is told only what the user may read, and the alt text of the other
      locales keeps the wording consistent.
    - @id:hh.ai.image-default-alt-text
      Users who may edit an image's default alt text in a locale can ask AI to write it in the asset library, for
      the locale chosen at the top of the page, whether or not the image is linked to a record. The suggestion is
      shown under the field; accepting it saves it as the default alt text and rejecting it discards it. The model
      is told the default alt text of the other locales the user may read. Replacing the file drops open suggestions.
    - @id:hh.ai.content-generation
      Administrators configure a tone of voice and character limits for titles, descriptions and bullet points
      per channel, mapping them to localizable, channel-scoped attributes. Users can generate any of those
      content types for a chosen channel and locale from a record or a selection in the catalog, with their
      own instructions, optionally only for missing values. Generation runs in a background job and its
      valid outputs are held as AI value suggestions for review. Empty values can also be filled from the Bulk action
      dialog (see hh.catalog.bulk-actions.ai-fill).
    - @id:hh.ai.classify
      Users who may edit a record can ask AI to suggest categories from a category tree they pick
      (the master taxonomy by default) and a family, on the record's Classification tab or for many
      selected records at once in a background job followed on the Background jobs page. Each suggestion says
      how sure the model is (high, medium or low, with a percentage) and why. Variants are not
      classified, and the family of a tree with a variant definition is not suggested.
      - @id:hh.ai.classify.review
        Suggested categories and families are accepted or rejected on the record, or many at once in
        the AI classifications view of the Changes page, which can be narrowed to medium or high
        confidence and everything shown selected. Accepting a category adds the record to it and
        keeps its other categories; accepting a family changes it, and is refused if the family
        has changed since unless the user says to replace it anyway.
    - @id:hh.ai.model-proposal
      Users who may edit the schema can have AI suggest a data model from a sample file (CSV or Excel): entity
      types, families, attribute groups, attributes with their types and options, and reference entities such as
      brands. What the workspace already has is reused and only added to. Each item can be renamed, changed or left
      out, a preview shows what would be added, and nothing is created until it is confirmed, as a whole or not at
      all. The suggestion is not saved, and no records are created.
      If the planned model or import-source mapping changes after the preview, creation is refused until the updated
      preview is confirmed.
      - @id:hh.ai.model-proposal.import-source
        The columns of the file can be saved as an import source together with the model, to import the file
        with afterwards. Columns that cannot be imported yet, such as references to records that do not exist,
        measurements without a unit and attributes that the family of new records does not have, are listed with
        the reason.

  - @id:hh.comments
    Users discuss a record or one of its values where it is edited.
    - @id:hh.comments.threads
      A thread can be started on a record, or on one value at its locale and channel. The record page shows the
      threads on a Comments tab, with how many are open on the tab and on each value; the comment buttons
      on a value open the tab at that value. Threads follow a record that is merged
      into another.
      - @id:hh.comments.threads.resolve
        Threads can be replied to, resolved and reopened; a reply reopens a resolved thread.
      - @id:hh.comments.threads.value-context
        A thread on a value keeps the value it was started about. The thread card shows it with a "changed since"
        marker when the value is different now, and the context panel shows the current value, its source and who
        changed it after the first comment. For a record in a variant tree it also lists the levels from the model down, marks the one the value is set
        on, and says how many variants take the value from there.
      - @id:hh.comments.threads.target
        A new comment on the Comments tab can be about the record, one of its variants, or a field. A field is
        set with the record it is set on, its locale, and its channel or catalog.
      - @id:hh.comments.threads.variants
        A record's Comments tab also lists the threads on the variants below it, marked with the variant. They are
        counted and filtered as Variant threads, and only those the reader can see are listed.
      - @id:hh.comments.threads.shortcut
        Pressing C on a focused field, when it does not take typed text, opens the Comments tab with a new comment on it.
    - @id:hh.comments.mentions
      Typing `@` offers the people who can see the record or value. Those mentioned get an inbox notification
      that leads to the thread, as do the followers of a thread when someone replies.
    - @id:hh.comments.following
      Whoever starts a thread, writes in it or is mentioned in it follows it. A thread shows its followers, and
      anyone who can see it can follow or unfollow it; an unfollow stays when someone replies again, but a mention
      still tells the person.
    - @id:hh.comments.notification-level
      For each record, users choose what they are told about its comments: all activity (mentions and replies in
      threads they follow), mentions only, or nothing. The panel says what is sent and where. The choice decides
      whether they are told; their notification preferences (`hh.notifications.preferences`) decide whether in the
      inbox, by email or in the digest.
    - @id:hh.comments.access
      Anyone who can see a record or value, viewers included, can read and write its threads; nobody else can.
      API tokens cannot.

  - @id:hh.notifications
    Users are told about things that need their attention.
    - @id:hh.notifications.inbox
      Each user has one Inbox per workspace, a single entry in the sidebar with one count of unread notifications,
      changes awaiting the user, open conflicts and open tasks assigned to them. It lists what needs the user first,
      the changes to approve, conflicts to review and tasks to do, and then what they have been told, by day. It can
      be filtered to comments, changes, conflicts, tasks or system notices, and shows the picked item beside the
      list. A comment is read and answered there, and a change, conflict or task is handled there as on its own
      page: approve or reject a change, settle a conflict, mark the products of a task done. The next item opens
      when one is dealt with. Those pages have no sidebar entry of their own, link back to the inbox and are found
      in the command palette. A notification is marked read when it is opened, and links to what it is about.
    - @id:hh.notifications.preferences
      On their Account page, users choose per workspace and kind of event whether they are told in the app, by email or
      both. Besides mentions, replies, reviews and saved views, they are told when a job they started fails, when the
      outcome of a scheduled delivery of theirs changes, when a recurring publication of theirs is published, skipped or fails, and
      when a channel they watch rejects records or a product does worse in a channel they have been chosen to hear about (see `hh.integration.channel-signal-alerts`).
    - @id:hh.notifications.email
      When email is set up, notifications are emailed in the reader's language with a link to the inbox; by default
      mentions, proposals to review, failed jobs, channel rejections and signal alerts are. Nothing is sent to someone who can no
      longer see what it is about. Plugins can add other delivery channels.
    - @id:hh.notifications.daily-digest
      When email is set up, users can choose per kind of event to get it bundled into one email a day per workspace,
      sent in the early morning (UTC), instead of one email each. A kind of event is emailed as it happens or in
      the digest, not both; the inbox is unaffected. What the reader can no longer see is left out, and a long
      digest lists the first 50 and counts the rest.

  - @id:hh.catalogs
    Catalogs group channels and category trees within a workspace.
    - @id:hh.catalogs.management
      Administrators can create and manage catalogs and assign channels and category trees to them.
      An assigned channel prevents catalog deletion, including when its assignment completes during the delete request.
    - @id:hh.catalogs.overview
      Catalogs and channels share one page. Each catalog shows how many of the workspace's records it holds and the
      country, languages, currencies and size system it is for (or, where it leaves these open, the
      languages and currencies of its channels), beside a card for each channel with its records in scope, valid share, rejections, delivery
      schedule and latest delivery. Channels in no catalog are listed under Global, which is the whole workspace. A
      card opens the page of the channel, with the same figures, its delivery targets and scope, and its settings,
      deliveries, releases, assets, passport and alerts. Counts cover only what the user may see.

    - @id:hh.catalogs.market
      Administrators can say which market a catalog is for: a country, languages, currencies and a size system, all
      optional. Its channels follow the languages and currencies unless they have their own, and each channel shows
      which of the two applies. Before a change is saved, it lists the channels it affects and what they gain and
      lose. The size system is for information; sizes are not converted. Languages fall back as set for the workspace.
    - @id:hh.catalogs.assortment
      Users with edit rights can add a record to any number of catalogs and remove it again. A record shows its catalogs, the record list can be filtered by catalog, and a catalog that still has
      records cannot be deleted. Repeated adds succeed, and only actual membership changes appear in the audit log
      and record history.
      - @id:hh.catalogs.assortment.variant-overrides
        Variants can inherit, explicitly join or be excluded from a catalog. Descendants inherit the nearest
        setting, and each ancestor belongs to the catalog when any of its sellable variants belongs to it.
        Permissions, filtered reads and channel exports use effective membership.
      - @id:hh.catalogs.assortment.rules
        A catalog can be filled by conditions instead of by hand, with one set for each record type that should have
        any; records of other types are still added by hand. The conditions are those of smart categories, and can also ask for
        categories. Products can always or never be included, whatever the conditions say, and variants follow their
        product. The dialog shows how many records match now and how many join and leave on save. Saving moves
        them at once, and records join and leave within a few minutes of a later change, also out of the catalogs of whoever
        made it. Membership counts everywhere like that set by hand, and a record says when it is in a catalog by
        rule. When a catalog gets conditions, products added by hand that do not match leave; filled by hand again, it
        keeps its records. Conditions that lead back to the catalog itself, also through other catalogs, channels or smart categories, are
        refused. When a condition refers to something deleted, the records stay and the catalogs page says which.
        Changes are audited, and conditions are copied between workspaces with the data model.

    - @id:hh.catalogs.scoped-content
      Attributes that vary by channel and catalog can hold a value for one catalog, per locale where localized, which
      all channels of the catalog use in exports, releases, feeds and completeness. A value set for the channel itself
      comes first and the shared value last. A channel moved to another catalog takes over that catalog's content, and
      a catalog that values are set for cannot be deleted. A rule can set a default for a whole catalog (see
      hh.model.rules.catalog-defaults).

    - @id:hh.catalogs.derived-workspaces
      A workspace can publish records to another workspace, with the data model, variant parents and referenced records
      they need: those that match the search of a record list or follow a shared saved view, or only selected ones. The
      dialog shows the criteria in words, how many records match and what comes along. The criteria can be edited there
      and later on the publication, for a saved view as a copy. The publication keeps its
      criteria, and each new version holds what matches then. Records that stop matching stay in the receiving workspace
      as last received, unless the publication is set to withdraw them. The preview shows what is new, changed, left and
      withdrawn since the last version. The receiving workspace accepts the offer, and applies new versions automatically or after a
      preview. Publishing again updates the same records and leaves local edits, local-only records and assortment in
      place. A withdrawn record is archived in the receiving workspace with its edits and history, and comes back when it
      is published again. Each workspace manages its own roles. The images and documents of published records come with
      them, with their roles, alt text (including defaults) and captions; publishing again updates them without undoing local changes, and
      never deletes an asset. Relations between published records come along. The receiving workspace can map the
      publisher's category trees, channels and catalogs to its own to receive placements and their content, creating
      missing categories. Publishing again leaves relations, placements and content added there in place.
      Family changes and variant moves carry over while preserving structural choices made locally. Both previews
      name structural changes, and failed changes are reported per record.

    - @id:hh.catalogs.recurring-publications
      A workspace publication can make new versions on a schedule, set on its card: every day, on chosen weekdays or at
      an interval. A run is skipped when nothing changed since the last version, unless it is set to run anyway, and
      fails visibly when the other workspace has declined or disconnected. Versions are applied automatically or wait,
      as the receiving workspace has chosen. It can be paused, resumed, run at once, edited or deleted, and shows
      the next run and every earlier outcome. Times are entered in the user's time zone and kept in UTC. Runs act as
      whoever saved the schedule last; when that person may no longer publish, it is paused and workspace administrators
      are told. The owner is told in their inbox when a run is published, skipped or fails.

  - @id:hh.suppliers
    Outside suppliers deliver and correct product data themselves in a limited portal.
    - @id:hh.suppliers.management
      Workspace administrators set up suppliers (a name and a code that names the source `supplier:<code>`), assign
      the records each is responsible for, and invite its people by email. A supplier's people have no access to the
      workspace itself, only to the portal.

    - @id:hh.suppliers.data-requests
      The team asks a supplier for values: a data request names the attributes (and locales) asked for, the records,
      a due date and instructions. A CSV file template with a row per record can be downloaded, and a request can be
      closed. Progress shows how many records were sent and how many were rejected.

    - @id:hh.suppliers.portal
      People of a supplier sign in to a portal that shows only their own requests, records and the values asked for.
      Values are checked while typed, and are sent per record for review as change requests, so nothing is applied
      before someone approves it. A rejected record comes back with the reason and can be corrected and sent again.
      - @id:hh.suppliers.portal.file-upload
        Suppliers can download a request template, fill it in as CSV or Excel and preview the rows and their errors.
        Only the supplier's requested records, attributes and locales can be submitted. Valid rows can be sent together
        for review as change requests, and empty cells are skipped.

  - @id:hh.integration
    Product data can be exchanged with other systems.
    - @id:hh.integration.rest-api
      Everything can be done through a REST API, which the web app also uses. An OpenAPI document generated from the
      API's contracts describes every operation and who may call it. It is served by the server and published in the
      repository, where CI keeps the copy current. The conventions (authentication, errors, paging, bulk use and
      keeping another system in sync) are documented.

    - @id:hh.integration.product-passport @status:partial
      A channel can publish a digital product passport for its records: the attributes the channel maps are the
      passport's data, and what a record still lacks (required attributes and documents) is shown as its readiness
      for the channel. With public pages turned on, anyone with the link of a record can open its passport as a page
      and as JSON without signing in; archived records and records outside the channel have none. Ready-made
      attribute sets are provided for batteries, not yet for the EU's other product groups.
      - @id:hh.integration.product-passport.battery-template @status:partial
        An administrator can create a battery passport channel from a template, after a preview: the attributes for
        the public data of the EU Battery Regulation and, when chosen, its restricted data, a family with its own
        requirements for each chosen battery category (electric vehicle, light means of transport, industrial) and
        the field names of the passport. The passport is of the battery model: passports of individual batteries, their own data
        (such as state of health and charging cycles) and registration in the EU registry are not provided.
      - @id:hh.integration.product-passport.restricted-access @status:partial
        Each attribute of a passport channel can be restricted, which keeps it off the public page and its data. An
        administrator gives a reader (such as a repairer, a recycler, the purchaser or an authority) an access code
        that opens what that kind of reader is entitled to, on the page and as data. Codes expire, can be limited to
        records and can be revoked. Who sees what follows a draft EU act that is not adopted yet.

    - @id:hh.integration.digital-link @status:partial
      A passport channel names the attributes that hold a record's GTIN, batch and serial number, and each record
      with a valid GTIN gets a GS1 Digital Link built from them. Links of a public passport resolve to the record's
      passport page or to a target URL the channel configures, which can use the GTIN, batch, serial and record in
      its address. QR codes of the links are downloaded as SVG for one record through the API, or all at once as a
      ZIP from the passport settings; records without a valid GTIN are listed in the ZIP.
      Links with a batch or serial number that the record does not hold are accepted too, so that the target can serve
      what is specific to an item; HyllaHQ does not store them. A download button on the record page is not yet provided.

    - @id:hh.integration.mcp
      AI agents can connect to a workspace's MCP server with an API token to read the model, search and read
      records, and propose new values for existing records, which a person approves. What the token may see and
      propose limits the agent too. Agents can search by the same conditions as people, such as records without a
      brand or outside a category, naming attributes, families and categories by code.

    - @id:hh.integration.bulk-read
      Other systems can read the whole catalogue page by page, or many records at once by id or external identifier:
      each record with its identifiers, catalogs and the values it sets itself, optionally narrowed to some locales.
      A catalog filter includes the records at every level that effectively belong to that catalog.
      A reader sees only what it may, and gets the change feed position to follow changes from after the read.

    - @id:hh.integration.bmecat-import
      Users who can edit records can import a BMEcat 2005 catalog with the mapping of a saved import source: each
      article is a record with the fields it names (article number, descriptions, EAN, manufacturer, price, image and
      document links). An article's ETIM class is placed in the ETIM tree and gives the record the class's family, and
      its ETIM features fill the attributes made when the class was activated; features without an attribute are
      reported. Articles marked delete are skipped. Values the change policy covers are proposed for review, as in
      hh.integration.csv-import. @status:partial

    - @id:hh.integration.gdsn-exchange @status:partial
      A delivery target can send a channel's records to a GDSN data pool as GS1 XML 3.1, with their GPC
      brick and, from a relation with a quantity, their packaging hierarchy. Items are validated before
      they are sent, only new and changed ones are sent, and archived records are discontinued. The
      pool's and the recipients' responses are uploaded or fetched over SFTP, shown per record, and
      rejections keep the record from being ready. Releases, rollback and AS2 are not supported, and no
      data pool has certified the messages.

    - @id:hh.integration.amazon-listings @status:partial
      A channel can be listed on Amazon through the Selling Partner API (not yet verified against Amazon). Each
      product type is chosen by browse node and filled from channel fields, checked against Amazon's schema before
      sending, with variant families as parent and child listings. Deliveries send only what changed, update price and
      stock on their own, and delete archived records. Price and stock can also be updated every 5 minutes between
      full deliveries. What Amazon refuses or later finds shows as rejections on the
      attribute, with each record's ASIN, status and listing status. A target can follow releases instead of live
      data: the pre-check holds back what Amazon would not take, the frozen values are sent, listings keep the price and
      stock that updates have sent, and what Amazon refuses or later finds shows on the release. Rollback is not supported.

    - @id:hh.integration.bulk-write
      Other systems can create and update up to 500 records and their values in one call, matching records by id or
      external identifier and creating those that do not exist yet, variants included. Each record is saved on its own
      as one version, so one that fails is reported with its errors per value while the others are saved; values that
      did not change are skipped, so the same call can be sent again safely. A call can be a dry run, which runs every
      check and reports each value before and after but saves nothing.

    - @id:hh.integration.channel-export
      A channel exports records the caller can see in its assigned catalog, or across the workspace if it has no
      catalog. The export uses each record's effective catalog membership and is flattened to the channel's
      syndication level. As JSON it also holds each record's places in the channel's navigation trees. A channel that
      requires a category leaves out records without one, and its deliveries report them as rejected.

    - @id:hh.integration.channel-transformations
      Administrators can reshape what a channel's export holds: rename attributes, replace values of select,
      multi-select, boolean and text attributes with the channel's own, convert measurements to a chosen unit, and
      compose titles and text from attribute values with templates. Templates can read and join lists and be limited
      in length, as those of rules can. Value maps and templates can be overridden per locale.
      This applies to all that the channel sends; each delivery target chooses which fields to send and names its own
      columns. Its page tells what each column is made from, and marks one of which the field is gone. When a field
      gets another name, or an attribute is mapped or no longer mapped, the columns, rules and price and stock updates
      of the targets follow, also for products sent before. Removing a field tells which targets use it, also in a
      template of a column.

    - @id:hh.integration.channel-deliveries
      Administrators save delivery targets on a channel that send its shaped export, as JSON or CSV, to a
      downloadable file, an HTTP endpoint (signed POST), an S3 bucket or an SFTP server. A target is made in steps
      (destination, updates, review) that show which columns the file starts with and which required attributes have no
      source, or as a copy of another for a new
      language, without its credentials. Its page shows its destination and how it is updated, each edited on its own,
      its file and rules, and its history with status, record count, errors, rejected records and files, which can be
      limited to failed deliveries. It is updated automatically (see `hh.integration.live-deliveries`), by hand with
      Deliver now or through the API, or by releases. Targets are delivered to, paused, resumed, copied and deleted there, or from
      the menu of each target in the lists. A target
      takes one language. The Deliveries page lists the targets of all channels, with how each is updated and how the
      last delivery went. It counts those that need attention, also as required attributes have no source, follow releases or are paused, and can be limited to
      these, to a catalog or a way of updating, and searched by target and channel. A delivery holds what the user who saved the target can see and
      stops if that user is deactivated; credentials are stored encrypted and never shown again.

    - @id:hh.integration.catalog-page
      Each catalog has a page, opened from Catalogs & channels and from the breadcrumb of its channels. It shows how
      many records the catalog holds and opens them in the record list, the attributes that can have a value for one
      catalog with how many records have one of their own, the defaults that rules set for the catalog with how many
      records have them, and the channels of the catalog. Administrators set and edit a default from there. For each
      channel and language it shows how many
      records have everything the channel requires, and opens the products that do not. Only what the user may see is
      counted. Administrators edit and delete the catalog and add channels to it there.

    - @id:hh.integration.channel-pause
      A channel can be paused through the API and resumed from its page, without changing which targets are paused. While
      it is paused nothing is sent to any of its targets: no scheduled deliveries, price and stock updates, releases,
      rollbacks or removals of archived records, and Deliver now is refused. A delivery that is already running
      finishes. The page and the channel overview show since when it is paused and by whom, and the page what is
      waiting. When it is resumed, live data is sent once, as it is then, archived records are taken off, and the
      releases that waited are sent, oldest first. A release that only waits for the channel can still be cancelled.
      Pausing and resuming are in the audit log.

    - @id:hh.integration.channel-runs
      A channel's page has three tabs: an overview, its products and content, and its delivery targets. The last
      also lists the recent deliveries to all of them, of live data, releases, price and stock updates
      and removals, with status, records and time, and opens the report of rejected records. Through the
      API all enabled targets that follow live data can be sent to at once, with those left out and why. The page
      also shows, for each language, which release or rollback is live and which one is next, with its time.
      Breadcrumbs on the pages of catalogs, channels and delivery targets lead back up, to the tab of the channel that
      was last open; those of a release lead back to the list of the channel it was limited to.

    - @id:hh.integration.channel-watch
      Anyone who can see a channel's releases can watch it from the menu of its page. They are then told in their inbox
      when it rejects records, when a scheduled delivery to it ends differently than before, and when a rollback ends.

    - @id:hh.integration.delivery-target-source
      Each delivery target follows either live data or releases, chosen when it is made, so a scheduled delivery
      never replaces what was released. All but GDSN targets can follow releases. One channel can have targets of both kinds. The channel page shows how each
      is updated, and targets that cannot take a release are shown as unavailable, with the reason, when one is made.
      Existing targets that have had both, or neither, are listed on the Channels page until an administrator chooses;
      the choice says what happens next and is in the audit log.

    - @id:hh.integration.delivery-templates
      Administrators can choose the columns or fields of a delivery target's CSV or JSON file: their names and order,
      filled from the channel's shaped export, the record id, the variant level or a fixed text. JSON names with dots
      make nested objects. Without a layout of its own, a target sends the whole export, with attributes that the channel
      has not named under their code. Columns are dragged or moved
      with buttons, show the rule their values are checked for, and are suggested from the fields of the channel that
      the format knows and the file lacks. A column of a link can hold only its name, identifier, URL or id, and a column can hold the assets
      of a record. A column whose field the channel no longer has is marked, and can be removed.

    - @id:hh.integration.delivery-templates.column-templates
      A column of any delivery target with a file layout can be a text of several channel fields, such as a shopping
      title, without adding a field to the channel. It has the syntax of channel templates, with optional parts, list
      items, table cells, joins and a maximum length, and uses the values as the channel sends them, with labels of
      options, names of linked records and URLs of images. The editor offers the fields, shows what is sent for a few
      records, and says where a template cannot be read. The text can have a validation rule of its own, and counts as
      a source for a required attribute. It follows renamed fields, and a column that reads a removed one is marked.
      Records are sent again when the text changes, price and stock updates include it, releases and rollbacks use
      the values as captured, and a copied target keeps it.

    - @id:hh.integration.required-attributes
      The file layout of Google Shopping, Google Merchant Center, OpenAI, BMEcat and GDSN targets always shows the
      attributes that the format requires, where each gets its value from, and how many have none, before anything is
      delivered. Fields of the channel with a name that the format knows are chosen from the start. What HyllaHQ
      fills in by itself, such as the record id, main image, variant group and category, is shown as the source.
      Attributes that only some products need say when they are required. A required attribute without a chosen source
      takes a field that gets its name in the channel later; other such fields are suggested.
      A target can be saved without all sources, but Deliver now, and turning on or resuming automatic updates, wait
      until every attribute that all products need has one. The target, its menu, the lists and the steps of making one
      say which or how many are missing, with a way to the file layout. The pre-check of a release tells it once for the target.

    - @id:hh.integration.delivery-links
      Links to records and images can be used by the receiver of a JSON or CSV file, and in the channel export, without
      looking up ids. A linked record is sent with its name, in the language of the target, and its primary identifier,
      and an image with a URL when the channel has public image links; other assets are sent as ids. In CSV the name or
      URL is in the cell, and several links are in one cell in order. Records that the owner of the target cannot see are
      left out. When a linked record gets another name, or an image another URL, the records that link to it are sent
      again. Releases and rollbacks send links as they were captured. Formats with set names, such as Google Shopping,
      are sent ids, except in the template of a column.

    - @id:hh.integration.delivery-assets
      A JSON or CSV delivery target can send the assets of each record, its own and inherited, as the channel delivers
      them: with role, order, name, alt text in the language of the target and, when the channel has public image links,
      a URL for each rendition of an image. CSV files have columns for each asset role. In a file layout of its own, a
      column can hold the assets of a role or kind, all or only the first, and only their URL, name, alt text or id.
      A change of the assets sends the record again, and releases and rollbacks send assets as they were captured.

    - @id:hh.integration.delivery-asset-files
      A JSON or CSV delivery target that uses SFTP, S3 or a local folder can upload the files of the assets to a folder
      beside the data file, which refers to them by path: the channel's renditions of images, and videos and documents
      when the channel sends them as files, documents in the language of the target. The files are in place before the
      data file, and only those the target lacks are uploaded. A file that fails holds back only the records that refer to it,
      and an interrupted upload goes on where it stopped. Delivery history shows how many files were uploaded, were there
      already or failed, and their size. Administrators can have all files uploaded again. Files that are no longer used
      are not deleted at the receiver.

    - @id:hh.integration.delivery-validation
      Administrators can set rules on a delivery target for required fields, value types, maximum text length and
      allowed values. Manual and scheduled deliveries and release sends check the shaped export and hold back records
      that fail a rule, or a check that blocks the channel (see hh.model.rules.checks), whose message is the reason. If
      all records fail, the delivery fails without sending a file. Authorized users can see the
      count and a report of rejected records with each field and reason in delivery history.

    - @id:hh.integration.price-stock-updates
      Administrators can choose fields of a JSON or CSV delivery target, such as price and stock, whose changes are
      sent every 5 minutes between full deliveries over HTTP, S3 or SFTP. An update holds only the changed records the
      target already has, with their chosen fields, the columns whose template reads those, and the fields that identify them. An Amazon target can have its
      price, stock or both patched on the listings in the same way. Updates start after a full
      delivery, follow the target's rules for those fields, and show in its delivery history. A rollback leaves the
      price and stock as they are. A target that is sent only changes has no need of them (see
      `hh.integration.changes-deliveries`).

    - @id:hh.integration.changes-deliveries
      Administrators can have a JSON or CSV delivery target that follows live data sent only changes over HTTP, S3 or
      SFTP: everything once, and then one file with the records that are new or changed, whole, and those to take off.
      Nothing is sent when nothing changed for the target. A delivery that failed is made up for by the next. Everything
      is sent again when the destination or layout changes or a field in the file gets another name, which is told
      before it is saved, or when someone asks for it. Delivery history tells which kind each delivery was, and how many
      records were sent and removed. Such a target has no price and stock updates of their own. It can be sent
      everything at regular times too (see `hh.integration.scheduled-full-deliveries`).

    - @id:hh.integration.scheduled-full-deliveries
      A delivery target that is kept up to date by itself with only changes can also have a schedule for full
      deliveries, such as every Sunday at 03:00, so that a receiver that missed something is put right. It is off by
      default. Everything is sent then, even if nothing changed; when both are due only the full delivery is sent, and one
      that comes due during another delivery follows it. The target shows when the next full delivery is, and its
      history tells the two apart. Pausing the target or the channel pauses both schedules.

    - @id:hh.integration.openai-feed
      A delivery target can write an OpenAI commerce product feed (JSON Lines) for AI shopping agents, from the
      values named as OpenAI names them or from the target's layout. Variants are grouped and described by their
      variant options. Records that miss what the schema requires are held back and reported, also in a release's
      pre-check. Every file is a full snapshot, in which a release updates its own products and a
      rollback puts back what it held before. A schedule can send it as often as every 5 minutes.

    - @id:hh.integration.bmecat-export
      A delivery target can write a BMEcat 2005 catalog (XML), from the values named as BMEcat names them or laid out
      field by field. Records carry their ETIM class and the features of the class, with units and value codes, when
      an ETIM tree classifies the channel. Records that lack what BMEcat requires, such as an article number,
      description, order unit or price, or break its limits, are held back and reported, also in a release's
      pre-check. Each file holds the whole catalog, in which a release updates its own products and a
      rollback puts back what it held before. @status:partial

    - @id:hh.integration.shopping-feed
      A delivery target can write a Google Shopping product feed (XML), from the values named as Google names them or
      laid out column by column, with variants grouped and the record's images linked. Records that lack what Google
      requires or break its limits are held back and reported, also in a release's pre-check. Each file holds the whole
      feed, in which a release updates its own products and a rollback puts back what it held before. The feed also carries the attributes Google's Universal
      Commerce Protocol and conversational shopping read, such as checkout eligibility, variant options, questions
      and answers, related products and consumer notices.

    - @id:hh.integration.merchant-api @status:partial
      A delivery target can push a channel's products straight into a Google Merchant Center account through the
      Merchant API (not yet verified against Google), signing in with a service account whose key is stored like other
      delivery credentials. Products are laid out as for the Shopping feed and checked before sending; each delivery
      puts every product in the chosen data source, and Google's reason for each product it refuses shows in the
      delivery history. Google is asked every 15 minutes how the products stand: what it disapproves shows as
      rejections on the attribute and in the delivery history until it clears, with each record's Merchant Center
      status. Archived records are deleted from Merchant Center. A target can follow
      releases instead of live data: the pre-check holds back what lacks what Google requires, the frozen values are sent
      and renewed every week so that Google keeps the products, and what Google refuses or disapproves shows on the
      release. Rollback is not supported.

    - @id:hh.integration.product-structured-data
      A storefront can fetch Schema.org JSON-LD for a root product through a channel's API. The markup uses the
      channel's mapped and templated fields, locale, currencies, publicly delivered images and the caller's access.
      Products with variants at the channel's syndication level form a ProductGroup with the exported variants and
      their mapped axes.

    - @id:hh.integration.channel-releases
      A channel release is what a release (see `hh.integration.workspace-releases`) froze for one channel and locale.
      Administrators with workspace-wide record access can create a release from what the
      record list is searching for, from a saved view, or from only the checked products. The dialog shows the
      criteria in words and how many records match now, and the criteria can be edited there; of a saved view a copy
      is edited, and the view is otherwise followed. They can also be edited on a release that is not yet captured,
      which is then checked again. The release keeps its criteria and finds the records when its
      job runs, follows later changes to a saved view until then, and can be opened to see the criteria used, or the
      records it was made from. It fails, saying why, when its criteria refer to something that has been deleted. Completeness and readiness criteria are always those of the release's own channel and locale, and a
      release can be limited to records without blocking readiness issues, which it checks again as it runs. A background job captures the shaped channel export of
      eligible active records and variants as it starts. The release shows when it was captured, the export count and
      how many selected products were excluded. Later edits to records or the channel do not change the release.
      Administrators can manually send a ready release to a matching delivery target that follows releases, and see it in the
      target's delivery history. A release can publish immediately,
      at a set time or after pending product reviews finish. A pre-check shows channel and target blockers, and
      publishers can fix or exclude products. Each selected target sends its eligible part of the frozen export.
      Release details show deliveries. A release from before changes were kept per target (see
      `hh.integration.releases-page`) can be compared with the previous published snapshot for the channel and locale.
      A snapshot without a delivery plan is still made for one channel and locale.

    - @id:hh.integration.workspace-releases
      A release belongs to the workspace, has a number (r1, r2, …), and goes to delivery targets of one or more
      channels with one selection, one time and one sign-off. Its channels and locales follow from the targets, and
      all of them are frozen at the same moment, when it is confirmed or when the reviews it waits for finish. A
      product that is not in the catalog of a channel, or is blocked there, is left out of that channel only and
      reported. The two are kept apart: what a channel does not offer is not counted as blocked. When some targets fail the release shows as partly delivered, and what was frozen can be sent to
      them again, unless they were sent something else since. A new release can be made from an existing one, with
      its products or criteria, targets and settings.

    - @id:hh.integration.releases-page
      The Releases page shows what is to be sent next and what was sent last, and lists the releases with number,
      name, status, time, products, changed products, channels, targets, problems and who made them. The list is
      divided into upcoming, published and rolled back releases with how many there are of each, and can be searched
      by name or number and limited to a period, a channel or a delivery target. A release that was undone, at least
      in part, says so and links to the rollback. A release has a page of its own with its products, one delivery plan with every target, its channel with how many products go there and why others do
      not, what is sent and its status, what is
      held back from any channel in one list, with the channel, a link to the record and a way to exclude the
      product, and what changes compared with what each target held before, by product, which can be searched and limited to what
      is added, changed or removed. It also tells who has to sign the release off, or who did and when. The criteria and the
      settings of a release are on a tab of their own. Administrators can plan a
      release there from criteria or a saved view, with how many products match at each chosen target, beside a preview of its products, channels, blockers and who has
      to sign it off; the rules of the targets are checked once it is made. Once sent, it lists what
      Amazon or Google refused or later disapproved. A channel's page lists the latest
      releases that include it. Links in the inbox, delivery history and the history of records open the
      release. Members with workspace-wide record access who may not publish see the pages without the actions.

    - @id:hh.integration.release-changes
      A release updates its own products on each target and leaves the rest of what the target holds, also in feeds
      that are sent as complete files. Publishers choose whether it sends its products or takes them off the targets,
      and whether everything in it is sent or only what changed for each target, so a target that missed a release
      catches up. A target that holds nothing yet can be sent all the channel publishes. Before confirming they see
      per target how many records are sent, unchanged, taken off and held afterwards. When another release reaches a
      target first, a waiting release has to be checked for all its channels, confirmed and signed off again, and its creator is told in
      their inbox. Image links in what was released keep working when the images are rendered again.

    - @id:hh.integration.live-deliveries
      A delivery target can be kept up to date by itself: administrators choose on the target which products it is sent
      and how often, every day, on chosen weekdays or at an interval of at least five minutes, and can switch between
      that and delivering by hand. It is sent everything its channel publishes, or only what matches criteria or a saved
      view at the time, also when it is delivered to by hand. How many of the products of the channel match is shown
      before it is saved. Completeness and readiness are those of the channel in the language of the target. Products
      that no longer match are taken off the target, or left there if so chosen; when nothing matches, it is left as it
      is. It is sent everything each time or only changes (see `hh.integration.changes-deliveries`), and skipped while nothing
      changed, unless it is set to be sent everything anyway. Its next run is shown, and what every
      earlier one did. Changes, pausing and resuming are in the audit log. Runs act as whoever last chose the schedule or
      products; when that person may no longer publish, it is paused until someone else resumes it. The owner and those
      who watch the channel are told in their inbox on the first run and when the outcome changes. A target that loses
      the source of an attribute its format requires stays automatic, and its runs fail with that reason (see
      `hh.integration.required-attributes`).

    - @id:hh.integration.release-signoff
      A workspace policy, set under Settings, can require another member with a designated role to approve the frozen export and its
      delivery plan, for every release or above a product count, in which a product that goes to several channels counts
      once. One sign-off covers all channels of a release, and is needed again before it is sent to a failed target that was edited. The release records who approved it and when. Members
      who may approve are told in their inbox when a release waits for them.

    - @id:hh.integration.release-rollback [partial]
      Administrators can roll back a published release on all its channels at once, or on chosen channels, targets or
      products. One preview shows per channel and target what is restored, what is unpublished, and what cannot be
      rolled back and why; that is left as it is while the rest goes back. A rollback is one new release with one
      reason and one sign-off, shown in the list of releases with the release it undoes, and leaves prior releases and
      catalog drafts as they are. Feeds are sent again as they were, with nothing to set up; JSON and CSV targets opt
      in to rollback tracking. Price and stock stay as the target holds them. A target that fails does not stop the
      others and can be tried again. Those who watch any of the channels are told the outcome once in their inbox.
      Releases that took products off cannot be rolled back, and neither can what went to Amazon or Merchant Center.

    - @id:hh.integration.channel-readiness
      A record's Readiness tab shows, for each channel, what keeps it back and what warns, per locale and for every
      record the channel is sent at its syndication level: required values that are missing (a value a fallback locale
      supplies only warns), a required category that is missing, values that break a rule, checks that fail (see hh.model.rules.checks), missing alt text, asset rules that are not met, required
      images, videos and documents that are missing or expired, components of a bundle or kit (a relation of an acyclic type) that are
      archived, and rejections the channel reported. The archive dialog warns about the bundles and kits that hold the
      record. Issues shared by several variants are listed once, each links to where it is fixed, and a
      colour × size grid or list shows which variants are ready. A preview shows what the channel receives of a chosen
      variant and locale, exactly as its export holds it. Delivery targets whose own criteria leave the product out are
      named, with a link to each.
      - @id:hh.integration.channel-readiness.filter
        The record list can be limited to the records that are ready for a channel and locale, or to those that are
        not, and saved views keep the filter. A record counts with the variants the channel is sent, whatever its
        status, and one outside the channel's catalog is in neither. Readiness is kept up to date in the background
        when values, rules, assets, documents, categories, components or rejections change or an asset expires, so
        the list can be a moment behind.

    - @id:hh.integration.channel-rejections
      A channel or connector reports through the API what the channel refused of a record (by id or external
      identifier, with locale, field, code and reason). A rejection blocks the record in the channel's readiness until
      a new report replaces it or a user with edit rights dismisses it.

    - @id:hh.integration.channel-signals
      A channel or connector reports through the API how records do there: listing status, rating, number of
      reviews, search rank, return rate and content score, per record (by id or external identifier), locale and
      date. Signals that match no record are reported back. Each record keeps its history, which is read through the
      API and shown on the record (see `hh.catalog.product-signals`), for a retention period the deployment sets.

    - @id:hh.integration.channel-signal-alerts
      Administrators set alerts per channel: a signal, optionally one market, the point where it counts as a problem
      (a value past a threshold, a drop by a percentage or a number of search rank places from the previous value, or
      listing statuses) and the people to tell. When a record's latest signal crosses into the problem, they are told
      in the inbox, with a link to the record's Signals tab and, for a drop, the value before. A record is told about
      once, and again only after it has recovered (after a drop, come back within the limit of the value before it)
      and crossed anew; many records crossing in one report give one notification. Alerts can be paused.

    - @id:hh.integration.external-identifiers
      Records can carry identifiers from external systems (ERP, GTIN, supplier SKU) that are unique per system. Only the
      identifier types of the record's entity type can be used.

    - @id:hh.integration.identifier-types
      Administrators define per entity type which external identifiers its records can have, each with a code, a label
      and a format (any text, digits only, or a GTIN with a correct check digit). Others are refused by hand, through
      the API and in imports. They see how many and which records use a type, and can remove it once none do.

    - @id:hh.integration.import-export-page
      Importing, exporting, the import sources and the history of imports and exports are tabs of one Import & export
      page. Each user sees the tabs they may use, and a started import or export is followed in the history.

    - @id:hh.integration.csv-import
      Users can upload a CSV file or an Excel workbook (.xlsx, choosing the sheet and the row with the column names),
      whose format, or that of a BMEcat catalog, is detected from the file,
      map its columns to attributes with a locale and channel, match rows to existing records
      by an external identifier and import the values as a background job. Each row becomes one version in the record's
      history with the source `import`; empty cells and unchanged values are skipped, values set by hand are kept, and
      rows that fail are reported per record without stopping the rest. Progress shows the rows changed, unchanged and
      failed. Values the change policy covers are proposed for review as values of the source, which the user sees per
      column before starting; a user who must propose everything creates no records and sets no categories, relations
      or assets by import.

    - @id:hh.integration.import-sources
      Users can save the mapping of an upstream system as an import source, reuse it for later files, and write its values
      as that system's own source (`import:<code>`), so an import replaces only what the system set before and values set
      by hand are kept; the attribute's ownership policy decides which of them is shown, and a change to a value set by
      hand is raised as a conflict to review. An empty cell removes the source's own value. Administrators list, create, edit and delete sources
      under Import & export, naming the columns by hand or saving the mapping of an imported file, and changes to them are recorded in the audit log.

    - @id:hh.integration.conflict-review
      When an import changes a value to something other than the value set by hand at the same place, a conflict is
      raised, so no manual enrichment is overwritten unseen, even where the import owns the attribute and its value is
      shown. Users review open conflicts on a Conflicts page, listed under Inbox, which counts them, and linked from the import that
      raised them, or from the value in the record editor. For each they can use the upstream value (the value set by
      hand is set aside), keep their own (the upstream value is rejected until the source sends a different one), or
      dismiss it and let precedence decide. Using the upstream value is refused, with the reason and nothing
      changed, when source precedence would then show a different value. Further changes update an open conflict, one
      that no longer holds closes by itself, and each decision, including a dismissal, is recorded in the record's
      history and the audit log. A decision on values that have changed since they were shown is refused, to be reviewed
      again. Reviewing requires the right to edit the value.

    - @id:hh.integration.delta-sync
      An import skips each row that is unchanged since its source last applied it, and applies only the values that
      changed in the others, without leaving empty versions. Changing the mapping, or asking to apply every row, applies
      all rows again, and rows that failed are tried again on the next import.

    - @id:hh.integration.import-value-maps
      An import column can translate upstream codes to the options of a select attribute, and read references as
      identifiers in an external system. A code missing from the map or a reference to an unknown record is reported on its
      record while the rest of the row applies.

    - @id:hh.integration.import-create-records
      An import source can create a record, of a chosen type and family and in chosen catalogs, for a row whose identifier
      no record has, with the identifier attached. A user limited to catalogs can only create records in their own.

    - @id:hh.integration.import-categories
      A column of an import can place records in the categories of a chosen tree, with category codes separated by `|`.
      Placements are only added, repeated imports add nothing, and a code the tree lacks is reported on its row while
      the rest of the row applies.

    - @id:hh.integration.import-relations
      A column of an import can relate records of a chosen relation type to records named by external identifier, with
      this record as the source or the target. Relations the type does not allow are refused, existing ones are kept,
      and identifiers no record has are reported per row.

    - @id:hh.integration.import-variants
      A column of an import can name the parent of each row by external identifier. A row that creates a record makes
      it a variant under that parent, with its axis values from the mapped axis columns, so a whole variant tree can be
      imported; parents must come earlier in the file or exist already. A record that already exists is never moved to
      another parent, and unresolved parents are reported per row.

    - @id:hh.assets.import-urls
      A column of an import can give the URLs of files to link on each record in a chosen asset role, separated by
      `|`. After the values are imported, a background job fetches the files, reuses those the library already has and
      links them; it reports failures per row and URL, and fetches nothing for a role that the type of the record does
      not accept. Only http and https addresses on public networks are fetched,
      including after redirects.

    - @id:hh.integration.json-sources
      Upstream systems can push JSON records through a saved import source with an API token. Each record names its
      identifier and mapped columns as top-level properties; strings are read as CSV cells, other values as the value
      API takes them, a property left out keeps its value and null removes the source's own value. The push runs as an
      import with the source's mapping, skips records unchanged since the source last applied them, from a file or a
      push, and reports errors per record; it is followed in the history of Import & export. The Sources tab shows
      each source's push endpoint.

    - @id:hh.integration.change-feed
      Other systems can follow what changes in a workspace, in the order it was committed, from a position they
      remember: created, changed and deleted records, every value change, and every change to the configuration
      (attributes, groups, entity types, families, variant definitions, locales, channels, catalogs, category trees,
      categories and import sources), each with who made it and the old and new value. A reader sees only what it may:
      records out of its catalogs are left out, value changes are narrowed to its locales and attribute groups, and
      alt-text changes are shown only at locales it can read on the record. Changes to members and roles are not in
      the feed. A page holds whole change sets, and the position moves on even past changes the reader may not see.

    - @id:hh.integration.webhooks
      Users can have the change feed posted to a URL as it happens, choosing records, values and configuration, and
      optionally limiting it to catalogs, locales and attribute groups. Alt-text changes follow the same locale limits
      as the feed. A webhook sees no more than its owner and is paused if the owner loses access. Deliveries are signed
      with a secret that is shown once and can be replaced, are made in order, and are retried with growing delays
      until the receiver accepts them; after failing for a long time a webhook stops until it is resumed, without
      losing events. A Webhooks page under Settings shows each webhook's
      status, how far behind it is, failures and recent deliveries, and lets the owner edit it, send a test, pause and
      resume it, or deliver again from an earlier position. Workspace administrators see every webhook and can pause or
      delete them. Webhooks are managed by people only, not with API tokens.

    - @id:hh.integration.csv-export
      Users can export the values of all records, a catalog's records, or the records that match a filter or a saved
      view, to a CSV file with one column per attribute and locale. An export is started under Import & export, or from a
      record list, whose filters it then starts with. The filter can be edited there, which shows how many records match; their variants are exported too. The export can have an external identifier, and runs as
      a background job whose file they download when it is done.

  - @id:hh.operations
    Background processing and administration.
    - @id:hh.operations.demo-workspace
      Developers can reset a development database and open a sample workspace with 105 product models,
      apparel variants, brands and materials, Retail and Trade assortments with the web shop selling Retail, three category trees, translated
      values, sample rules that write, propose and check values, and downloadable sample photos with persistent
      storage. Local demo accounts show workspace
      administration, editing, read-only access, and catalog- and locale-limited translation.
      A sample import source maps the files of an ERP.
      Sample delivery targets for both channels write downloads and local files without any credentials; one has an
      hourly schedule that starts paused. Sample releases are published, cancelled, scheduled or ready to confirm.
      Bootstrap also offers a compact five-product catalog for automated tests.

    - @id:hh.operations.jobs
      Background and recurring jobs run on one or more job servers with retries; platform administrators can inspect
      servers, schedules and runs, trigger or enable schedules and cancel queued runs. A System jobs page under Settings shows
      server availability, schedules and run history filtered by status and type, with attempts, progress, errors and
      results. Administrators can also ask a running run to stop.

    - @id:hh.operations.workspace-jobs
      A Background jobs page, opened from the command palette, the recent activity on the home page and the jobs
      themselves, lists the workspace's imports, exports and bulk actions with their status and progress. The user who started a job,
      and workspace administrators, can cancel it while it runs, resume it from where it stopped after it failed or was
      cancelled, see its errors per record and download the error report or the exported file. This takes access to all
      the data the job was started with, so a narrower API token, or a user who has since lost access, cannot.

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
      storage, file storage in a local directory and a command for creating the first admin user.

  - @id:hh.extensibility
    Plugins can extend the data model.
    - @id:hh.extensibility.plugin-types @status:partial
      Plugins built into the server can add entity types, attributes and groups under a namespaced code. Only the
      plugin can change them: its entity types are read-only for users, with their identifier types, title attribute,
      asset roles and quality criteria. Users can use the plugin's groups in families of their own types and put its
      attributes in their own groups.
    - @id:hh.extensibility.plugin-sandboxed-connectors @status:partial
      A workspace administrator can upload a pull or push connector as a JavaScript bundle, pin an immutable version, approve the
      hosts it may request and give it a credential, then run it, disable it or remove it without rebuilding HyllaHQ.
      The bundle runs in a sandbox with limits on CPU, memory, time and payloads, its pages are validated and written
      through the import path, and retries continue from the last committed page with the same version. A push bundle is
      sent the workspace's records in batches and answers for each record; refused records are reported on the run and
      a failed run resumes from the last committed chunk.
    - @id:hh.extensibility.plugin-sandboxed-translation @status:partial
      A workspace administrator can install a translation service as a sandboxed bundle with the same pinned version,
      approved hosts and credential as a connector. It is listed with the other translation services, translates the
      values of a job in the job itself with the glossary terms and earlier translations the sender may read, and
      returns one translation per value, which are written or submitted for review like those of other services. The
      editor can also ask it for a suggestion for one value, answered by an executor started ahead of time.
    - @id:hh.extensibility.plugin-sandboxed-ai-providers @status:partial
      A workspace administrator can install an AI provider as a sandboxed bundle with the same pinned version, approved
      hosts and credential as a connector. It is offered beside the other providers for suggesting values, classifying
      records, tagging images and writing alt text, its proposals are reviewed the same way, and a suggestion shows
      the text as it is written. Tokens and cost the bundle reports are totalled per provider and operation for the
      last 30 days.
    - @id:hh.extensibility.plugin-sandboxed-rules @status:partial
      A workspace administrator can install rules as a sandboxed bundle with the same pinned version. They derive
      values from other values inside the write that changed an input, like rules of plugins, with a small time budget,
      no network and no clock. A rule that fails or is too slow leaves the value as it was and never fails the write; an
      installation that keeps failing is paused for a minute.
    - @id:hh.extensibility.plugin-sandboxed-notification-channels @status:partial
      A workspace administrator can install notification channels as a sandboxed bundle with the same pinned version,
      approved hosts and credential as a connector. Users of the workspace can turn each channel on in their
      notification settings, and a delivery that crashes is retried with the same idempotency key while one that hits a
      limit or fails in the bundle is not.
    - @id:hh.extensibility.plugin-sandboxed-spell-checkers @status:partial
      A workspace administrator can install a spell checker as a sandboxed bundle with the same pinned version, approved
      hosts and credential as a connector, and choose it as the workspace's spell checker instead of the one the server is
      set up with. The host validates what it reports, and a checker that crashes or fails is tried again later instead of
      the text counting as correct.
    - @id:hh.extensibility.plugin-sandboxed-dams @status:partial
      A workspace administrator can install a DAM connector as a sandboxed bundle with the same pinned version, approved
      hosts and credential as a connector, and users link its assets like those of a plugin DAM. The bundle finds and
      describes assets; for a file it only says where it is, and the server downloads it from an approved host within
      size and time limits, so the credential never reaches the bundle.
    - @id:hh.extensibility.plugin-sandbox-quotas
      Sandboxed bundles share the server fairly: a cap on how many run at once, a smaller cap for each workspace, a quota of
      runs and busy time per minute, and calls someone waits for go before background jobs. A rule in a write is skipped
      rather than made to wait.
    - @id:hh.extensibility.plugin-attribute-types @status:partial
      Plugins built into the server and web app can add attribute types with their own validation, search, CSV cells and
      input. Core types use the same contract.
    - @id:hh.extensibility.plugin-rules @status:partial
      Rules of plugins derive values from other values as they change; a value set by hand wins.
    - @id:hh.extensibility.plugin-connectors @status:partial
      Connectors of plugins send records to other systems and take changes back as background runs, started through the
      API.
    - @id:hh.extensibility.plugin-translation-services
      Translation services of plugins are sent jobs of values to translate and asked for the translations until
      the jobs are done (see hh.localization.translation-services).
    - @id:hh.extensibility.plugin-ai-providers
      AI providers of plugins can be asked for values, and optionally for categories and families,
      beside the built-in one, and their proposals are reviewed the same way (see hh.ai).
