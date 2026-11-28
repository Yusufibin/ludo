/**
 * Réalité augmentée (WebXR, Android/Chrome) : poser le plateau sur une vraie table.
 * Sur iOS, Safari ne propose pas WebXR « immersive-ar » : seulement via une app native.
 */
import * as THREE from 'three';
import type { Stage } from './stage';

export async function arSupported(): Promise<boolean> {
  const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
  if (!xr) return false;
  try {
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

export interface ARSession {
  end(): void;
}

export async function startAR(
  stage: Stage,
  overlay: HTMLElement,
  onSelect: (placed: boolean, origin: THREE.Vector3, dir: THREE.Vector3) => void,
  onEnd: () => void,
): Promise<ARSession> {
  const xr = (navigator as Navigator & { xr: XRSystem }).xr;
  const session = await xr.requestSession('immersive-ar', {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay', 'local-floor'],
    domOverlay: { root: overlay },
  } as XRSessionInit);
  const r = stage.renderer;
  r.xr.enabled = true;
  r.xr.setReferenceSpaceType('local');
  await r.xr.setSession(session);
  stage.enterXR(true);
  stage.world.visible = false;

  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.06, 0.075, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#ffe8b0', transparent: true, opacity: 0.9 }),
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  stage.scene.add(reticle);

  const viewer = await session.requestReferenceSpace('viewer');
  const hitSource = (await session.requestHitTestSource!({ space: viewer }))!;
  let placed = false;

  const controller = r.xr.getController(0);
  stage.scene.add(controller);
  controller.addEventListener('select', () => {
    if (!placed && reticle.visible) {
      placed = true;
      stage.world.visible = true;
      stage.world.position.setFromMatrixPosition(reticle.matrix);
      reticle.visible = false;
      onSelect(false, new THREE.Vector3(), new THREE.Vector3());
      return;
    }
    const origin = new THREE.Vector3().setFromMatrixPosition(controller.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(controller.matrixWorld));
    onSelect(true, origin, dir);
  });

  let last = 0;
  r.setAnimationLoop((t: number, frame?: XRFrame) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
    last = t;
    if (frame && !placed) {
      const ref = r.xr.getReferenceSpace();
      const hits = frame.getHitTestResults(hitSource);
      if (hits.length && ref) {
        const pose = hits[0].getPose(ref);
        if (pose) {
          reticle.visible = true;
          reticle.matrix.fromArray(pose.transform.matrix);
        }
      } else reticle.visible = false;
    }
    stage.xrStep(dt);
    r.render(stage.scene, stage.camera);
  });

  const cleanup = () => {
    hitSource.cancel();
    r.setAnimationLoop(null);
    r.xr.enabled = false;
    stage.scene.remove(reticle, controller);
    stage.world.visible = true;
    stage.enterXR(false);
    stage.resize();
    onEnd();
  };
  session.addEventListener('end', cleanup);
  return { end: () => void session.end() };
}
