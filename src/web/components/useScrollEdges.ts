import { useLayoutEffect, useRef, useState } from 'react';

/** A stream can grow the content without changing its viewport. Observe both. */
export function useScrollEdges<T extends HTMLElement>() {
  const scroller = useRef<T>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useLayoutEffect(() => {
    const region = scroller.current!;
    const measure = () => {
      const left = region.scrollLeft > 1;
      const right = region.scrollWidth - region.clientWidth - region.scrollLeft > 1;
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    observer.observe(region.firstElementChild!);
    region.addEventListener('scroll', measure);
    return () => {
      region.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, []);

  return { scroller, ...edges };
}
