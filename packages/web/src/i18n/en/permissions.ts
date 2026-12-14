export const permissions = {
  workspace_view: {
    label: 'Enter the workspace',
    description: 'See the workspace and read its schema and reference data.'
  },
  data_view: {
    label: 'View records',
    description: 'Read records, their values and relations.'
  },
  data_edit: {
    label: 'Edit records',
    description: 'Create, change and delete records, values, relations and classification.'
  },
  data_approve: {
    label: 'Approve changes',
    description: 'Accept or reject proposed changes to values.'
  },
  schema_edit: {
    label: 'Edit the schema',
    description:
      'Manage attributes, entity types, families, categories, locales, channels and catalogs.'
  },
  members_manage: {
    label: 'Manage members',
    description: 'Give users access to the workspace and manage roles.'
  },
  audit_view: {
    label: 'View the audit log',
    description: 'Read who changed what and when.'
  }
};
