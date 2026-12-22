import { hueOf, initialsOf } from '../home/actorAvatar';
import styles from './Comments.module.css';

/** A person's initials in a colour that is the same for the same name. */
export const Avatar = ({ name, small = false }: { name: string | null; small?: boolean }) => (
  <span
    className={styles.avatar}
    data-small={small}
    style={name === null ? undefined : { background: `oklch(0.5 0.1 ${hueOf(name)})` }}
    aria-hidden="true"
  >
    {name === null ? '' : initialsOf(name)}
  </span>
);
