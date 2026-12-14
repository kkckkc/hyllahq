import { useEffect, useState } from 'react';
import { CommandPalette } from './CommandPalette';

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Opens and closes the command palette with ⌘K (Ctrl+K); renders nothing else. */
export const CommandPaletteShortcut = () => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // On macOS Ctrl+K deletes to the end of the line, so only ⌘K is taken there
      const modifier = isMac ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setOpen(current => !current);
    };
    // Capturing, so that no field or grid on the page takes the shortcut first
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return open ? <CommandPalette onClose={() => setOpen(false)} /> : null;
};
