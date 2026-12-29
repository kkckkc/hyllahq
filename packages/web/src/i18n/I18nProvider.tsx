import type { detectPreferences } from '@hyllahq/api-types/preferences';
import { LabelsProvider } from '@hyllahq/components/LabelsProvider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, useEffect, useRef } from 'react';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { componentLabels } from './componentLabels';
import { applyPreferences, nameLocales } from './i18n';
import { effectivePreferences, rememberLanguage } from './browserPreferences';

/**
 * Renders the app in the preferences of the signed in user, else in what the browser asks for. What
 * the user has not chosen is taken from the browser and saved, so that emails and other text
 * written by the server match what the user sees.
 */
export const I18nProvider = ({ children }: { children: ReactNode }) => {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const preferences = effectivePreferences(user);
  applyPreferences(preferences);

  const { mutate } = useMutation({
    mutationFn: (changes: ReturnType<typeof detectPreferences>) =>
      api.session.updatePreferences(changes),
    onSuccess: updated => queryClient.setQueryData(currentUserQuery.queryKey, updated)
  });
  const saved = useRef<string | null>(null);
  const incomplete = user != null && (!user.ui_language || !user.time_zone || !user.format_locale);
  useEffect(() => {
    if (!incomplete || saved.current === user.id) return;
    saved.current = user.id;
    mutate(preferences);
  }, [incomplete, user, preferences, mutate]);

  const { ui_language, time_zone, format_locale } = preferences;
  useEffect(() => {
    document.documentElement.lang = ui_language;
    if (user) rememberLanguage(ui_language);
  }, [ui_language, user]);

  // The server names parts of the data model in the language of the user
  const names = nameLocales().join();
  const loadedNames = useRef<string | null>(null);
  useEffect(() => {
    if (!user) return;
    if (loadedNames.current !== null && loadedNames.current !== names) {
      void queryClient.invalidateQueries();
    }
    loadedNames.current = names;
  }, [names, user, queryClient]);

  return (
    <Fragment key={`${ui_language} ${time_zone} ${format_locale}`}>
      <LabelsProvider labels={componentLabels()}>{children}</LabelsProvider>
    </Fragment>
  );
};
