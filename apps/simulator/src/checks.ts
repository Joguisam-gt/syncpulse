export interface Expectation {
  label: string;
  ok: boolean;
  detail?: string;
}

/** Acumula expectativas ✓/✗ de un escenario. */
export class Checks {
  readonly list: Expectation[] = [];

  check(label: string, ok: boolean, detail?: string): void {
    this.list.push(detail === undefined ? { label, ok } : { label, ok, detail });
  }

  /** Igualdad estricta con el valor esperado en el detalle si falla. */
  eq<T extends string | number | boolean | null>(label: string, actual: T, expected: T): void {
    this.check(
      label,
      actual === expected,
      actual === expected ? undefined : `esperado ${String(expected)}, obtenido ${String(actual)}`,
    );
  }

  /** Igualdad de listas (en orden). */
  sameList(label: string, actual: readonly string[], expected: readonly string[]): void {
    const ok = actual.length === expected.length && actual.every((v, i) => v === expected[i]);
    this.check(
      label,
      ok,
      ok ? undefined : `esperado [${expected.join(", ")}], obtenido [${actual.join(", ")}]`,
    );
  }
}
