/** The code of an attribute as a field name. Dots nest in JSON, so that of a plugin's is replaced. */
export const attributeFieldName = (code: string) => code.replaceAll('.', '_');
