import RAPIER from '@dimforge/rapier3d-deterministic-compat';
await RAPIER.init();
for (const lu of [1, 100]) {
const world = new RAPIER.World({ x: 0, y: -981, z: 0 });
world.lengthUnit = lu; world.timestep = 1/120;
const g = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
world.createCollider(RAPIER.ColliderDesc.cuboid(50, 1, 50).setTranslation(0, -1, 0).setFriction(0.55).setRestitution(0.3), g);
const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 5, 0).setLinvel(100, 0, 0).setAngvel({x:0,y:0,z:-30}).setCanSleep(false));
world.createCollider(RAPIER.ColliderDesc.roundCuboid(0.64,0.64,0.64,0.16).setDensity(1.2).setFriction(0.5).setRestitution(0.35), b);
let o = 'lu='+lu+'\n';
for (let f = 0; f < 90; f++) { world.step(); world.step(); if (f%5==0){const p=b.translation(), v=b.linvel(), a=b.angvel(); o += `${f} y=${p.y.toFixed(2)} x=${p.x.toFixed(1)} vx=${v.x.toFixed(1)} vy=${v.y.toFixed(1)} az=${a.z.toFixed(1)}\n`;} }
console.log(o);
}
