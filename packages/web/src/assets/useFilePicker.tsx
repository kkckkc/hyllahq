import { useRef } from 'react';

const ACCEPT = '.jpg,.jpeg,.png,.webp,.tif,.tiff,.mp4,.pdf';

/** Picks files without showing an input of its own; `open` asks for them. */
export const useFilePicker = (multiple: boolean, onPick: (files: File[]) => void) => {
  const input = useRef<HTMLInputElement>(null);
  const element = (
    <input
      ref={input}
      type="file"
      hidden
      multiple={multiple}
      accept={ACCEPT}
      onChange={event => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        if (files.length > 0) onPick(files);
      }}
    />
  );
  return { element, open: () => input.current?.click() };
};
