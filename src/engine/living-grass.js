import * as THREE from 'three';

// Short-cut sports turf consists of many narrow, slightly bent leaves. The
// sampled CC0 turf atlas supplies the distant image; these real mesh blades
// add silhouettes and directional highlights whenever the camera comes down
// to pitch level. One InstancedMesh is one draw call on WebGPU and WebGL2.
// The blade triangles have no alpha overdraw, no wind ticking, and cast no
// expensive individual shadows on mobile.
export function createLivingGrass({mobile=false}={}) {
  let state=0x18fe44bc;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const position=[],uv=[];
  for(let leaf=0;leaf<3;leaf++){
    const angle=leaf*Math.PI/3 + .10;
    const tangent=[Math.cos(angle),Math.sin(angle)];
    const side=[-tangent[1],tangent[0]];
    // A maintained sports pitch is typically cut to a few centimetres. The
    // earlier 7–10 cm leaves looked like bright synthetic straw at field level.
    const width=.0030 + leaf*.0004;
    const height=.025 + leaf*.002;
    const bend=.006;
    const base=[side[0]*width,0,side[1]*width];
    const opposite=[-side[0]*width,0,-side[1]*width];
    const tip=[tangent[0]*bend,height,tangent[1]*bend];
    position.push(...base,...opposite,...tip);
    uv.push(0,0,1,0,.5,1);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.computeVertexNormals();
  const material=new THREE.MeshBasicMaterial({
    name:'Short-cut perennial ryegrass blades',color:0xffffff,
    side:THREE.DoubleSide,depthWrite:true,toneMapped:true
  });
  // A handful of physical leaves per square metre is enough to add the
  // high-frequency edge signal absent from bump-only grass at low viewpoints.
  // The atlas represents the millions of sub-pixel leaves in the distance.
  const count=mobile?12500:41000;
  const blades=new THREE.InstancedMesh(geometry,material,count);
  const dummy=new THREE.Object3D(),colour=new THREE.Color();
  for(let i=0;i<count;i++){
    let x=(random()-.5)*63.65,z=(random()-.5)*37.62;
    // Small repeated clumps along mowing lines are a characteristic of short
    // real grass; perturb the sampling so the field never forms a point grid.
    x+=.012*Math.sin(z*5.0+i*.30);
    z+=.009*Math.cos(x*4.2+i*.18);
    const scale=.78+random()*.42;
    dummy.position.set(x,.012,z);
    dummy.rotation.set(0,random()*Math.PI*2,0);
    dummy.scale.set(scale,scale*(.72+random()*.46),scale);
    dummy.updateMatrix();blades.setMatrixAt(i,dummy.matrix);
    const variant=random();
    if(variant<.10) colour.setRGB(.085,.175,.052);
    else if(variant<.32) colour.setRGB(.052,.138,.035);
    else if(variant<.70) colour.setRGB(.062,.157,.042);
    else colour.setRGB(.092,.19,.052);
    colour.multiplyScalar(.84+random()*.29);
    blades.setColorAt(i,colour);
  }
  blades.instanceMatrix.needsUpdate=true;
  if(blades.instanceColor)blades.instanceColor.needsUpdate=true;
  blades.computeBoundingSphere();
  blades.castShadow=false;
  blades.receiveShadow=false;
  blades.frustumCulled=true;
  blades.visible=false;
  blades.name='stadium-living-grass';
  blades.userData={
    type:'short-cut 3D leaf clusters',leavesPerCluster:3,
    totalLeafTriangles:count*3,pitch:[64,38],heightMeters:[.017,.040],
    atlas:'ambientCG Grass005 CC0 distant material'
  };
  return blades;
}

export function updateLivingGrass(blades,camera,stadiumVisible=true){
  if(!blades)return;
  // At 20m elevation each leaf is below a pixel; displaying them only causes
  // flicker. At field level they show real parallax and individual silhouettes.
  const p=camera.position;
  blades.visible=stadiumVisible&&p.y<13.5&&Math.abs(p.x)<40&&Math.abs(p.z)<30;
}
