import * as THREE from 'three';

// Spatial art direction for The Grand Exhibition. All freestanding elements
// stay off the 64x38 exhibition pitch or above 4.4m vehicle clearance.
// Floor inlays are < 3cm high; no route footprint or car pivot is moved.
export const EXHIBITION_CHAPTERS = Object.freeze([
  { id:'reveal', short:'THE REVEAL', title:'Sixteen machines. One stage.', description:'An extraordinary collection inside the VÉLANCE stadium.' },
  { id:'origins', short:'I / THE ORIGINS', title:'Form becomes legend.', description:'A curated gallery of silhouette, form and engineering.' },
  { id:'velocity', short:'II / THE VELOCITY', title:'Designed to defy air.', description:'A study of speed, aero surfaces and mechanical ambition.' },
  { id:'icons', short:'III / THE ICONS', title:'Beyond the ordinary.', description:'Objects of design, identity and lasting character.' },
  { id:'future', short:'IV / THE FUTURE', title:'The next horizon.', description:'New possibilities in performance and technology.' },
  { id:'ceremony', short:'THE GRAND STAGE', title:'Choose a machine.', description:'Select a hypercar and watch its procession to the center.' }
]);
const LAYOUT = [[-24,-3.3],[-17.7,-9.1],[-9.1,-4.6],[-6.5,-12.3],
  [6.5,-12.3],[9.1,-4.6],[17.7,-9.1],[24,-3.3],
  [-24,3.3],[-17.7,9.1],[-9.1,4.6],[-6.5,12.3],
  [6.5,12.3],[9.1,4.6],[17.7,9.1],[24,3.3]];
const CLUSTER_NAMES = ['THE ORIGINS','THE VELOCITY','THE ICONS','THE FUTURE'];
const CLUSTER_SUBTITLES = ['FORM & LEGACY','AERODYNAMICS & SPEED','DESIGN & CHARACTER','THE NEXT HORIZON'];
const CAMERA_CHAPTERS = [
  {p:0, pos:[-1.5,24.5,41],look:[0,.45,0]},
  {p:.07,pos:[-1.5,24.5,41],look:[0,.45,0]},
  // Each scene frames four exhibits spread across ~19 m. The former 9 m
  // low-angle close-ups cut multiple cars out of frame, especially when the
  // visitor selected a different car before the scroll camera had settled.
  // Elevated 25 m broadcast shots keep the entire group visible and retain
  // headroom above the cars, away from the dugout and pavilion fascia.
  {p:.16,pos:[-16,15,15.5],look:[-16,1,-7.8]},
  {p:.22,pos:[-16,15,15.5],look:[-16,1,-7.8]},
  {p:.35,pos:[16,15,15.5],look:[16,1,-7.8]},
  {p:.42,pos:[16,15,15.5],look:[16,1,-7.8]},
  {p:.54,pos:[-16,15,-15.5],look:[-16,1,7.8]},
  {p:.61,pos:[-16,15,-15.5],look:[-16,1,7.8]},
  {p:.73,pos:[16,15,-15.5],look:[16,1,7.8]},
  {p:.80,pos:[16,15,-15.5],look:[16,1,7.8]},
  // Give the final crane more scroll distance instead of rushing nearly
  // sixty metres back to the full stadium in the last 14% of the section.
  {p:.97,pos:[-1.5,24.5,41],look:[0,.45,0]},
  {p:1,pos:[-1.5,24.5,41],look:[0,.45,0]}
];
function smooth(v){v=Math.max(0,Math.min(1,v));return v*v*(3-2*v);}
function box(group,geo,mat,name,pos,scale){
  const mesh=new THREE.Mesh(geo,mat);mesh.name=name;mesh.position.set(...pos);mesh.scale.set(...scale);
  group.add(mesh);return mesh;
}
function rounded(w,d,r){
  const s=new THREE.Shape(),x=-w/2,y=-d/2;
  s.moveTo(x+r,y);s.lineTo(x+w-r,y);s.quadraticCurveTo(x+w,y,x+w,y+r);
  s.lineTo(x+w,y+d-r);s.quadraticCurveTo(x+w,y+d,x+w-r,y+d);
  s.lineTo(x+r,y+d);s.quadraticCurveTo(x,y+d,x,y+d-r);
  s.lineTo(x,y+r);s.quadraticCurveTo(x,y,x+r,y);return s;
}
function ellipse(group,r,material,y,name){
  const mesh=new THREE.Mesh(new THREE.CircleGeometry(r,100),material);
  mesh.name=name;mesh.rotation.x=-Math.PI/2;mesh.position.y=y;group.add(mesh);return mesh;
}
function torus(group,r,w,material,y,name){
  const mesh=new THREE.Mesh(new THREE.TorusGeometry(r,w,5,120),material);
  mesh.name=name;mesh.rotation.x=Math.PI/2;mesh.position.y=y;group.add(mesh);return mesh;
}
function displayCase(group,sector,geo,dark,metal,strip){
  // One quiet, museum-scale artifact display per pavilion. It sits against
  // the outboard wall at least 5 m behind the parked cars; no vertical parts
  // occupy the center procession or nearby parking envelopes.
  const caseRoot=new THREE.Group();caseRoot.name='exhibition-curatorial-vitrine';
  caseRoot.position.set(0,0,sector<2?-7.52:7.52);group.add(caseRoot);
  const glass=new THREE.MeshStandardMaterial({
    color:0xb4c4c6,metalness:.06,roughness:.12,transparent:true,
    opacity:.075,depthWrite:false,side:THREE.DoubleSide
  });
  const carbon=new THREE.MeshStandardMaterial({color:0x1b262b,metalness:.36,roughness:.40});
  const artifact=[0x7f776c,0x758a90,0x9c9387,0x648a95][sector];
  const artifactMat=new THREE.MeshStandardMaterial({color:artifact,metalness:.73,roughness:.33});
  const xspan=5.0;
  box(caseRoot,geo,dark,'exhibition-vitrine-base',[0,.15,0],[5.65,.3,1.05]);
  box(caseRoot,geo,metal,'exhibition-vitrine-satin-edge',[0,.315,0],[5.35,.016,.96]);
  box(caseRoot,geo,carbon,'exhibition-vitrine-pedestal',[0,.52,0],[3.2,.34,.65]);
  const hood=box(caseRoot,geo,glass,'exhibition-vitrine-glass',[0,1.42,0],[5.40,1.76,1.00]);
  hood.renderOrder=5;
  for(const x of [-xspan/2,xspan/2]){
    box(caseRoot,geo,metal,'exhibition-vitrine-mullion',[x,1.44,0],[.035,1.78,.035]);
  }
  box(caseRoot,geo,metal,'exhibition-vitrine-cap',[0,2.38,0],[5.66,.095,1.1]);
  box(caseRoot,geo,strip,'exhibition-vitrine-recessed-light',[0,2.31,.30],[4.8,.024,.035]);
  // A single aerodynamic form study, held by two chassis mounts; the carbon
  // blade has a leading metallic edge and upright winglets. This is an
  // original abstract artifact and is not presented as genuine car hardware.
  for(const x of [-1.12,1.12]){
    box(caseRoot,geo,metal,'exhibition-vitrine-support',[x,.87,.05],[.12,.47,.19]);
    box(caseRoot,geo,artifactMat,'exhibition-vitrine-winglet',[x*1.78,1.23,0],[.11,.50,.69]);
  }
  const wing=box(caseRoot,geo,carbon,'exhibition-vitrine-airfoil',[0,1.32,-.06],[4.08,.10,.56]);
  wing.rotation.x=-.14;
  box(caseRoot,geo,artifactMat,'exhibition-vitrine-leading-edge',[0,1.36,.19],[4.08,.027,.045]);
  box(caseRoot,geo,metal,'exhibition-vitrine-fin-detail',[0,1.25,-.35],[3.25,.018,.08]);
}
function surface(group,w,d,r,y,material,name){
  const geometry=new THREE.ShapeGeometry(rounded(w,d,r),18);
  const uvs=geometry.getAttribute('uv');
  for(let i=0;i<uvs.count;i++)uvs.setXY(i,(uvs.getX(i)+w/2)/3.3,(uvs.getY(i)+d/2)/2.2);
  uvs.needsUpdate=true;
  const m=new THREE.Mesh(geometry,material);
  m.name=name;m.rotation.x=-Math.PI/2;m.position.y=y;group.add(m);return m;
}
function textPanel(text,sub){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=320;
  const ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const grad=ctx.createLinearGradient(0,0,0,320);
  grad.addColorStop(0,'rgba(24,33,39,.94)');grad.addColorStop(1,'rgba(8,13,17,.96)');
  ctx.fillStyle=grad;ctx.fillRect(0,0,1024,320);
  ctx.fillStyle='#bba17c';ctx.fillRect(64,56,896,2);
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillStyle='#f1e7d7';ctx.font='400 80px Georgia, serif';ctx.fillText(text,512,160,900);
  ctx.fillStyle='#aebbc1';ctx.font='500 25px Arial, sans-serif';ctx.fillText(sub,512,247,850);
  const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;
  return t;
}
function stoneScans(mobile=false){
  // Spatially consistent, deterministic mineral albedo + height and
  // roughness detail. Shared by every pavilion so lighting looks connected.
  // The same tiles can repeat without new downloads or a heavy PBR atlas.
  const size=mobile?384:768,albedo=document.createElement('canvas'),micro=document.createElement('canvas');
  for(const canvas of [albedo,micro]){canvas.width=size;canvas.height=size;}
  const color=albedo.getContext('2d'),gray=micro.getContext('2d');
  const pixels=color.createImageData(size,size),heights=gray.createImageData(size,size);
  let seed=18347;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*4,grain=rnd()-.5;
    const macro=Math.sin(x*.013+y*.0026)*2.0+
      Math.sin(y*.037-x*.008)*1.6+Math.sin((x+y)*.006)*1.4;
    const vein=Math.sin(y*.039+x*.017+Math.sin(x*.012)*1.8);
    const inclusion=rnd()>.998 ? 12 : 0;
    const n=grain*11+macro+inclusion+(vein>.985?4:0);
    pixels.data[i]=38+n;pixels.data[i+1]=45+n;pixels.data[i+2]=49+n;
    pixels.data[i+3]=255;
    const h=Math.min(230,Math.max(36,155+n*3));
    heights.data[i]=heights.data[i+1]=heights.data[i+2]=h;
    heights.data[i+3]=255;
  }
  color.putImageData(pixels,0,0);gray.putImageData(heights,0,0);
  const texture=(canvas,srgb)=>{
    const t=new THREE.CanvasTexture(canvas);
    if(srgb)t.colorSpace=THREE.SRGBColorSpace;
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    t.repeat.set(4,2.2);t.anisotropy=4;
    return t;
  };
  return {albedo:texture(albedo,true),height:texture(micro,false)};
}
function stripPoints(group,arr,mat,y,name){
  const coords=arr.map(p=>new THREE.Vector3(p[0],y,p[1]));
  const path=new THREE.CatmullRomCurve3(coords,false,'centripetal');
  const mesh=new THREE.Mesh(new THREE.TubeGeometry(path,96,.016,4,false),mat);
  mesh.name=name;group.add(mesh);return mesh;
}

export function createGrandExhibition({mobile=false,concreteScan=null,lean=false}={}){
  const root=new THREE.Group();root.name='grand-exhibition';
  const geo=new THREE.BoxGeometry(1,1,1);
  const dark=new THREE.MeshStandardMaterial({color:0x323d42,metalness:.29,roughness:.72,side:THREE.DoubleSide});
  const satin=new THREE.MeshStandardMaterial({color:0x59666b,metalness:.58,roughness:.43,side:THREE.DoubleSide});
  const mineral=concreteScan?null:stoneScans(mobile);
  const terrazzo=new THREE.MeshStandardMaterial({
    ...(concreteScan||{map:mineral.albedo,bumpMap:mineral.height,bumpScale:.024,roughnessMap:mineral.height}),
    color:0xc8c9c2,metalness:.035,roughness:.83,
    side:THREE.DoubleSide
  });
  const metal=new THREE.MeshStandardMaterial({color:0x67747b,metalness:.79,roughness:.26,side:THREE.DoubleSide});
  const bone=new THREE.MeshStandardMaterial({color:0x8b918e,metalness:.42,roughness:.52,side:THREE.DoubleSide});
  const edge=new THREE.MeshBasicMaterial({color:0x998367,toneMapped:false,side:THREE.DoubleSide});
  const cool=new THREE.MeshBasicMaterial({color:0x9facb0,toneMapped:false,side:THREE.DoubleSide});
  const strip=new THREE.MeshBasicMaterial({color:0xc2b08e,toneMapped:false,side:THREE.DoubleSide});
  // Close-cut synthetic grass is retained as the landscaped green perimeter.
  // The polished dark court lies flush under the original 16 vehicle positions.
  surface(root,61.8,35.4,2.3,.012,dark,'exhibition-main-court');
  surface(root,60.4,34.0,1.8,.014,terrazzo,'exhibition-court-stone');
  // Continuous outer promenade: the visitor walks around the collection,
  // with shallow stone transitions rather than 16 individual parking bays.
  const promenade=new THREE.MeshStandardMaterial({color:0x929b99,metalness:.16,roughness:.65,side:THREE.DoubleSide});
  for(const x of [-28.4,28.4])box(root,geo,promenade,'exhibition-promenade',[x,.024,0],[1.8,.012,27.2]);
  for(const z of [-15.45,15.45])box(root,geo,promenade,'exhibition-promenade',[0,.024,z],[55.9,.012,1.12]);
  // Real construction joints instead of a 16-slot carpark grid.
  for (const x of [-26,-13,0,13,26]) {
    box(root,geo,metal,'exhibition-architectural-joint',[x,.016,0],[.010,.004,33]);
  }
  for (const z of [-14.5,14.5]) {
    box(root,geo,metal,'exhibition-architectural-joint',[0,.016,z],[58,.004,.010]);
  }
  const stations=[],signs=[],pavilionFrames=[];
  for(let sector=0;sector<4;sector++){
    const group=new THREE.Group();group.name='exhibition-pavilion-'+(sector+1);
    const sx=sector%2===0?-1:1,sz=sector<2?-1:1;
    const centerX=sx*15.5,centerZ=sz*8.4;
    group.position.set(centerX,0,centerZ);root.add(group);
    stations.push(group);
    // Four large architectural zones, not 16 parking rectangles.
    const floorMat=terrazzo.clone();
    floorMat.color.setHex([0xd6d4cb,0xdcd8cc,0xd3d7d7,0xd3d6cf][sector]);
    surface(group,27.3,14.8,1.8,.018,floorMat,'exhibition-pavilion-floor');
    // Subtle expansion joints in architecture; no numbered car rectangles.
    for(const z of [-6.45,6.45]){
      box(group,geo,metal,'exhibition-sector-seam',[0,.022,z],[23.2,.008,.025]);
    }
    for (const [x,z] of LAYOUT.slice(sector*4,sector*4+4)) {
      // Oval lens under each car catches the specular lines but is flush and
      // entirely inside the sector. The pavement stays continuous.
      const pod=new THREE.Group();pod.position.set(x-centerX,0,z-centerZ);
      pod.rotation.y=Math.atan2(-x,-z)+([2,5].includes(sector*4+LAYOUT.slice(sector*4,sector*4+4).findIndex(p=>p[0]===x&&p[1]===z))?.24:-.16);
      group.add(pod);
      const darkLens=new THREE.Mesh(new THREE.CircleGeometry(1,64),dark);
      darkLens.scale.set(1.87,2.66,1);darkLens.rotation.x=-Math.PI/2;darkLens.position.y=.027;
      pod.add(darkLens);
      // The shadow lens is enough to anchor the car. A bright ring around
      // every vehicle would turn the exhibition back into marked parking.
    }
    // Keep the vehicle sightline permanently clear. The old six overhead
    // vault ribs (and the other rotating chapter canopies) were toggled by
    // chapter, appearing as oversized floating pipes across the camera view.
    // Removing them also eliminates their shader/draw/geometry cost.
    // Perimeter pavilion portals frame each curated collection as a room
    // with depth. Supports are near the distant spectator wall, outside every
    // approved vehicle route and with no vertical object near the central path.
    const framing=new THREE.Group();framing.name='exhibition-pavilion-entrance-frame';group.add(framing);
    pavilionFrames.push(framing);
    for(const x of [-12.0,12.0]){
      const z=sz<0?-7.9:7.9;
      box(framing,geo,dark,'exhibition-pavilion-pier',[x,3.7,z],[.62,7.4,.7]);
      box(framing,geo,metal,'exhibition-pavilion-pier-core',[x,3.7,z+(sz<0?.35:-.35)],[.075,7.1,.10]);
      box(framing,geo,strip,'exhibition-pavilion-pier-light',[x,3.5,z+(sz<0?.41:-.41)],[.035,5.1,.045]);
    }
    displayCase(group,sector,geo,dark,metal,strip);
    // Interpretive signage sits outside the four driving envelopes.
    const titleTexture=textPanel(CLUSTER_NAMES[sector],CLUSTER_SUBTITLES[sector]);
    const signMat=new THREE.MeshBasicMaterial({map:titleTexture,transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(8.8,2.75),signMat);
    sign.name='exhibition-pavilion-sign';
    sign.position.set(0,5.0,sz<0?-8.70:8.70);
    sign.rotation.y=sz<0?0:Math.PI;
    group.add(sign);
    sign.scale.set(.75,.68,1);
    const plate=box(group,geo,dark,'exhibition-sign-back',[0,5.0,sz<0?-8.95:8.95],[6.7,2.1,.16]);
    plate.visible=true;
    signs.push([sign,plate]);
    const archX=sx*32.2,archZ=sz*17.9;
    // Cantilever structure is mounted beyond the pitch corners.
    box(root,geo,metal,'exhibition-perimeter-column',[archX,4.38,archZ],[.37,8.76,.37]);
    // The fixed perimeter columns and side portal frames retain the venue's
    // architectural silhouette without a hanging rig over the moving cars.
  }
  // An actual arrival portal at the spectator promenade, oriented toward the
  // stage. Vehicles never drive through it (its supports are outside the pitch).
  const entry=new THREE.Group();entry.name='exhibition-threshold';root.add(entry);entry.visible=false;
  for(const x of [-4.4,4.4]){
    box(entry,geo,dark,'exhibition-entrance-pier',[x,3.5,18.2],[.68,7,.58]);
    box(entry,geo,metal,'exhibition-entrance-fin',[x,3.5,18.0],[.055,6.7,.06]);
  }
  box(entry,geo,metal,'exhibition-entrance-lintel',[0,7.06,18.2],[9.9,.45,.62]);
  box(entry,geo,strip,'exhibition-entrance-light',[0,6.81,17.94],[8.4,.05,.07]);
  // The central stage is physically flush: no platform intersects wheel or
  // route geometry. A dark circular floor with micro-grooves provides scale.
  const center=new THREE.Group();center.name='exhibition-ceremony-stage';root.add(center);
  ellipse(center,4.12,dark,.026,'exhibition-ceremony-deck');
  ellipse(center,3.88,satin,.027,'exhibition-ceremony-stone');
  torus(center,4.05,.018,edge,.034,'exhibition-ceremony-ring');
  torus(center,3.65,.012,metal,.034,'exhibition-ceremony-inner-ring');
  torus(center,2.8,.008,edge,.035,'exhibition-ceremony-center-ring');
  const overhead=new THREE.Group();overhead.name='exhibition-ceremony-overhead';root.add(overhead);overhead.visible=false;
  for(let n=0;n<10;n++){
    const a=n*Math.PI*2/10;
    const bar=box(overhead,geo,n%2?metal:strip,'exhibition-ceremony-light',
      [Math.cos(a)*5.5,9.15,Math.sin(a)*5.5],[.13,.10,2.6]);
    bar.rotation.y=a+Math.PI/2;
  }
  torus(overhead,5.8,.07,metal,9.4,'exhibition-ceremony-suspended-ring');
  const zoneLights=[];
  for(let i=0;i<4;i++){
    // Fixed soft fill per pavilion; intensity is moderated as chapters change.
    const sx=i%2===0?-1:1,sz=i<2?-1:1;
    const light=new THREE.PointLight(0xe7dfd0,mobile?4.5:7.5,20,2);
    light.name='exhibition-pavilion-key';
    light.position.set(sx*15.5,6.3,sz*8.4);
    if(!lean)root.add(light);zoneLights.push(light);
  }
  root.userData.exhibition={pavilions:4,vehicles:16,notes:'Story-first exhibition; no vehicle or route changes'};
  return {
    root,stations,center,zoneLights,threshold:entry,ceremonyOverhead:overhead,
    update({progress=0,selected=null,reduced=false}={}){
      const chapter=chapterAt(progress);
      for(let i=0;i<zoneLights.length;i++){
        const active=selected!==null ? Math.floor(selected/4)===i : chapter===i+1;
        zoneLights[i].intensity=(mobile?2.8:3.9)*(active?1:.25);
        // Architectural elements do not blink in/out as progress crosses a
        // chapter threshold or the visitor chooses a car. Only fill intensity
        // changes to identify the active pavilion.
        pavilionFrames[i].visible=true;
        for(const sign of signs[i])sign.visible=true;
      }
      return chapter;
    }
  };
}

export function chapterAt(progress=0){
  if(progress<.10)return 0;
  if(progress<.29)return 1;
  if(progress<.48)return 2;
  if(progress<.67)return 3;
  if(progress<.86)return 4;
  return 5;
}
export function exhibitionCamera(progress,{mobile=false}={}){
  const p=Math.max(0,Math.min(1,progress));
  if(mobile){
    // Mobile has a much narrower horizontal FOV. Give each 4-car exhibit a
    // ~42 m diagonal view and use the same settle/hold beats as desktop;
    // otherwise the camera zooms into a single car mid-scroll on portrait.
    const shots=[
      {p:0,pos:[-43,49,12],look:[0,.4,0]},
      {p:.07,pos:[-43,49,12],look:[0,.4,0]},
      {p:.16,pos:[-23,28,22],look:[-16,1,-7.8]},
      {p:.22,pos:[-23,28,22],look:[-16,1,-7.8]},
      {p:.35,pos:[23,28,22],look:[16,1,-7.8]},
      {p:.42,pos:[23,28,22],look:[16,1,-7.8]},
      {p:.54,pos:[-23,28,-22],look:[-16,1,7.8]},
      {p:.61,pos:[-23,28,-22],look:[-16,1,7.8]},
      {p:.73,pos:[23,28,-22],look:[16,1,7.8]},
      {p:.80,pos:[23,28,-22],look:[16,1,7.8]},
      {p:.97,pos:[-43,49,12],look:[0,.4,0]},
      {p:1,pos:[-43,49,12],look:[0,.4,0]}
    ];
    return evaluate(shots,p);
  }
  return evaluate(CAMERA_CHAPTERS,p);
}
function evaluate(frames,progress){
  let lo=frames[0],hi=frames[frames.length-1];
  for(let i=1;i<frames.length;i++){if(progress<=frames[i].p){lo=frames[i-1];hi=frames[i];break;}}
  const mix=smooth((progress-lo.p)/Math.max(.0001,hi.p-lo.p));
  const interpolate=(a,b)=>a.map((v,i)=>v+(b[i]-v)*mix);
  const pos=interpolate(lo.pos,hi.pos),look=interpolate(lo.look,hi.look);
  // Crane above pavilion lighting trusses during the cross-cluster moves.
  // A sinusoidal elevation bump has zero position/velocity change at the
  // authored anchors, preserving their exact safe framing while removing
  // obstructive close fly-bys through nearby structure mid-scroll.
  const horizontal=Math.hypot(hi.pos[0]-lo.pos[0],hi.pos[2]-lo.pos[2]);
  if(horizontal>12)pos[1]+=Math.min(7,horizontal*.14)*Math.sin(Math.PI*mix)**2;
  return {pos,look};
}
