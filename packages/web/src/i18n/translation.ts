/** The shape another language has to fill in: every key of the English messages. */
export type Translation<T> = {
  [K in keyof T]: T[K] extends string ? string : Translation<T[K]>;
};
