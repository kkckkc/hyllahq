import { type RefObject, useEffect, useRef } from 'react';

/** Set when a button that switches how filters are edited takes itself away. */
export type TakesFocus = RefObject<boolean>;

/** The button that takes the place of the one pressed, from which the keyboard goes on. */
export const useSwitchFocus = (takesFocus: TakesFocus) => {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!takesFocus.current) return;
    takesFocus.current = false;
    button.current?.focus();
  }, [takesFocus]);
  return button;
};
