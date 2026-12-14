import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon } from '@hyllahq/components/icons';
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from '@hyllahq/components/Menu';
import { useQuery } from '@tanstack/react-query';
import { attributeGroupsQuery } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { Limit, LimitReach } from './limits';
import styles from './MembersPage.module.css';

const everything: LimitReach = { catalogs: 'all', locales: 'all', attribute_groups: 'all' };

const within = (reach: 'all' | readonly string[], options: { code: string; label: string }[]) =>
  reach === 'all' ? options : options.filter(option => reach.includes(option.code));

/** A menu to limit to some of the options; none chosen means all of them. */
const LimitMenu = ({
  all,
  only,
  options,
  chosen,
  onChange
}: {
  all: string;
  only: (count: number) => string;
  options: { code: string; label: string }[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) => (
  <Menu>
    <MenuTrigger render={<Button variant="outline" tone="neutral" size="sm" />}>
      {chosen.length === 0 ? all : only(chosen.length)}
      <ChevronDownIcon />
    </MenuTrigger>
    <MenuContent align="start">
      {options.map(option => (
        <MenuCheckboxItem
          key={option.code}
          checked={chosen.includes(option.code)}
          onCheckedChange={on =>
            onChange(on ? [...chosen, option.code] : chosen.filter(code => code !== option.code))
          }
        >
          {option.label}
        </MenuCheckboxItem>
      ))}
    </MenuContent>
  </Menu>
);

/** Limits to catalogs, locales and attribute groups of the current workspace. */
export const LimitFields = ({
  limit,
  reach = everything,
  onChange
}: {
  limit: Limit;
  reach?: LimitReach;
  onChange: (limit: Partial<Limit>) => void;
}) => {
  const workspace = useWorkspaceId();
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const groups = useQuery(attributeGroupsQuery(workspace)).data ?? [];

  return (
    <div className={styles.limits}>
      <LimitMenu
        all={t('members.allCatalogs')}
        only={count => t('members.onlyCatalogs', { count })}
        options={within(
          reach.catalogs,
          catalogs.map(({ code, label }) => ({ code, label }))
        )}
        chosen={limit.catalogs}
        onChange={chosen => onChange({ catalogs: chosen })}
      />
      <LimitMenu
        all={t('common.allLocales')}
        only={count => t('members.onlyLocales', { count })}
        options={within(
          reach.locales,
          locales.map(({ code, label }) => ({ code, label }))
        )}
        chosen={limit.locales}
        onChange={chosen => onChange({ locales: chosen })}
      />
      <LimitMenu
        all={t('members.allAttributes')}
        only={count => t('members.onlyAttributeGroups', { count })}
        options={within(
          reach.attribute_groups,
          groups.map(({ id, label }) => ({ code: id, label }))
        )}
        chosen={limit.attribute_groups}
        onChange={chosen => onChange({ attribute_groups: chosen })}
      />
    </div>
  );
};
