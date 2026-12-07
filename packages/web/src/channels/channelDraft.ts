/** The variant level typed into the form: blank is the root, otherwise a whole number from 0. */
export const parseSyndicationLevel = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === '') return { level: null, problem: null };
  if (!/^\d+$/.test(trimmed)) {
    return {
      level: null,
      problem: 'The variant level must be a whole number, or blank for the root'
    };
  }
  return { level: Number(trimmed), problem: null };
};

export const describeLevel = (level: number | null) => (level === null ? 'Root' : `Level ${level}`);
