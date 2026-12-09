'use client';

import { useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { FileArrowUp, Cpu, ListChecks, HandPalm } from '@phosphor-icons/react';
import { SectionHead } from './ui';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const STEPS = [
  {
    icon: FileArrowUp,
    t: 'Upload a sensor file',
    d: 'Drop a CSV of readings per unit over time, from any of the five components. Logs up to 4 GB are fine.',
    tag: 'CSV · any column names',
  },
  {
    icon: Cpu,
    t: 'AeroSentinel reads it',
    d: 'It recognises the component from the shape of the data, never from column names, then removes the effect of altitude, load and temperature on every reading.',
    tag: 'Recognise · correct · score',
  },
  {
    icon: ListChecks,
    t: 'Act on the result',
    d: 'Remaining life, risk band, drifting sensors and the reasons for every unit, with a suggested next step. Export to CSV or JSON.',
    tag: 'About 0.1 ms per reading',
  },
];

export default function HowItWorks() {
  const root = useRef<HTMLElement>(null);

  // Desktop: the section pins, a runway rushes underfoot and each step flies out of the distance.
  // Phones and reduced motion: a plain list.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
        const steps = gsap.utils.toArray<HTMLElement>('.tunnel-step', root.current);
        const tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: { trigger: root.current, start: 'top top', end: '+=300%', pin: true, scrub: 0.4 },
        });
        tl.to('.runway', { backgroundPositionY: '+=1400px', duration: steps.length * 2 }, 0);
        tl.to('.tunnel-fill', { scaleX: 1, duration: steps.length * 2 }, 0);
        steps.forEach((el, i) => {
          const at = i * 2;
          gsap.set(el, { z: -1600, opacity: 0, rotateX: 14 });
          tl.to(el, { z: 0, opacity: 1, rotateX: 0, duration: 1, ease: 'power2.out' }, at);
          tl.to(`.tunnel-dot-${i}`, { scale: 1, backgroundColor: '#0b6fe0', duration: 0.3 }, at + 0.5);
          if (i < steps.length - 1) tl.to(el, { z: 700, opacity: 0, rotateX: -8, duration: 1, ease: 'power2.in' }, at + 1.5);
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="how" aria-labelledby="how-title" className="relative overflow-hidden border-t border-line bg-base">
      <div className="wrap relative flex min-h-[100svh] flex-col justify-center py-24 lg:pb-6 lg:pt-24">
        <SectionHead id="how-title" title="From a sensor file to a decision in three steps.">
          No setup and no mapping of columns. The console works out what it is looking at, and stops if it is not sure.
        </SectionHead>

        {/* Desktop: the tunnel */}
        <div className="tunnel relative mt-10 hidden lg:block" aria-hidden="true">
          <div className="runway" />
          <div className="tunnel-stage">
            {STEPS.map((s, i) => {
              const Icon = s.icon;
              return (
                <div key={s.t} className="tunnel-step">
                  <div className="flex items-start gap-6">
                    <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-accent text-white shadow-[0_16px_32px_-12px_rgb(11_111_224/0.6)]">
                      <Icon size={30} aria-hidden="true" />
                    </span>
                    <div>
                      <span className="data caption-4 text-accent">STEP 0{i + 1} / 03</span>
                      <h3 className="heading-5 mt-1 text-ink">{s.t}</h3>
                      <p className="body-3 mt-3 max-w-[520px] text-muted">{s.d}</p>
                      <span className="caption-4 mt-4 inline-block rounded-md border border-line bg-surface px-2 py-1 text-muted">{s.tag}</span>
                      {i === 1 && (
                        <p className="body-6 mt-4 flex max-w-[520px] items-start gap-2 text-muted">
                          <HandPalm size={18} className="mt-0.5 shrink-0 text-degrading" aria-hidden="true" />
                          <span><span className="text-ink">Less than 80% sure?</span> It stops with “not recognised” and hands the file to a person.</span>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-4">
            {STEPS.map((s, i) => (
              <span key={s.t} className={`tunnel-dot tunnel-dot-${i}`} />
            ))}
            <span className="relative h-px flex-1 bg-line">
              <span className="tunnel-fill absolute inset-0 origin-left scale-x-0 bg-accent" />
            </span>
          </div>
        </div>

        {/* Phones, reduced motion and screen readers: the steps as a list */}
        <ol className="tunnel-list mt-12 grid grid-cols-1 gap-6">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            return (
              <li key={s.t} className="flex items-start gap-4 rounded-2xl border border-line bg-surface p-5">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent text-white">
                  <Icon size={22} aria-hidden="true" />
                </span>
                <div>
                  <span className="data caption-4 text-accent">Step {i + 1}</span>
                  <h3 className="heading-6 mt-1 text-ink">{s.t}</h3>
                  <p className="body-6 mt-2 text-muted">{s.d}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
