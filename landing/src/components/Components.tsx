'use client';

import Link from 'next/link';
import { ArrowUpRight } from '@phosphor-icons/react';
import { useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { SectionHead } from './ui';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const ITEMS = [
  {
    img: '/brand/turbofan.webp',
    name: 'Turbofan engine',
    unit: 'Life in engine cycles',
    watch: 'Gas path temperatures, pressures and spool speeds, corrected for altitude, Mach and throttle.',
    big: true,
  },
  {
    img: '/brand/battery.webp',
    name: 'Lithium ion battery cell',
    unit: 'Life in discharge cycles',
    watch: 'Capacity fade, charge time and impedance, against the cell’s own first discharges.',
  },
  {
    img: '/brand/bearing.webp',
    name: 'Engine gearbox',
    unit: 'Life in running minutes',
    watch: 'Bearing vibration on two accelerometer axes, at its shaft speed and load.',
  },
  {
    img: '/brand/hydraulic.webp',
    name: 'Hydraulic system',
    unit: 'Remaining condition margin',
    watch: 'Pressures, flows and temperatures, plus a separate call on the cooler, valve and pump.',
  },
  {
    img: '/brand/power.webp',
    name: 'Power electronics switch',
    unit: 'Life in running minutes',
    watch: 'On state voltage, gate voltage and package temperature of the IGBT module.',
  },
];

export default function Components() {
  const root = useRef<HTMLElement>(null);

  // Desktop: the section pins and the five systems slide past in a 3D coverflow,
  // each card turning to face you as it crosses the centre. Phones: a swipeable row.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
        const track = root.current!.querySelector<HTMLElement>('.flow-track')!;
        const cards = gsap.utils.toArray<HTMLElement>('.flow-card', track);
        // place the track so the first card starts centred and the last ends centred
        const first = () => (window.innerWidth - cards[0].offsetWidth) / 2 - track.offsetLeft;
        const total = () => track.scrollWidth - cards[0].offsetWidth;

        const pose = () => {
          const mid = window.innerWidth / 2;
          cards.forEach((c) => {
            const r = c.getBoundingClientRect();
            const d = (r.left + r.width / 2 - mid) / r.width; // card widths from centre
            const k = gsap.utils.clamp(-2.2, 2.2, d);
            gsap.set(c.firstElementChild, {
              rotateY: -k * 32,
              z: -Math.abs(k) * 220,
              opacity: 1 - Math.max(0, Math.abs(k) - 1.2) * 0.6,
            });
          });
        };

        gsap.fromTo(
          track,
          { x: () => first() },
          {
            x: () => first() - total(),
            ease: 'none',
            scrollTrigger: {
              trigger: root.current,
              start: 'top top',
              end: () => `+=${total() * 1.1}`,
              pin: true,
              scrub: 0.4,
              invalidateOnRefresh: true,
              onUpdate: pose,
              onRefresh: pose,
            },
          },
        );
        gsap.ticker.add(pose);
        return () => gsap.ticker.remove(pose);
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="components" aria-labelledby="components-title" className="relative overflow-hidden border-t border-line bg-base">
      <div className="flex min-h-[100svh] flex-col justify-center py-24 lg:pb-6 lg:pt-24">
        <div className="wrap">
          <SectionHead id="components-title" title="One console for five aircraft systems.">
            Each component keeps its own model, its own units and its own risk limits. You never pick which one; the
            console routes every file to the right model by itself.
          </SectionHead>
        </div>

        <div className="flow mt-8">
          <ul className="flow-track">
            {ITEMS.map((it, i) => (
              <li key={it.name} className="flow-card">
                <Link href="/demo/" className="flow-inner group">
                  <div className="flow-media relative aspect-[16/10] overflow-hidden bg-[#0e1013]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={it.img} alt={`${it.name} model in the AeroSentinel console`} loading="lazy" className="zoom-img absolute inset-0 h-full w-full object-cover" />
                    <span className="data caption-4 absolute left-4 top-4 rounded-md bg-black/50 px-2 py-1 text-white backdrop-blur">0{i + 1} / 05</span>
                  </div>
                  <div className="flex flex-1 flex-col p-5 sm:p-6">
                    <div className="flex items-start justify-between gap-4">
                      <h3 className="heading-6 text-ink">{it.name}</h3>
                      <ArrowUpRight size={18} className="mt-1 shrink-0 text-faint transition-colors duration-300 group-hover:text-accent" aria-hidden="true" />
                    </div>
                    <p className="caption-4 mt-2 text-accent">{it.unit}</p>
                    <p className="body-6 mt-3 text-muted">{it.watch}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
