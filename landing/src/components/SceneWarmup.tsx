'use client';

import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';

/**
 * Compiles every material in the scene up front, using the browser's parallel
 * shader compile where it exists so the page does not stall, then draws one
 * frame (which also bakes the environment lighting). The first real frame,
 * when the visitor arrives, is then instant.
 */
export default function SceneWarmup() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const advance = useThree((s) => s.advance);

  useEffect(() => {
    let alive = true;
    const id = requestAnimationFrame(() => {
      gl.compileAsync(scene, camera)
        .catch(() => undefined)
        .then(() => {
          if (alive) advance(performance.now());
        });
    });
    return () => {
      alive = false;
      cancelAnimationFrame(id);
    };
  }, [gl, scene, camera, advance]);

  return null;
}
