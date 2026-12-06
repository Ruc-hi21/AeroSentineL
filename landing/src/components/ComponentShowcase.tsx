'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { retryImport } from '@/lib/retryImport';
import Link from 'next/link';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { ArrowUpRight } from '@phosphor-icons/react';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const ShowcaseScene = dynamic(() => retryImport(() => import('./ShowcaseScene')), { ssr: false });

const ITEMS = [
  { name: 'Turbofan', full: 'Turbofan engine', unit: 'Life in engine cycles', watch: 'Gas path temperatures, pressures and spool speeds, corrected for altitude, Mach and throttle.' },
  { name: 'Battery cell', full: 'Lithium ion battery cell', unit: 'Life in discharge cycles', watch: 'Capacity fade, charge time and impedance, against the cell’s own first discharges.' },
  { name: 'Gearbox', full: 'Engine gearbox', unit: 'Life in running minutes', watch: 'Bearing vibration on two accelerometer axes, at its shaft speed and load.' },
  { name: 'Hydraulics', full: 'Hydraulic system', unit: 'Remaining condition margin', watch: 'Pressures, flows and temperatures, plus a separate call on the cooler, valve and pump.' },
  { name: 'Power module', full: 'Power electronics switch', unit: 'Life in running minutes', watch: 'On state voltage, gate voltage and package temperature of the IGBT module.' },
];

/* Five systems on a dark stage, one chapter each: the model assembles, opens
   into an exploded stack with every layer named, then folds away for the next. */
export default function ComponentShowcase() {
  const root = useRef<HTMLElement>(null);
  const drive = useMemo(() => ({ p: 0 }), []);
  const [idx, setIdx] = useState(0);
  const [active, setActive] = useState(false);
  const [mount, setMount] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const near = new IntersectionObserver(([e]) => e.isIntersecting && setMount(true), { rootMargin: '120% 0px' });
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
      ScrollTrigger.create({
        trigger: '.show-stage',
        start: 'top top',
        end: `+=${ITEMS.length * 110}%`,
        pin: true,
        scrub: 0.4,
        onUpdate: (self) => {
          drive.p = self.progress;
          const i = Math.min(ITEMS.length - 1, Math.floor(self.progress * ITEMS.length));
          setIdx((prev) => (prev === i ? prev : i));
          gsap.set('.show-bar-fill', { scaleX: (self.progress * ITEMS.length) % 1 || (self.progress >= 1 ? 1 : 0) });
        },
      });
    },
    { scope: root },
  );

  const it = ITEMS[idx];

  return (
    <section ref={root} id="components" aria-labelledby="components-title" className="relative bg-[#06080c] text-white">
      {/* the white page darkens into the stage */}
      <div className="h-[30vh] bg-gradient-to-b from-base to-[#06080c]" aria-hidden="true" />

      <div className="show-stage relative h-[100svh] overflow-hidden">
        <div className="show-glow pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="absolute inset-0" aria-hidden="true">
          {mount && <ShowcaseScene drive={drive} active={active} />}
        </div>

        <div className="wrap relative flex h-full flex-col justify-between pb-10 pt-28">
          <header className="max-w-[520px]">
            <p className="data caption-4 tracking-[0.3em] text-[#ff9a5a]">ONE CONSOLE · FIVE SYSTEMS</p>
            <h2 id="components-title" className="mt-3 text-[clamp(1.5rem,2.6vw,2.25rem)] font-semibold leading-tight tracking-[-0.02em] text-white/90">
              Every component keeps its own model, units and risk limits.
            </h2>
          </header>

          {/* the current chapter */}
          <div key={idx} className="show-chapter max-w-[520px]" aria-live="polite">
            <p className="data text-[13px] tracking-[0.3em] text-white/50">
              {String(idx + 1).padStart(2, '0')} / {String(ITEMS.length).padStart(2, '0')}
            </p>
            <h3 className="show-title mt-2">
              <span className="text-[#ff7a2b]">/</span> {it.name.toUpperCase()}
            </h3>
            <p className="caption-4 mt-4 text-[#7fc0ff]">{it.unit}</p>
            <p className="body-3 mt-2 max-w-[420px] text-white/70">{it.watch}</p>
            <Link href="/demo/" className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/5 px-4 py-2 text-sm font-semibold text-white backdrop-blur transition-colors hover:bg-white/15">
              Open the {it.full.toLowerCase()} <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>

          {/* five segment progress */}
          <div className="flex max-w-[520px] items-center gap-2" aria-hidden="true">
            {ITEMS.map((x, i) => (
              <span key={x.name} className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-white/15">
                <span
                  className={`absolute inset-0 origin-left rounded-full bg-[#ff7a2b] ${i === idx ? 'show-bar-fill' : ''}`}
                  style={i < idx ? { transform: 'scaleX(1)' } : i > idx ? { transform: 'scaleX(0)' } : undefined}
                />
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* screen readers and no-JS get the list */}
      <ul className="sr-only">
        {ITEMS.map((x) => (
          <li key={x.name}>
            {x.full}: {x.unit}. {x.watch}
          </li>
        ))}
      </ul>
      <div className="h-[30vh] bg-gradient-to-b from-[#06080c] to-base" aria-hidden="true" />
    </section>
  );
}
