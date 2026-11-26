import * as THREE from 'three';
import {spatialSeatBatches} from './stadium-daylight.js';

// Architectural infill for the four real, straight grandstands. The straight
// tiers terminate at the tangent points of this quarter-round bowl. Coordinates
// are in metres, with every permanent structure beyond the 64 x 38 m pitch.
// Static vertex batches and seat instances keep the model viable on WebGL2.
export function createStadiumCompletion({mobile = false, concrete, roofMaterial, railMaterial, seatPanGeometry, seatBackGeometry, seatMaterial}) {
  const root = new THREE.Group();
  root.name = 'stadium-continuous-bowl';
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const positions = [], indices = [], uvs = [];
  const seatMatrices = [], backMatrices = [], seatColours = [];
  const mullionMatrices = [], frameMatrices = [], trussMatrices = [], floodMatrices = [], floodLensMatrices = [], stairRailMatrices = [], exitFrameMatrices = [];
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const scratch = new THREE.Vector3();
  const seatPitch = mobile ? 1.05 : .68;
  const arcSegments = mobile ? 15 : 26;
  const identity = new THREE.Quaternion();
  const cornerColours = [0x346c89, 0x36857d, 0x496b8e, 0x9d8d65];

  function setMatrix(target, p, scale, yaw = 0) {
    dummy.position.set(...p);
    dummy.quaternion.copy(identity);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(...scale);
    dummy.updateMatrix();
    target.push(dummy.matrix.clone());
  }
  function between(target, a, b, width, depth) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
    scratch.subVectors(vb, va);
    dummy.position.copy(va).add(vb).multiplyScalar(.5);
    dummy.quaternion.setFromUnitVectors(up, scratch.clone().normalize());
    dummy.scale.set(width, scratch.length(), depth);
    dummy.updateMatrix();
    target.push(dummy.matrix.clone());
  }
  function point(sx, sz, r, angle, y) {
    return [sx * (30 + r * Math.cos(angle)), y, sz * (18.5 + r * Math.sin(angle))];
  }
  function quad(vertices, a, b, c, d) {
    const start = vertices.positions.length / 3;
    for (const p of [a, b, c, d]) vertices.positions.push(...p);
    vertices.uvs.push(0,0,1,0,1,1,0,1);
    vertices.indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  function meshFrom(vertices, material, name) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices.positions,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(vertices.uvs,2));
    geometry.setIndex(vertices.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = false;
    root.add(mesh);
    return mesh;
  }
  function newSurface() { return {positions:[],indices:[],uvs:[]}; }

  // One continuous lower bowl, curved corner vomitories, a shared concourse,
  // glazed suites and the upper bowl. The seats all face the event field.
  const bowl = newSurface();
  const darkSubstructure = newSurface();
  const concourse = newSurface();
  const glassSurfaces = newSurface();
  const roofSurfaces = newSurface();
  const roofUnderside = newSurface();
  const ledSurface = newSurface();
  const allCorners = [[-1,-1], [1,-1], [1,1], [-1,1]];
  for (const [cornerIndex, [sx, sz]] of allCorners.entries()) {
    for (const tier of [
      {start:6.4,base:5.9,rise:.44,rows:12},
      {start:22.5,base:15.8,rise:.48,rows:14}
    ]) {
      for (let row = 0; row < tier.rows; row++) {
        const radius = tier.start + row * .82;
        const y = tier.base + row * tier.rise;
        for(let segment=0; segment<arcSegments; segment++) {
          const a = segment * Math.PI / (2 * arcSegments);
          const b = (segment + 1) * Math.PI / (2 * arcSegments);
          // Horizontal precast terrace and its outward riser are two separate
          // faces. The step edge catches light in a physically legible way.
          quad(bowl,point(sx,sz,radius-.41,a,y-.02),point(sx,sz,radius+.41,a,y-.02),point(sx,sz,radius+.41,b,y-.02),point(sx,sz,radius-.41,b,y-.02));
          quad(bowl,point(sx,sz,radius+.41,a,y-.02),point(sx,sz,radius+.41,a,y-tier.rise+.01),point(sx,sz,radius+.41,b,y-tier.rise+.01),point(sx,sz,radius+.41,b,y-.02));
        }
        const count = Math.max(8, Math.ceil(Math.PI * radius / (2 * seatPitch)));
        for(let i=1;i<count;i++){
          const angle = i / count * Math.PI/2;
          // Two radial public stairways in each corner remain open at every
          // elevation, producing real sightlines through the seating bowl.
          if(Math.abs(angle-.40)*radius<.78 || Math.abs(angle-1.17)*radius<.78)continue;
          const [x,,z]=point(sx,sz,radius,angle,0);
          const yaw = Math.atan2(-sx*Math.cos(angle),-sz*Math.sin(angle));
          setMatrix(seatMatrices,[x,y+.12,z],[1,1,1],yaw);
          setMatrix(backMatrices,[x+sx*Math.cos(angle)*.17,y+.36,z+sz*Math.sin(angle)*.17],[1,1,1],yaw);
          const colour = new THREE.Color(cornerColours[cornerIndex]);
          const wave = Math.sin((row*7+i*3+cornerIndex*17)*1.7);
          colour.offsetHSL(0,0,wave*.025+(row%6===0?.04:0));
          seatColours.push(colour);
        }
      }
      // Curved stair passages need handrails and real uprights at their
      // sloped edges. Empty strips of concrete alone read as missing seats.
      for(const angle of [.40,1.17])for(const side of [-1,1]){
        for(let row=0;row<tier.rows-1;row+=2){
          const r1=tier.start+row*.82, r2=tier.start+Math.min(row+2,tier.rows-1)*.82;
          const y1=tier.base+row*tier.rise+.92, y2=tier.base+Math.min(row+2,tier.rows-1)*tier.rise+.92;
          const p1=point(sx,sz,r1,angle+side*.79/r1,y1);
          const p2=point(sx,sz,r2,angle+side*.79/r2,y2);
          between(stairRailMatrices,p1,p2,.052,.052);
          between(stairRailMatrices,[p1[0],y1-.83,p1[2]],p1,.055,.055);
        }
      }
      // Arced concrete support behind the seating prevents the void visible
      // from aisle cameras and visually connects all four straight blocks.
      const backR = tier.start+(tier.rows-1)*.82+.65;
      const backTop=tier.base+(tier.rows-1)*tier.rise+.36;
      const bottom=tier.start<10?0:11.8;
      for(let i=0;i<arcSegments;i++){
        const a=i*Math.PI/(2*arcSegments),b=(i+1)*Math.PI/(2*arcSegments);
        quad(darkSubstructure,point(sx,sz,backR,a,bottom),point(sx,sz,backR,a,backTop),point(sx,sz,backR,b,backTop),point(sx,sz,backR,b,bottom));
      }
    }
    // The ring-shaped hospitality floor bridges the void between both tiers.
    // It runs around each corner at the same slab and glazing heights as the
    // straight grandstand VIP floors.
    for(let i=0;i<arcSegments;i++){
      const a=i*Math.PI/(2*arcSegments),b=(i+1)*Math.PI/(2*arcSegments);
      quad(concourse,point(sx,sz,16.0,a,12.05),point(sx,sz,23.3,a,12.05),point(sx,sz,23.3,b,12.05),point(sx,sz,16.0,b,12.05));
      quad(glassSurfaces,point(sx,sz,19.2,a,12.45),point(sx,sz,19.2,a,15.60),point(sx,sz,19.2,b,15.60),point(sx,sz,19.2,b,12.45));
      // Calm, continuous ribbon-board light; the neutral metallic fascia is
      // retained between the individually coloured marque panels.
      quad(ledSurface,point(sx,sz,16.02,a,12.60),point(sx,sz,16.02,a,13.04),point(sx,sz,16.02,b,13.04),point(sx,sz,16.02,b,12.60));
    }
    for(let i=0;i<=12;i++){
      const angle=i*Math.PI/24;
      const [x,,z]=point(sx,sz,19.2,angle,0);
      setMatrix(mullionMatrices,[x,14.03,z],[.10,3.28,.10]);
      const [ox,,oz]=point(sx,sz,22.6,angle,0);
      setMatrix(frameMatrices,[ox,8.15,oz],[.36,8.2,.38]);
    }
    // A clearly framed radial vomitory links the seating passage to the
    // sheltered concourse. It also breaks up the long anonymous glass band.
    for(const angle of [.40,1.17]){
      const radius=19.23;
      const [cx,,cz]=point(sx,sz,radius,angle,0);
      const yaw=Math.atan2(-sx*Math.cos(angle),-sz*Math.sin(angle));
      const tangent=[-Math.sin(yaw),Math.cos(yaw)];
      const halfWidth=1.12;
      for(const side of [-1,1]){
        setMatrix(exitFrameMatrices,[cx+side*halfWidth*tangent[0],13.75,cz+side*halfWidth*tangent[1]],[.12,2.70,.12],yaw);
      }
      setMatrix(exitFrameMatrices,[cx,15.18,cz],[2.40,.16,.17],yaw);
    }
    for(const radius of [16.8,22.7]){
      for(let i=0;i<arcSegments;i++){
        const a=i*Math.PI/(2*arcSegments),b=(i+1)*Math.PI/(2*arcSegments);
        between(frameMatrices,point(sx,sz,radius,a,12.0),point(sx,sz,radius,b,12.0),.13,.20);
      }
    }

    // Radial cantilever membranes and deep structural ribs bridge the four
    // original rectangular roof decks. The open sky remains centered over the
    // full field; it never turns into an auditorium ceiling.
    for(let i=0;i<arcSegments;i++){
      const a=i*Math.PI/(2*arcSegments),b=(i+1)*Math.PI/(2*arcSegments);
      quad(roofSurfaces,point(sx,sz,28.8,a,28.43),point(sx,sz,39.8,a,29.52),point(sx,sz,39.8,b,29.52),point(sx,sz,28.8,b,28.43));
      quad(roofUnderside,point(sx,sz,28.8,a,28.13),point(sx,sz,39.8,a,29.23),point(sx,sz,39.8,b,29.23),point(sx,sz,28.8,b,28.13));
    }
    for(let i=0;i<=8;i++){
      const a=i*Math.PI/16;
      between(trussMatrices,point(sx,sz,28.75,a,27.77),point(sx,sz,39.85,a,29.10),.22,.27);
      // A flood module includes a dark enclosure with a downward facing
      // ceramic LED lens; emitted light is represented by stadium directionals.
      const [fx,,fz]=point(sx,sz,28.7,a,0);
      setMatrix(floodMatrices,[fx,27.63,fz],[1.18,.36,.56],-sx*sz*a);
      setMatrix(floodLensMatrices,[fx,27.38,fz],[.96,.055,.36],-sx*sz*a);
    }
    // Secondary exterior wind braces and ring circulation at upper level.
    for(let i=0;i<=10;i++){
      const a=i*Math.PI/20;
      const inner=point(sx,sz,35.5,a,22.8),outer=point(sx,sz,39.4,a,29.25);
      between(trussMatrices,inner,outer,.23,.23);
      const [x,,z]=point(sx,sz,37.8,a,0);
      setMatrix(frameMatrices,[x,17.6,z],[.22,8.4,.24]);
    }
  }

  const concreteFaces = concrete.clone();
  concreteFaces.side=THREE.DoubleSide;
  const wallMaterial=new THREE.MeshStandardMaterial({color:0x999d9b,roughness:.89,metalness:.06,side:THREE.DoubleSide});
  const concourseMaterial=new THREE.MeshStandardMaterial({color:0xb2bab9,roughness:.85,metalness:.07,side:THREE.DoubleSide});
  const roofSideMaterial=roofMaterial.clone(); roofSideMaterial.side=THREE.DoubleSide;
  const soffit=new THREE.MeshStandardMaterial({color:0xadb8bd,roughness:.55,metalness:.47,side:THREE.DoubleSide});
  const suiteGlass=new THREE.MeshPhysicalMaterial({color:0x8ea8b1,roughness:.16,metalness:0,transparent:true,opacity:.27,depthWrite:false,transmission:0,forceSinglePass:true,thickness:.06,side:THREE.DoubleSide});
  const ribbonMaterial=new THREE.MeshBasicMaterial({color:0x7299a5,transparent:true,opacity:.34,depthWrite:false,toneMapped:false,side:THREE.DoubleSide});
  meshFrom(bowl,concreteFaces,'stadium-corner-terraces');
  meshFrom(darkSubstructure,wallMaterial,'stadium-corner-supports');
  meshFrom(concourse,concourseMaterial,'stadium-corner-concourse');
  meshFrom(glassSurfaces,suiteGlass,'stadium-corner-vip-glass');
  meshFrom(roofSurfaces,roofSideMaterial,'stadium-corner-roof');
  meshFrom(roofUnderside,soffit,'stadium-corner-roof-soffit');
  meshFrom(ledSurface,ribbonMaterial,'stadium-corner-ribbon');

  function instanced(name,geometry,material,matrices,colours){
    const object=new THREE.InstancedMesh(geometry,material,matrices.length);
    matrices.forEach((m,i)=>object.setMatrixAt(i,m));
    if(colours)colours.forEach((c,i)=>object.setColorAt(i,c));
    object.instanceMatrix.needsUpdate=true;
    if(object.instanceColor)object.instanceColor.needsUpdate=true;
    object.name=name; object.frustumCulled=false;
    root.add(object);
    return object;
  }
  spatialSeatBatches(root,'stadium-corner-seats',seatPanGeometry,seatMaterial,seatMatrices,seatColours);
  spatialSeatBatches(root,'stadium-corner-seat-backs',seatBackGeometry,seatMaterial,backMatrices,seatColours);
  instanced('stadium-corner-vip-mullions',boxGeometry,railMaterial,mullionMatrices);
  instanced('stadium-corner-aisle-handrails',boxGeometry,railMaterial,stairRailMatrices);
  instanced('stadium-corner-vomitory-frames',boxGeometry,railMaterial,exitFrameMatrices);
  instanced('stadium-corner-support-columns',boxGeometry,concrete,frameMatrices);
  instanced('stadium-corner-roof-trusses',boxGeometry,railMaterial,trussMatrices);
  const lampHousing=new THREE.MeshStandardMaterial({color:0x242c32,metalness:.7,roughness:.35});
  const lampLens=new THREE.MeshBasicMaterial({color:0xcbdbe0,toneMapped:false});
  instanced('stadium-corner-flood-housings',boxGeometry,lampHousing,floodMatrices);
  instanced('stadium-corner-flood-lenses',boxGeometry,lampLens,floodLensMatrices);
  root.userData.architecture={cornerCount:4,lowerAndUpper:true,seats:seatMatrices.length,roofCanopy:true,vipConcourse:true,perimeterPathClear:true};
  return root;
}
