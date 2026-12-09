'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Clock, Gauge, Waveform, Path } from '@phosphor-icons/react';
import { EASE } from '@/lib/site';
import { Reveal, SectionHead } from './ui';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const QUESTIONS = [
  {
    id: 'life',
    icon: Clock,
    q: 'How long has it got?',
    a: 'Remaining useful life in the component’s own units, with an 80% range and the window it is likely to reach end of life in.',
  },
  {
    id: 'risk',
    icon: Gauge,
    q: 'How worried should I be?',
    a: 'One of four risk bands, from Normal to Failure likely, with the probability of each. Always written as a word, never colour alone.',
  },
  {
    id: 'where',
    icon: Waveform,
    q: 'What is changing, and where?',
    a: 'A health score against healthy units and the drift of every sensor, shaded part by part on the component’s schematic.',
  },
  {
    id: 'why',
    icon: Path,
    q: 'Why does the model think so?',
    a: 'The sensors that pushed this forecast up or down, ranked, so an engineer can check the call against the readings.',
  },
] as const;
type Id = (typeof QUESTIONS)[number]['id'];

function LifePanel() {
  const scale = 125;
  const bands = [
    { to: 15, c: 'bg-critical', l: 'Critical' },
    { to: 30, c: 'bg-warning', l: 'Warning' },
    { to: 60, c: 'bg-degrading', l: 'Degrading' },
    { to: 125, c: 'bg-healthy', l: 'Healthy' },
  ];
  let from = 0;
  return (
    <div>
      <p className="caption-2 text-faint">Remaining useful life</p>
      <p className="mt-2 flex items-baseline gap-2">
        <span className="data text-6xl leading-none text-ink">23</span>
        <span className="body-5 text-muted">engine cycles</span>
      </p>
      <p className="body-6 mt-2 text-muted">
        80% range <span className="data text-ink">17 to 31</span> · end of life between cycles <span className="data text-ink">312 and 326</span>
      </p>
      <div className="relative mt-10">
        <div className="flex h-2 overflow-hidden rounded-full">
          {bands.map((b) => {
            const w = ((b.to - from) / scale) * 100;
            from = b.to;
            return <span key={b.l} className={`${b.c} opacity-70`} style={{ width: `${w}%` }} />;
          })}
        </div>
        <div className="absolute -top-2 h-6 rounded-sm border border-ink/80" style={{ left: `${(17 / scale) * 100}%`, width: `${(14 / scale) * 100}%` }} aria-hidden="true" />
        <div className="absolute -top-4 h-10 w-0.5 bg-ink" style={{ left: `${(23 / scale) * 100}%` }} aria-hidden="true" />
        <div className="mt-3 flex justify-between caption-5 text-faint data">
          <span>0</span><span>30</span><span>60</span><span>125+</span>
        </div>
      </div>
    </div>
  );
}

function RiskPanel() {
  const rows = [
    { l: 'Normal', p: 4, c: 'bg-healthy' },
    { l: 'At risk', p: 21, c: 'bg-degrading' },
    { l: 'High risk', p: 61, c: 'bg-warning' },
    { l: 'Failure likely', p: 14, c: 'bg-critical' },
  ];
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="caption-2 text-faint">Risk band</p>
        <span className="caption-4 rounded-md bg-warning/15 px-2 py-0.5 text-warning">Warning · High risk</span>
      </div>
      <ul className="mt-6 space-y-4">
        {rows.map((r, i) => (
          <li key={r.l} className="grid grid-cols-[112px_1fr_48px] items-center gap-4">
            <span className="body-6 text-muted">{r.l}</span>
            <span className="h-2 overflow-hidden rounded-full bg-raised">
              <motion.span
                className={`block h-full rounded-full ${r.c}`}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: r.p / 100 }}
                style={{ transformOrigin: 'left' }}
                transition={{ duration: 0.8, ease: EASE, delay: 0.1 + i * 0.06 }}
              />
            </span>
            <span className="data body-6 text-right text-ink">{r.p}%</span>
          </li>
        ))}
      </ul>
      <div className="mt-8 grid grid-cols-5 gap-2">
        {[
          ['Critical', 'text-critical'],
          ['Warning', 'text-warning'],
          ['Degrading', 'text-degrading'],
          ['Healthy', 'text-healthy'],
          ['Too short', 'text-muted'],
        ].map(([l, c]) => (
          <span key={l} className={`caption-4 rounded-md border border-line px-2 py-1 text-center ${c} ${l === 'Warning' ? 'border-warning/50 bg-warning/10' : ''}`}>
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}

function WherePanel() {
  const parts = [
    { p: 'Fan', d: 0.2 },
    { p: 'LPC', d: 1.1 },
    { p: 'HPC', d: 2.1 },
    { p: 'Combustor', d: 0.9 },
    { p: 'HPT', d: 1.6 },
    { p: 'LPT', d: 2.4 },
  ];
  const tone = (d: number) => (d >= 2 ? '#c24e00' : d >= 1 ? '#9a7200' : '#198038');
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="caption-2 text-faint">Sensor drift by part, gas path</p>
        <p className="caption-2 text-faint">Health score <span className="data text-ink">0.41</span></p>
      </div>
      {/* schematic strip: parts in gas path order, shaded by drift */}
      <div className="mt-6 flex h-20 items-center gap-1">
        {parts.map((x, i) => (
          <motion.div
            key={x.p}
            className="relative flex h-full flex-1 items-end justify-center rounded-md border border-line pb-2"
            style={{ height: `${56 + (i === 0 ? 24 : i < 3 ? 12 - i * 4 : 0)}%` }}
            initial={{ backgroundColor: 'rgba(31,31,31,1)' }}
            animate={{ backgroundColor: `${tone(x.d)}${x.d >= 2 ? '33' : x.d >= 1 ? '26' : '1a'}` }}
            transition={{ duration: 0.8, ease: EASE, delay: i * 0.06 }}
          >
            <span className="caption-5 text-muted">{x.p}</span>
          </motion.div>
        ))}
      </div>
      <ul className="mt-6 space-y-2">
        {[
          { s: 'T50', n: 'LPT outlet temperature', d: 2.4 },
          { s: 'T30', n: 'HPC outlet temperature', d: 2.1 },
          { s: 'Ps30', n: 'HPC static pressure', d: 1.8 },
        ].map((r) => (
          <li key={r.s} className="flex items-center justify-between border-b border-line py-2">
            <span className="body-6 text-muted">
              <span className="data mr-2 text-ink">{r.s}</span>
              {r.n}
            </span>
            <span className="data body-6" style={{ color: tone(r.d) }}>+{r.d.toFixed(1)}σ</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WhyPanel() {
  const rows = [
    { s: 'T50 · LPT outlet temp', v: -7.8 },
    { s: 'T30 · HPC outlet temp', v: -5.9 },
    { s: 'Ps30 · HPC pressure', v: -4.2 },
    { s: 'Nc · core speed', v: -2.1 },
    { s: 'phi · fuel flow ratio', v: 1.6 },
  ];
  const max = 8;
  return (
    <div>
      <p className="caption-2 text-faint">What moved the forecast, in cycles</p>
      <ul className="mt-6 space-y-3">
        {rows.map((r, i) => {
          const w = (Math.abs(r.v) / max) * 50;
          return (
            <li key={r.s} className="grid grid-cols-[1fr_1.4fr_44px] items-center gap-4 sm:grid-cols-[176px_1fr_48px]">
              <span className="body-6 truncate text-muted">{r.s}</span>
              <span className="relative h-3">
                <span className="absolute inset-y-[-4px] left-1/2 w-px bg-line-strong" aria-hidden="true" />
                <motion.span
                  className={`absolute top-0 h-3 rounded-sm ${r.v < 0 ? 'bg-warning/80' : 'bg-accent/80'}`}
                  style={{ [r.v < 0 ? 'right' : 'left']: '50%', width: `${w}%`, transformOrigin: r.v < 0 ? 'right' : 'left' }}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.7, ease: EASE, delay: 0.1 + i * 0.06 }}
                />
              </span>
              <span className="data body-6 text-right text-ink">{r.v > 0 ? '+' : ''}{r.v.toFixed(1)}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-6 flex gap-6 caption-5 text-faint">
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-warning/80" />shortens life</span>
        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-accent/80" />extends life</span>
      </div>
    </div>
  );
}

const PANELS: Record<Id, () => React.ReactElement> = { life: LifePanel, risk: RiskPanel, where: WherePanel, why: WhyPanel };

export default function Answers() {
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const st = useRef<ScrollTrigger | null>(null);

  // Desktop: the section pins and the four answers turn past on the faces of a cube.
  // Phones and reduced motion: the same cards, stacked.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
        const ring = root.current!.querySelector<HTMLElement>('.cube-ring')!;
        const tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: {
            trigger: root.current,
            start: 'top top',
            end: '+=320%',
            pin: true,
            scrub: 0.4,
            onUpdate: (self) => setActive(Math.min(3, Math.round(self.progress * 3))),
          },
        });
        st.current = tl.scrollTrigger ?? null;
        // enter tilted, turn three faces with a pause on each, settle flat
        tl.fromTo(ring, { rotateX: 18, rotateY: 28, z: -260 }, { rotateX: 6, rotateY: 0, z: 0, duration: 0.6 })
          .to(ring, { rotateY: -90, duration: 1 }, '+=0.35')
          .to(ring, { rotateY: -180, duration: 1 }, '+=0.35')
          .to(ring, { rotateY: -270, duration: 1 }, '+=0.35')
          .to(ring, { rotateX: 0, duration: 0.4 }, '+=0.2');
        tl.fromTo('.cube-shadow', { scaleX: 0.6, opacity: 0.2 }, { scaleX: 1, opacity: 0.55, duration: 0.6 }, 0);
        return () => {
          st.current = null;
        };
      });
    },
    { scope: root },
  );

  // Clicking a question scrolls to its face
  const jump = (i: number) => {
    const t = st.current;
    if (!t) return setActive(i);
    // matches the timeline: faces sit at 0.6, 1.95, 3.3, 4.65 of 5.25
    const at = [0.6, 1.95, 3.3, 4.65][i] / 5.25;
    window.scrollTo({ top: t.start + (t.end - t.start) * at, behavior: 'smooth' });
  };

  return (
    <section ref={root} id="answers" aria-labelledby="answers-title" className="answers3d relative overflow-hidden border-t border-line bg-base">
      <div className="blueprint pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_65%_55%,black_15%,transparent_65%)]" aria-hidden="true" />
      <div className="wrap relative grid min-h-[100svh] grid-cols-1 items-center gap-12 py-24 lg:grid-cols-12 lg:gap-8 lg:py-0">
        <div className="lg:col-span-5">
          <SectionHead id="answers-title" title="Four answers for every unit in your fleet.">
            Upload once and every engine, cell, gearbox, hydraulic session or power switch gets the same four answers, on
            one screen, in plain words.
          </SectionHead>

          <ol className="mt-10 hidden flex-col gap-1 lg:flex" aria-label="The four answers">
            {QUESTIONS.map((q, i) => {
              const on = i === active;
              const Icon = q.icon;
              return (
                <li key={q.id}>
                  <button
                    type="button"
                    onClick={() => jump(i)}
                    aria-current={on ? 'step' : undefined}
                    className={`group flex w-full items-center gap-4 rounded-xl px-3 py-3 text-left transition-colors duration-300 ${on ? 'bg-surface' : 'hover:bg-surface/60'}`}
                  >
                    <span className={`data caption-4 w-6 ${on ? 'text-accent' : 'text-faint'}`}>0{i + 1}</span>
                    <Icon size={20} weight={on ? 'fill' : 'regular'} className={on ? 'text-accent' : 'text-faint'} aria-hidden="true" />
                    <span className={`title-2 transition-colors ${on ? 'text-ink' : 'text-muted group-hover:text-ink'}`}>{q.q}</span>
                    <span className="ml-auto h-px flex-1 max-w-[48px] origin-left bg-accent transition-transform duration-500" style={{ transform: `scaleX(${on ? 1 : 0})` }} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        {/* The cube (desktop) or a stack of cards (phones) */}
        <div className="cube-stage relative lg:col-span-7">
          <div className="cube-pivot">
          <div className="cube-ring">
            {QUESTIONS.map((q, i) => {
              const Panel = PANELS[q.id];
              const Icon = q.icon;
              return (
                <article key={q.id} className="cube-face" style={{ ['--i' as string]: i }} aria-label={q.q}>
                  <header className="mb-6 flex items-start gap-3 border-b border-line pb-4">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10">
                      <Icon size={18} weight="fill" className="text-accent" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="title-2 text-ink">{q.q}</h3>
                      <p className="body-6 mt-1 text-muted">{q.a}</p>
                    </div>
                    <span className="data caption-4 ml-auto text-faint">0{i + 1}/04</span>
                  </header>
                  <Panel />
                  <p className="caption-5 mt-6 text-faint">Engine 07 · sample unit, illustrative values</p>
                </article>
              );
            })}
          </div>
          </div>
          <div className="cube-shadow" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
