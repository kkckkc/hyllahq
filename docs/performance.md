# Performance

## Targets

For a catalog of 100 000 products, on both SQLite and PostgreSQL. Latency is the 95th percentile
with one user at a time.

| Operation                                  | Target        |
| ------------------------------------------ | ------------- |
| Read one record                            | 200 ms        |
| Search page of 50, with or without filters | 500 ms        |
| Text search and quick search               | 1 s           |
| Facets                                     | 1 s           |
| Create a record or change one value        | 500 ms        |
| Page of 500 records                        | 2 s           |
| Completeness overview                      | 2 s           |
| Export job                                 | 200 records/s |
| Import job                                 | 100 records/s |

The targets are also in `packages/server/src/scripts/loadTest/targets.ts`; change both together.

## Load test

```bash
pnpm load-test                                   # 100 000 products on SQLite
pnpm load-test --records 10000                   # a quicker tier
pnpm load-test --driver postgres --database-url postgresql://hyllahq_test:hyllahq_test@localhost:5432/hyllahq_test
pnpm load-test --only facets                     # only the matching scenarios
```

It generates the catalog, measures the operations through the application (without the network) and
writes a JSON report. It exits with an error when a target is missed. On PostgreSQL it creates and
drops its own database, so the role needs `CREATEDB`. Seeding 100 000 products takes several
minutes; keep the machine awake and otherwise idle.

The data is the same on every run: 100 000 products in 4 families with about 25 values each, in
English and Swedish; a tenth have 3 variants; a category tree; and a catalog holding a fifth of the
products. Reads run both as an administrator and as a viewer limited to that catalog, because the
limit adds checks to every query. A last pass runs 10 readers at once; it is reported, not judged.

The `Load test` workflow runs both databases weekly and on demand. It does not block pull requests.

## Results

Measured on an Apple Silicon laptop, p95 at 100 000 products, before and after the work on these
targets. Administrator / limited viewer.

| Operation           | SQLite before | SQLite after  | PostgreSQL before | PostgreSQL after |
| ------------------- | ------------- | ------------- | ----------------- | ---------------- |
| Search, two filters | 145 / 223 ms  | 85 / 125 ms   | 9.3 / 35 s        | 120 / 137 ms     |
| Search, category    | 106 / 134 ms  | 95 / 99 ms    | 0.4 / 5.2 s       | 135 / 138 ms     |
| Search, incomplete  | 188 / 236 ms  | 193 / 253 ms  | 0.6 / 1.3 s       | 92 / 79 ms       |
| Search, outdated    | 1.5 / 1.7 s   | 839 / 751 ms  | 5.3 / 4.8 s       | 2.5 / 2.7 s      |
| Facets, no filter   | 1.1 / 1.0 s   | 1.1 / 0.9 s   | 1.3 / 0.5 s       | 0.6 / 0.2 s      |
| Facets, filtered    | 0.7 / 1.2 s   | 0.7 / 0.7 s   | 7.0 / 92 s        | 0.5 / 0.6 s      |
| Export              | 124 records/s | 772 records/s | 269 records/s     | 230 records/s    |
| Import              | 61 records/s  | 188 records/s | 45 records/s      | 123 records/s    |

The import figures after were measured on fewer rows (2000 on PostgreSQL) or a smaller catalog
(5000 products on SQLite), so confirm them with a full run.

Before these measurements, at 10 000 products, the outdated-translation filter took 286 s on SQLite
and about 100 s on PostgreSQL, and a restricted viewer's completeness overview 66 s on PostgreSQL.
Quick search by a restricted viewer on SQLite did not finish within 9 minutes at 100 000 products;
it now takes about 140 ms.

## Known gaps

- **Outdated translations** read every translation in the language to find the outdated ones.
  Meeting the target needs the outdated state to be stored when a source value changes.
- **Facets without a filter** on SQLite are counted one after another over the whole catalog, and
  are just over the target.

Not measured by the load test, and expected to grow with the catalog: the lists of all records, of a
catalog's records and of a category's records are not paged; the channel export runs within one
request; and conflicts and change requests are paged in memory.
