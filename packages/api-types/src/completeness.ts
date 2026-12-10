/** The share of required values that are filled, as a whole percentage. Nothing required is complete. */
export const completenessScore = (required: number, filled: number) =>
  required <= 0 ? 100 : Math.floor((Math.min(filled, required) / required) * 100);
