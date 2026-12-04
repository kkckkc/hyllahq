export type PasswordHasher = {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
  /** A well-formed hash that never matches; verified against to keep login timing constant. */
  readonly dummyHash: string;
};
