'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';

/* A high bypass turbofan, built along +X (inlet at +X, exhaust at -X).
   It can sit closed under a wing, lift its casings open like a shell, and
   pull its modules apart along the axis with every module named. */

export type TurbofanState = {
  open: number; // 0 closed, 1 casings lifted clear
  explode: number; // 0 assembled, 1 modules spread along the axis
  labels: boolean;
  heat: number; // extra glow on the hot section, 0..1
  fade?: number; // 1 visible; lower values fade the outer paint (for dissolving with the aircraft)
};

const PI = Math.PI;

/* ── Geometry helpers ── */

/** One fan or compressor blade: span along +Y from r0 to r1, chord along X, twisted from root to tip. */
function bladeGeo(r0: number, r1: number, chord: number, twistRoot: number, twistTip: number, camber = 0.08, tipChord = chord) {
  const g = new THREE.PlaneGeometry(1, 1, 4, 10);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i); // -0.5..0.5 across the chord
    const v = p.getY(i) + 0.5; // 0..1 up the span
    const c = THREE.MathUtils.lerp(chord, tipChord, v);
    const x = u * c;
    const y = r0 + v * (r1 - r0);
    const a = THREE.MathUtils.lerp(twistRoot, twistTip, v);
    const zc = camber * c * (0.25 - u * u) * 4; // a gentle arc across the chord
    p.setXYZ(i, x * Math.cos(a) - zc * Math.sin(a), y, x * Math.sin(a) + zc * Math.cos(a));
  }
  g.computeVertexNormals();
  return g;
}

/** A lathe around +X from (radius, axial) points, optionally only part of the way round. */
function latheX(pts: [number, number][], phiStart = 0, phiLength = PI * 2, seg = 72) {
  const g = new THREE.LatheGeometry(pts.map(([r, a]) => new THREE.Vector2(r, a)), seg, phiStart, phiLength);
  g.rotateZ(-PI / 2); // lathe axis +Y becomes +X
  g.computeVertexNormals();
  return g;
}

/* Profiles as (radius, axial position) */
const NACELLE: [number, number][] = [
  [1.3, 2.75], [1.38, 2.68], [1.43, 2.45], [1.45, 1.6], [1.4, 0.8], [1.27, 0.32],
  [1.2, 0.32], [1.28, 0.8], [1.33, 1.6], [1.32, 2.45], [1.27, 2.66], [1.3, 2.75],
];
const CORE: [number, number][] = [
  [0.86, 1.45], [0.89, 0.6], [0.83, -0.4], [0.71, -1.4], [0.63, -1.95],
  [0.58, -1.95], [0.66, -1.4], [0.78, -0.4], [0.84, 0.6], [0.82, 1.45], [0.86, 1.45],
];
const NOZZLE: [number, number][] = [[0.63, -1.95], [0.61, -2.55], [0.56, -2.85], [0.53, -2.85], [0.57, -2.55], [0.58, -1.95], [0.63, -1.95]];

/* ── Materials ── */

function useTurbofanMats() {
  return useMemo(
    () => ({
      paint: new THREE.MeshStandardMaterial({ color: '#f3f5f8', metalness: 0.3, roughness: 0.28, side: THREE.DoubleSide, transparent: true }),
      liner: new THREE.MeshStandardMaterial({ color: '#8a929c', metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide }),
      titanium: new THREE.MeshStandardMaterial({ color: '#c3cad2', metalness: 0.95, roughness: 0.22, side: THREE.DoubleSide }),
      steel: new THREE.MeshStandardMaterial({ color: '#aab2bb', metalness: 0.92, roughness: 0.3, side: THREE.DoubleSide }),
      bronze: new THREE.MeshStandardMaterial({ color: '#b08d6c', metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide }),
      dark: new THREE.MeshStandardMaterial({ color: '#2b3038', metalness: 0.8, roughness: 0.35 }),
      chrome: new THREE.MeshStandardMaterial({ color: '#f2f5f8', metalness: 1, roughness: 0.08 }),
      core: new THREE.MeshStandardMaterial({ color: '#9aa2ab', metalness: 0.88, roughness: 0.3, side: THREE.DoubleSide }),
      glow: new THREE.MeshStandardMaterial({ color: '#3a1d0e', emissive: '#ff7a2b', emissiveIntensity: 2.2, toneMapped: false }),
      blue: new THREE.MeshStandardMaterial({ color: '#0b6fe0', metalness: 0.4, roughness: 0.35 }),
    }),
    [],
  );
}
type Mats = ReturnType<typeof useTurbofanMats>;

/* ── Parts ── */

function Stage({ x, r0, r1, n, chord, twist, mat, hub }: { x: number; r0: number; r1: number; n: number; chord: number; twist: number; mat: THREE.Material; hub: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => bladeGeo(r0, r1, chord, twist, twist * 0.55, 0.06), [r0, r1, chord, twist]);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) ref.current!.setMatrixAt(i, m.makeRotationX((i / n) * PI * 2));
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [n]);
  return (
    <group position={[x, 0, 0]}>
      <instancedMesh ref={ref} args={[geo, mat, n]} />
      <mesh material={hub} rotation={[0, 0, PI / 2]}>
        <cylinderGeometry args={[r0, r0, chord * 1.2, 40]} />
      </mesh>
    </group>
  );
}

function Fan({ m }: { m: Mats }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const n = 24;
  const geo = useMemo(() => bladeGeo(0.34, 1.22, 0.42, 1.05, 0.32, 0.12, 0.3), []);
  useLayoutEffect(() => {
    const mtx = new THREE.Matrix4();
    for (let i = 0; i < n; i++) ref.current!.setMatrixAt(i, mtx.makeRotationX((i / n) * PI * 2));
    ref.current!.instanceMatrix.needsUpdate = true;
  }, []);
  // the spinner carries a painted swirl, so its rotation reads even at speed
  const swirl = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#20252c';
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#f3f5f8';
    g.lineWidth = 10;
    g.beginPath();
    for (let t = 0; t <= 1; t += 0.02) {
      const x = t * 128, y = 64 + Math.sin(t * PI) * 50;
      if (t === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
  return (
    <group>
      <instancedMesh ref={ref} args={[geo, m.titanium, n]} />
      <mesh rotation={[0, 0, PI / 2]} material={m.dark}>
        <cylinderGeometry args={[0.36, 0.36, 0.42, 48]} />
      </mesh>
      <mesh position={[0.42, 0, 0]} rotation={[0, 0, -PI / 2]}>
        <coneGeometry args={[0.36, 0.62, 48]} />
        <meshStandardMaterial map={swirl} metalness={0.6} roughness={0.25} />
      </mesh>
    </group>
  );
}

function Combustor({ m, heat }: { m: Mats; heat: { v: number } }) {
  useFrame(({ clock }) => {
    m.glow.emissiveIntensity = 1.6 + Math.sin(clock.elapsedTime * 2.4) * 0.35 + heat.v * 0.9;
  });
  return (
    <group>
      <mesh rotation={[0, PI / 2, 0]} material={m.glow}>
        <torusGeometry args={[0.5, 0.11, 24, 96]} />
      </mesh>
      {Array.from({ length: 14 }).map((_, i) => {
        const a = (i / 14) * PI * 2;
        return (
          <mesh key={i} position={[0.16, Math.sin(a) * 0.5, Math.cos(a) * 0.5]} rotation={[0, 0, PI / 2]} material={m.steel}>
            <cylinderGeometry args={[0.025, 0.025, 0.2, 10]} />
          </mesh>
        );
      })}
    </group>
  );
}

/* ── Modules: assembled position and how far each one travels when exploded ── */

type ModuleSpec = { key: string; label: string; note: string; travel: number; tagAt: [number, number, number] };
const MODULES: ModuleSpec[] = [
  { key: 'fan', label: 'Fan', note: 'T2 · inlet temperature', travel: 2.6, tagAt: [2.3, 1.35, 0] },
  { key: 'lpc', label: 'Booster', note: 'T24 · drift +1.1σ', travel: 1.5, tagAt: [1.6, 0.85, 0] },
  { key: 'hpc', label: 'High pressure compressor', note: 'T30 · drift +2.1σ', travel: 0.7, tagAt: [0.8, 1.55, 0] },
  { key: 'comb', label: 'Combustor', note: 'the hot core', travel: 0, tagAt: [-0.05, 0.7, 0] },
  { key: 'hpt', label: 'High pressure turbine', note: 'P30 · Nc core speed', travel: -0.8, tagAt: [-0.55, 1.5, 0] },
  { key: 'lpt', label: 'Low pressure turbine', note: 'T50 · drift +2.4σ', travel: -1.6, tagAt: [-1.3, 0.92, 0] },
  { key: 'noz', label: 'Exhaust', note: 'nozzle and plug', travel: -2.4, tagAt: [-2.5, 1.55, 0] },
];

/** lite: the outside only (cowl, fan, nozzle), for an engine that is only ever seen from a distance */
export function Turbofan({ state, lite = false }: { state: TurbofanState; lite?: boolean }) {
  const m = useTurbofanMats();
  const lp = useRef<THREE.Group[]>([]);
  const hp = useRef<THREE.Group[]>([]);
  const mods = useRef<Record<string, THREE.Group | null>>({});
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  const shell = useRef<{ top: THREE.Group | null; bot: THREE.Group | null; ctop: THREE.Group | null; cbot: THREE.Group | null }>({ top: null, bot: null, ctop: null, cbot: null });
  const heat = useMemo(() => ({ v: 0 }), []);
  const shaft = useRef<THREE.Mesh>(null);
  // labels cost DOM work every frame, so they exist only while the engine is pulled apart
  const [tagsOn, setTagsOn] = useState(false);
  const tagsOnRef = useRef(false);

  const nacTop = useMemo(() => latheX(NACELLE, PI, PI), []);
  const nacBot = useMemo(() => latheX(NACELLE, 0, PI), []);
  const coreTop = useMemo(() => latheX(CORE, PI, PI), []);
  const coreBot = useMemo(() => latheX(CORE, 0, PI), []);
  const nozzle = useMemo(() => latheX(NOZZLE), []);

  useFrame((_, dt) => {
    const lpSpeed = 5.5, hpSpeed = 9;
    lp.current.forEach((g) => g && (g.rotation.x += dt * lpSpeed));
    hp.current.forEach((g) => g && (g.rotation.x -= dt * hpSpeed));
    heat.v = state.heat;

    // casings lift clear, outer cowl a little further than the core
    const o = state.open;
    const e = state.explode;
    const s = shell.current;
    if (s.top) s.top.position.set(0.6 * e, 1.7 * o, 0);
    if (s.bot) s.bot.position.set(0.6 * e, -1.7 * o, 0);
    if (s.ctop) s.ctop.position.set(0, 1.15 * o, 0);
    if (s.cbot) s.cbot.position.set(0, -1.15 * o, 0);
    m.paint.opacity = state.fade ?? 1;
    m.paint.depthWrite = (state.fade ?? 1) > 0.98;

    MODULES.forEach((mod, i) => {
      const g = mods.current[mod.key];
      if (g) g.position.x = mod.travel * e;
      const t = tags.current[i];
      if (t) t.dataset.show = String(state.labels && e > 0.75);
    });
    if (shaft.current) shaft.current.scale.y = 1 + e * 0.9;
    const want = !lite && state.labels && e > 0.55;
    if (want !== tagsOnRef.current) {
      tagsOnRef.current = want;
      setTagsOn(want);
    }
  });

  const lpRef = (i: number) => (el: THREE.Group | null) => { if (el) lp.current[i] = el; };
  const hpRef = (i: number) => (el: THREE.Group | null) => { if (el) hp.current[i] = el; };
  const modRef = (k: string) => (el: THREE.Group | null) => { mods.current[k] = el; };

  return (
    <group>
      {/* Fan case and cowl, split so it can open like a shell */}
      <group ref={(el) => { shell.current.top = el; }}>
        <mesh geometry={nacTop} material={m.paint} />
        <mesh position={[2.72, 0, 0]} rotation={[0, PI / 2, 0]} material={m.chrome}>
          <torusGeometry args={[1.3, 0.05, 12, 72, PI]} />
        </mesh>
      </group>
      <group ref={(el) => { shell.current.bot = el; }}>
        <mesh geometry={nacBot} material={m.paint} />
        <mesh position={[2.72, 0, 0]} rotation={[PI, PI / 2, 0]} material={m.chrome}>
          <torusGeometry args={[1.3, 0.05, 12, 72, PI]} />
        </mesh>
        {/* a thin blue band on the cowl, the livery */}
        <mesh position={[0.9, 0, 0]} rotation={[0, 0, PI / 2]} material={m.blue}>
          <cylinderGeometry args={[1.415, 1.415, 0.08, 72, 1, true, PI, PI]} />
        </mesh>
      </group>
      <group ref={(el) => { shell.current.ctop = el; }}>
        <mesh geometry={coreTop} material={m.core} />
      </group>
      <group ref={(el) => { shell.current.cbot = el; }}>
        <mesh geometry={coreBot} material={m.core} />
      </group>

      {/* Fan */}
      <group ref={modRef('fan')}>
        <group position={[2.2, 0, 0]} ref={lpRef(0)}>
          <Fan m={m} />
        </group>
      </group>
      {!lite && (
        <>
      {/* Booster */}
      <group ref={modRef('lpc')}>
        <group ref={lpRef(1)}>
          {[1.75, 1.6, 1.45].map((x) => <Stage key={x} x={x} r0={0.36} r1={0.78} n={34} chord={0.09} twist={0.75} mat={m.titanium} hub={m.dark} />)}
        </group>
      </group>
      {/* High pressure compressor */}
      <group ref={modRef('hpc')}>
        <group ref={hpRef(0)}>
          {Array.from({ length: 8 }).map((_, i) => (
            <Stage key={i} x={1.22 - i * 0.12} r0={0.32} r1={0.66 - i * 0.025} n={40} chord={0.06} twist={0.65} mat={m.steel} hub={m.dark} />
          ))}
        </group>
      </group>
      {/* Combustor */}
      <group ref={modRef('comb')} position={[-0.05, 0, 0]}>
        <Combustor m={m} heat={heat} />
      </group>
      {/* High pressure turbine */}
      <group ref={modRef('hpt')}>
        <group ref={hpRef(1)}>
          {[-0.45, -0.6].map((x) => <Stage key={x} x={x} r0={0.34} r1={0.6} n={46} chord={0.08} twist={-0.7} mat={m.bronze} hub={m.dark} />)}
        </group>
      </group>
      {/* Low pressure turbine */}
      <group ref={modRef('lpt')}>
        <group ref={lpRef(2)}>
          {[-0.9, -1.1, -1.3, -1.5].map((x, i) => <Stage key={x} x={x} r0={0.34} r1={0.62 + i * 0.04} n={50} chord={0.09} twist={-0.75} mat={m.bronze} hub={m.dark} />)}
        </group>
      </group>
        </>
      )}
      {/* Exhaust nozzle and plug */}
      <group ref={modRef('noz')}>
        <mesh geometry={nozzle} material={m.steel} />
        <mesh position={[-2.45, 0, 0]} rotation={[0, 0, PI / 2]} material={m.dark}>
          <coneGeometry args={[0.36, 1.1, 40]} />
        </mesh>
      </group>
      {/* Shafts */}
      {!lite && (
        <mesh ref={shaft} rotation={[0, 0, PI / 2]} material={m.steel}>
          <cylinderGeometry args={[0.06, 0.06, 4.8, 16]} />
        </mesh>
      )}

      {/* Module names, shown when the engine is pulled apart */}
      {tagsOn && MODULES.map((mod, i) => (
        <TagFollow key={mod.key} mod={mod} mods={mods} index={i} tags={tags} />
      ))}
    </group>
  );
}

/** A label that rides with its module. */
function TagFollow({ mod, mods, index, tags }: { mod: ModuleSpec; mods: React.RefObject<Record<string, THREE.Group | null>>; index: number; tags: React.RefObject<(HTMLDivElement | null)[]> }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    const target = mods.current[mod.key];
    if (g.current && target) g.current.position.set(mod.tagAt[0] + target.position.x, mod.tagAt[1], mod.tagAt[2]);
  });
  return (
    <group ref={g}>
      <Html zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="layer-tag layer-tag-light layer-tag-up" ref={(el) => { tags.current[index] = el; }} data-show="false">
          <span className="layer-num data">{String(index + 1).padStart(2, '0')}</span>
          <span className="layer-name">{mod.label}</span>
          <span className="layer-note">{mod.note}</span>
        </div>
      </Html>
    </group>
  );
}
