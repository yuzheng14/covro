import { flushSync } from 'react-dom';
import { useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
type Tap = Point & { time: number };
type ViewportEvent = PointerEvent<HTMLDivElement>;

const fitView: View = { zoom: 1, x: 0.5, y: 0.5 };
export const minZoom = 0.5;
export const maxZoom = 4;
const clamp = (value: number) => Math.max(minZoom, Math.min(maxZoom, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function position(event: ViewportEvent) {
  return { x: event.clientX, y: event.clientY };
}

function span(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!a || !b || points.size !== 2) return;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: distance(a, b) };
}

type Gesture = {
  points: Map<number, Point>;
  pinch?: { start: View; distance: number };
  trackpad?: View;
  tap?: Tap;
  previous?: Tap;
};

function idle(): Gesture {
  return { points: new Map() };
}

export function useImageViewport(src?: string) {
  const viewport = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(fitView);
  const gesture = useRef(idle());
  const scrolled = useRef<Point | undefined>(undefined);
  const fit =
    natural.width && natural.height
      ? Math.min(1, bounds.width / natural.width, bounds.height / natural.height)
      : 0;
  const width = natural.width * fit;
  const height = natural.height * fit;
  const loaded = Boolean(src && fit);

  function cancel() {
    gesture.current = idle();
  }

  useLayoutEffect(() => {
    const node = viewport.current!;
    const observer = new ResizeObserver(() => {
      setBounds({ width: node.clientWidth, height: node.clientHeight });
    });
    observer.observe(node);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, []);

  useLayoutEffect(() => {
    setNatural({ width: 0, height: 0 });
    setView(fitView);
  }, [src]);
  useLayoutEffect(cancel, [src, bounds]);

  // A mouse wheel, keyboard scroll or one-finger pan may have moved the
  // image since the last zoom. Preserve that center through a resize.
  function rememberScroll() {
    if (loaded) scrolled.current = anchor();
  }
  useLayoutEffect(() => {
    scrolled.current = undefined;
  }, [view]);

  // Store the image coordinates under the viewport center. The native scroller
  // clamps both axes, including when one dimension still fits after zooming.
  useLayoutEffect(() => {
    if (!loaded) return;
    const node = viewport.current!;
    const center = scrolled.current ?? view;
    node.scrollLeft = center.x * width * view.zoom - node.clientWidth / 2;
    node.scrollTop = center.y * height * view.zoom - node.clientHeight / 2;
  }, [view, width, height, loaded, bounds]);

  function offset(point: Point) {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: point.x - rect.left - bounds.width / 2, y: point.y - rect.top - bounds.height / 2 };
  }

  function anchor(point = { x: 0, y: 0 }): View {
    const node = viewport.current!;
    return {
      zoom: view.zoom,
      x:
        0.5 +
        (node.scrollLeft - (node.scrollWidth - node.clientWidth) / 2 + point.x) /
          (width * view.zoom),
      y:
        0.5 +
        (node.scrollTop - (node.scrollHeight - node.clientHeight) / 2 + point.y) /
          (height * view.zoom),
    };
  }

  function zoomAt(start: View, next: number, point: Point) {
    const zoom = clamp(next);
    setView({
      zoom,
      x: start.x - point.x / (width * zoom),
      y: start.y - point.y / (height * zoom),
    });
  }

  // Chromium and Firefox deliver trackpad pinches as Ctrl+wheel. Plain
  // two-finger movement stays on the native scroller, including inertia.
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (!loaded || !event.ctrlKey || !event.cancelable) return;
    event.preventDefault();
    if (gesture.current.points.size || gesture.current.trackpad) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? bounds.height
          : 1;
    const point = offset({ x: event.clientX, y: event.clientY });
    const next = clamp(view.zoom * Math.exp((-event.deltaY * unit) / 100));
    if (next === view.zoom) return;
    // Subsequent high-frequency events need the updated scroll geometry.
    flushSync(() => zoomAt(anchor(point), next, point));
  });

  // WebKit reports cumulative scale from gesturestart. Direct touch
  // already has pointer coordinates, so never apply both gesture streams.
  const onGesture = useEffectEvent((event: Event) => {
    if (!loaded) return;
    event.preventDefault();
    const state = gesture.current;
    if (event.type === 'gestureend' || state.points.size) {
      state.trackpad = undefined;
      return;
    }
    const { clientX, clientY, scale } = event as Event & {
      clientX: number;
      clientY: number;
      scale: number;
    };
    const point =
      Number.isFinite(clientX) && Number.isFinite(clientY)
        ? offset({ x: clientX, y: clientY })
        : { x: 0, y: 0 };
    if (event.type === 'gesturestart') state.trackpad = anchor(point);
    else if (state.trackpad && Number.isFinite(scale) && scale > 0)
      zoomAt(state.trackpad, state.trackpad.zoom * scale, point);
  });

  useLayoutEffect(() => {
    const node = viewport.current!;
    const types = ['gesturestart', 'gesturechange', 'gestureend'];
    node.addEventListener('wheel', onWheel, { passive: false });
    for (const type of types) node.addEventListener(type, onGesture, { passive: false });
    return () => {
      node.removeEventListener('wheel', onWheel);
      for (const type of types) node.removeEventListener(type, onGesture);
    };
  }, []);

  function changeZoom(next: number) {
    cancel();
    setView(next === 1 ? fitView : { ...anchor(), zoom: clamp(next) });
  }

  function rebase() {
    const state = gesture.current;
    const pair = span(state.points);
    state.pinch =
      pair && pair.distance > 0
        ? { start: anchor(offset(pair)), distance: pair.distance }
        : undefined;
  }

  function onPointerDown(event: ViewportEvent) {
    if (!loaded || event.pointerType !== 'touch') return;
    const node = event.currentTarget;
    // Keep the gesture in this viewport even when a finger crosses the toolbar.
    if (event.target instanceof Element && event.target.hasPointerCapture(event.pointerId))
      node.setPointerCapture(event.pointerId);
    const state = gesture.current;
    const point = position(event);
    state.trackpad = undefined;
    state.points.set(event.pointerId, point);
    if (state.points.size === 1 && event.target instanceof HTMLImageElement) {
      state.tap = { ...point, time: event.timeStamp };
    } else {
      state.tap = state.previous = undefined;
    }
    rebase();
  }

  function onPointerMove(event: ViewportEvent) {
    const state = gesture.current;
    const previous = state.points.get(event.pointerId);
    if (!previous) return;
    const point = position(event);
    state.points.set(event.pointerId, point);
    if (state.tap && distance(state.tap, point) > 10) state.tap = state.previous = undefined;
    const pair = span(state.points);
    if (pair) {
      if (!state.pinch) return rebase();
      const { start, distance } = state.pinch;
      zoomAt(start, (start.zoom * pair.distance) / distance, offset(pair));
    } else if (state.points.size === 1 && view.zoom > 1) {
      const node = event.currentTarget;
      node.scrollLeft += previous.x - point.x;
      node.scrollTop += previous.y - point.y;
    }
  }

  function onPointerUp(event: ViewportEvent) {
    const state = gesture.current;
    if (!state.points.delete(event.pointerId)) return;
    rebase();
    const { tap, previous } = state;
    state.tap = undefined;
    const point = position(event);
    if (!tap || event.timeStamp - tap.time > 300 || distance(tap, point) > 10) {
      state.previous = undefined;
      return;
    }
    if (previous && event.timeStamp - previous.time <= 350 && distance(previous, point) <= 28) {
      state.previous = undefined;
      const focus = offset(point);
      if (view.zoom > 1) changeZoom(1);
      else zoomAt(anchor(focus), 2, focus);
    } else {
      state.previous = { ...point, time: event.timeStamp };
    }
  }

  function interrupt(event: ViewportEvent) {
    // An ordinary pointerup is followed by lostpointercapture for that ID.
    if (gesture.current.points.has(event.pointerId)) cancel();
  }

  return {
    viewport,
    natural,
    setNatural,
    loaded,
    zoom: view.zoom,
    changeZoom,
    imageStyle: loaded
      ? { width: width * view.zoom, height: height * view.zoom }
      : { maxWidth: '100%' },
    handlers: {
      onScroll: rememberScroll,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: interrupt,
      onLostPointerCapture: interrupt,
    },
  };
}
