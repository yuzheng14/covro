import { useLayoutEffect, useRef } from 'react';

export function useProjectDialog(initial = 'input') {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    element.querySelector<HTMLInputElement>(initial)?.focus();
    // Native dialogs center in the layout viewport, even above a soft keyboard.
    const viewport = window.visualViewport;
    function measure() {
      if (!element || !viewport) return;
      const height = viewport.scale === 1 ? viewport.height + 'px' : '100dvh';
      const resized = height !== element.style.getPropertyValue('--project-height');
      element.style.setProperty('--project-height', height);
      element.style.setProperty(
        '--project-top',
        viewport.scale === 1 ? viewport.offsetTop + 'px' : '0px',
      );
      const field = document.activeElement;
      if (resized && field instanceof HTMLInputElement && element.contains(field))
        field.scrollIntoView({ block: 'nearest' });
    }
    measure();
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    return () => {
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      // Close before unmount so the browser can restore the invoking control.
      element.close();
    };
  }, [initial]);

  return dialog;
}
