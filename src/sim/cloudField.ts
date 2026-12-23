import * as THREE from 'three';

/**
 * Generates a soft procedural cloud puff sprite texture using HTML5 2D Canvas.
 * Zero external textures required.
 */
function createCloudSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 128, y: 128, r: 92, a: 0.42 },
    { x: 90, y: 138, r: 66, a: 0.34 },
    { x: 168, y: 134, r: 68, a: 0.36 },
    { x: 124, y: 96, r: 62, a: 0.30 },
    { x: 152, y: 108, r: 54, a: 0.25 },
  ];

  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y - 8, p.r * 0.1, p.x, p.y, p.r);
    grad.addColorStop(0, `rgba(255, 255, 255, ${p.a})`);
    grad.addColorStop(0.55, `rgba(235, 244, 255, ${p.a * 0.55})`);
    grad.addColorStop(1, 'rgba(220, 236, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface CloudField {
  group: THREE.Group;
  update: (dt: number, airspeedMs: number, headingRad: number, altM: number) => void;
  dispose: () => void;
}

/**
 * Lightweight scrolling cloud sprite field that gives rich parallax and sense
 * of motion during flight without obstructing Photorealistic 3D Tiles.
 */
export function createCloudField(count = 28, spread = 420): CloudField {
  const group = new THREE.Group();
  const tex = createCloudSpriteTexture();
  const sprites: THREE.Sprite[] = [];
  const materials: THREE.SpriteMaterial[] = [];

  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.26 + Math.random() * 0.22,
      depthWrite: false,
      color: 0xf4f8ff,
    });
    materials.push(mat);

    const sprite = new THREE.Sprite(mat);
    const scale = 65 + Math.random() * 115;
    sprite.scale.set(scale * 1.45, scale * 0.65, 1);
    sprite.position.set(
      (Math.random() - 0.5) * spread * 2,
      18 + (Math.random() - 0.4) * 140,
      -Math.random() * spread * 1.6 - 40
    );
    group.add(sprite);
    sprites.push(sprite);
  }

  return {
    group,
    update(dt: number, airspeedMs: number, _headingRad: number, altM: number) {
      // Clouds fade subtly at very low altitudes so city skyline stays razor sharp
      const visibilityFactor = THREE.MathUtils.clamp((altM - 80) / 360, 0.12, 0.92);
      const scrollSpeed = Math.min(airspeedMs * 0.48, 120);

      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i];
        s.position.z += scrollSpeed * dt;
        materials[i].opacity = (0.24 + (i % 5) * 0.045) * visibilityFactor;

        if (s.position.z > 85) {
          s.position.z = -spread * 1.5 - Math.random() * 120;
          s.position.x = (Math.random() - 0.5) * spread * 2;
          s.position.y = 14 + (Math.random() - 0.35) * 140;
        }
      }
    },
    dispose() {
      tex.dispose();
      materials.forEach((m) => m.dispose());
    },
  };
}
