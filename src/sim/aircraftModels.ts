import * as THREE from 'three';
import type { AircraftId } from './types';

export interface AircraftRig {
  root: THREE.Group;
  propeller?: THREE.Object3D;
  afterburner?: THREE.Mesh;
  leftAileron?: THREE.Object3D;
  rightAileron?: THREE.Object3D;
  elevator?: THREE.Object3D;
  rudder?: THREE.Object3D;
  strobe?: THREE.Mesh;
  dispose: () => void;
}

export interface CockpitRig {
  root: THREE.Group;
  yoke: THREE.Group;
  throttleLever: THREE.Object3D;
  dispose: () => void;
}

/** Generates a subtle brushed aluminum / panel-seam CanvasTexture */
function createPanelBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Subtle brushed metal micro-grain
  for (let i = 0; i < 600; i++) {
    const y = Math.random() * size;
    const alpha = 0.04 + Math.random() * 0.06;
    ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(0, y, size, 1);
  }

  // Crisp riveted panel seams
  ctx.strokeStyle = 'rgba(30,30,30,0.45)';
  ctx.lineWidth = 1.5;
  for (let x = 0; x <= size; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (let y = 0; y <= size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  return tex;
}

/**
 * Generates an aircraft fuselage livery CanvasTexture in SRGBColorSpace.
 */
function createLiveryTexture(
  baseHex: string,
  stripeHex: string,
  accentHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 256);

  // Main racing / cheatline stripe
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 118, 512, 22);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 144, 512, 8);

  // Subtle rivet lines
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  for (let x = 32; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  return tex;
}

function createExtrudedWing(
  chordRoot: number,
  chordTip: number,
  span: number,
  thickness: number,
  sweep = 0
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(span, sweep);
  shape.lineTo(span, sweep + chordTip);
  shape.lineTo(0, chordRoot);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.45,
    bevelSize: Math.min(0.06, thickness * 0.35),
    bevelSegments: 2,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness * 0.5, -chordRoot * 0.35);
  geo.computeVertexNormals();
  return geo;
}

function makeControlMaterials(isSoftwareGl: boolean) {
  const navRed = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1111,
    emissiveIntensity: 2.0,
    roughness: 0.25,
    metalness: 0.1,
  });
  const navGreen = new THREE.MeshStandardMaterial({
    color: 0x22ff66,
    emissive: 0x10ee55,
    emissiveIntensity: 2.0,
    roughness: 0.25,
    metalness: 0.1,
  });
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xeef6ff,
    emissiveIntensity: 2.2,
    roughness: 0.15,
    metalness: 0.2,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7dd3fc,
    roughness: 0.08,
    metalness: 0.1,
    transmission: isSoftwareGl ? 0 : 0.72,
    transparent: true,
    opacity: isSoftwareGl ? 0.48 : 0.85,
    ior: 1.5,
    thickness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    depthWrite: false,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e24,
    roughness: 0.88,
    metalness: 0.05,
  });
  const brushedSteel = new THREE.MeshStandardMaterial({
    color: 0x9aa5b4,
    roughness: 0.24,
    metalness: 0.88,
  });
  return { navRed, navGreen, strobeMat, glassMat, rubberMat, brushedSteel };
}

/**
 * Builds a high-craft composite 3D aircraft rig oriented with nose along -Z,
 * +Y up, +X right wing (matching standard Three.js forward camera convention).
 */
export function buildAircraftModel(
  id: AircraftId,
  maxAnisotropy = 4,
  isSoftwareGl = false
): AircraftRig {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const bumpTex = createPanelBumpTexture(maxAnisotropy);
  disposables.push(bumpTex);
  const shared = makeControlMaterials(isSoftwareGl);
  Object.values(shared).forEach((m) => disposables.push(m));

  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  let propeller: THREE.Object3D | undefined;
  let afterburner: THREE.Mesh | undefined;
  let leftAileron: THREE.Object3D | undefined;
  let rightAileron: THREE.Object3D | undefined;
  let elevator: THREE.Object3D | undefined;
  let rudder: THREE.Object3D | undefined;
  let strobe: THREE.Mesh | undefined;

  if (id === 'cessna172') {
    const liveryTex = track(createLiveryTexture('#f4f6f9', '#b91c1c', '#1e293b', maxAnisotropy));
    const fuselageMat = track(
      new THREE.MeshStandardMaterial({
        map: liveryTex,
        bumpMap: bumpTex,
        bumpScale: 0.015,
        roughness: 0.42,
        metalness: 0.18,
      })
    );
    const wingMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        bumpMap: bumpTex,
        bumpScale: 0.012,
        roughness: 0.46,
        metalness: 0.15,
      })
    );
    const redTrim = track(
      new THREE.MeshStandardMaterial({
        color: 0xb91c1c,
        roughness: 0.34,
        metalness: 0.25,
      })
    );

    // 1. Primary sculpted fuselage via LatheGeometry
    const fuseProfile = [
      new THREE.Vector2(0.02, -3.6),
      new THREE.Vector2(0.24, -3.4),
      new THREE.Vector2(0.56, -2.5),
      new THREE.Vector2(0.68, -1.0),
      new THREE.Vector2(0.66, 0.7),
      new THREE.Vector2(0.45, 2.2),
      new THREE.Vector2(0.22, 3.8),
      new THREE.Vector2(0.08, 4.35),
      new THREE.Vector2(0.01, 4.45),
    ];
    const fuseGeo = track(new THREE.LatheGeometry(fuseProfile, 20));
    fuseGeo.rotateX(Math.PI / 2);
    const fuse = new THREE.Mesh(fuseGeo, fuselageMat);
    fuse.scale.set(0.95, 1.12, 1.0);
    fuse.castShadow = true;
    root.add(fuse);

    // 2. Nose cowling & dark intake grill
    const cowlGeo = track(new THREE.CylinderGeometry(0.42, 0.56, 0.85, 18));
    cowlGeo.rotateX(Math.PI / 2);
    const cowl = new THREE.Mesh(cowlGeo, redTrim);
    cowl.position.set(0, -0.05, -3.15);
    cowl.castShadow = true;
    root.add(cowl);

    // 3. Spinner + 2-blade spinning propeller
    const propGroup = new THREE.Group();
    propGroup.position.set(0, -0.05, -3.72);
    const spinnerGeo = track(new THREE.ConeGeometry(0.18, 0.42, 14));
    spinnerGeo.rotateX(-Math.PI / 2);
    const spinner = new THREE.Mesh(spinnerGeo, shared.brushedSteel);
    propGroup.add(spinner);

    const bladeGeo = track(new THREE.BoxGeometry(1.95, 0.14, 0.035));
    const blade = new THREE.Mesh(bladeGeo, shared.rubberMat);
    blade.position.z = 0.08;
    propGroup.add(blade);
    const bladeTipGeo = track(new THREE.BoxGeometry(0.2, 0.145, 0.04));
    const tipL = new THREE.Mesh(bladeTipGeo, redTrim);
    tipL.position.set(-0.92, 0, 0.08);
    const tipR = new THREE.Mesh(bladeTipGeo, redTrim);
    tipR.position.set(0.92, 0, 0.08);
    propGroup.add(tipL, tipR);
    root.add(propGroup);
    propeller = propGroup;

    // 4. Cockpit windshield & side windows
    const glassGeo = track(new THREE.BoxGeometry(1.16, 0.58, 1.55));
    const canopy = new THREE.Mesh(glassGeo, shared.glassMat);
    canopy.position.set(0, 0.44, -0.95);
    canopy.rotation.x = 0.14;
    canopy.renderOrder = 5;
    root.add(canopy);

    // 5. High wing + dihedral
    const wingGeo = track(createExtrudedWing(1.55, 1.08, 5.45, 0.11, 0.18));
    const rWing = new THREE.Mesh(wingGeo, wingMat);
    rWing.position.set(0.12, 0.86, -0.82);
    rWing.rotation.z = 0.035;
    rWing.castShadow = true;
    root.add(rWing);

    const lWing = new THREE.Mesh(wingGeo, wingMat);
    lWing.scale.x = -1;
    lWing.position.set(-0.12, 0.86, -0.82);
    lWing.rotation.z = -0.035;
    lWing.castShadow = true;
    root.add(lWing);

    // Wing stripes & struts
    const strutGeo = track(new THREE.CylinderGeometry(0.032, 0.032, 2.75, 8));
    const rStrut = new THREE.Mesh(strutGeo, shared.brushedSteel);
    rStrut.position.set(1.65, 0.25, -0.75);
    rStrut.rotation.z = -1.08;
    const lStrut = new THREE.Mesh(strutGeo, shared.brushedSteel);
    lStrut.position.set(-1.65, 0.25, -0.75);
    lStrut.rotation.z = 1.08;
    root.add(rStrut, lStrut);

    // 6. Animated ailerons
    const ailGeo = track(new THREE.BoxGeometry(1.75, 0.06, 0.28));
    const rAil = new THREE.Mesh(ailGeo, redTrim);
    rAil.position.set(4.15, 0.99, 0.08);
    root.add(rAil);
    rightAileron = rAil;

    const lAil = new THREE.Mesh(ailGeo, redTrim);
    lAil.position.set(-4.15, 0.99, 0.08);
    root.add(lAil);
    leftAileron = lAil;

    // 7. Swept vertical tailfin & animated rudder
    const finGeo = track(createExtrudedWing(1.5, 0.72, 1.85, 0.08, 0.65));
    const fin = new THREE.Mesh(finGeo, wingMat);
    fin.rotation.z = Math.PI / 2;
    fin.position.set(0, 0.2, 3.05);
    fin.castShadow = true;
    root.add(fin);

    const rudderGeo = track(new THREE.BoxGeometry(0.065, 1.45, 0.42));
    const rud = new THREE.Mesh(rudderGeo, redTrim);
    rud.position.set(0, 1.15, 4.18);
    root.add(rud);
    rudder = rud;

    // 8. Horizontal stabilizer & animated elevator
    const hstabGeo = track(new THREE.BoxGeometry(3.55, 0.075, 0.82));
    const hstab = new THREE.Mesh(hstabGeo, wingMat);
    hstab.position.set(0, 0.22, 3.65);
    hstab.castShadow = true;
    root.add(hstab);

    const elevGeo = track(new THREE.BoxGeometry(3.45, 0.06, 0.34));
    const elev = new THREE.Mesh(elevGeo, redTrim);
    elev.position.set(0, 0.22, 4.16);
    root.add(elev);
    elevator = elev;

    // 9. Fixed tricycle landing gear with wheel pants
    const legGeo = track(new THREE.BoxGeometry(0.08, 0.82, 0.14));
    const rLeg = new THREE.Mesh(legGeo, shared.brushedSteel);
    rLeg.position.set(0.88, -0.68, -0.35);
    rLeg.rotation.z = 0.55;
    const lLeg = new THREE.Mesh(legGeo, shared.brushedSteel);
    lLeg.position.set(-0.88, -0.68, -0.35);
    lLeg.rotation.z = -0.55;
    const nLeg = new THREE.Mesh(legGeo, shared.brushedSteel);
    nLeg.position.set(0, -0.72, -2.55);
    root.add(rLeg, lLeg, nLeg);

    const pantGeo = track(new THREE.CapsuleGeometry(0.14, 0.45, 6, 12));
    pantGeo.rotateX(Math.PI / 2);
    const tireGeo = track(new THREE.CylinderGeometry(0.19, 0.19, 0.14, 14));
    tireGeo.rotateZ(Math.PI / 2);
    for (const [x, y, z] of [
      [1.18, -1.0, -0.35],
      [-1.18, -1.0, -0.35],
      [0, -1.08, -2.55],
    ]) {
      const pant = new THREE.Mesh(pantGeo, wingMat);
      pant.position.set(x, y + 0.04, z);
      const tire = new THREE.Mesh(tireGeo, shared.rubberMat);
      tire.position.set(x, y - 0.05, z);
      root.add(pant, tire);
    }

    // 10. Wingtip navigation lights & tail strobe beacon
    const navGeo = track(new THREE.SphereGeometry(0.09, 10, 10));
    const leftNav = new THREE.Mesh(navGeo, shared.navRed);
    leftNav.position.set(-5.55, 1.06, -0.38);
    const rightNav = new THREE.Mesh(navGeo, shared.navGreen);
    rightNav.position.set(5.55, 1.06, -0.38);
    const beacon = new THREE.Mesh(navGeo, shared.strobeMat);
    beacon.scale.setScalar(0.85);
    beacon.position.set(0, 2.08, 4.02);
    root.add(leftNav, rightNav, beacon);
    strobe = beacon;
  } else if (id === 'f16') {
    const hullMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x64748b,
        bumpMap: bumpTex,
        bumpScale: 0.02,
        roughness: 0.36,
        metalness: 0.58,
      })
    );
    const darkHull = track(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.42,
        metalness: 0.68,
      })
    );
    const accentBlue = track(
      new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        roughness: 0.3,
        metalness: 0.45,
      })
    );

    // 1. Sleek supersonic fuselage via LatheGeometry
    const fuseProfile = [
      new THREE.Vector2(0.01, -5.6),
      new THREE.Vector2(0.18, -4.6),
      new THREE.Vector2(0.45, -3.4),
      new THREE.Vector2(0.72, -1.6),
      new THREE.Vector2(0.86, 0.2),
      new THREE.Vector2(0.78, 2.5),
      new THREE.Vector2(0.58, 4.2),
      new THREE.Vector2(0.48, 4.8),
    ];
    const fuseGeo = track(new THREE.LatheGeometry(fuseProfile, 20));
    fuseGeo.rotateX(Math.PI / 2);
    const fuse = new THREE.Mesh(fuseGeo, hullMat);
    fuse.scale.set(1.08, 0.72, 1.0);
    fuse.castShadow = true;
    root.add(fuse);

    // 2. Dark nose radome cone
    const noseGeo = track(new THREE.ConeGeometry(0.44, 1.75, 18));
    noseGeo.rotateX(-Math.PI / 2);
    const nose = new THREE.Mesh(noseGeo, darkHull);
    nose.position.set(0, -0.02, -4.75);
    root.add(nose);

    // 3. Ventral air intake scoop
    const intakeGeo = track(new THREE.BoxGeometry(0.92, 0.44, 2.15));
    const intake = new THREE.Mesh(intakeGeo, darkHull);
    intake.position.set(0, -0.52, -1.35);
    root.add(intake);

    // 4. Dorsal avionics spine
    const spineGeo = track(new THREE.BoxGeometry(0.55, 0.36, 4.4));
    const spine = new THREE.Mesh(spineGeo, hullMat);
    spine.position.set(0, 0.56, 1.65);
    root.add(spine);

    // 5. Tinted gold-hue bubble canopy
    const canopyGeo = track(new THREE.CapsuleGeometry(0.42, 1.65, 8, 16));
    canopyGeo.rotateX(Math.PI / 2);
    const canopyMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0xfbbf24,
        roughness: 0.08,
        metalness: 0.28,
        transparent: true,
        opacity: isSoftwareGl ? 0.55 : 0.72,
        clearcoat: 1.0,
        depthWrite: false,
      })
    );
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.scale.set(0.86, 0.78, 1.0);
    canopy.position.set(0, 0.56, -1.65);
    canopy.renderOrder = 5;
    root.add(canopy);

    // 6. Cropped delta wings
    const wingGeo = track(createExtrudedWing(3.45, 0.88, 4.35, 0.09, 2.05));
    const rWing = new THREE.Mesh(wingGeo, hullMat);
    rWing.position.set(0.45, -0.02, -0.35);
    rWing.castShadow = true;
    const lWing = new THREE.Mesh(wingGeo, hullMat);
    lWing.scale.x = -1;
    lWing.position.set(-0.45, -0.02, -0.35);
    lWing.castShadow = true;
    root.add(rWing, lWing);

    // 7. Wingtip missile launch rails & missiles
    const railGeo = track(new THREE.CylinderGeometry(0.06, 0.06, 1.85, 8));
    railGeo.rotateX(Math.PI / 2);
    const rRail = new THREE.Mesh(railGeo, accentBlue);
    rRail.position.set(4.85, -0.02, 1.05);
    const lRail = new THREE.Mesh(railGeo, accentBlue);
    lRail.position.set(-4.85, -0.02, 1.05);
    root.add(rRail, lRail);

    // 8. Animated ailerons / flaperons
    const ailGeo = track(new THREE.BoxGeometry(1.75, 0.055, 0.36));
    const rAil = new THREE.Mesh(ailGeo, darkHull);
    rAil.position.set(2.45, -0.02, 2.08);
    root.add(rAil);
    rightAileron = rAil;

    const lAil = new THREE.Mesh(ailGeo, darkHull);
    lAil.position.set(-2.45, -0.02, 2.08);
    root.add(lAil);
    leftAileron = lAil;

    // 9. Swept vertical tailfin & rudder
    const finGeo = track(createExtrudedWing(2.45, 0.85, 2.55, 0.08, 1.6));
    const fin = new THREE.Mesh(finGeo, hullMat);
    fin.rotation.z = Math.PI / 2;
    fin.position.set(0, 0.45, 2.15);
    fin.castShadow = true;
    root.add(fin);

    const finStripe = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.11, 0.35, 1.0)),
      accentBlue
    );
    finStripe.position.set(0, 2.65, 3.8);
    root.add(finStripe);

    const rudGeo = track(new THREE.BoxGeometry(0.06, 1.75, 0.42));
    const rud = new THREE.Mesh(rudGeo, darkHull);
    rud.position.set(0, 1.65, 4.35);
    root.add(rud);
    rudder = rud;

    // 10. All-moving horizontal stabilators
    const stabGeo = track(createExtrudedWing(1.5, 0.48, 2.35, 0.06, 0.85));
    const rStab = new THREE.Mesh(stabGeo, darkHull);
    rStab.position.set(0.45, -0.05, 3.35);
    const lStab = new THREE.Mesh(stabGeo, darkHull);
    lStab.scale.x = -1;
    lStab.position.set(-0.45, -0.05, 3.35);
    root.add(rStab, lStab);
    elevator = new THREE.Group();
    root.add(elevator);

    // 11. Exhaust nozzle + dynamic afterburner plume
    const nozGeo = track(new THREE.CylinderGeometry(0.42, 0.5, 0.92, 16));
    nozGeo.rotateX(Math.PI / 2);
    const noz = new THREE.Mesh(nozGeo, shared.rubberMat);
    noz.position.set(0, 0, 4.95);
    root.add(noz);

    const abGeo = track(new THREE.ConeGeometry(0.36, 3.2, 16));
    abGeo.rotateX(Math.PI / 2);
    abGeo.translate(0, 0, 1.55);
    const abMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const ab = new THREE.Mesh(abGeo, abMat);
    ab.position.set(0, 0, 5.2);
    root.add(ab);
    afterburner = ab;

    // 12. Nav lights & strobe
    const navGeo = track(new THREE.SphereGeometry(0.085, 10, 10));
    const lNav = new THREE.Mesh(navGeo, shared.navRed);
    lNav.position.set(-4.88, -0.02, 0.25);
    const rNav = new THREE.Mesh(navGeo, shared.navGreen);
    rNav.position.set(4.88, -0.02, 0.25);
    const beacon = new THREE.Mesh(navGeo, shared.strobeMat);
    beacon.position.set(0, 3.05, 3.9);
    root.add(lNav, rNav, beacon);
    strobe = beacon;
  } else {
    // Extra 330 Aerobatic racer
    const liveryTex = track(createLiveryTexture('#1e293b', '#f59e0b', '#f8fafc', maxAnisotropy));
    const fuseMat = track(
      new THREE.MeshStandardMaterial({
        map: liveryTex,
        bumpMap: bumpTex,
        bumpScale: 0.015,
        roughness: 0.3,
        metalness: 0.35,
      })
    );
    const amberMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        roughness: 0.28,
        metalness: 0.25,
      })
    );
    const creamMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.38,
        metalness: 0.15,
      })
    );

    // 1. Sleek tapered fuselage
    const fuseProfile = [
      new THREE.Vector2(0.02, -3.25),
      new THREE.Vector2(0.42, -2.9),
      new THREE.Vector2(0.54, -1.8),
      new THREE.Vector2(0.52, 0.2),
      new THREE.Vector2(0.32, 2.2),
      new THREE.Vector2(0.14, 3.5),
      new THREE.Vector2(0.02, 3.7),
    ];
    const fuseGeo = track(new THREE.LatheGeometry(fuseProfile, 18));
    fuseGeo.rotateX(Math.PI / 2);
    const fuse = new THREE.Mesh(fuseGeo, fuseMat);
    fuse.castShadow = true;
    root.add(fuse);

    // 2. Nose cowling & 3-blade racing prop
    const cowlGeo = track(new THREE.CylinderGeometry(0.38, 0.48, 0.65, 16));
    cowlGeo.rotateX(Math.PI / 2);
    const cowl = new THREE.Mesh(cowlGeo, amberMat);
    cowl.position.set(0, 0, -2.95);
    root.add(cowl);

    const propGroup = new THREE.Group();
    propGroup.position.set(0, 0, -3.38);
    const spinnerGeo = track(new THREE.ConeGeometry(0.19, 0.44, 14));
    spinnerGeo.rotateX(-Math.PI / 2);
    propGroup.add(new THREE.Mesh(spinnerGeo, creamMat));
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(
        track(new THREE.BoxGeometry(0.13, 0.96, 0.03)),
        shared.rubberMat
      );
      const holder = new THREE.Group();
      blade.position.y = 0.5;
      holder.rotation.z = (i * Math.PI * 2) / 3;
      holder.add(blade);
      propGroup.add(holder);
    }
    root.add(propGroup);
    propeller = propGroup;

    // 3. Long streamlined bubble canopy
    const canopyGeo = track(new THREE.CapsuleGeometry(0.36, 1.4, 8, 16));
    canopyGeo.rotateX(Math.PI / 2);
    const canopy = new THREE.Mesh(canopyGeo, shared.glassMat);
    canopy.position.set(0, 0.42, 0.15);
    canopy.scale.set(0.88, 0.82, 1.0);
    canopy.renderOrder = 5;
    root.add(canopy);

    // 4. Symmetrical mid-wings
    const wingGeo = track(createExtrudedWing(1.42, 0.72, 3.85, 0.1, 0.25));
    const rWing = new THREE.Mesh(wingGeo, amberMat);
    rWing.position.set(0.2, 0.0, -0.78);
    rWing.castShadow = true;
    const lWing = new THREE.Mesh(wingGeo, amberMat);
    lWing.scale.x = -1;
    lWing.position.set(-0.2, 0.0, -0.78);
    lWing.castShadow = true;
    root.add(rWing, lWing);

    // White speed stripes on wings
    const stripeGeo = track(new THREE.BoxGeometry(1.1, 0.14, 1.15));
    const rStripe = new THREE.Mesh(stripeGeo, creamMat);
    rStripe.position.set(2.35, 0, -0.35);
    const lStripe = new THREE.Mesh(stripeGeo, creamMat);
    lStripe.position.set(-2.35, 0, -0.35);
    root.add(rStripe, lStripe);

    // 5. Large aerobatic ailerons
    const ailGeo = track(new THREE.BoxGeometry(1.85, 0.06, 0.34));
    const rAil = new THREE.Mesh(ailGeo, creamMat);
    rAil.position.set(2.85, 0, 0.28);
    root.add(rAil);
    rightAileron = rAil;

    const lAil = new THREE.Mesh(ailGeo, creamMat);
    lAil.position.set(-2.85, 0, 0.28);
    root.add(lAil);
    leftAileron = lAil;

    // 6. Tailfin + oversized rudder
    const finGeo = track(createExtrudedWing(1.2, 0.52, 1.5, 0.07, 0.45));
    const fin = new THREE.Mesh(finGeo, amberMat);
    fin.rotation.z = Math.PI / 2;
    fin.position.set(0, 0.1, 2.5);
    root.add(fin);

    const rud = new THREE.Mesh(track(new THREE.BoxGeometry(0.06, 1.38, 0.46)), creamMat);
    rud.position.set(0, 0.9, 3.55);
    root.add(rud);
    rudder = rud;

    // 7. Horizontal stabilizer + elevator
    const hstab = new THREE.Mesh(track(new THREE.BoxGeometry(2.9, 0.065, 0.68)), amberMat);
    hstab.position.set(0, 0.08, 3.05);
    root.add(hstab);

    const elev = new THREE.Mesh(track(new THREE.BoxGeometry(2.85, 0.055, 0.36)), creamMat);
    elev.position.set(0, 0.08, 3.52);
    root.add(elev);
    elevator = elev;

    // 8. Spatted tailwheel landing gear
    const legGeo = track(new THREE.BoxGeometry(0.07, 0.72, 0.12));
    const rLeg = new THREE.Mesh(legGeo, shared.brushedSteel);
    rLeg.position.set(0.62, -0.52, -0.95);
    rLeg.rotation.z = 0.55;
    const lLeg = new THREE.Mesh(legGeo, shared.brushedSteel);
    lLeg.position.set(-0.62, -0.52, -0.95);
    lLeg.rotation.z = -0.55;
    root.add(rLeg, lLeg);

    const pantGeo = track(new THREE.CapsuleGeometry(0.11, 0.38, 6, 10));
    pantGeo.rotateX(Math.PI / 2);
    for (const sx of [-1, 1]) {
      const pant = new THREE.Mesh(pantGeo, amberMat);
      pant.position.set(sx * 0.92, -0.78, -0.95);
      root.add(pant);
    }

    // 9. Nav lights & strobe
    const navGeo = track(new THREE.SphereGeometry(0.08, 10, 10));
    const lNav = new THREE.Mesh(navGeo, shared.navRed);
    lNav.position.set(-3.92, 0.02, -0.3);
    const rNav = new THREE.Mesh(navGeo, shared.navGreen);
    rNav.position.set(3.92, 0.02, -0.3);
    const beacon = new THREE.Mesh(navGeo, shared.strobeMat);
    beacon.position.set(0, 1.65, 3.4);
    root.add(lNav, rNav, beacon);
    strobe = beacon;
  }

  return {
    root,
    propeller,
    afterburner,
    leftAileron,
    rightAileron,
    elevator,
    rudder,
    strobe,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/**
 * Builds an immersive 3D cockpit glareshield, canopy frame pillars, animated
 * control yoke/stick, and throttle quadrant for Cockpit View.
 */
export function buildCockpitModel(): CockpitRig {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  const dashMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x161c26,
      roughness: 0.78,
      metalness: 0.18,
    })
  );
  const frameMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x263142,
      roughness: 0.52,
      metalness: 0.48,
    })
  );
  const accentMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.2,
    })
  );
  const gripMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.9,
      metalness: 0.05,
    })
  );

  // Lower glareshield & curved dashboard coaming
  const dashGeo = track(new THREE.BoxGeometry(2.6, 0.55, 0.72));
  const dash = new THREE.Mesh(dashGeo, dashMat);
  dash.position.set(0, -0.58, -1.05);
  root.add(dash);

  const lipGeo = track(new THREE.BoxGeometry(2.65, 0.06, 0.8));
  const lip = new THREE.Mesh(lipGeo, frameMat);
  lip.position.set(0, -0.3, -1.05);
  root.add(lip);

  // Subtle recessed instrument bezel glow strips
  for (const x of [-0.55, 0, 0.55]) {
    const bezel = new THREE.Mesh(
      track(new THREE.RingGeometry(0.085, 0.1, 24)),
      accentMat
    );
    bezel.position.set(x, -0.45, -0.68);
    root.add(bezel);
  }

  // Windshield A-pillars framing the scenic view cleanly
  const pillarGeo = track(new THREE.CylinderGeometry(0.032, 0.04, 1.35, 10));
  const lPillar = new THREE.Mesh(pillarGeo, frameMat);
  lPillar.position.set(-1.12, 0.22, -0.88);
  lPillar.rotation.set(0.28, 0, -0.22);
  const rPillar = new THREE.Mesh(pillarGeo, frameMat);
  rPillar.position.set(1.12, 0.22, -0.88);
  rPillar.rotation.set(0.28, 0, 0.22);
  root.add(lPillar, rPillar);

  // Upper canopy bow
  const bowGeo = track(new THREE.TorusGeometry(1.15, 0.028, 8, 28, Math.PI * 0.72));
  const bow = new THREE.Mesh(bowGeo, frameMat);
  bow.position.set(0, 0.0, -0.82);
  bow.rotation.set(0.25, 0, Math.PI * 0.14);
  root.add(bow);

  // Animated control yoke / column
  const yoke = new THREE.Group();
  yoke.position.set(0, -0.68, -0.58);
  const col = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.04, 0.42, 10)), frameMat);
  col.rotation.x = Math.PI / 2;
  yoke.add(col);
  const bar = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.055, 0.045)), gripMat);
  bar.position.set(0, 0.02, 0.18);
  yoke.add(bar);
  for (const sx of [-1, 1]) {
    const horn = new THREE.Mesh(track(new THREE.CylinderGeometry(0.026, 0.028, 0.24, 10)), gripMat);
    horn.position.set(sx * 0.2, 0.12, 0.18);
    yoke.add(horn);
  }
  root.add(yoke);

  // Animated throttle lever quadrant
  const throttleLever = new THREE.Group();
  throttleLever.position.set(0.42, -0.45, -0.68);
  const stalk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 8)), frameMat);
  stalk.position.y = 0.09;
  const knob = new THREE.Mesh(track(new THREE.SphereGeometry(0.034, 10, 10)), gripMat);
  knob.position.y = 0.19;
  throttleLever.add(stalk, knob);
  root.add(throttleLever);

  return {
    root,
    yoke,
    throttleLever,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
