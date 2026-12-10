import { ReactNode, useEffect, useRef, useState } from "react";
import { edgeFades, scrollToReveal, wheelScroll } from "./tabStripState";

/**
 * The ticket's tab bar. When the tabs do not fit, the bar (not the whole panel) scrolls sideways:
 * thin scrollbar, mouse wheel, faded edges where tabs are hidden, and the selected tab is
 * scrolled into view whenever `activeKey` changes.
 */
export function TabStrip({ activeKey, label, children }: { activeKey: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });

  const update = () => {
    const el = ref.current;
    if (el) setFade(edgeFades(el.scrollLeft, el.scrollWidth, el.clientWidth));
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // React registers wheel listeners as passive, so preventDefault needs a native listener.
    const onWheel = (e: WheelEvent) => {
      const d = wheelScroll(e.deltaX, e.deltaY, el.scrollLeft, el.scrollWidth, el.clientWidth);
      if (d !== 0) { e.preventDefault(); el.scrollLeft += d; }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener("wheel", onWheel); ro.disconnect(); };
  }, []);

  useEffect(() => {
    const el = ref.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    // The bar is position: relative, so offsetLeft is measured from its own left edge, unaffected by scrolling.
    if (el && tab) el.scrollLeft = scrollToReveal(tab.offsetLeft, tab.offsetWidth, el.scrollLeft, el.clientWidth);
    update();
  }, [activeKey]);

  return (
    <div
      ref={ref}
      className={`detail-tabs ${fade.left ? "fade-left" : ""} ${fade.right ? "fade-right" : ""}`}
      role="tablist"
      aria-label={label}
      onScroll={update}
    >
      {children}
    </div>
  );
}
