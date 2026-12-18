import { useEffect, type RefObject } from 'react';

// Layout resizes have no keyboard flag. Ignore small changes from browser chrome.
const minimumKeyboardShrink = 120;

/** Keep the workspace inside the portion of the layout viewport visible during mobile input. */
export function useMobileInputViewport(
  shellRef: RefObject<HTMLDivElement | null>,
  mobile: boolean,
) {
  useEffect(() => {
    const shell = shellRef.current;
    const viewport = window.visualViewport;
    if (!mobile || !shell || !viewport) return;
    let frame = 0;
    let adjustedHeight = 0;
    let restingHeight = 0;
    let width = 0;
    const reset = () => {
      if (!adjustedHeight) return;
      adjustedHeight = 0;
      shell.removeAttribute('data-mobile-input-viewport');
      shell.style.removeProperty('--input-viewport-height');
      shell.style.removeProperty('--input-viewport-top');
      shell.style.removeProperty('--input-viewport-bottom-inset');
    };
    const measure = () => {
      const editor = document.activeElement;
      const composer =
        editor instanceof HTMLTextAreaElement &&
        editor.closest('.composer-box') &&
        shell.contains(editor);
      const anotherEditor =
        editor instanceof HTMLElement &&
        (editor.matches('input, textarea') || editor.isContentEditable);
      const { height, offsetTop, scale } = viewport;
      const { clientHeight: layoutHeight, clientWidth } = document.documentElement;
      // Keep the button row stable between blur and the viewport expanding again.
      const editing = composer || (adjustedHeight > 0 && !anotherEditor);
      // A rotation or split-screen change invalidates the pre-keyboard height.
      if (!editing || width !== clientWidth) restingHeight = layoutHeight;
      width = clientWidth;
      if (!editing || scale !== 1 || height <= 0) {
        reset();
        return;
      }
      restingHeight = Math.max(restingHeight, layoutHeight);
      const layoutShrank = restingHeight - layoutHeight >= minimumKeyboardShrink;
      const pinToVisual = height < layoutHeight - 1 || Math.abs(offsetTop) > 1;
      if (!layoutShrank && !pinToVisual) {
        reset();
        return;
      }
      // 100dvh already follows a resized layout. Only pin the shell for a residual
      // visual viewport difference, and measure the covered safe area just once.
      const resized = adjustedHeight !== height;
      shell.style.setProperty('--input-viewport-height', pinToVisual ? `${height}px` : '');
      shell.style.setProperty('--input-viewport-top', pinToVisual ? `${offsetTop}px` : '');
      const restingBottom = layoutShrank ? restingHeight : layoutHeight;
      const bottomInset = Math.max(0, restingBottom - offsetTop - height);
      shell.style.setProperty('--input-viewport-bottom-inset', `${bottomInset}px`);
      shell.setAttribute('data-mobile-input-viewport', pinToVisual ? 'visual' : 'layout');
      adjustedHeight = height;
      // On very short landscape screens the composer itself may need to scroll.
      // Reveal the action row when the available height changes, without interrupting panning.
      if (resized && composer) {
        const bottom = editor.closest<HTMLElement>('.bottom-region');
        if (bottom) bottom.scrollTop = bottom.scrollHeight;
      }
    };
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      reset();
    };
  }, [shellRef, mobile]);
}
