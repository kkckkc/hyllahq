import { t } from '../i18n/i18n';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { inUserLanguage } from '../locales/modelNames';

/** Workspaces cannot be managed yet, so everything happens in the seeded one. */
export const workspace = 'default';

export const attributesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['attributes', workspace],
    queryFn: () =>
      api.attributes.list({
        workspace,
        include_archived: 'true',
        include_local: 'true'
      }),
    select: inUserLanguage<Attribute>
  });

export const attributeGroupsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['attributeGroups', workspace],
    queryFn: () => api.attributeGroups.list({ workspace, include_local: 'true' }),
    select: inUserLanguage<AttributeGroup>
  });

/** The message of a failed request, including what was wrong with the input. */
export const errorMessage = (error: unknown): string => {
  const issues = (error as { data?: { issues?: { message?: string }[] } } | null)?.data?.issues;
  const details = issues?.flatMap(issue => (issue.message ? [issue.message] : [])) ?? [];
  if (details.length > 0) return details.join('. ');
  return error instanceof Error ? error.message : t('common.somethingWentWrong');
};
