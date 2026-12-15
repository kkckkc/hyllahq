import { z } from 'zod';

export const entityTypeIconIds = [
  'box',
  'tag',
  'layers',
  'barcode',
  'basket',
  'bag',
  'cart',
  'warehouse',
  'truck',
  'clipboard',
  'grid',
  'folder',
  'file',
  'book',
  'image',
  'palette',
  'shirt',
  'shoe',
  'watch',
  'laptop',
  'phone',
  'wrench',
  'chair',
  'lamp',
  'plant',
  'leaf',
  'bottle',
  'flask',
  'gem',
  'ruler'
] as const;

export const entityTypeIconSchema = z.enum(entityTypeIconIds);
export type EntityTypeIconId = z.infer<typeof entityTypeIconSchema>;
