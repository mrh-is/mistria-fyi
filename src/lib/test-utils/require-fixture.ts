const requireFixture = <Value>(value: null | undefined | Value, message: string): Value => {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
};

export { requireFixture };
