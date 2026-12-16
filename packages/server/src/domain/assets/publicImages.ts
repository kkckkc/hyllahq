/** Where a rendition of a channel with public image links is served, below the app's own URL. */
export const publicImagePath = (
  workspaceId: string,
  rendition: { file_key: string; content_type: string }
) => {
  const subtype = rendition.content_type.split('/')[1];
  const extension = subtype === 'jpeg' ? 'jpg' : subtype;
  return `/api/public/images/${encodeURIComponent(workspaceId)}/${rendition.file_key}.${extension}`;
};
