import * as THREE from 'three';

// The supplied GLBs have flattened pivots; a wheel can even be one mesh
// containing all four tyres. Split only verified wheel materials into four
// independent indexed draws, keeping the original material and vertex data.
// Body panels, steering wheels and fixed calipers are never part of the rig.
// Audited against the actual Gallery, desktop Fleet and mobile Detail GLBs.
 // Material names alone are not unique between tiers (notably Jesko and Revuelto).
 // "assembly" is an authored wheel-only mesh; "mixed" is split into complete
 // connected components; "hub"/"disc" additionally enforce concentric geometry.
const RULES = Object.freeze({
  tourbillon24: [[/3dwheel|rim1a|wheel1a/i,'assembly']],
  jesko25: [[/^Object_(395|417)$/i,'tyre'],[/rim1|changea_rim|attackmi_carbon_a1\.001/i,'assembly'],
    [/^Object_(313|315)$/i,'disc'],[/^Object_(321|323|325|327)$/i,'hub'],
    [/^AttackMI_Change_Brake1\.002$/i,'mixed']],
  paganiutopia: [[/csr2_wheel1a_(?:tire|rim|rotor)/i,'assembly']],
  laferrari: [[/laferrari_2014_wheel1a/i,'assembly']],
  mclarenp1: [[/^(?:wheel|material_38)$/i,'assembly'],[/^(?:DISK|a_001dd8e0)$/i,'disc']],
  amgone: [[/^(?:tread|rubber_side|wheel(?:_0)?|wheel_d(?:_0)?|brake_disc)$/i,'assembly'],
    [/^Object_(63|140|159)$/i,'hub']],
  sf90xx: [[/sf90xxstradale_2024_wheel1a/i,'assembly']],
  revuelto: [[/^Object_(602|616|612|622)$/i,'assembly'],
    [/^Object_(594|628)$/i,'disc'],[/^Object_(596|598)$/i,'mixed']],
  aventador: [[/^tires(?:\.001)?$/i,'assembly'],[/^Metal-gray$/i,'rim'],[/^mirror$/i,'disc'],[/^lamborghini$/i,'hub']],
  porsche918: [[/^(?:tyre__dirt_version|rim_screw|material_42|disc)$/i,'assembly']],
  huayra: [[/^(?:pag_wheels_b|Object_50|amdb11_brake\.002|amdb11_misc\.002)$/i,'assembly']],
  corvette: [[/^(?:tire|rubber|material_14)$/i,'assembly'],[/^RoughMirror$/i,'mixed']],
  senna: [[/^(?:Scene_-_Root\.002|amdb11_brake\.002)$/i,'assembly'],[/^a_grille$/i,'disc'],[/^intbadges$/i,'hub']],
  mclaren765lt: [[/^(?:Material\.014|Material\.019)$/i,'assembly'],
    [/^Material\.015$/i,'rim'],[/^Material\.017$/i,'mixed'],[/^Material\.018$/i,'rotorHardware'],[/^Material\.004$/i,'hub']],
  porsche911: [[/^(?:tires|rim_black|discs)$/i,'assembly'],[/^rim_chrome$/i,'rim'],[/^LOGO1$/i,'hub']],
  valkyrie: [[/^(?:tyre_f_l_t|tires_f_l_t|tires_f_l_m_t)$/i,'assembly'],[/^Brake_pads_F_L1$/i,'disc']]
});
function candidates(holder, vehicle) {
  const rules = RULES[vehicle.id] || [];
  const found = [];
  holder.children[0]?.traverse(node => {
    if (!node.isMesh || !node.geometry?.getAttribute('position') || Array.isArray(node.material)) return;
    const label = node.name + ' ' + (node.material?.name || '');
    if (/steering|caliper|calliper|lamp/i.test(label)) return;
    const rule = rules.find(([pattern]) => pattern.test(node.name) || pattern.test(node.material?.name || ''));
    if (rule) found.push({node,mode:rule[1]});
  });
  return found;
}

function wheelSections(node, axis, splitX, splitZ, nodeToScene) {
  const geometry = node.geometry, position = geometry.getAttribute('position');
  const indices = geometry.index;
  const count = indices ? indices.count : position.count;
  // Stadium Gallery assets use KHR_mesh_quantization: POSITION is normalized
  // Int16 and each GLTF node has its own translation/scale. Transform once
  // into the original glTF scene frame; raw attribute coordinates are NOT
  // metres and cannot be used directly to find a wheel pivot.
  const coords = new Float32Array(position.count * 3);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.set(position.getX(i), position.getY(i), position.getZ(i))
      .applyMatrix4(nodeToScene);
    coords[3 * i] = vertex.x;
    coords[3 * i + 1] = vertex.y;
    coords[3 * i + 2] = vertex.z;
  }
  const sections = Array.from({ length: 4 }, () => ({
    indices: [], min: new THREE.Vector3(Infinity, Infinity, Infinity),
    max: new THREE.Vector3(-Infinity, -Infinity, -Infinity)
  }));
  const remaining = [];
  const cornerOf = v => {
    const x = coords[3 * v], z = coords[3 * v + 2];
    const lateral = axis === 'x' ? z : x;
    const longitudinal = axis === 'x' ? x : z;
    return (lateral < (axis === 'x' ? splitZ : splitX) ? 0 : 1)
      + (longitudinal < (axis === 'x' ? splitX : splitZ) ? 0 : 2);
  };
  for (let k = 0; k + 2 < count; k += 3) {
    const a = indices ? indices.getX(k) : k;
    const b = indices ? indices.getX(k + 1) : k + 1;
    const c = indices ? indices.getX(k + 2) : k + 2;
    // Centroid-only classification can move cross-body triangles with a tyre.
    // Require the complete triangle to belong to one physical wheel region.
    const corner = cornerOf(a);
    if (corner !== cornerOf(b) || corner !== cornerOf(c)) {
      remaining.push(a, b, c);
      continue;
    }
    const section = sections[corner];
    section.indices.push(a, b, c);
    for (let j = 0; j < 3; j++) {
      const v = j === 0 ? a : j === 1 ? b : c;
      const vx = coords[3 * v], vy = coords[3 * v + 1], vz = coords[3 * v + 2];
      section.min.x = Math.min(section.min.x, vx);
      section.min.y = Math.min(section.min.y, vy);
      section.min.z = Math.min(section.min.z, vz);
      section.max.x = Math.max(section.max.x, vx);
      section.max.y = Math.max(section.max.y, vy);
      section.max.z = Math.max(section.max.z, vz);
    }
  }
  return { sections, remaining, coords };
}

// Preserve complete welded surface islands. A shared metal material can contain
// four rims AND mirrors/suspension. Cutting triangles by quadrant alone leaves
// spokes stationary or rotates bodywork. Weld only for classification, never
// change the actual attributes or authored UV/normal seams.
function splitComponents(item, centers, radii, axis, scale) {
  const {node,coords,mode}=item;
  const pos=node.geometry.getAttribute('position'),ix=node.geometry.index;
  const count=ix?.count??pos.count;
  const parent=Int32Array.from({length:pos.count},(_,i)=>i);
  const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x]}return x};
  const union=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a};
  const weld=new Map(),precision=scale*20000;
  for(let i=0;i<pos.count;i++){
    const key=Math.round(coords[i*3]*precision)+','+Math.round(coords[i*3+1]*precision)+','+Math.round(coords[i*3+2]*precision);
    const prior=weld.get(key);if(prior===undefined)weld.set(key,i);else union(i,prior);
  }
  const vertex=k=>ix?ix.getX(k):k;
  for(let j=0;j+2<count;j+=3){union(vertex(j),vertex(j+1));union(vertex(j),vertex(j+2))}
  const groups=new Map(),pt=new THREE.Vector3();
  for(let j=0;j+2<count;j+=3){
    const key=find(vertex(j));let g=groups.get(key);
    if(!g){g={indices:[],box:new THREE.Box3()};groups.set(key,g)}
    for(let k=j;k<j+3;k++){const v=vertex(k);g.indices.push(v);g.box.expandByPoint(pt.fromArray(coords,v*3))}
  }
  const sections=Array.from({length:4},()=>({indices:[],min:new THREE.Vector3(Infinity,Infinity,Infinity),max:new THREE.Vector3(-Infinity,-Infinity,-Infinity)}));
  const remaining=[],center=new THREE.Vector3(),size=new THREE.Vector3();
  for(const g of groups.values()){
    g.box.getCenter(center);g.box.getSize(size);
    let target=-1;
    for(let c=0;c<4;c++){
      const axle=centers[c],r=radii[c]/scale;if(!axle||!r)continue;
      const lon=axis==='x'?'x':'z',lat=axis==='x'?'z':'x';
      const dLong=Math.abs(center[lon]-axle[lon]),dY=Math.abs(center.y-axle.y),dLat=Math.abs(center[lat]-axle[lat]);
      // Test the complete component's envelope; allow thin rim rings at
      // the outer tyre face, never nearby chassis fragments.
      if(dLong+size[lon]/2>r*1.10||dY+size.y/2>r*1.10||dLat+size[lat]/2>r*.82)continue;
      let maxRadial=0;
      for(const v of g.indices){const j=v*3;maxRadial=Math.max(maxRadial,Math.hypot(coords[j+(lon==='x'?0:2)]-axle[lon],coords[j+1]-axle.y))}
      if(maxRadial>r*1.10)continue;
      const radial=Math.hypot(dLong,dY);
      const outboard=(center[lat]-axle[lat])*(c%2===0?-1:1);
      const concentric=radial<r*.14;
      const rimFace=outboard>r*.16 && maxRadial<r*.95;
      if(mode==='disc'&&(!concentric||Math.min(size.y,size[lon])<r*.28))continue;
      if(mode==='hub'&&!(maxRadial<r*.32 && (concentric||outboard>r*.16)))continue;
      if(mode==='rim'&&!(concentric||rimFace))continue;
      if(mode==='rotorHardware'&&!(maxRadial<r*.72&&dLat+size[lat]/2<r*.25))continue;
      target=c;break;
    }
    if(target<0){for(const v of g.indices)remaining.push(v);continue}
    const section=sections[target];for(const v of g.indices)section.indices.push(v);
    section.min.min(g.box.min);section.max.max(g.box.max);
  }
  return {sections,remaining};
}

function indexedPiece(original, triangles) {
  const geometry = new THREE.BufferGeometry();
  // Each split geometry owns its attributes. Sharing the original BufferAttribute
  // across independent geometries lets a dispose event invalidate another live
  // draw on some renderer backends. Compact the vertices to keep mobile cost low.
  const remap = new Map(), vertices = [], indices = [];
  for (const sourceIndex of triangles) {
    let targetIndex = remap.get(sourceIndex);
    if (targetIndex === undefined) {
      targetIndex = vertices.length; remap.set(sourceIndex, targetIndex); vertices.push(sourceIndex);
    }
    indices.push(targetIndex);
  }
  for (const [name, attribute] of Object.entries(original.attributes)) {
    const interleaved = attribute.isInterleavedBufferAttribute;
    const src = interleaved ? attribute.data.array : attribute.array;
    const stride = interleaved ? attribute.data.stride : attribute.itemSize;
    const offset = interleaved ? attribute.offset : 0;
    const packed = new src.constructor(vertices.length * attribute.itemSize);
    for (let j = 0; j < vertices.length; j++) {
      const start = vertices[j] * stride + offset;
      for (let c = 0; c < attribute.itemSize; c++) packed[j * attribute.itemSize + c] = src[start + c];
    }
    const copy = new THREE.BufferAttribute(packed, attribute.itemSize, attribute.normalized);
    copy.name = attribute.name;
    geometry.setAttribute(name, copy);
  }
  geometry.setIndex(indices);
  return geometry;
}

export function prepareWheelRig(holder, vehicle) {
  if (!holder || holder.userData.wheelRig) return holder?.userData.wheelRig || null;
  const meshes = candidates(holder, vehicle);
  if (!meshes.length) return null;
  const scene = holder.children[0];
  if (!scene) return null;
  holder.updateMatrixWorld(true);
  const inverseScene = scene.matrixWorld.clone().invert();
  const transforms = new Map();
  const base = new THREE.Box3();
  scene.traverse(node => {
    if (node.isMesh) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      const toScene = new THREE.Matrix4().multiplyMatrices(inverseScene, node.matrixWorld);
      transforms.set(node, toScene);
      base.union(node.geometry.boundingBox.clone().applyMatrix4(toScene));
    }
  });
  if (base.isEmpty()) return null;
  const center = base.getCenter(new THREE.Vector3());
  const size = base.getSize(new THREE.Vector3());
  const axis = vehicle.axis === 'x' ? 'x' : 'z';
  const pivots = [], originals = [], geometries = [], stationary = [], radii = [0, 0, 0, 0];
  const centers = Array(4).fill(null);
  const wheelMeshes = meshes.map(({node,mode}) => ({
    node, mode, ...wheelSections(node, axis, center.x, center.z, transforms.get(node))
  }));
  const dimensions = part => ({
    lateral: axis === 'x' ? part.max.z - part.min.z : part.max.x - part.min.x,
    length: axis === 'x' ? part.max.x - part.min.x : part.max.z - part.min.z
  });
  const carWidth = axis === 'x' ? size.z : size.x;
  const carLength = axis === 'x' ? size.x : size.z;
  // Locate the four actual tyre circles FIRST. Decorative layers can be very
  // thin (rims, screws, rotor faces) and must borrow the tyre centre/radius.
  // A per-mesh pivot made the spokes wobble, and some layers never moved.
  for (const { sections, mode } of wheelMeshes) {
    if (mode !== 'assembly' && mode !== 'tyre') continue;
    for (const [corner, part] of sections.entries()) {
      if (part.indices.length < 36) continue;
      const { lateral, length } = dimensions(part);
      const radius = (part.max.y - part.min.y) * holder.scale.x / 2;
      if (radius < .24 || radius > .5
        || part.min.y > base.min.y + size.y * .18
        || part.max.y > base.min.y + size.y * .82
        || lateral > carWidth * .38 || length > carLength * .34) continue;
      if (radius > radii[corner]) {
        radii[corner] = radius;
        centers[corner] = part.min.clone().add(part.max).multiplyScalar(.5);
      }
    }
  }
  for (const item of wheelMeshes) {
    const {node,mode}=item;
    const {sections,remaining}=mode==='assembly'||mode==='tyre'?item:splitComponents(item,centers,radii,axis,holder.scale.x);
    const pieces = [];
    for (const [corner, part] of sections.entries()) {
      if (part.indices.length < 3) {
        for (const index of part.indices) remaining.push(index);
        continue;
      }
      const wheelCenter = part.min.clone().add(part.max).multiplyScalar(.5);
      const radius = (part.max.y - part.min.y) * holder.scale.x / 2;
      const { lateral: lateralSize, length: longitudinalSize } = dimensions(part);
      const axle = centers[corner];
      const axleRadius = radii[corner] / holder.scale.x;
      const dLong = axis === 'x' ? Math.abs(wheelCenter.x - axle?.x) : Math.abs(wheelCenter.z - axle?.z);
      const dLat = axis === 'x' ? Math.abs(wheelCenter.z - axle?.z) : Math.abs(wheelCenter.x - axle?.x);
      const withinWheel = axle
        && dLong + longitudinalSize / 2 <= axleRadius * 1.15
        && Math.abs(wheelCenter.y - axle.y) + (part.max.y - part.min.y) / 2 <= axleRadius * 1.15
        && dLat + lateralSize / 2 <= Math.max(axleRadius * 1.12, carWidth * .2);
      // Ignore stray chassis, badges and fragments outside the wheel circle.
      // Thin legitimate rim layers may rotate even with a tiny vertical span.
      if ((mode==='assembly'||mode==='tyre') && (!withinWheel || radius > .55 || lateralSize > carWidth * .38
        || longitudinalSize > carLength * .34)) {
        for (const index of part.indices) remaining.push(index);
        continue;
      }
      const geo = indexedPiece(node.geometry, part.indices);
      const pivot = new THREE.Group();
      const wheel = new THREE.Mesh(geo, node.material);
      wheel.frustumCulled = false;
      wheel.castShadow = node.castShadow;
      wheel.receiveShadow = node.receiveShadow;
      wheel.renderOrder = node.renderOrder;
      pivot.add(wheel);
      scene.add(pivot);
      pieces.push(pivot);
      pivots.push({ pivot, corner, node, mode });
      geometries.push(geo);
      // The fade system uses these arrays to carry render ordering into shots.
      if (holder.userData.opaqueMeshes?.includes(node)) holder.userData.opaqueMeshes.push(wheel);
      if (holder.userData.cutoutMeshes?.includes(node)) holder.userData.cutoutMeshes.push(wheel);
    }
    if (pieces.length) {
      // Never silently lose the remainder of a source mesh when a candidate
      // contained mixed wheel/body geometry or triangles crossing the split.
      if (remaining.length) {
        const geometry = indexedPiece(node.geometry, remaining);
        const fixed = new THREE.Mesh(geometry, node.material);
        fixed.frustumCulled = false;
        fixed.castShadow = node.castShadow;
        fixed.receiveShadow = node.receiveShadow;
        fixed.renderOrder = node.renderOrder;
        // The stationary remainder must retain the quantization node's
        // transform, or its geometry snaps to raw Int16 coordinates.
        fixed.matrixAutoUpdate = false;
        fixed.matrix.copy(node.matrix);
        node.parent.add(fixed);
        stationary.push(fixed);
        geometries.push(geometry);
        if (holder.userData.opaqueMeshes?.includes(node)) holder.userData.opaqueMeshes.push(fixed);
        if (holder.userData.cutoutMeshes?.includes(node)) holder.userData.cutoutMeshes.push(fixed);
      }
      node.visible = false;
      node.userData.velanceWheelHidden = true;
      originals.push(node);
    }
  }
  if (!pivots.length) return null;
  // Separate tyre and rim materials commonly have slightly different bounds.
  // Every piece in one corner must rotate about the SAME tyre-derived axle;
  // otherwise spokes orbit the hub and appear detached from the wheel.
  for (const { pivot, corner, node } of pivots) {
    const axle = centers[corner].clone();
    // Convert canonical axle into the original node-parent frame; leave the
    // child vertex attributes and authored GLTF matrix exactly as imported.
    const parentAxle = axle;
    pivot.position.copy(parentAxle);
    const wheel = pivot.children[0];
    wheel.matrixAutoUpdate = false;
    wheel.matrix.copy(transforms.get(node));
    wheel.matrix.elements[12] -= parentAxle.x;
    wheel.matrix.elements[13] -= parentAxle.y;
    wheel.matrix.elements[14] -= parentAxle.z;
  }
  const rig = { pivots, originals, geometries, stationary, radii, centers, axis };
  holder.userData.wheelRig = rig;
  return rig;
}

export function rollWheels(holder, distance, routeYaw = null, wheelDistances = null) {
  const rig = holder?.userData.wheelRig;
  if (!rig) return;
  // Map world-space route travel into the GLB's original longitudinal axis.
  // The Porsche/Jesko source wheels run along X; axle angular velocity there
  // is about -Z (up cross forward), whereas Z-forward cars spin about +X.
  const direction = routeYaw === null
    ? new THREE.Vector3(0, 0, 1)
    : new THREE.Vector3(Math.sin(routeYaw), 0, Math.cos(routeYaw));
  direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), -holder.rotation.y);
  const signed = rig.axis === 'x' ? direction.x : direction.z;
  const spinAxis = rig.axis === 'x' ? 'z' : 'x';
  for (const { pivot, corner } of rig.pivots) {
    const radius = Math.max(.2, rig.radii[corner]);
    pivot.rotation[spinAxis] = (wheelDistances?.[corner] ?? distance) * signed * (rig.axis === 'x' ? -1 : 1) / radius;
  }
}

// Each contact patch travels a different arc on bends. Sample the certified
// route once, not on each frame; reverse playback uses the identical table.
export function wheelTravelTable(holder,route,yawOffset){
  const rig=holder?.userData.wheelRig;if(!rig)return null;
  const scene=holder.children[0];scene.updateMatrix();
  const offsets=rig.centers.map(c=>c?.clone().applyMatrix4(scene.matrix)
    .multiplyScalar(holder.scale.x).applyAxisAngle(new THREE.Vector3(0,1,0),yawOffset));
  const steps=128,table=Array.from({length:4},()=>new Float64Array(steps+1));
  const last=Array(4);
  for(let i=0;i<=steps;i++){
    const q=route.sample(i/steps),s=Math.sin(q.yaw),c=Math.cos(q.yaw);
    for(let k=0;k<4;k++){
      const a=offsets[k];if(!a)continue;
      const x=q.x+c*a.x+s*a.z,z=q.z-s*a.x+c*a.z;
      if(i)table[k][i]=table[k][i-1]+Math.hypot(x-last[k][0],z-last[k][1]);
      last[k]=[x,z];
    }
  }
  return {table,steps,distances:new Float64Array(4)};
}
export function sampleWheelTravel(travel,progress){
  if(!travel)return null;
  const {table,steps,distances}=travel,p=Math.max(0,Math.min(1,progress))*steps,lo=Math.min(steps-1,Math.floor(p)),f=p-lo;
  for(let c=0;c<4;c++)distances[c]=table[c][lo]+(table[c][lo+1]-table[c][lo])*f;
  return distances;
}
export function copyWheelPhase(from,to){
  const a=from?.userData.wheelRig,b=to?.userData.wheelRig;if(!a||!b)return;
  const src=a.axis==='x'?'z':'x',dst=b.axis==='x'?'z':'x',angles=[];
  for(const {pivot,corner} of a.pivots)angles[corner]=pivot.rotation[src];
  for(const {pivot,corner} of b.pivots)if(Number.isFinite(angles[corner]))pivot.rotation[dst]=angles[corner];
}

export function releaseWheelRig(holder) {
  const rig = holder?.userData.wheelRig;
  if (!rig) return;
  for (const { pivot } of rig.pivots) pivot.removeFromParent();
  for (const node of rig.stationary) node.removeFromParent();
  for (const geometry of rig.geometries) geometry.dispose();
  for (const node of rig.originals) { node.visible = true; delete node.userData.velanceWheelHidden; }
  const moving = new Set([...rig.pivots.flatMap(({ pivot }) => pivot.children), ...rig.stationary]);
  for (const key of ['opaqueMeshes', 'cutoutMeshes']) {
    if (holder.userData[key]) holder.userData[key] = holder.userData[key].filter(m => !moving.has(m));
  }
  delete holder.userData.wheelRig;
}
