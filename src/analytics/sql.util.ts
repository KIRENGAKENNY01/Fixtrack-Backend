/**
 * Helpers for the handful of analytics that Prisma's aggregation API cannot
 * express: averages over a computed duration and time-bucketed series.
 *
 * Every value goes through `SqlParams.bind`, which returns a positional
 * placeholder. No user input is ever concatenated into the statement text, so
 * the queries remain parameterised even though they use `$queryRawUnsafe`.
 */
export class SqlParams {
  private readonly values: unknown[] = [];

  bind(value: unknown): string {
    this.values.push(value);

    return `$${this.values.length}`;
  }

  get all(): unknown[] {
    return [...this.values];
  }
}

/** Clauses joined with AND that share one `SqlParams` collector. */
export class SqlConditions {
  private readonly clauses: string[] = [];

  add(clause: string): void {
    this.clauses.push(clause);
  }

  get text(): string {
    return this.clauses.join(' AND ');
  }
}

/**
 * `column IN ($1, $2, ...)`, or a literal FALSE for an empty scope. An empty
 * list must not fall back to "no filter": a facility manager who runs no
 * buildings sees nothing, not everything.
 */
export function inList(
  column: string,
  values: readonly string[],
  params: SqlParams,
): string {
  if (values.length === 0) {
    return 'FALSE';
  }

  return `${column} IN (${values.map((value) => params.bind(value)).join(', ')})`;
}
