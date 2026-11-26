import * as THREE from 'three';

// Fixed architectural lighting study: clear afternoon, 15:00, roughly 34°
// elevation. Not a geolocation-dependent solar ephemeris.
export const AFTERNOON_SUN = new THREE.Vector3(-52,42,35).normalize();
const smooth=(a,b,x)=>{const t=THREE.MathUtils.clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
function hash(x,y){const n=Math.sin(x*127.1+y*311.7)*43758.5453123;return n-Math.floor(n);}
function noise(x,y){const a=Math.floor(x),b=Math.floor(y),u=smooth(0,1,x-a),v=smooth(0,1,y-b);return THREE.MathUtils.lerp(THREE.MathUtils.lerp(hash(a,b),hash(a+1,b),u),THREE.MathUtils.lerp(hash(a,b+1),hash(a+1,b+1),u),v);}

// Original, deterministic linear HDR sky. Used for both visible sky and IBL,
// so cars and metal reflect the same afternoon that the visitor sees.
export function createAfternoonSky(mobile=false,ldr=false){
  const width=mobile?256:512,height=width/2;
  const data=ldr?new Uint8Array(width*height*4):new Uint16Array(width*height*4);
  const encode=ldr?v=>Math.round(255*THREE.MathUtils.clamp(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055,0,1)):THREE.DataUtils.toHalfFloat;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const theta=((y+.5)/height-.5)*Math.PI,phi=((x+.5)/width-.5)*Math.PI*2;
    const dy=Math.sin(theta),dx=Math.cos(theta)*Math.cos(phi),dz=Math.cos(theta)*Math.sin(phi);
    const zenith=Math.pow(Math.max(0,dy),.55);
    let r=THREE.MathUtils.lerp(.76,.15,zenith),g=THREE.MathUtils.lerp(.84,.36,zenith),b=THREE.MathUtils.lerp(.94,.79,zenith);
    if(dy<0){const f=smooth(-.30,0,dy);r=THREE.MathUtils.lerp(.23,r,f);g=THREE.MathUtils.lerp(.25,g,f);b=THREE.MathUtils.lerp(.21,b,f);}
    else {
      const nx=dx/(dy+.35)*4.1, nz=dz/(dy+.35)*4.1;
      const n=noise(nx,nz)*.56+noise(nx*2.2+5,nz*2.2-8)*.28+noise(nx*5.1,nz*5.1)*.16;
      const cloud=smooth(.55,.76,n)*smooth(.035,.17,dy)*(.75-.3*zenith);
      r=THREE.MathUtils.lerp(r,1.35,cloud);g=THREE.MathUtils.lerp(g,1.40,cloud);b=THREE.MathUtils.lerp(b,1.45,cloud);
      const dot=dx*AFTERNOON_SUN.x+dy*AFTERNOON_SUN.y+dz*AFTERNOON_SUN.z;
      const haze=Math.exp((dot-1)*35)*.6,disc=Math.exp((dot-1)*4800)*18;
      r+=haze+disc;g+=haze*.83+disc*.91;b+=haze*.59+disc*.72;
    }
    const i=(y*width+x)*4;data[i]=encode(r);data[i+1]=encode(g);data[i+2]=encode(b);data[i+3]=encode(1);
  }
  const sky=new THREE.DataTexture(data,width,height,THREE.RGBAFormat,ldr?THREE.UnsignedByteType:THREE.HalfFloatType);
  sky.mapping=THREE.EquirectangularReflectionMapping;sky.colorSpace=ldr?THREE.SRGBColorSpace:THREE.LinearSRGBColorSpace;
  sky.minFilter=sky.magFilter=THREE.LinearFilter;sky.generateMipmaps=false;sky.needsUpdate=true;sky.name='15:00 afternoon HDR sky';return sky;
}

// Use a normal mapped sky dome for WebGL2 / mobile rather than asking
// WebGL's cube conversion to copy a half-float texture into an incompatible
// framebuffer. The same sky can be captured by PMREM from a small scene.
export function createSkyDome(sky,mobile){
  sky.mapping=THREE.UVMapping;
  const geometry=new THREE.SphereGeometry(1,mobile?24:48,mobile?16:24);
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:sky,side:THREE.BackSide,fog:false,depthWrite:false,toneMapped:false}));
  mesh.name='stadium-afternoon-sky-dome';mesh.scale.setScalar(80);mesh.frustumCulled=false;mesh.renderOrder=-1000;return mesh;
}

// Shared, locally compressed surface scan. Geometry supplies UV scale; all
// concrete faces reuse the exact same texture objects. Mobile downloads only
// the 512px colour atlas and uses fixed roughness, no extra normal samplers.
export function loadStadiumConcrete(mobile){
  const load=(kind,srgb=false)=>{const t=new THREE.TextureLoader().load(new URL(`../../assets/environment/stadium-concrete025-${kind}.webp`,import.meta.url).href);t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=mobile?2:8;t.repeat.set(3,2);return t;};
  const color=load(mobile?'color-mobile':'color',true);
  const normal=mobile?null:load('normal'),roughness=mobile?null:load('roughness');
  return {map:color,normalMap:normal,normalScale:new THREE.Vector2(.32,.32),roughnessMap:roughness};
}

// Precomputed, soft-edged roof occlusion on the event floor. The ray starts
// on the court and intersects the real 28.6m roof opening. One small texture,
// one draw, zero additional shadow maps or per-frame updates on mobile.
export function createRoofShade(mobile=false){
  const canvas=document.createElement('canvas');canvas.width=mobile?256:512;canvas.height=mobile?160:320;
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height,img=ctx.createImageData(w,h);
  const k=28.6/AFTERNOON_SUN.y;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const wx=(x/(w-1)-.5)*64,wz=(y/(h-1)-.5)*38;
    const px=wx+AFTERNOON_SUN.x*k,pz=wz+AFTERNOON_SUN.z*k;
    const edge=Math.max(Math.abs(px)-49.5,Math.abs(pz)-37.8);
    const occlusion=smooth(-.65,.65,edge);
    const i=(y*w+x)*4;img.data[i]=35;img.data[i+1]=58;img.data[i+2]=82;img.data[i+3]=Math.round(100*occlusion);
  }
  ctx.putImageData(img,0,0);const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(64,38),new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false,opacity:.85}));
  mesh.name='stadium-afternoon-roof-shadow-baked';mesh.rotation.x=-Math.PI/2;mesh.position.y=.035;mesh.renderOrder=1;return mesh;
}

// Shape molded stadium seats from the existing bevel geometry, not a second
// high-poly object. On mobile the low-poly shell is left at 12 triangles.
export function shapeSeatShell(geometry,back=false){
  const a=geometry.attributes.position;
  for(let i=0;i<a.count;i++){
    let x=a.getX(i),y=a.getY(i),z=a.getZ(i);
    if(back){const t=(y+.23)/.46;x*=.92+.08*Math.sin(t*Math.PI);z+=.045*Math.pow(Math.abs(x)/.23,2)-.06*t;}
    else {const t=(z+.19)/.38;x*=.91+.09*Math.sin(t*Math.PI);y+=.025*Math.pow(Math.abs(x)/.23,2)-.022*t;}
    a.setXYZ(i,x,y,z);
  }
  a.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

// A clipped rectangular prism preserves the eight-sided silhouette and
// molded shell deformation with 28 triangles instead of 108 per component.
// Faces share the material; caps use separate vertices for crisp normals.
export function createEconomicalSeat(w,h,d,back=false){
  const bevel=Math.min(.035,w*.16,d*.24),x=w/2,z=d/2;
  const outline=[[-x+bevel,-z],[-x,-z+bevel],[-x,z-bevel],[-x+bevel,z],[x-bevel,z],[x,z-bevel],[x,-z+bevel],[x-bevel,-z]];
  const positions=[],indices=[];
  for(let i=0;i<8;i++){
    const a=outline[i],b=outline[(i+1)%8],k=positions.length/3;
    positions.push(a[0],-h/2,a[1],b[0],-h/2,b[1],b[0],h/2,b[1],a[0],h/2,a[1]);
    indices.push(k,k+1,k+2,k,k+2,k+3);
  }
  for(const sign of [-1,1]){
    const k=positions.length/3;for(const [px,pz] of outline)positions.push(px,sign*h/2,pz);
    for(let i=1;i<7;i++)if(sign>0)indices.push(k,k+i,k+i+1);else indices.push(k,k+i+1,k+i);
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setIndex(indices);
  // Backrest needs rounded corners in its upright plane, not thickness.
  if(back){const a=geo.attributes.position;for(let i=0;i<a.count;i++){const py=a.getY(i),pz=a.getZ(i);a.setY(i,pz*h/d);a.setZ(i,-py*d/h);}}
  return shapeSeatShell(geo,back);
}

// Preserve every seat, but bound batches spatially. A low camera no longer
// submits the entire opposite stand or invisible corners to the GPU.
export function spatialSeatBatches(root,name,geometry,material,matrices,colours){
  const buckets=new Map(),p=new THREE.Vector3();
  matrices.forEach((m,i)=>{p.setFromMatrixPosition(m);const key=`${Math.floor(p.x/20)}:${Math.floor(p.z/20)}:${p.y>12?1:0}`;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);});
  const group=new THREE.Group();group.name=name;group.userData.seatCount=matrices.length;root.add(group);
  for(const [key,ids] of buckets){const mesh=new THREE.InstancedMesh(geometry,material,ids.length);mesh.name=name+'-sector-'+key;ids.forEach((id,i)=>{mesh.setMatrixAt(i,matrices[id]);if(colours)mesh.setColorAt(i,colours[id]);});mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;mesh.computeBoundingSphere();group.add(mesh);}
  return group;
}

// Small scale architectural cues. Each material is a single static batch;
// no moving pieces, lights, new route obstacles or per-seat draw calls.
export function addStadiumConstruction(root,{mobile,seatTransforms,stairTransforms,treadTransforms}){
  const group=new THREE.Group();group.name='stadium-afternoon-construction';root.add(group);
  const geo=new THREE.BoxGeometry(1,1,1),dummy=new THREE.Object3D();
  const steel=[],concrete=[],nosings=[],joints=[],frames=[],signs=[];
  const add=(arr,x,y,z,sx,sy,sz,yaw=0)=>{dummy.position.set(x,y,z);dummy.rotation.set(0,yaw,0);dummy.scale.set(sx,sy,sz);dummy.updateMatrix();arr.push(dummy.matrix.clone());};
  const beam=(arr,a,b,w,d)=>{const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b),dir=B.clone().sub(A);dummy.position.copy(A).add(B).multiplyScalar(.5);dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir.clone().normalize());dummy.scale.set(w,dir.length(),d);dummy.updateMatrix();arr.push(dummy.matrix.clone());};
  const local=(arr,m,x,y,z,sx,sy,sz)=>{dummy.position.set(x,y,z);dummy.rotation.set(0,0,0);dummy.scale.set(sx,sy,sz);dummy.updateMatrix();arr.push(m.clone().multiply(dummy.matrix));};
  if(!mobile){
    // Galvanised legs, lower seat rail, and pedestal. The molded shell
    // remains the foreground-facing object; supports sit below the pan.
    for(const m of seatTransforms){local(steel,m,0,-.07,-.04,.075,.17,.085);local(steel,m,0,-.10,0,.30,.045,.12);}
  }
  for(const m of stairTransforms){
    local(concrete,m,0,-1.7,.27,.97,4.2,.42);
    local(nosings,m,0,.62,.48,.93,.20,.042);
    local(nosings,m,0,.62,-.07,.93,.20,.035);
  }
  for(const m of treadTransforms){
    // A narrow metal/precast lip catches highlights at each riser.
    local(joints,m,0,.48,.49,1.0,.09,.025);
  }
  // Real roof trusses: lower chord, upper chord, diagonal web members,
  // and purlins along the underside. Everything above 25.5m.
  const step=mobile?8:4;
  for(const sign of [-1,1]){
    for(let x=-34;x<=34;x+=step){
      const points=Array.from({length:5},(_,i)=>[x,26.6+i*.22,sign*(38.1+i*4.1)]);
      for(let i=0;i<4;i++){
        const a=points[i],b=points[i+1],topA=[a[0],28.18,a[2]],topB=[b[0],28.18,b[2]];
        beam(frames,a,b,.15,.20);beam(steel,a,topB,.10,.10);beam(steel,topA,b,.085,.085);
      }
    }
    for(let z=-24;z<=24;z+=step){
      const points=Array.from({length:5},(_,i)=>[sign*(50.1+i*4.1),26.6+i*.22,z]);
      for(let i=0;i<4;i++){const a=points[i],b=points[i+1],topA=[a[0],28.18,a[2]],topB=[b[0],28.18,b[2]];beam(frames,a,b,.15,.20);beam(steel,a,topB,.10,.10);beam(steel,topA,b,.085,.085);}
    }
    for(let z=38.6;z<55;z+=mobile?3.2:1.6)add(joints,0,28.15,sign*z,69,.10,.07);
    for(let x=50.6;x<67;x+=mobile?3.2:1.6)add(joints,sign*x,28.15,0,.07,.10,48);
  }
  // Precast panel joints, expansion joints, glazed suite dividers.
  for(const sign of [-1,1]){
    for(let x=-30;x<=30;x+=3.0)add(joints,x,2.65,sign*23.079,.025,4.65,.018);
    for(let z=-17;z<=17;z+=3.0)if(Math.abs(z)>3.5)add(joints,sign*34.179,2.65,z,.018,4.65,.025);
    for(let x=-30;x<=30;x+=5)add(frames,x,14.0,sign*40.55,.11,3.30,.18);
    for(let z=-16;z<=16;z+=4)add(frames,sign*51.55,14.0,z,.18,3.30,.11);
    // Horizontal section bands read as actual slab edges behind glass.
    add(frames,0,12.30,sign*40.38,66,.23,.20);add(frames,0,15.72,sign*40.38,66,.22,.20);
    add(frames,sign*51.38,12.30,0,.20,.23,38);add(frames,sign*51.38,15.72,0,.20,.22,38);
  }
  // Wayfinding is printed on a single shared atlas, front-facing to the pitch.
  const signCanvas=document.createElement('canvas');signCanvas.width=512;signCanvas.height=256;
  const ctx=signCanvas.getContext('2d');ctx.fillStyle='#f0f1e8';ctx.fillRect(0,0,512,256);ctx.fillStyle='#183c4b';ctx.fillRect(0,0,512,60);
  ctx.fillStyle='#fff';ctx.font='bold 28px Arial';ctx.fillText('VÉLANCE  /  ACCESS',22,40);ctx.fillStyle='#183c4b';ctx.font='bold 70px Arial';ctx.fillText('EXIT  ↑',28,157);ctx.font='bold 24px Arial';ctx.fillText('CONCOURSE  •  LEVEL 01',28,222);
  const atlas=new THREE.CanvasTexture(signCanvas);atlas.colorSpace=THREE.SRGBColorSpace;atlas.anisotropy=mobile?2:4;
  for(const sign of [-1,1]){for(const x of [-14,14])add(signs,x,8.78,sign*27.32,1.6,.8,1,sign<0?0:Math.PI);for(const z of [-7,7])add(signs,sign*38.82,8.78,z,1.6,.8,1,sign<0?Math.PI/2:-Math.PI/2);}
  const mat=(color,metalness,roughness)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
  function batch(name,arr,material,geometry=geo){if(!arr.length)return;const mesh=new THREE.InstancedMesh(geometry,material,arr.length);arr.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.instanceMatrix.needsUpdate=true;mesh.name=name;group.add(mesh);}
  batch('stadium-galvanized-seat-mounts-and-truss-webs',steel,mat(0x7e8b8c,.55,.49));
  batch('stadium-half-height-aisle-steps',concrete,mat(0xb4b2a9,.02,.91));
  batch('stadium-anti-slip-stair-nosings',nosings,mat(0xbba35b,.10,.78));
  batch('stadium-precast-joints-and-roof-purlins',joints,mat(0x697579,.22,.68));
  batch('stadium-cantilever-lower-chords-and-suite-frames',frames,mat(0xc0c9ca,.42,.45));
  batch('stadium-exit-wayfinding',signs,new THREE.MeshBasicMaterial({map:atlas,side:THREE.DoubleSide}),new THREE.PlaneGeometry(1,1));
  group.userData.staticBatches=group.children.length;return group;
}

// Batch immutable opaque boxes by material and 16m sector. Preserve local
// transforms, per-face UVs and frustum culling. Exclude all alpha and animated
// nodes; the caller supplies only the static stadium structure.
export function batchStaticStadiumBoxes(root){
  root.updateMatrixWorld(true);
  const inverse=root.matrixWorld.clone().invert(),groups=new Map(),pos=new THREE.Vector3();
  const refs=new Map();root.traverse(n=>{if(n.geometry)refs.set(n.geometry,(refs.get(n.geometry)||0)+1);});
  root.traverse(n=>{
    if(!n.isMesh||n.isInstancedMesh||n.children.length||!n.visible||n.geometry.type!=='BoxGeometry'||Array.isArray(n.material)||n.material.transparent||n.material.alphaTest||n.renderOrder!==0)return;
    const q=n.geometry.parameters;if(q.widthSegments!==1||q.heightSegments!==1||q.depthSegments!==1)return;
    let par=n.parent;while(par&&par!==root){if(!par.visible)return;par=par.parent;}
    const m=inverse.clone().multiply(n.matrixWorld);pos.setFromMatrixPosition(m);
    const k=n.material.uuid+':'+Math.floor(pos.x/24)+':'+Math.floor(pos.z/24)+':'+Math.floor(pos.y/12);
    if(!groups.has(k))groups.set(k,[]);groups.get(k).push({n,m:m.multiply(new THREE.Matrix4().makeScale(q.width,q.height,q.depth))});
  });
  let removed=0,added=0;const unit=new THREE.BoxGeometry(1,1,1);
  for(const items of groups.values()){
    if(items.length<2)continue;
    const b=new THREE.InstancedMesh(unit,items[0].n.material,items.length);
    b.name='stadium-static-batch';items.forEach(({n,m},i)=>{b.setMatrixAt(i,m);n.removeFromParent();const count=refs.get(n.geometry)-1;refs.set(n.geometry,count);if(!count)n.geometry.dispose();});
    b.instanceMatrix.needsUpdate=true;b.computeBoundingSphere();root.add(b);removed+=items.length;added++;
  }
  if(!added)unit.dispose();return {removed,added};
}

// Fixed daylight surfaces do not need GGX/IBL on every distant seat or slab.
// Lambert retains the actual sun direction, map, colours and geometry.
export function simplifyStadiumMaterials(root){
  const replaced=new Map();
  root.traverse(n=>{
    const m=n.material;if(!n.isMesh||!m||Array.isArray(m)||!m.isMeshStandardMaterial||m.transparent||m.alphaTest)return;
    if(!replaced.has(m))replaced.set(m,new THREE.MeshLambertMaterial({name:m.name,color:m.color,map:m.map,side:m.side,vertexColors:m.vertexColors,emissive:m.emissive,emissiveMap:m.emissiveMap,emissiveIntensity:m.emissiveIntensity,fog:m.fog}));
    n.material=replaced.get(m);
  });
  // The source maps are shared by the new materials; never dispose textures.
  // Materials may also be referenced elsewhere in the scene, so leave their
  // lifetime to their original owner.
  return replaced.size;
}
