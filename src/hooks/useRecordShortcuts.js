import { useEffect } from 'react';

// Focus can move to the document after a picker closes or a button is disabled.
export function useRecordShortcuts(active, close, save) {
  useEffect(() => {
    if (!active) return;
    const onKey = event => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      const escape = event.key === 'Escape';
      const submit = (event.ctrlKey || event.metaKey) && (event.key === 'Enter' || event.code === 'NumpadEnter');
      if (!escape && !submit) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        if (escape) close();
        else save?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, close, save]);
}
