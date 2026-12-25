import { useState } from 'react';

/** What is stored under a key; null when nothing, or something broken, is. */
export const readStored = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or off limits: the choice still holds for now, it is just not remembered
  }
};

/** A remembered value. It follows its key: another key gives what is stored under that one. */
export const useStored = <T>(key: string, read: (key: string) => T) => {
  const [held, setHeld] = useState(() => ({ key, value: read(key) }));
  const current = held.key === key ? held : { key, value: read(key) };
  if (current !== held) setHeld(current);
  return [
    current.value,
    (value: T) => {
      setHeld({ key, value });
      write(key, value);
    }
  ] as const;
};
