import { Link } from '@tanstack/react-router';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';

export const SettingsLayout = () => (
  <SecondaryLayout label="Settings">
    <Link to="/settings/locales" className={secondaryLinkClass}>
      Locales
    </Link>
  </SecondaryLayout>
);
