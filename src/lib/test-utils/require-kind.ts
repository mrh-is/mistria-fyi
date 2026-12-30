const hasKind = <Result extends { kind: string }, Kind extends Result["kind"]>(
  result: Result,
  kind: Kind,
): result is Extract<Result, { kind: Kind }> => result.kind === kind;

export const requireKind = <Result extends { kind: string }, Kind extends Result["kind"]>(
  result: Result,
  kind: Kind,
): Extract<Result, { kind: Kind }> => {
  if (!hasKind(result, kind)) {
    throw new Error(`Expected ${kind}, got ${result.kind}`);
  }
  return result;
};
