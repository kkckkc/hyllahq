import { Link } from '@tanstack/react-router';
import { Children, type ReactNode } from 'react';
import { t } from '../i18n/i18n';
import styles from './Breadcrumb.module.css';

/**
 * Where a page is, above its header: links to the pages it is under, from the top, and the page
 * itself. The links take `activeOptions={{ exact: true }}`, or they would be marked as the page
 * that is open as well.
 */
export const Breadcrumb = ({ current, children }: { current: string; children: ReactNode }) => (
  <nav aria-label={t('catalog.breadcrumb')} className={styles.breadcrumb}>
    <ol>
      {/* As an array, it is without the steps that a condition turned off */}
      {Children.map(Children.toArray(children), step => (
        <li>{step}</li>
      ))}
      <li>
        <Link to="." search={true} aria-current="page">
          {current}
        </Link>
      </li>
    </ol>
  </nav>
);
