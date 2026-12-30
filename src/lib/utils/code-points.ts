/** The code points of a string, for hashing it. */
export const codePoints = (text: string): number[] => {
  const points: number[] = [];
  for (const character of text) {
    points.push(character.codePointAt(0) ?? 0);
  }
  return points;
};
