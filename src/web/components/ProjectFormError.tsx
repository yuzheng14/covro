import { useLayoutEffect, useRef } from 'react';
import { displayMessage } from '../i18n/messages';

export function ProjectFormError({ message }: { message: string }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    // Keep a failed submission visible above the fixed action row.
    alert.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  return (
    <p className="inline-error project-dialog-error" role="alert" ref={alert}>
      {displayMessage(message)}
    </p>
  );
}
