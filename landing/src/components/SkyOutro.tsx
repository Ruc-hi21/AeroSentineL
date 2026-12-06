'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { retryImport } from '@/lib/retryImport';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { DemoButton, SignInButton } from './ui';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const SkyScene = dynamic(() => retryImport(() => import('./SkyScene')), { ssr: false });

/* The bookend to the opening: scrolling into the last section climbs back up
   through the clouds and out into the golden sky, where the final call waits. */
export default function SkyOutro() {
  const root = useRef<HTMLElement>(null);
  const scroll = useMemo(() => ({ p: 1 }), []);
  const [active, setActive] = useState(false);
  const [mount, setMount] = useState(false);

  // Build the scene only when it is close, and render it only while it is on screen
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const near = new IntersectionObserver(([e]) => e.isIntersecting && setMount(true), { rootMargin: '150% 0px' });
    const on = new IntersectionObserver(([e]) => setActive(e.isIntersecting), { rootMargin: '100px' });
    near.observe(el);
    on.observe(el);
    return () => {
      near.disconnect();
      on.disconnect();
    };
  }, []);

  useGSAP(
    () => {
      // 1 = inside the white cloud deck, 0 = above it in clear sky
      ScrollTrigger.create({
        trigger: root.current,
        start: 'top bottom',
        end: 'top top',
        scrub: true,
        onUpdate: (self) => {
          scroll.p = 1 - self.progress;
        },
      });
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      gsap.fromTo(
        '.outro-copy',
        { opacity: 0, y: 80, scale: 0.94 },
        { opacity: 1, y: 0, scale: 1, ease: 'none', scrollTrigger: { trigger: root.current, start: 'top 40%', end: 'top top', scrub: 0.3 } },
      );
    },
    { scope: root },
  );

  return (
    <section ref={root} aria-labelledby="cta-title" className="relative h-[100svh] min-h-[560px] overflow-hidden bg-base">
      <div className="absolute inset-0" aria-hidden="true">
        {mount && <SkyScene onBoom={() => {}} onReady={() => {}} scroll={scroll} skipIntro active={active} outro />}
      </div>
      <div className="sky-shaft pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="sky-vignette pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-base to-transparent" aria-hidden="true" />

      <div className="outro-copy relative flex h-full flex-col items-center justify-center px-4 text-center">
        <p className="sky-kicker data">Ready when your fleet is</p>
        <h2 id="cta-title" className="text-[clamp(2.5rem,7vw,5.5rem)] font-semibold leading-[0.95] tracking-[-0.04em] text-white [text-shadow:0_8px_50px_rgb(110_50_20/0.45)]">
          See which unit needs
          <br /> attention first.
        </h2>
        <p className="body-lead mx-auto mt-6 max-w-[520px] text-white/90 [text-shadow:0_2px_20px_rgb(120_60_20/0.4)]">
          The demo opens on a fleet of sample units, with the most urgent one already at the top.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <DemoButton />
          <span className="[&_.btn-ghost]:border-white/50 [&_.btn-ghost]:bg-white/10 [&_.btn-ghost]:text-white [&_.btn-ghost]:backdrop-blur">
            <SignInButton />
          </span>
        </div>
        <p className="caption-2 mt-4 text-white/80">No account needed for the demo.</p>
      </div>
    </section>
  );
}
