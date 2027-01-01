/** How many ids are asked for at a time, well below what a statement can hold. */
const BATCH = 1000;

export const batchesOf = <T>(items: Iterable<T>, size = BATCH): T[][] => {
  const all = [...items];
  return Array.from({ length: Math.ceil(all.length / size) }, (_, index) =>
    all.slice(index * size, (index + 1) * size)
  );
};

/** What is found for all of the ids, asked for a batch at a time. */
export const readBatches = async <T, R>(
  ids: Iterable<T>,
  read: (batch: T[]) => Promise<readonly R[]>
): Promise<R[]> => {
  const found: R[] = [];
  for (const batch of batchesOf(ids)) for (const item of await read(batch)) found.push(item);
  return found;
};
