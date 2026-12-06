'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { retryImport } from '@/lib/retryImport';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { finishIntro } from '@/lib/intro';
import { DemoButton } from './ui';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const SkyScene = dynamic(() => retryImport(() => import('./SkyScene')), { ssr: false });

// Development review aid: ?introSlow=8 slows the whole shot (the scene reads the same value)
const slow = () =>
  process.env.NODE_ENV !== 'production'
    ? Math.max(1, Number(new URLSearchParams(window.location.search).get('introSlow')) || 1)
    : 1;

type Phase = 'intro' | 'boom' | 'shown';

const KICKER = 'Predictive maintenance for aircraft';

// One chapter per beat of the engine tour, in step with the camera in SkyScene
const TOUR = [
  {
    title: 'The fan',
    body: 'Twenty-four titanium blades move most of the air. Inlet temperature here is the baseline every other reading is corrected against.',
    chips: ['T2 inlet temperature', 'Nf fan speed'],
  },
  {
    title: 'Under the cowl',
    body: 'Lift the casings and the gas path appears: booster, compressor, combustor, turbines. Every stage leaves a trace in the sensors.',
    chips: ['T24', 'P30', 'Nc core speed'],
  },
  {
    title: 'Every module',
    body: 'Pulled apart, each module carries its own sensors. AeroSentinel reads them together, so a drift in one stage is seen against the rest.',
    chips: ['T24', 'T30', 'T50', 'Ps30', 'phi'],
  },
  {
    title: 'The hot core',
    body: 'The combustor and turbines wear fastest. Exhaust temperature creeping up here is the clearest early sign of a coming removal.',
    chips: ['T30 +2.1σ', 'T50 +2.4σ'],
  },
  {
    title: 'One forecast',
    body: 'Every sensor becomes one answer: 23 cycles left, a range of 17 to 31, risk band Warning, and the readings behind it.',
    chips: ['Remaining life', 'Risk band', 'Why'],
  },
];

/* The opening and the hero are one shot: it plays on every load (about 3 s),
   then the title rests over the clouds and scrolling dives through them. */
export default function SkyHero() {
  const section = useRef<HTMLElement>(null);
  const scroll = useMemo(() => ({ p: 0 }), []);
  const [phase, setPhase] = useState<Phase>('intro');
  const [skip, setSkip] = useState(false);
  const [active, setActive] = useState(true);
  const timers = useRef<number[]>([]);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms * slow()));
  };

  const reveal = useCallback(() => {
    setPhase('shown');
    finishIntro();
    document.documentElement.setAttribute('data-intro', 'done');
  }, []);

  const skipNow = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setSkip(true);
    reveal();
  }, [reveal]);

  // Every load starts at the top with the shot; reduced motion goes straight to the title
  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
    const html = document.documentElement;
    if (html.getAttribute('data-intro') === 'skip') {
      setSkip(true);
      reveal();
      return;
    }
    html.setAttribute('data-intro', 'play');
    later(skipNow, 6500); // if WebGL never starts, never trap the visitor
    const onKey = (e: KeyboardEvent) => {
      if (['Escape', 'Enter', ' ', 'ArrowDown', 'PageDown'].includes(e.key)) skipNow();
    };
    const onWheel = () => skipNow();
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: true, once: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
      timers.current.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onBoom = useCallback(() => {
    setPhase('boom');
    later(reveal, 180);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  // Stop rendering the sky once it has scrolled away
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setActive(e.isIntersecting), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // The dive: copy lifts away, a second line passes, the clouds whiten into the page
  useGSAP(
    () => {
      ScrollTrigger.create({
        trigger: section.current,
        start: 'top top',
        end: 'bottom bottom',
        scrub: true,
        onUpdate: (self) => {
          scroll.p = self.progress;
          // the engine tour is on: lets narrow screens fade a cream panel under its copy
          const on = self.progress > 0.42 ? 'on' : 'off';
          if (section.current && section.current.dataset.tour !== on) section.current.dataset.tour = on;
        },
      });
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const tl = gsap.timeline({
        scrollTrigger: { trigger: section.current, start: 'top top', end: 'bottom bottom', scrub: 0.3 },
        defaults: { ease: 'none' },
      });
      // timings follow the camera keys in SkyScene: aircraft 0.14, engine 0.26–0.36, studio 0.36–0.44,
      // then one chapter per beat of the engine tour
      tl.to('.sky-copy', { yPercent: -60, scale: 0.92, opacity: 0, duration: 0.08 }, 0)
        .to('.sky-hint', { opacity: 0, duration: 0.03 }, 0)
        .fromTo('.sky-line > *', { opacity: 0, x: -50 }, { opacity: 1, x: 0, duration: 0.04, stagger: 0.01 }, 0.23)
        .to('.sky-line > *', { opacity: 0, x: -30, duration: 0.03, stagger: 0.005 }, 0.33)
        .to('.sky-shaft, .sky-vignette', { opacity: 0, duration: 0.08 }, 0.36)
        .fromTo('.tour-rail', { opacity: 0 }, { opacity: 1, duration: 0.03 }, 0.43);
      const beats: [number, number][] = [[0.44, 0.535], [0.565, 0.645], [0.67, 0.785], [0.81, 0.885], [0.9, 2]];
      beats.forEach(([a, b], i) => {
        tl.fromTo(`.tour-ch-${i} > *`, { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.03, stagger: 0.006 }, a);
        tl.fromTo(`.tour-dot-${i}`, { scale: 0.6, backgroundColor: '#d0c3b0' }, { scale: 1, backgroundColor: '#0b6fe0', duration: 0.02 }, a);
        if (b < 1) tl.to(`.tour-ch-${i} > *`, { opacity: 0, y: -30, duration: 0.025, stagger: 0.004 }, b);
      });
      tl.to({}, { duration: 0.01 }, 0.99);
    },
    { scope: section },
  );

  return (
    <section ref={section} id="top" aria-labelledby="sky-title" className="sky-hero relative h-[1000vh]" data-phase={phase}>
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-[#2a2440]">
        <div className="sky-canvas absolute inset-0" aria-hidden="true">
          <SkyScene onBoom={onBoom} onReady={() => {}} scroll={scroll} skipIntro={skip} active={active} />
        </div>
        <div className="sky-shaft pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="sky-vignette pointer-events-none absolute inset-0" aria-hidden="true" />

        {/* Title over the clouds */}
        <div className="sky-copy absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <p className="sky-kicker data" aria-label={KICKER}>
            {KICKER.split('').map((ch, i) => (
              <span key={i} style={{ transitionDelay: `${0.25 + i * 0.018}s` }} aria-hidden="true">
                {ch === ' ' ? ' ' : ch}
              </span>
            ))}
          </p>
          <h1 id="sky-title" className="sky-title">
            {'AEROSENTINEL'.split('').map((ch, i) => (
              <span key={i} style={{ transitionDelay: `${0.05 + i * 0.045}s` }}>
                {ch}
              </span>
            ))}
          </h1>
          <p className="sky-sub body-lead">Remaining life, risk and the reason, for every aircraft component.</p>
          <div className="sky-cta mt-8 flex flex-wrap items-center justify-center gap-3">
            <DemoButton />
            <a href="#how" className="btn btn-lg button-md sky-ghost">
              See how it works
            </a>
          </div>
        </div>

        {/* Under the clouds, while the camera circles the engine */}
        <div className="sky-line pointer-events-none absolute inset-y-0 left-0 flex w-full max-w-[640px] flex-col justify-end px-6 pb-14 sm:px-12 lg:px-16">
          <div className="absolute inset-x-0 bottom-0 h-[70%] w-[150%] bg-gradient-to-tr from-[rgb(70_35_30/0.55)] via-[rgb(70_35_30/0.2)] to-transparent opacity-0" aria-hidden="true" />
          <p className="sky-kicker data relative !mb-4 !pl-0 text-left opacity-0">Under the wing</p>
          <h2 className="relative text-[clamp(2rem,4.4vw,3.75rem)] font-semibold leading-[1.02] tracking-[-0.035em] text-white opacity-0 [text-shadow:0_4px_40px_rgb(90_40_30/0.45)]">
            Know which part needs attention next, and why.
          </h2>
          <p className="body-lead relative mt-5 max-w-[500px] text-white/90 opacity-0 [text-shadow:0_2px_16px_rgb(90_40_30/0.5)]">
            AeroSentinel reads a file of sensor readings, recognises the component and forecasts its remaining useful
            life, its risk band and the sensors behind the call.
          </p>
          <dl className="relative mt-8 grid max-w-[460px] grid-cols-2 gap-6 border-t border-white/30 pt-5 opacity-0">
            <div>
              <dt className="caption-2 text-white/75">Turbofan risk band correct</dt>
              <dd className="data mt-1 text-xl leading-7 text-white">90.3 to 93.1%</dd>
            </div>
            <div>
              <dt className="caption-2 text-white/75">Files sent to a wrong model</dt>
              <dd className="data mt-1 text-xl leading-7 text-white">0 of 960</dd>
            </div>
          </dl>
        </div>

        {/* The engine tour: the turbofan holds centre stage while these chapters pass beside it */}
        <div className="tour-copy pointer-events-none absolute inset-y-0 left-0 w-full max-w-[560px] px-6 sm:px-12 lg:px-16">
          {TOUR.map((c, i) => (
            <div key={c.title} className={`tour-ch tour-ch-${i} absolute inset-x-6 bottom-10 sm:inset-x-12 lg:inset-x-16 lg:bottom-auto lg:top-1/2 lg:-translate-y-1/2`}>
              <p className="data caption-4 tracking-[0.3em] text-accent opacity-0">
                {String(i + 1).padStart(2, '0')} / 05
              </p>
              <h2 className="mt-3 text-[clamp(2.25rem,4.6vw,4rem)] font-semibold leading-[1] tracking-[-0.04em] text-ink opacity-0">{c.title}</h2>
              <p className="body-lead mt-5 max-w-[440px] text-muted opacity-0">{c.body}</p>
              <ul className="mt-6 flex flex-wrap gap-2 opacity-0">
                {c.chips.map((chip) => (
                  <li key={chip} className="data caption-4 rounded-full border border-line-strong bg-card/80 px-3 py-1 text-ink">
                    {chip}
                  </li>
                ))}
              </ul>
              {i === TOUR.length - 1 && (
                <div className="pointer-events-auto mt-8 opacity-0">
                  <DemoButton />
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="tour-rail pointer-events-none absolute right-6 top-1/2 flex -translate-y-1/2 flex-col gap-3 opacity-0 sm:right-10" aria-hidden="true">
          {TOUR.map((c, i) => (
            <span key={c.title} className={`tour-dot tour-dot-${i} h-2 w-2 rounded-full bg-line-strong`} />
          ))}
        </div>

        <div className="sky-hint pointer-events-none absolute inset-x-0 bottom-8 flex flex-col items-center gap-2">
          <span className="caption-4 data tracking-[0.3em] text-white/80">SCROLL TO DESCEND</span>
          <span className="sky-hint-line" />
        </div>

        <div className="sky-white pointer-events-none absolute inset-0 bg-base opacity-0" aria-hidden="true" />
        <div className="sky-flash pointer-events-none absolute inset-0" aria-hidden="true" />

        {phase === 'intro' && (
          <button type="button" className="sky-skip button-sm" onClick={skipNow}>
            Skip intro
          </button>
        )}
      </div>
    </section>
  );
}
