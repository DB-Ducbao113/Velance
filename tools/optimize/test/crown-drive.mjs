import assert from 'node:assert/strict';
import { createCrownRoute } from '../../../src/engine/crown-drive.js';

const half=[[-24,-3.3],[-17.7,-9.1],[-9.1,-4.6],[-6.5,-12.3],
  [6.5,-12.3],[9.1,-4.6],[17.7,-9.1],[24,-3.3]];
const poses=[...half,...half.map(([x,z])=>[x,-z])];
const widths=poses.map((_,i)=>i===14?2.76:2.5);
for(let index=0;index<poses.length;index++){
  const [x,z]=poses[index];
  const yaw=Math.atan2(-x,-z)+([2,5].includes(index%8)?.24:-.16);
  const route=createCrownRoute(poses,index,yaw,widths);
  const other=createCrownRoute(poses,index,yaw,widths);
  assert.deepEqual(route.sample(0),{x,z,yaw});
  assert.equal(route.sample(1).x,0);
  assert.equal(route.sample(1).z,0);
  let previous=route.sample(0),length=0,minGap=Infinity,minCenter=Infinity,maxCurvature=0;
  for(let j=0;j<=4000;j++){
    const t=j/4000,p=route.sample(t);
    if(j%100===0)assert.deepEqual(p,other.sample(t));
    for(const [i,[ox,oz]] of poses.entries()){
      if(i===index)continue;
      const dx=ox-p.x,dz=oz-p.z;
      const forward=dx*Math.sin(p.yaw)+dz*Math.cos(p.yaw);
      const side=dx*Math.cos(p.yaw)-dz*Math.sin(p.yaw);
      minCenter=Math.min(minCenter,Math.hypot(dx,dz));
      minGap=Math.min(minGap,Math.hypot(Math.max(0,Math.abs(forward)-2.3),
        Math.max(0,Math.abs(side)-widths[index]/2))-Math.hypot(2.3,widths[i]/2));
    }
    if(j){
      const dx=p.x-previous.x,dz=p.z-previous.z,d=Math.hypot(dx,dz);
      const dyaw=p.yaw-previous.yaw;
      assert.ok(d>0 && Math.abs(d-route.length/4000)<route.length/4000*.03);
      assert.ok(Math.abs(dyaw)<.01);
      assert.ok(Math.abs(Math.atan2(Math.sin(Math.atan2(dx,dz)-p.yaw),
        Math.cos(Math.atan2(dx,dz)-p.yaw)))<.01);
      maxCurvature=Math.max(maxCurvature,Math.abs(dyaw)/d);
      length+=d;
    }
    previous=p;
  }
  assert.ok(minGap>=.12,`route ${index} gap ${minGap}`);
  assert.ok(Math.abs(length-route.length)<.001);
  console.log(index, 'length',route.length.toFixed(3),'center',minCenter.toFixed(3),
    'footprint gap',minGap.toFixed(3),'curvature',maxCurvature.toFixed(3));
}
assert.throws(()=>createCrownRoute([[0,0],[0,0]],0,0),/route/i);
const defaultYaw=Math.atan2(-poses[0][0],-poses[0][1])-.16;
const defaultRoute=createCrownRoute(poses,0,defaultYaw);
const explicitDefault=createCrownRoute(poses,0,defaultYaw,poses.map(()=>2.5));
assert.equal(defaultRoute.length,explicitDefault.length);
assert.deepEqual(defaultRoute.sample(.37),explicitDefault.sample(.37));
assert.throws(()=>createCrownRoute(poses,0,defaultYaw,[2.5]),/width/i);
assert.throws(()=>createCrownRoute(poses,0,defaultYaw,poses.map(()=>NaN)),/width/i);
assert.throws(()=>createCrownRoute(poses,0,defaultYaw,poses.map(()=>-1)),/width/i);
assert.throws(()=>createCrownRoute(poses,0,defaultYaw,poses.map(()=>20)),/route/i);
console.log('16/16 deterministic routes; endpoints, forward heading, spacing, arc length and reverse traversal verified.');
