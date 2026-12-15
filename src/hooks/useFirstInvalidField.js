import { useEffect, useRef } from 'react';

export function useFirstInvalidField(isOpen, errors, message) {
  const ref = useRef(null);

  useEffect(() => {
    if (!isOpen || !message || !Object.keys(errors).length) return;
    const field = ref.current?.querySelector('.input--error:not(:disabled)');
    field?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    field?.focus({ preventScroll: true });
  }, [isOpen, errors, message]);

  return ref;
}
