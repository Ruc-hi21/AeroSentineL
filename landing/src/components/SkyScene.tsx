'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import SceneWarmup from './SceneWarmup';
import { Environment, Lightformer, PerformanceMonitor, Sky } from '@react-three/drei';
import { Turbofan, type TurbofanState } from './TurbofanModel';

const DPR_MAX = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.35) : 1;

/* The hero shot. Golden hour above a sea of cloud: a jet climbs out of the
   cloud tops, rushes the camera and bursts. The title then sits over the same
   sky, and scrolling dives the camera down through the clouds into the page. */

export const FLIGHT = 2.1; // seconds from first frame to the burst
const BURST_LEN = 1.6;

type Clock = { t: number; boomed: boolean };

/** Scene time in seconds. `?introSlow=8` in development plays the shot in slow motion for review. */
const SCENE = {
  now: 0,
  slow:
    process.env.NODE_ENV !== 'production' && typeof window !== 'undefined'
      ? Math.max(1, Number(new URLSearchParams(window.location.search).get('introSlow')) || 1)
      : 1,
};

/* ── Airframe, built along +Z (nose towards the camera) ── */

function wingShape(root: number, tip: number, span: number, sweep: number) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(span, -sweep);
  s.lineTo(span, -sweep - tip);
  s.lineTo(0, -root);
  s.closePath();
  return s;
}

function useWing(root: number, tip: number, span: number, sweep: number, depth: number) {
  return useMemo(() => {
    const g = new THREE.ExtrudeGeometry(wingShape(root, tip, span, sweep), {
      depth,
      bevelEnabled: true,
      bevelThickness: depth * 0.4,
      bevelSize: depth * 0.4,
      bevelSegments: 2,
    });
    g.computeVertexNormals();
    return g;
  }, [root, tip, span, sweep, depth]);
}

function Jet() {
  const wing = useWing(1.7, 0.5, 3.3, 1.35, 0.06);
  const stab = useWing(0.75, 0.3, 1.25, 0.6, 0.04);
  const fin = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(-0.95, 1.35);
    s.lineTo(-1.45, 1.35);
    s.lineTo(-1.6, 0);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 });
    g.computeVertexNormals();
    return g;
  }, []);

  const skin = <meshStandardMaterial color="#e9edf2" metalness={0.75} roughness={0.28} side={THREE.DoubleSide} />;
  const accent = <meshStandardMaterial color="#0b6fe0" metalness={0.5} roughness={0.35} side={THREE.DoubleSide} />;

  return (
    <group>
      {/* Fuselage */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <capsuleGeometry args={[0.34, 4.6, 12, 32]} />
        {skin}
      </mesh>
      {/* Cockpit glass */}
      <mesh position={[0, 0.16, 2.35]} rotation={[0.35, 0, 0]} scale={[1, 0.55, 1.2]}>
        <sphereGeometry args={[0.24, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#0d1726" metalness={0.9} roughness={0.08} />
      </mesh>
      {/* Brand stripe */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.6]}>
        <cylinderGeometry args={[0.345, 0.345, 0.18, 32, 1, true]} />
        {accent}
      </mesh>

      {/* Wings */}
      <mesh geometry={wing} position={[0.22, -0.12, 0.95]} rotation={[Math.PI / 2, 0, 0]}>{skin}</mesh>
      <mesh geometry={wing} position={[-0.22, -0.12, 0.95]} rotation={[Math.PI / 2, 0, 0]} scale={[-1, 1, 1]}>{skin}</mesh>

      {/* Tailplane */}
      <mesh geometry={stab} position={[0.12, 0.05, -1.9]} rotation={[Math.PI / 2, 0, 0]}>{skin}</mesh>
      <mesh geometry={stab} position={[-0.12, 0.05, -1.9]} rotation={[Math.PI / 2, 0, 0]} scale={[-1, 1, 1]}>{skin}</mesh>
      <mesh geometry={fin} position={[0.025, 0.2, -1.05]} rotation={[0, -Math.PI / 2, 0]}>{accent}</mesh>

      {/* Engines */}
      {[1.25, -1.25].map((x) => (
        <group key={x} position={[x, -0.42, 0.75]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.2, 0.17, 0.95, 28]} />
            {skin}
          </mesh>
          <mesh position={[0, 0, 0.48]} rotation={[Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.18, 24]} />
            <meshStandardMaterial color="#1b1f25" metalness={0.6} roughness={0.5} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, 0, -0.5]}>
            <sphereGeometry args={[0.12, 16, 12]} />
            <meshBasicMaterial color="#8fd0ff" toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}


/* ── Flight path: out of the cloud tops, a banking climb, straight at the lens ── */

const START = new THREE.Vector3(-34, -8, -120);
const END = new THREE.Vector3(0.6, 3.9, 8.2);
function pathAt(p: number, out: THREE.Vector3) {
  const e = Math.pow(p, 2.1);
  out.lerpVectors(START, END, e);
  out.x += Math.sin(p * Math.PI) * 12;
  out.y += Math.sin(p * Math.PI * 0.9) * 3.5;
  return out;
}

function Plane({ clock, onBoom }: { clock: Clock; onBoom: (at: THREE.Vector3) => void }) {
  const ref = useRef<THREE.Group>(null);
  const pos = useMemo(() => new THREE.Vector3(), []);
  const ahead = useMemo(() => new THREE.Vector3(), []);
  const tipR = useRef<THREE.Object3D>(null);
  const tipL = useRef<THREE.Object3D>(null);

  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    if (clock.boomed) {
      g.visible = false;
      return;
    }
    const p = Math.min(clock.t / FLIGHT, 1);
    pathAt(p, pos);
    pathAt(Math.min(p + 0.01, 1.001), ahead);
    if (p >= 1) ahead.copy(pos).add(new THREE.Vector3(0, 0, 1));
    g.position.copy(pos);
    g.lookAt(ahead);
    g.rotateZ(-Math.sin(p * Math.PI * 1.3) * 0.7); // bank through the turn
    if (p >= 1) {
      clock.boomed = true;
      onBoom(pos.clone());
    }
  });

  return (
    <>
      <group ref={ref} position={START}>
        <Jet />
        <object3D ref={tipR} position={[3.5, -0.12, -0.6]} />
        <object3D ref={tipL} position={[-3.5, -0.12, -0.6]} />
        <pointLight position={[0, 2, 3]} intensity={12} distance={10} color="#fff1e0" />
        <pointLight position={[0, -0.4, -1.2]} intensity={8} distance={6} color="#6fb8ff" />
      </group>
      <Contrail anchor={tipR} clock={clock} />
      <Contrail anchor={tipL} clock={clock} />
    </>
  );
}

/** A camera facing ribbon that remembers where the anchor has been. Starts collapsed at the anchor, so no stray line. */
function Contrail({ anchor, clock, n = 48, width = 0.32 }: { anchor: React.RefObject<THREE.Object3D | null>; clock: Clock; n?: number; width?: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const hist = useMemo(() => Array.from({ length: n }, () => new THREE.Vector3()), [n]);
  const primed = useRef(false);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(n * 2), 1));
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setIndex(idx);
    return g;
  }, [n]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color('#cfe6ff') }, uFade: { value: 1 } },
        vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform vec3 uColor; uniform float uFade; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * uFade * 0.75); }`,
      }),
    [],
  );
  const p = useMemo(() => new THREE.Vector3(), []);
  const side = useMemo(() => new THREE.Vector3(), []);
  const tan = useMemo(() => new THREE.Vector3(), []);
  const view = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ camera }, dt) => {
    const a = anchor.current;
    if (!a) return;
    if (!clock.boomed) {
      a.getWorldPosition(p);
      if (!primed.current) {
        hist.forEach((h) => h.copy(p));
        primed.current = true;
      }
      for (let i = n - 1; i > 0; i--) hist[i].copy(hist[i - 1]);
      hist[0].copy(p);
      mat.uniforms.uFade.value = Math.min(1, mat.uniforms.uFade.value + dt * 2); // trails can come back
    } else {
      mat.uniforms.uFade.value = Math.max(0, mat.uniforms.uFade.value - dt * 3);
      primed.current = false; // when it resumes, start collapsed at the jet again, never a streak across the sky
    }
    const pos = geo.attributes.position.array as Float32Array;
    const al = geo.attributes.alpha.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const h = hist[i];
      tan.subVectors(hist[Math.max(0, i - 1)], hist[Math.min(n - 1, i + 1)]);
      view.subVectors(camera.position, h);
      side.crossVectors(tan, view).normalize();
      const k = 1 - i / (n - 1);
      const w = width * (0.25 + 0.75 * (1 - k)) * (0.4 + h.distanceTo(camera.position) / 40);
      pos.set([h.x + side.x * w, h.y + side.y * w, h.z + side.z * w], i * 6);
      pos.set([h.x - side.x * w, h.y - side.y * w, h.z - side.z * w], i * 6 + 3);
      al[i * 2] = al[i * 2 + 1] = k * k;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.alpha.needsUpdate = true;
    geo.computeBoundingSphere();
  });

  return <mesh ref={mesh} geometry={geo} material={mat} frustumCulled={false} />;
}

/* ── The burst ── */

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}
function randDir(out: THREE.Vector3) {
  const u = Math.random() * 2 - 1;
  const th = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return out.set(r * Math.cos(th), r * Math.sin(th), u);
}

function Shards({ count, color, emissive, origin, born }: { count: number; color: string; emissive?: string; origin: THREE.Vector3; born: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const data = useMemo(() => {
    const d = new THREE.Vector3();
    return Array.from({ length: count }, () => ({
      v: randDir(d).clone().multiplyScalar(rand(4, 20)).add(new THREE.Vector3(0, 0, rand(2, 9))),
      w: new THREE.Vector3(rand(-8, 8), rand(-8, 8), rand(-8, 8)),
      s: rand(0.06, 0.32),
    }));
  }, [count]);
  const o = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const t = SCENE.now - born;
    const drag = (1 - Math.exp(-t * 2.2)) / 2.2; // integrated, decelerating
    const shrink = Math.max(0, 1 - t / BURST_LEN);
    data.forEach((d, i) => {
      o.position.copy(origin).addScaledVector(d.v, drag);
      o.position.y -= t * t * 1.6;
      o.rotation.set(d.w.x * t, d.w.y * t, d.w.z * t);
      o.scale.setScalar(d.s * shrink);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <tetrahedronGeometry args={[1, 0]} />
      {emissive ? (
        <meshStandardMaterial color={color} emissive={emissive} emissiveIntensity={3} toneMapped={false} />
      ) : (
        <meshStandardMaterial color={color} metalness={0.8} roughness={0.3} />
      )}
    </instancedMesh>
  );
}

function Sparks({ origin, born }: { origin: THREE.Vector3; born: number }) {
  const ref = useRef<THREE.Points>(null);
  const mat = useRef<THREE.PointsMaterial>(null);
  const N = 900;
  const { pos, vel } = useMemo(() => {
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const d = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      randDir(d).multiplyScalar(rand(3, 30));
      vel.set([d.x, d.y, d.z + rand(0, 6)], i * 3);
    }
    return { pos, vel };
  }, []);

  useFrame(() => {
    const p = ref.current;
    if (!p) return;
    const t = SCENE.now - born;
    const drag = (1 - Math.exp(-t * 2.6)) / 2.6;
    for (let i = 0; i < N; i++) {
      pos[i * 3] = origin.x + vel[i * 3] * drag;
      pos[i * 3 + 1] = origin.y + vel[i * 3 + 1] * drag - t * t * 2;
      pos[i * 3 + 2] = origin.z + vel[i * 3 + 2] * drag;
    }
    p.geometry.attributes.position.needsUpdate = true;
    if (mat.current) mat.current.opacity = Math.max(0, 1 - t / 1.3);
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[pos, 3]} />
      </bufferGeometry>
      <pointsMaterial ref={mat} size={0.14} color="#ffb36b" transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </points>
  );
}

function Shockwave({ origin, born, delay = 0, color, max }: { origin: THREE.Vector3; born: number; delay?: number; color: string; max: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ camera }) => {
    const m = ref.current;
    if (!m || !mat.current) return;
    const t = Math.max(0, SCENE.now - born - delay);
    const k = 1 - Math.pow(1 - Math.min(t / 0.7, 1), 3);
    m.scale.setScalar(0.05 + k * max);
    m.quaternion.copy(camera.quaternion);
    mat.current.opacity = t === 0 ? 0 : Math.max(0, 1 - k) * 0.9;
  });
  return (
    <mesh ref={ref} position={origin}>
      <ringGeometry args={[0.82, 1, 96]} />
      <meshBasicMaterial ref={mat} color={color} transparent blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
    </mesh>
  );
}

function Fireball({ origin, born }: { origin: THREE.Vector3; born: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    const t = SCENE.now - born;
    if (!ref.current || !mat.current) return;
    ref.current.scale.setScalar(0.4 + (1 - Math.exp(-t * 9)) * 3.4);
    mat.current.opacity = Math.max(0, 1 - t / 0.55);
  });
  return (
    <mesh ref={ref} position={origin}>
      <sphereGeometry args={[1, 32, 24]} />
      <meshBasicMaterial ref={mat} color="#ffd9a8" transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function Burst({ origin, born }: { origin: THREE.Vector3; born: number }) {
  return (
    <>
      <Fireball origin={origin} born={born} />
      <Shockwave origin={origin} born={born} color="#cfe6ff" max={26} />
      <Shockwave origin={origin} born={born} delay={0.09} color="#ff9a4a" max={16} />
      <Shards count={170} color="#dfe4ea" origin={origin} born={born} />
      <Shards count={50} color="#0b6fe0" origin={origin} born={born} />
      <Shards count={70} color="#3a1d0e" emissive="#ff7a2b" origin={origin} born={born} />
      <Sparks origin={origin} born={born} />
      <pointLight position={origin} intensity={60} distance={30} color="#ffb36b" />
    </>
  );
}


/* ── Sky, sun and the cloud sea ── */

/** Soft puff texture drawn at runtime, so the clouds need no network fetch. */
function usePuffTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.pow(r(), 0.7) * 34;
      const x = 64 + Math.cos(a) * d;
      const y = 64 + Math.sin(a) * d * 0.75;
      const rad = 14 + r() * 24;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(255,255,255,0.26)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, rad, 0, Math.PI * 2);
      g.fill();
    }
    // feather the edge so a square never shows
    g.globalCompositeOperation = 'destination-in';
    const m = g.createRadialGradient(64, 64, 26, 64, 64, 64);
    m.addColorStop(0, 'rgba(0,0,0,1)');
    m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }, []);
}

function useGlowTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(255,248,230,1)');
    grd.addColorStop(0.12, 'rgba(255,224,170,0.85)');
    grd.addColorStop(0.4, 'rgba(255,170,100,0.25)');
    grd.addColorStop(1, 'rgba(255,140,80,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
}

const SUN = new THREE.Vector3(0, 9, -160);

// development switches for isolating render problems: ?off=sky,clouds,env,glow
const OFF = new Set(process.env.NODE_ENV !== 'production' && typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('off') || '').split(',') : []);

/* ── Cloud field: soft camera facing puffs in one instanced draw, sorted far to near ── */

type Puff = { p: THREE.Vector3; size: number; rot: number; shade: number };

// Deterministic layout: puffy clusters on a deck below the camera, a long bank at the horizon, a solid floor beneath
const PUFFS: Puff[] = (() => {
  let s = 11;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: Puff[] = [];
  const cluster = (cx: number, cy: number, cz: number, bx: number, by: number, bz: number, n: number, size: number) => {
    for (let i = 0; i < n; i++) {
      // denser and taller in the middle, so each cluster domes like a cumulus
      const u = r() * 2 - 1, v = r() * 2 - 1;
      const dome = 1 - Math.min(1, u * u + v * v);
      out.push({
        p: new THREE.Vector3(cx + u * bx, cy + (r() * 0.4 + dome * 0.9) * by, cz + v * bz),
        size: size * (0.6 + r() * 0.7) * (0.7 + dome * 0.5),
        rot: r() * Math.PI * 2,
        shade: 0.35 + dome * 0.5 + r() * 0.15,
      });
    }
  };
  for (let i = 0; i < 44; i++) cluster((r() - 0.5) * 240, -6.5 + r() * 1.2, -6 - r() * 85, 7 + r() * 6, 2.6 + r() * 1.6, 4 + r() * 3, 8, 8.5);
  for (let i = 0; i < 12; i++) cluster((r() - 0.5) * 240, -6 + r(), -110 - r() * 70, 18, 3.5, 8, 14, 16);
  for (let i = 0; i < 48; i++) out.push({ p: new THREE.Vector3((r() - 0.5) * 240, -10 + r() * 1.5, 14 - r() * 110), size: 18 + r() * 10, rot: r() * 6.28, shade: 0.4 + r() * 0.2 });
  return out;
})();

// how fast the cloud deck streams past (world units per second), selling the aircraft's speed
const DRIFT = 1.6;

const cloudVert = /* glsl */ `
  #define DRIFT 1.6

  attribute vec3 aOffset;
  attribute vec3 aData; // size, rotation, shade
  uniform float uTime;
  varying vec2 vUv;
  varying float vShade;
  varying float vDepth;
  void main() {
    vUv = uv;
    vShade = aData.z;
    vec3 o = aOffset;
    o.x = mod(o.x + uTime * DRIFT + 120.0, 240.0) - 120.0; // the deck streams past and wraps, so it never runs out
    vec4 mv = modelViewMatrix * vec4(o, 1.0);
    float c = cos(aData.y), s = sin(aData.y);
    vec2 q = mat2(c, -s, s, c) * position.xy;
    mv.xy += q * aData.x;
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
const cloudFrag = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLit;
  uniform vec3 uShadow;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uFade;
  varying vec2 vUv;
  varying float vShade;
  varying float vDepth;
  void main() {
    float a = texture2D(uMap, vUv).a;
    // lit from above and from the low sun ahead: tops bright, bellies shaded
    float l = clamp(vShade * 0.75 + (vUv.y - 0.35) * 0.7, 0.0, 1.0);
    vec3 col = mix(uShadow, uLit, l);
    float f = smoothstep(uFogNear, uFogFar, vDepth);
    col = mix(col, uFogColor, f);
    // puffs right at the lens dissolve instead of filling the frame
    a *= smoothstep(0.6, 5.0, vDepth);
    gl_FragColor = vec4(col, a * 0.95 * uFade);
  }
`;

function CloudField() {
  const map = usePuffTexture();
  const n = PUFFS.length;
  const { geo, mat } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('uv', base.getAttribute('uv'));
    g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aData', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({
      vertexShader: cloudVert,
      fragmentShader: cloudFrag,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: map },
        uTime: { value: 0 },
        uLit: { value: new THREE.Color('#fff6ec') },
        uShadow: { value: new THREE.Color("#c9a2a4") },
        uFogColor: { value: new THREE.Color('#f6c9a2') },
        uFogNear: { value: 30 },
        uFogFar: { value: 190 },
        uFade: { value: 1 },
      },
    });
    return { geo: g, mat: m };
  }, [map, n]);

  const order = useMemo(() => PUFFS.map((_, i) => i), []);
  const dist = useMemo(() => new Float32Array(n), [n]);

  const tick = useRef(0);
  useFrame(({ camera, scene }) => {
    mat.uniforms.uTime.value = SCENE.now;
    mat.uniforms.uFade.value = 1 - STUDIO.v;
    const fog = scene.fog as THREE.Fog | null;
    if (fog) {
      mat.uniforms.uFogColor.value.copy(fog.color);
      mat.uniforms.uFogNear.value = fog.near;
      mat.uniforms.uFogFar.value = fog.far;
    }
    // far to near, so the soft edges blend correctly (re-sorted every other frame)
    if ((tick.current++ & 1) === 1) return;
    const drift = SCENE.now * DRIFT;
    for (let i = 0; i < n; i++) {
      const p = PUFFS[i].p;
      const wx = ((((p.x + drift + 120) % 240) + 240) % 240) - 120;
      const dx = wx - camera.position.x, dy = p.y - camera.position.y, dz = p.z - camera.position.z;
      dist[i] = dx * dx + dy * dy + dz * dz;
    }
    order.sort((a, b) => dist[b] - dist[a]);
    const off = geo.getAttribute('aOffset') as THREE.InstancedBufferAttribute;
    const dat = geo.getAttribute('aData') as THREE.InstancedBufferAttribute;
    const oa = off.array as Float32Array, da = dat.array as Float32Array;
    for (let k = 0; k < n; k++) {
      const q = PUFFS[order[k]];
      oa[k * 3] = q.p.x; oa[k * 3 + 1] = q.p.y; oa[k * 3 + 2] = q.p.z;
      da[k * 3] = q.size; da[k * 3 + 1] = q.rot; da[k * 3 + 2] = q.shade;
    }
    off.needsUpdate = true;
    dat.needsUpdate = true;
  });

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={1} />;
}

function CloudSea() {
  const glow = useGlowTexture();
  const sky = useRef<THREE.Group>(null);
  // once the studio has fully come in, stop drawing the sky behind it
  useFrame(() => {
    if (sky.current) sky.current.visible = STUDIO.v < 0.999;
  });
  return (
    <group ref={sky}>
      {!OFF.has('sky') && <Sky distance={4500} sunPosition={[0, 0.045, -1]} turbidity={9} rayleigh={2.6} mieCoefficient={0.008} mieDirectionalG={0.88} />}
      {!OFF.has('glow') && (
        <sprite position={SUN} scale={[64, 64, 1]}>
          <spriteMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} fog={false} toneMapped={false} />
        </sprite>
      )}
      {!OFF.has('clouds') && <CloudField />}
    </group>
  );
}

/* ── The airliner: built nose +X, near side -Z, then turned to fly right to left ── */

const PLANE_AT = new THREE.Vector3(0, 7, -34);
const PLANE_SCALE = 0.42;
const PLANE_MATRIX = new THREE.Matrix4().compose(PLANE_AT, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)), new THREE.Vector3(PLANE_SCALE, PLANE_SCALE, PLANE_SCALE));
const L = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(PLANE_MATRIX); // plane-local to world

const ENGINE_LOCAL = new THREE.Vector3(2, -3.1, -7); // the near engine, under the wing
const ENGINE_WORLD = L(ENGINE_LOCAL.x, ENGINE_LOCAL.y, ENGINE_LOCAL.z);

/** 0 = open sky, 1 = the studio the engine is shown in. Read by the clouds, sky and sun. */
export const STUDIO = { v: 0 };

const FUSELAGE: [number, number][] = [
  [0, 21], [0.55, 20.85], [1.15, 20.35], [1.65, 19.4], [2.0, 18.0], [2.2, 15.8], [2.2, -9],
  [2.08, -11.8], [1.7, -14.6], [1.12, -17.2], [0.5, -19.2], [0, -19.8],
];

function latheFull(pts: [number, number][], seg = 72, phiStart = 0, phiLength = Math.PI * 2) {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg, phiStart, phiLength);
  g.computeVertexNormals();
  return g;
}

/** A lofted lifting surface with a real airfoil section: span along +Z, chord back along -X, lift along +Y. */
function loftGeo(root: number, tip: number, span: number, sweep: number, tRoot: number, tTip: number, dihedral: number, n = 16) {
  const section = (z: number, le: number, c: number, t: number, yOff: number) => {
    const top: THREE.Vector3[] = [];
    const bot: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const u = (1 - Math.cos((i / (n - 1)) * Math.PI)) / 2; // cosine spacing, dense at the edges
      const th = 5 * t * c * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
      top.push(new THREE.Vector3(le - u * c, yOff + th, z));
      bot.push(new THREE.Vector3(le - u * c, yOff - th, z));
    }
    return [...top, ...bot.slice(1, -1).reverse()];
  };
  const a = section(0, 0, root, tRoot, 0);
  const b = section(span, -sweep, tip, tTip, dihedral);
  const m = a.length;
  const pos: number[] = [];
  [...a, ...b].forEach((v) => pos.push(v.x, v.y, v.z));
  const tipC = b.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / m);
  pos.push(tipC.x, tipC.y, tipC.z);
  const idx: number[] = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    idx.push(i, m + i, m + j, i, m + j, j);
    idx.push(m + i, 2 * m, m + j); // tip cap
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function useAirlinerMats() {
  return useMemo(() => {
    const mk = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ transparent: true, ...o });
    return {
      body: mk({ color: '#f6f7f9', metalness: 0.2, roughness: 0.26, side: THREE.DoubleSide }),
      belly: mk({ color: '#c9d0d9', metalness: 0.3, roughness: 0.38 }),
      blue: mk({ color: '#0b5fc8', metalness: 0.3, roughness: 0.3, side: THREE.DoubleSide }),
      glass: mk({ color: '#0f1620', metalness: 0.8, roughness: 0.08 }),
      wing: mk({ color: '#e3e7ec', metalness: 0.35, roughness: 0.3, side: THREE.DoubleSide }),
      dark: mk({ color: '#2a2e34', metalness: 0.7, roughness: 0.4 }),
    };
  }, []);
}
type AirMats = ReturnType<typeof useAirlinerMats>;

function Windows({ side, mat }: { side: 1 | -1; mat: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const n = 34;
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      o.position.set(-11 + i * 0.78, 0.6, side * 2.19);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
    }
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [side]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, n]} material={mat}>
      <capsuleGeometry args={[0.1, 0.14, 4, 8]} />
    </instancedMesh>
  );
}

function Airliner({ near, far, flyIn }: { near: TurbofanState; far: TurbofanState; flyIn: { x: number; bob: number } }) {
  const mats = useAirlinerMats();
  const root = useRef<THREE.Group>(null);
  const farEngine = useRef<THREE.Group>(null);
  const fus = useMemo(() => latheFull(FUSELAGE), []);
  // two-tone: a grey belly panel along the underside of the cabin
  const belly = useMemo(() => latheFull(FUSELAGE.slice(4, 8), 72, Math.PI / 2 - 0.85, 1.7), []);
  // the windscreen: a dark band wrapped round the top of the nose
  const screen = useMemo(() => latheFull([[1.93, 18.25], [1.74, 19.1]], 48, (3 * Math.PI) / 2 - 0.95, 1.9), []);
  const wing = useMemo(() => loftGeo(8.2, 2.0, 16, 9.5, 0.13, 0.1, 0.95), []);
  const stab = useMemo(() => loftGeo(3.6, 1.4, 6, 3.2, 0.09, 0.08, 0.35), []);
  const fin = useMemo(() => loftGeo(6.6, 2.4, 6.2, 4.6, 0.1, 0.09, 0).rotateX(-Math.PI / 2), []);
  const winglet = useMemo(() => loftGeo(1.6, 0.6, 1.7, 1.1, 0.08, 0.08, 0).rotateX(-Math.PI / 2), []);

  useFrame(({ clock }) => {
    const g = root.current;
    if (!g) return;
    g.position.set(PLANE_AT.x + flyIn.x, PLANE_AT.y + Math.sin(clock.elapsedTime * 0.9) * 0.25 * flyIn.bob, PLANE_AT.z);
    g.rotation.z = Math.sin(clock.elapsedTime * 0.6) * 0.012 * flyIn.bob;
    // the aircraft dissolves around its engine as the studio comes in
    const o = 1 - STUDIO.v;
    Object.values(mats).forEach((m) => {
      m.opacity = o;
      m.depthWrite = o > 0.98;
    });
    if (farEngine.current) farEngine.current.visible = STUDIO.v < 0.3;
  });

  const side = (s: 1 | -1, m: AirMats) => (
    <group scale={[1, 1, s]}>
      <mesh geometry={wing} material={m.wing} position={[3.4, -1.55, 1.8]} />
      <mesh geometry={winglet} material={m.blue} position={[3.4 - 9.5 + 0.2, -1.55 + 0.95, 17.75]} rotation={[0.18, 0, 0]} />
      <mesh geometry={stab} material={m.wing} position={[-14.8, 0.55, 0.9]} />
      <mesh material={m.body} position={[1.2, -1.55, 7]}>
        <boxGeometry args={[3.8, 0.5, 0.24]} />
      </mesh>
    </group>
  );

  return (
    <group ref={root} position={PLANE_AT} rotation={[0, Math.PI, 0]} scale={PLANE_SCALE}>
      <group rotation={[0, 0, -Math.PI / 2]}>
        <mesh geometry={fus} material={mats.body} />
        <mesh geometry={belly} material={mats.belly} scale={1.004} />
        <mesh geometry={screen} material={mats.glass} scale={1.01} />
      </group>
      {/* wing to body fairing */}
      <mesh material={mats.body} position={[-0.6, -1.55, 0]} scale={[6.2, 0.95, 2.35]}>
        <sphereGeometry args={[1, 40, 20]} />
      </mesh>
      {[1, -1].map((s) => (
        <mesh key={s} material={mats.blue} position={[2.5, -0.15, s * 2.205]}>
          <boxGeometry args={[25, 0.1, 0.02]} />
        </mesh>
      ))}
      <Windows side={1} mat={mats.glass} />
      <Windows side={-1} mat={mats.glass} />
      {side(1, mats)}
      {side(-1, mats)}
      <mesh geometry={fin} material={mats.blue} position={[-10.9, 1.5, 0]} />

      {/* far engine: hidden early in the dissolve, it is off to the side */}
      <group ref={farEngine} position={[ENGINE_LOCAL.x, ENGINE_LOCAL.y, -ENGINE_LOCAL.z]}>
        <Turbofan state={far} lite />
      </group>
      {/* near engine: the one the camera keeps */}
      <group position={ENGINE_LOCAL}>
        <Turbofan state={near} />
      </group>
    </group>
  );
}

/* ── The studio the engine is shown in: a soft cream sweep and a contact shadow ── */

function Studio() {
  const sphere = useRef<THREE.Mesh>(null);
  const shadow = useRef<THREE.Mesh>(null);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        toneMapped: false, // the exact page cream, not darkened by the scene exposure
        uniforms: { uOpacity: { value: 0 }, uTop: { value: new THREE.Color('#f8f3ec') }, uBottom: { value: new THREE.Color('#e7dccb') } },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uOpacity; uniform vec3 uTop; uniform vec3 uBottom; varying vec3 vDir;
          void main(){ float h = smoothstep(-0.45, 0.35, vDir.y); gl_FragColor = vec4(mix(uBottom, uTop, h), uOpacity);
          #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  const shadowTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(60,40,25,0.55)');
    grd.addColorStop(1, 'rgba(60,40,25,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }, []);
  useFrame(() => {
    mat.uniforms.uOpacity.value = STUDIO.v;
    if (sphere.current) sphere.current.visible = STUDIO.v > 0.001;
    if (shadow.current) {
      shadow.current.visible = STUDIO.v > 0.001;
      (shadow.current.material as THREE.MeshBasicMaterial).opacity = STUDIO.v * 0.6;
    }
  });
  return (
    <>
      <mesh ref={sphere} position={ENGINE_WORLD} material={mat}>
        <sphereGeometry args={[60, 48, 24]} />
      </mesh>
      <mesh ref={shadow} position={[ENGINE_WORLD.x, ENGINE_WORLD.y - 1.15, ENGINE_WORLD.z]} rotation={[-Math.PI / 2, 0, 0]} scale={[4.2, 1.6, 1]}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex} transparent depthWrite={false} />
      </mesh>
      {/* studio key and rim lights, only felt once the sky is gone */}
      <StudioLights />
    </>
  );
}

function StudioLights() {
  const a = useRef<THREE.DirectionalLight>(null);
  const b = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    if (a.current) a.current.intensity = 1.6 * STUDIO.v;
    if (b.current) b.current.intensity = 1.4 * STUDIO.v;
  });
  return (
    <>
      <directionalLight ref={a} position={[ENGINE_WORLD.x - 6, ENGINE_WORLD.y + 8, ENGINE_WORLD.z + 6]} color="#ffffff" />
      <directionalLight ref={b} position={[ENGINE_WORLD.x + 6, ENGINE_WORLD.y + 2, ENGINE_WORLD.z - 6]} color="#9fc6ff" />
    </>
  );
}

/* ── Director: one clock for the intro, one continuous camera path for the scroll ── */

const FOG_WARM = new THREE.Color('#f6c9a2');
const FOG_CREAM = new THREE.Color('#f7efe4');
const DECK_Y = -7.5;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Camera keys: [scroll progress, camera position, look target, how far to hold the subject right of centre]
type Key = [number, THREE.Vector3, THREE.Vector3, number];
function buildKeys(): Key[] {
  const E = ENGINE_LOCAL;
  const at = (x: number, y: number, z: number) => L(E.x + x, E.y + y, E.z + z); // engine-relative, plane axes
  return [
    [0, new THREE.Vector3(0, 4.6, 15), new THREE.Vector3(0, 2.6, -24), 0],
    [0.14, L(34, 9, -42), L(-1, 0, 0), 0], // the whole aircraft, three-quarter front
    [0.26, at(15, -2.4, -13), at(0, -4.2, 0), 3.2], // closing on the near engine from below the wing
    [0.36, at(7.5, -1.2, -7), at(0, -2.4, 0), 1.8], // the engine fills the frame
    [0.44, at(6, 0.6, -5), at(0.8, 0, 0), 1.5], // the sky has gone: 01 the fan
    [0.52, at(4.5, 0.9, -4.2), at(1.4, 0, 0), 1.3],
    [0.6, at(1.5, 2.4, -6.5), at(0, 0.2, 0), 1.5], // 02 the casings lift
    [0.7, at(0, 1.4, -11.5), at(0, 0.1, 0), 1.1], // 03 every module, pulled apart
    [0.78, at(-0.5, 1.2, -10), at(-0.2, 0.1, 0), 1.0],
    [0.86, at(-0.2, 0.9, -3.4), at(-0.1, 0, 0), 0.5], // 04 the hot core
    [0.94, at(5.5, 1.3, -5.6), at(0, 0, 0), 1.5], // 05 the whole engine again
    [1, at(5.2, 1.2, -5.3), at(0, 0, 0), 1.5],
  ];
}

function buildPath() {
  const keys = buildKeys();
  const up = new THREE.Vector3(0, 1, 0);
  const looks = keys.map(([, pos, look, hold]) => {
    if (!hold) return look;
    const view = look.clone().sub(pos).normalize();
    const right = new THREE.Vector3().crossVectors(view, up).normalize();
    return look.clone().addScaledVector(right, -hold * PLANE_SCALE * 2);
  });
  return {
    knots: keys.map((k) => k[0]),
    pos: new THREE.CatmullRomCurve3(keys.map((k) => k[1]), false, 'centripetal'),
    look: new THREE.CatmullRomCurve3(looks, false, 'centripetal'),
  };
}

/** Scroll progress to a curve parameter, so each key lands at its own scroll position. */
function curveT(p: number, knots: number[]) {
  const seg = 1 / (knots.length - 1);
  for (let i = 1; i < knots.length; i++) {
    if (p <= knots[i]) return (i - 1 + (p - knots[i - 1]) / (knots[i] - knots[i - 1])) * seg;
  }
  return 1;
}

function Director({ onBoom, scroll, skipIntro, outro }: { onBoom: () => void; scroll: { p: number }; skipIntro: boolean; outro: boolean }) {
  const clock = useMemo<Clock>(() => ({ t: skipIntro ? FLIGHT + 2 : 0, boomed: skipIntro }), [skipIntro]);
  const [burst, setBurst] = useState<{ at: THREE.Vector3; born: number } | null>(null);
  const shake = useRef(0);
  const t0 = useRef<number | null>(null);
  const eased = useRef(0);
  const path = useMemo(buildPath, []);
  const pos = useMemo(() => new THREE.Vector3(), []);
  const look = useMemo(() => new THREE.Vector3(), []);
  const near = useMemo<TurbofanState>(() => ({ open: 0, explode: 0, labels: false, heat: 0 }), []);
  const far = useMemo<TurbofanState>(() => ({ open: 0, explode: 0, labels: false, heat: 0 }), []);
  const flyIn = useMemo(() => ({ x: 70, bob: 1 }), []);

  // Runs before every other frame callback (negative priority keeps automatic rendering)
  useFrame(({ camera, clock: c, scene, pointer }, dt) => {
    if (t0.current === null) t0.current = c.elapsedTime;
    SCENE.now = (c.elapsedTime - t0.current) / SCENE.slow;
    if (!skipIntro) clock.t = SCENE.now;
    shake.current *= Math.exp(-(dt / SCENE.slow) * 5);
    const s = shake.current;

    // damped, so the camera carries momentum between scroll ticks
    eased.current += (scroll.p - eased.current) * (1 - Math.exp(-dt * 9));
    const p = eased.current;
    const fog = scene.fog as THREE.Fog | null;

    if (outro) {
      // the closing section: p 1 is inside the cloud deck, p 0 is clear sky above it
      STUDIO.v = 0;
      const dd = p * p * (3 - 2 * p);
      pos.set(0, 4.6 - dd * 14, 15 - dd * 7);
      look.set(0, 2.6 - dd * 16, -24 + dd * 8);
      if (fog) {
        const inDeck = 1 - smooth(1.5, 5.5, Math.abs(pos.y - DECK_Y));
        fog.near = THREE.MathUtils.lerp(30, 0.5, inDeck);
        fog.far = THREE.MathUtils.lerp(190, 12, inDeck);
        fog.color.copy(FOG_WARM).lerp(FOG_CREAM, inDeck);
      }
    } else {
      const k = skipIntro ? 1 : Math.min(SCENE.now / (FLIGHT + 0.4), 1);
      const ease = 1 - Math.pow(1 - k, 3);
      const t = curveT(p, path.knots);
      path.pos.getPoint(t, pos);
      path.look.getPoint(t, look);
      if (p < 0.002) pos.lerpVectors(new THREE.Vector3(0, 6.2, 19), pos, ease);

      flyIn.x = 70 * (1 - smooth(0, 0.15, p));
      flyIn.bob = 1 - smooth(0.2, 0.27, p);
      STUDIO.v = smooth(0.36, 0.44, p);
      near.open = smooth(0.56, 0.63, p) * (1 - smooth(0.88, 0.93, p));
      near.explode = smooth(0.64, 0.71, p) * (1 - smooth(0.8, 0.86, p));
      near.labels = p > 0.69 && p < 0.81;
      near.heat = smooth(0.82, 0.86, p) * (1 - smooth(0.9, 0.94, p));
      if (fog) {
        fog.near = THREE.MathUtils.lerp(30, 300, STUDIO.v);
        fog.far = THREE.MathUtils.lerp(190, 900, STUDIO.v);
        fog.color.copy(FOG_WARM);
      }
    }

    // a little pointer parallax while the view is wide, a touch in the studio
    const free = outro ? 1 : Math.max(1 - smooth(0.2, 0.3, p), 0.25 * STUDIO.v);
    pos.x += pointer.x * 0.6 * free;
    look.y += pointer.y * 0.4 * free;
    camera.position.set(pos.x + (Math.random() - 0.5) * s, pos.y + (Math.random() - 0.5) * s, pos.z);
    camera.lookAt(look);
  }, -1);

  return (
    <>
      {!skipIntro && (
        <Plane
          clock={clock}
          onBoom={(at) => {
            shake.current = 0.9;
            setBurst({ at, born: SCENE.now });
            onBoom();
          }}
        />
      )}
      {burst && <Burst origin={burst.at} born={burst.born} />}
      {!outro && <Airliner near={near} far={far} flyIn={flyIn} />}
      {!outro && <Studio />}
      {/* key light from the camera's side, so the aircraft is not a silhouette against the sun */}
      {!outro && <directionalLight position={[-30, 40, 40]} intensity={1.8} color="#fff1e2" />}
    </>
  );
}

export default function SkyScene({
  onBoom,
  onReady,
  scroll,
  skipIntro,
  active,
  outro = false,
}: {
  onBoom: () => void;
  onReady: () => void;
  scroll: { p: number };
  skipIntro: boolean;
  active: boolean;
  outro?: boolean;
}) {
  const ready = useRef(onReady);
  useLayoutEffect(() => {
    ready.current = onReady;
  });
  // render resolution: capped, and dropped to 1x if the device cannot hold the frame rate
  const [dpr, setDpr] = useState(DPR_MAX);
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      dpr={dpr}
      camera={{ position: [0, 6.2, 19], fov: 48, near: 0.1, far: 6000 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onCreated={(state) => {
        state.gl.toneMappingExposure = 0.62;
        if (process.env.NODE_ENV !== 'production') (window as unknown as { __sky: unknown }).__sky = state;
        ready.current();
      }}
    >
      <fog attach="fog" args={['#f6c9a2', 30, 190]} />
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(DPR_MAX)} flipflops={3} onFallback={() => setDpr(1)} />
      <SceneWarmup />
      <hemisphereLight args={['#ffd8b0', '#7a6a9a', 0.9]} />
      <directionalLight position={[0, 12, -100]} intensity={2.2} color="#ffb877" />
      <directionalLight position={[8, 20, 30]} intensity={0.8} color="#ffe9d6" />
      {!OFF.has('env') && <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={3} color="#ffd2a0" position={[0, 2, -10]} scale={[20, 4, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#9fb6ff" position={[0, 10, 6]} rotation={[Math.PI / 2, 0, 0]} scale={[20, 20, 1]} />
      </Environment>}
      <CloudSea />
      <Director onBoom={onBoom} scroll={scroll} skipIntro={skipIntro} outro={outro} />
    </Canvas>
  );
}
