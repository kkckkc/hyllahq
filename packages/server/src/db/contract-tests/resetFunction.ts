import postgres from 'postgres';

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Orders tables so that each one comes after the tables it refers to. */
export const parentsFirst = (tables: string[], references: { child: string; parent: string }[]) => {
  const ordered: string[] = [];
  const remaining = new Set(tables);
  while (remaining.size > 0) {
    const ready = [...remaining].filter(table =>
      references.every(
        ({ child, parent }) => child !== table || parent === table || !remaining.has(parent)
      )
    );
    if (ready.length === 0) {
      throw new Error(`Foreign keys form a cycle between: ${[...remaining].join(', ')}`);
    }
    for (const table of ready) {
      ordered.push(table);
      remaining.delete(table);
    }
  }
  return ordered;
};

/**
 * Captures the current rows of a migrated or seeded test database in `test_reset.run()`.
 * Clones of the database inherit the snapshot; a seeded fixture replaces the inherited snapshot.
 * It deletes rather than truncates, as TRUNCATE is slow for many small tables.
 */
export const installResetFunction = async (url: string) => {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async tx => {
      const tables = await tx<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`;
      const references = await tx<{ child: string; parent: string }[]>`
      SELECT child.relname AS child, parent.relname AS parent FROM pg_constraint
      JOIN pg_class child ON child.oid = conrelid
      JOIN pg_class parent ON parent.oid = confrelid
      WHERE contype = 'f'`;
      const ordered = parentsFirst(
        tables.map(table => table.name),
        references
      );

      await tx`DROP SCHEMA IF EXISTS test_reset CASCADE`;
      await tx`CREATE SCHEMA test_reset`;
      const inserts: string[] = [];
      for (const table of ordered) {
        const name = quote(table);
        const [seeded] = await tx.unsafe(`SELECT 1 FROM public.${name} LIMIT 1`);
        if (!seeded) continue;
        await tx.unsafe(`CREATE TABLE test_reset.${name} AS TABLE public.${name}`);
        inserts.push(`INSERT INTO public.${name} SELECT * FROM test_reset.${name};`);
      }
      const deletes = ordered.toReversed().map(table => `DELETE FROM public.${quote(table)};`);
      await tx.unsafe(`
      CREATE FUNCTION test_reset.run() RETURNS void LANGUAGE sql AS $reset$
        ${[...deletes, ...inserts].join('\n        ')}
      $reset$`);
    });
  } finally {
    await sql.end();
  }
};
