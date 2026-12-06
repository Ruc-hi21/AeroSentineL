'use client';

import { useEffect, useState } from 'react';
import { useIntroDone } from './intro';

/**
 * When to build a heavy 3D scene: early, while the visitor is idle after the
 * opening shot, so it is ready (downloaded, built, shaders compiled) before
 * they scroll to it. Falls back to building it as the section comes near,
 * whichever happens first.
 */
export function useWarmMount(ref: React.RefObject<HTMLElement | null>, afterIntroMs = 1200) {
  const [mount, setMount] = useState(false);
  const introDone = useIntroDone();

  // fallback: the section is getting close
  useEffect(() => {
    const el = ref.current;
    if (!el || mount) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setMount(true), { rootMargin: '150% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, mount]);

  // preferred: build in idle time once the opening shot has finished
  useEffect(() => {
    if (!introDone || mount) return;
    let idle = 0;
    const timer = window.setTimeout(() => {
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) idle = ric(() => setMount(true), { timeout: 2500 });
      else setMount(true);
    }, afterIntroMs);
    return () => {
      clearTimeout(timer);
      const cic = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (idle && cic) cic(idle);
    };
  }, [introDone, mount, afterIntroMs]);

  return mount;
}
