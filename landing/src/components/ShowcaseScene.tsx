'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import SceneWarmup from './SceneWarmup';
import { Environment, Html, Lightformer, PerformanceMonitor } from '@react-three/drei';

const DPR_MAX = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.35) : 1;

/* Five aircraft systems, each built as a stack of layers. Scroll assembles a
   model, pulls its layers apart into a floating exploded view with every layer
   named, then folds it away for the next one. */

export type Drive = { p: number }; // 0..1 across all five chapters
export const CHAPTERS = 5;

const ORANGE = '#ff7a2b';
const BLUE = '#3fa2ff';

/* ── Materials, shared by every model ── */

function useMats() {
  return useMemo(
    () => ({
      steel: new THREE.MeshStandardMaterial({ color: '#c9ced6', metalness: 0.92, roughness: 0.24 }),
      dark: new THREE.MeshStandardMaterial({ color: '#3a3f47', metalness: 0.85, roughness: 0.35 }),
      bronze: new THREE.MeshStandardMaterial({ color: '#a8927e', metalness: 0.85, roughness: 0.32 }),
      copper: new THREE.MeshStandardMaterial({ color: '#c8743a', metalness: 0.9, roughness: 0.28 }),
      ceramic: new THREE.MeshStandardMaterial({ color: '#eceae4', metalness: 0.05, roughness: 0.6 }),
      blueWrap: new THREE.MeshStandardMaterial({ color: '#0b6fe0', metalness: 0.35, roughness: 0.4 }),
      silicon: new THREE.MeshStandardMaterial({ color: '#1d2433', metalness: 0.6, roughness: 0.2, emissive: BLUE, emissiveIntensity: 0.8 }),
      glowO: new THREE.MeshStandardMaterial({ color: '#3a1d0e', emissive: ORANGE, emissiveIntensity: 3, toneMapped: false }),
      glowB: new THREE.MeshStandardMaterial({ color: '#0d2236', emissive: BLUE, emissiveIntensity: 3, toneMapped: false }),
      glass: new THREE.MeshStandardMaterial({ color: '#9fc6ff', metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.18 }),
    }),
    [],
  );
}
type Mats = ReturnType<typeof useMats>;

/* ── Building blocks ── */

function Rotor({ r0, r1, n, chord = 0.08, twist = 0.5, mat, hubMat }: { r0: number; r1: number; n: number; chord?: number; twist?: number; mat: THREE.Material; hubMat: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current!;
    const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = (r0 + r1) / 2;
      o.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      o.rotation.set(0, a, 0);
      o.rotateZ(twist);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [n, r0, r1, twist]);
  return (
    <group>
      <instancedMesh ref={ref} args={[undefined, undefined, n]} material={mat}>
        <boxGeometry args={[0.02, chord, r1 - r0]} />
      </instancedMesh>
      <mesh material={hubMat}>
        <cylinderGeometry args={[r0, r0, chord * 1.3, 40]} />
      </mesh>
    </group>
  );
}

function Gear({ r, teeth, depth = 0.18, mat, hole = 0.12 }: { r: number; teeth: number; depth?: number; mat: THREE.Material; hole?: number }) {
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    const tooth = (r * 0.12);
    for (let i = 0; i < teeth * 2; i++) {
      const a0 = (i / (teeth * 2)) * Math.PI * 2;
      const a1 = ((i + 1) / (teeth * 2)) * Math.PI * 2;
      const rr = i % 2 === 0 ? r + tooth : r;
      if (i === 0) s.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      else s.lineTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      s.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr);
    }
    s.closePath();
    const h = new THREE.Path();
    h.absarc(0, 0, hole, 0, Math.PI * 2, true);
    s.holes.push(h);
    // lightening holes, like a real web
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const p = new THREE.Path();
      p.absarc(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.16, 0, Math.PI * 2, true);
      if (r > 0.5) s.holes.push(p);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 1, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -depth / 2, 0);
    return g;
  }, [r, teeth, depth, hole]);
  return <mesh geometry={geo} material={mat} />;
}

function Tube({ r, h, mat, t = 0.02 }: { r: number; h: number; mat: THREE.Material; t?: number }) {
  const geo = useMemo(() => {
    const g = new THREE.LatheGeometry([new THREE.Vector2(r - t, -h / 2), new THREE.Vector2(r, -h / 2), new THREE.Vector2(r, h / 2), new THREE.Vector2(r - t, h / 2), new THREE.Vector2(r - t, -h / 2)], 64);
    g.computeVertexNormals();
    return g;
  }, [r, h, t]);
  return <mesh geometry={geo} material={mat} />;
}

/* ── The five models, each a list of layers from top to bottom ── */

type Layer = { key: string; label: string; note: string; h: number; node: React.ReactNode; spin?: number; r: number };

function turbofan(m: Mats): Layer[] {
  return [
    { key: 'fan', label: 'Fan', note: 'T2 · inlet temperature', h: 0.6, r: 1.25, spin: 0.6, node: (
      <group>
        <Rotor r0={0.3} r1={1.2} n={22} chord={0.22} twist={0.6} mat={m.steel} hubMat={m.dark} />
        <mesh position={[0, 0.3, 0]} material={m.dark}><coneGeometry args={[0.3, 0.5, 40]} /></mesh>
      </group>
    ) },
    { key: 'lpc', label: 'Low pressure compressor', note: 'T24 · drift +1.1σ', h: 0.35, r: 0.8, spin: 0.9, node: (
      <group>{[0.08, -0.08].map((y) => <group key={y} position={[0, y, 0]}><Rotor r0={0.26} r1={0.78} n={30} chord={0.07} mat={m.steel} hubMat={m.dark} /></group>)}</group>
    ) },
    { key: 'hpc', label: 'High pressure compressor', note: 'T30 · drift +2.1σ', h: 0.45, r: 0.66, spin: -1.4, node: (
      <group>{[0.14, 0, -0.14].map((y, i) => <group key={y} position={[0, y, 0]}><Rotor r0={0.24} r1={0.64 - i * 0.04} n={36} chord={0.05} mat={m.steel} hubMat={m.dark} /></group>)}</group>
    ) },
    { key: 'comb', label: 'Combustor', note: 'the hot core', h: 0.3, r: 0.6, node: (
      <group>
        <mesh rotation={[Math.PI / 2, 0, 0]} material={m.glowO}><torusGeometry args={[0.42, 0.09, 20, 80]} /></mesh>
        <Tube r={0.58} h={0.26} mat={m.dark} />
      </group>
    ) },
    { key: 'turb', label: 'Turbines', note: 'T50 · drift +2.4σ', h: 0.45, r: 0.72, spin: 1.2, node: (
      <group>{[0.12, -0.04, -0.18].map((y, i) => <group key={y} position={[0, y, 0]}><Rotor r0={0.26} r1={0.56 + i * 0.06} n={40} chord={0.06} twist={-0.5} mat={m.bronze} hubMat={m.dark} /></group>)}</group>
    ) },
    { key: 'noz', label: 'Exhaust nozzle', note: 'core exit', h: 0.5, r: 0.6, node: (
      <group>
        <Tube r={0.6} h={0.4} mat={m.steel} t={0.03} />
        <mesh rotation={[Math.PI, 0, 0]} material={m.dark}><coneGeometry args={[0.28, 0.6, 40]} /></mesh>
      </group>
    ) },
  ];
}

function battery(m: Mats): Layer[] {
  return [
    { key: 'cap', label: 'Positive cap', note: 'vent and current interrupt', h: 0.25, r: 0.62, node: (
      <group>
        <mesh material={m.steel}><cylinderGeometry args={[0.6, 0.6, 0.08, 64]} /></mesh>
        <mesh position={[0, 0.09, 0]} material={m.steel}><cylinderGeometry args={[0.24, 0.26, 0.12, 48]} /></mesh>
      </group>
    ) },
    { key: 'ins', label: 'Insulator', note: 'keeps the poles apart', h: 0.1, r: 0.6, node: <mesh material={m.ceramic}><cylinderGeometry args={[0.58, 0.58, 0.04, 64]} /></mesh> },
    { key: 'cath', label: 'Cathode', note: 'capacity fade starts here', h: 1.1, r: 0.56, spin: 0.25, node: (
      <group>{[0.55, 0.45, 0.35].map((r) => <Tube key={r} r={r} h={1.0} mat={m.steel} t={0.012} />)}</group>
    ) },
    { key: 'sep', label: 'Separator', note: 'porous film, ion path', h: 1.1, r: 0.52, node: <Tube r={0.5} h={1.02} mat={m.glass} t={0.01} /> },
    { key: 'anode', label: 'Anode', note: 'graphite on copper foil', h: 1.1, r: 0.48, spin: -0.25, node: (
      <group>{[0.47, 0.4, 0.3].map((r) => <Tube key={r} r={r} h={1.0} mat={m.copper} t={0.012} />)}</group>
    ) },
    { key: 'core', label: 'Electrolyte core', note: 'impedance watched cycle by cycle', h: 1.1, r: 0.2, node: <mesh material={m.glowB}><cylinderGeometry args={[0.07, 0.07, 1.0, 24]} /></mesh> },
    { key: 'can', label: 'Steel can', note: 'negative terminal', h: 1.3, r: 0.64, node: (
      <group>
        <Tube r={0.62} h={1.25} mat={m.blueWrap} t={0.03} />
        <mesh position={[0, -0.62, 0]} material={m.steel}><cylinderGeometry args={[0.62, 0.62, 0.04, 64]} /></mesh>
      </group>
    ) },
  ];
}

function gearbox(m: Mats): Layer[] {
  return [
    { key: 'cover', label: 'Cover', note: 'accessory gearbox housing', h: 0.2, r: 1.3, node: <mesh material={m.dark}><boxGeometry args={[2.4, 0.12, 1.6]} /></mesh> },
    { key: 'g1', label: 'Input stage', note: 'driven from the core shaft', h: 0.3, r: 1.2, node: (
      <group>
        <group position={[-0.45, 0, 0]}><SpinGear speed={0.6}><Gear r={0.7} teeth={28} mat={m.steel} /></SpinGear></group>
        <group position={[0.68, 0, 0]}><SpinGear speed={-1.4}><Gear r={0.32} teeth={12} mat={m.bronze} /></SpinGear></group>
      </group>
    ) },
    { key: 'bear', label: 'Bearing', note: 'vibration on two axes', h: 0.25, r: 0.5, node: <Bearing m={m} /> },
    { key: 'g2', label: 'Output stage', note: 'pump and generator drives', h: 0.3, r: 1.1, node: (
      <group>
        <group position={[0.4, 0, 0.1]}><SpinGear speed={-0.8}><Gear r={0.55} teeth={22} mat={m.copper} /></SpinGear></group>
        <group position={[-0.52, 0, -0.1]}><SpinGear speed={1.1}><Gear r={0.4} teeth={16} mat={m.steel} /></SpinGear></group>
      </group>
    ) },
    { key: 'shaft', label: 'Shaft', note: 'speed and load', h: 0.3, r: 0.3, node: (
      <group>
        <mesh material={m.steel}><cylinderGeometry args={[0.09, 0.09, 0.5, 24]} /></mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} material={m.glowO}><torusGeometry args={[0.16, 0.025, 12, 48]} /></mesh>
      </group>
    ) },
    { key: 'base', label: 'Housing', note: 'mounts and oil sump', h: 0.25, r: 1.3, node: <mesh material={m.dark}><boxGeometry args={[2.4, 0.18, 1.6]} /></mesh> },
  ];
}

function hydraulic(m: Mats): Layer[] {
  return [
    { key: 'end', label: 'End cap', note: 'pressure and flow ports', h: 0.25, r: 0.9, node: (
      <group>
        <mesh material={m.dark}><cylinderGeometry args={[0.85, 0.85, 0.16, 64]} /></mesh>
        {[-0.4, 0.4].map((x) => <mesh key={x} position={[x, 0.12, 0]} material={m.steel}><cylinderGeometry args={[0.12, 0.12, 0.12, 24]} /></mesh>)}
      </group>
    ) },
    { key: 'valve', label: 'Valve plate', note: 'kidney ports, wear watched', h: 0.12, r: 0.8, node: <mesh material={m.ceramic}><cylinderGeometry args={[0.75, 0.75, 0.04, 64]} /></mesh> },
    { key: 'block', label: 'Cylinder block', note: 'nine bores, turning', h: 0.6, r: 0.75, spin: 0.7, node: (
      <group>
        <Tube r={0.72} h={0.55} mat={m.steel} t={0.06} />
        {Array.from({ length: 9 }).map((_, i) => {
          const a = (i / 9) * Math.PI * 2;
          return <mesh key={i} position={[Math.sin(a) * 0.45, 0, Math.cos(a) * 0.45]} material={m.dark}><cylinderGeometry args={[0.1, 0.1, 0.56, 20]} /></mesh>;
        })}
      </group>
    ) },
    { key: 'press', label: 'Pressure ring', note: 'system pressure, live', h: 0.15, r: 0.6, node: <mesh rotation={[Math.PI / 2, 0, 0]} material={m.glowO}><torusGeometry args={[0.45, 0.04, 16, 80]} /></mesh> },
    { key: 'swash', label: 'Swash plate', note: 'sets the stroke', h: 0.25, r: 0.85, node: <mesh rotation={[0.28, 0, 0]} material={m.bronze}><cylinderGeometry args={[0.8, 0.8, 0.1, 64]} /></mesh> },
    { key: 'house', label: 'Housing', note: 'cooler and temperature', h: 0.5, r: 0.9, node: <Tube r={0.88} h={0.45} mat={m.dark} t={0.05} /> },
  ];
}

function power(m: Mats): Layer[] {
  return [
    { key: 'lid', label: 'Housing', note: 'frame and terminals', h: 0.3, r: 1.3, node: (
      <group>
        <Tube r={1} h={0.22} mat={m.dark} t={0.05} />
        {[-0.6, 0, 0.6].map((x) => <mesh key={x} position={[x, 0.16, 0]} material={m.copper}><boxGeometry args={[0.18, 0.12, 0.3]} /></mesh>)}
      </group>
    ) },
    { key: 'wires', label: 'Bond wires', note: 'lift-off is a classic failure', h: 0.25, r: 0.9, node: (
      <group>
        {Array.from({ length: 8 }).map((_, i) => (
          <mesh key={i} position={[-0.7 + i * 0.2, 0, 0]} rotation={[0, Math.PI / 2, 0]} material={m.steel}><torusGeometry args={[0.2, 0.008, 6, 24, Math.PI]} /></mesh>
        ))}
      </group>
    ) },
    { key: 'dies', label: 'IGBT dies', note: 'on state voltage and gate', h: 0.15, r: 0.9, node: (
      <group>{[-0.5, 0, 0.5].map((x) => <mesh key={x} position={[x, 0, 0]} material={m.silicon}><boxGeometry args={[0.36, 0.05, 0.36]} /></mesh>)}</group>
    ) },
    { key: 'dbc', label: 'Ceramic substrate', note: 'copper on both faces', h: 0.15, r: 1.1, node: (
      <group>
        <mesh material={m.ceramic}><boxGeometry args={[1.9, 0.05, 1.1]} /></mesh>
        <mesh position={[0, 0.035, 0]} material={m.copper}><boxGeometry args={[1.7, 0.02, 0.9]} /></mesh>
      </group>
    ) },
    { key: 'heat', label: 'Heat path', note: 'package temperature', h: 0.12, r: 0.9, node: <mesh material={m.glowO}><boxGeometry args={[1.7, 0.02, 0.9]} /></mesh> },
    { key: 'base', label: 'Baseplate', note: 'copper, to the heatsink', h: 0.2, r: 1.2, node: <mesh material={m.copper}><boxGeometry args={[2.1, 0.12, 1.3]} /></mesh> },
  ];
}

function SpinGear({ speed, children }: { speed: number; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * speed;
  });
  return <group ref={ref}>{children}</group>;
}

function Bearing({ m }: { m: Mats }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.9;
  });
  return (
    <group>
      <Tube r={0.45} h={0.14} mat={m.steel} t={0.05} />
      <Tube r={0.24} h={0.14} mat={m.steel} t={0.05} />
      <group ref={ref}>
        {Array.from({ length: 10 }).map((_, i) => {
          const a = (i / 10) * Math.PI * 2;
          return <mesh key={i} position={[Math.sin(a) * 0.32, 0, Math.cos(a) * 0.32]} material={m.steel}><sphereGeometry args={[0.065, 16, 12]} /></mesh>;
        })}
      </group>
    </group>
  );
}

const BUILD = [turbofan, battery, gearbox, hydraulic, power];

/* ── One model: stacks its layers, explodes them, names them ── */

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function Model({ index, drive, mats }: { index: number; drive: Drive; mats: Mats }) {
  const layers = useMemo(() => BUILD[index](mats), [index, mats]);
  const root = useRef<THREE.Group>(null);
  const refs = useRef<(THREE.Group | null)[]>([]);
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  // labels cost DOM work every frame, so only the exploded model on stage carries them
  const [tagsOn, setTagsOn] = useState(false);
  const tagsOnRef = useRef(false);

  // assembled heights: layers sit on each other, centred on 0
  const base = useMemo(() => {
    const total = layers.reduce((s, l) => s + l.h, 0);
    let y = total / 2;
    return layers.map((l) => {
      const c = y - l.h / 2;
      y -= l.h;
      return c;
    });
  }, [layers]);

  useFrame(({ pointer }, dt) => {
    const g = root.current;
    if (!g) return;
    const c = drive.p * CHAPTERS;
    const local = c - index; // 0..1 while this chapter is on stage
    const first = index === 0, last = index === CHAPTERS - 1;
    const enter = first ? 1 : smooth(-0.08, 0.12, local);
    const leave = last ? 0 : smooth(0.86, 1.02, local);
    const on = enter * (1 - leave);
    g.visible = on > 0.001;
    const exploding = smooth(0.18, 0.5, local) * (1 - smooth(0.78, 0.92, local));
    const want = g.visible && on > 0.6 && exploding > 0.4;
    if (want !== tagsOnRef.current) {
      tagsOnRef.current = want;
      setTagsOn(want);
    }
    if (!g.visible) return;
    g.scale.setScalar(0.55 + 0.45 * on);
    g.rotation.y += dt * 0.25;
    g.rotation.x = 0.32 + pointer.y * 0.08;
    g.position.y = (1 - on) * -1.2;

    // pull apart in the middle of the chapter, fold back before leaving
    const e = smooth(0.18, 0.5, local) * (1 - smooth(0.78, 0.92, local));
    const spread = 0.7;
    layers.forEach((_, i) => {
      const n = refs.current[i];
      if (!n) return;
      const off = (i - (layers.length - 1) / 2) * -spread * e;
      n.position.y = base[i] + off;
      // alternate layers turn a little as they part, like a movement being opened
      n.rotation.y = (i % 2 ? 1 : -1) * 0.5 * e;
      const tag = tags.current[i];
      if (tag) tag.dataset.show = String(e > 0.7 && on > 0.9);
    });
  });

  return (
    <group ref={root}>
      {layers.map((l, i) => (
        <group key={l.key} ref={(el) => { refs.current[i] = el; }}>
          {l.spin ? <SpinGear speed={l.spin}>{l.node}</SpinGear> : l.node}
          {tagsOn && (
          <Html position={[l.r + 0.15, 0, 0]} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="layer-tag" ref={(el) => { tags.current[i] = el; }} data-show="false">
              <span className="layer-num data">{String(i + 1).padStart(2, '0')}</span>
              <span className="layer-name">{l.label}</span>
              <span className="layer-note">{l.note}</span>
            </div>
          </Html>
          )}
        </group>
      ))}
    </group>
  );
}

/* ── HUD rings under the model ── */

function Hud() {
  const a = useRef<THREE.Group>(null);
  const b = useRef<THREE.Group>(null);
  const ticks = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ticks.current!;
    const o = new THREE.Object3D();
    for (let i = 0; i < 120; i++) {
      const ang = (i / 120) * Math.PI * 2;
      o.position.set(Math.sin(ang) * 2.35, 0, Math.cos(ang) * 2.35);
      o.rotation.set(0, ang, 0);
      o.scale.set(1, 1, i % 10 === 0 ? 3 : 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, []);
  useFrame((_, dt) => {
    if (a.current) a.current.rotation.y += dt * 0.15;
    if (b.current) b.current.rotation.y -= dt * 0.08;
  });
  const ringMat = (color: string, o: number) => <meshBasicMaterial color={color} transparent opacity={o} side={THREE.DoubleSide} toneMapped={false} />;
  return (
    <group position={[0, -2.6, 0]}>
      <group ref={a}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[1.6, 1.63, 128, 1, 0, Math.PI * 1.6]} />{ringMat(ORANGE, 0.9)}</mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[2.0, 2.01, 128]} />{ringMat('#ffffff', 0.25)}</mesh>
      </group>
      <group ref={b}>
        <instancedMesh ref={ticks} args={[undefined, undefined, 120]}>
          <boxGeometry args={[0.008, 0.002, 0.06]} />
          <meshBasicMaterial color={BLUE} toneMapped={false} />
        </instancedMesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[2.7, 2.72, 128, 1, 0.4, Math.PI * 0.9]} />{ringMat(BLUE, 0.7)}</mesh>
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[1.5, 64]} />{ringMat(ORANGE, 0.06)}</mesh>
    </group>
  );
}

export default function ShowcaseScene({ drive, active }: { drive: Drive; active: boolean }) {
  // render resolution: capped, and dropped to 1x if the device cannot hold the frame rate
  const [dpr, setDpr] = useState(DPR_MAX);
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      dpr={dpr}
      camera={{ position: [0, 1.4, 11], fov: 34 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      onCreated={({ camera }) => camera.lookAt(0, -0.3, 0)}
    >
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(DPR_MAX)} flipflops={3} onFallback={() => setDpr(1)} />
      <SceneWarmup />
      <ambientLight intensity={0.25} />
      <directionalLight position={[4, 6, 5]} intensity={2.2} />
      <directionalLight position={[-6, 1, -3]} intensity={2.4} color={BLUE} />
      <pointLight position={[0, -2, 2]} intensity={12} distance={8} color={ORANGE} />
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.4} position={[0, 5, 2]} scale={[10, 1.5, 1]} />
        <Lightformer form="rect" intensity={1.4} color={BLUE} position={[-5, 0, 1]} rotation={[0, Math.PI / 2, 0]} scale={[8, 2, 1]} />
        <Lightformer form="rect" intensity={1.6} color={ORANGE} position={[5, -1, -2]} rotation={[0, -Math.PI / 2, 0]} scale={[8, 1, 1]} />
      </Environment>
      <Stage drive={drive} />
    </Canvas>
  );
}

function Stage({ drive }: { drive: Drive }) {
  const mats = useMats();
  // wide screens: model right of the copy; tall phones: smaller, centred under it
  const wide = useThree((s) => s.size.width / s.size.height > 1.1);
  return (
    <group position={wide ? [1.15, -0.4, 0] : [0, -1.1, 0]} scale={wide ? 1 : 0.72}>
      {BUILD.map((_, i) => (
        <Model key={i} index={i} drive={drive} mats={mats} />
      ))}
      <Hud />
    </group>
  );
}
