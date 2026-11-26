// All Gallery models are normalized to 4.6 m long. The moving vehicle uses
// an oriented rectangle with the selected vehicle's width; parked cars use
// their own circumscribed discs. Widths default to 2.5 m.
// A disc for both vehicles would incorrectly close the Crown's narrow aisles.
const HALF_LENGTH=2.3, DEFAULT_WIDTH=2.5;
const GAP=.12;
const COARSE=64, FINE=1024;
const TAU=2*Math.PI;
const norm=(x,z)=>Math.hypot(x,z);
const inside=(x,z,radius)=>((Math.abs(x)+radius)/35)**3.5+
  ((Math.abs(z)+radius)/19)**3.5<=1;

function evaluate(c,t){
  const {ax,az,bx,bz,cx,cz}=c,s=1-t;
  const x=s*s*s*ax+3*s*s*t*bx+3*s*t*t*cx;
  const z=s*s*s*az+3*s*s*t*bz+3*s*t*t*cz;
  const dx=3*(s*s*(bx-ax)+2*s*t*(cx-bx)-t*t*cx);
  const dz=3*(s*s*(bz-az)+2*s*t*(cz-bz)-t*t*cz);
  const ddx=6*(s*(cx-2*bx+ax)+t*(bx-2*cx));
  const ddz=6*(s*(cz-2*bz+az)+t*(bz-2*cz));
  return {x,z,dx,dz,ddx,ddz};
}

function assess(c,obstacles,halfWidth,radius,n,certify=false){
  let length=0,maxCurvature=0,curvatureSum=0,minSpeed=Infinity,minGap=Infinity;
  let lastX=c.ax,lastZ=c.az;
  const cumulative=certify?new Float64Array(n+1):null;
  for(let i=0;i<=n;i++){
    const {x,z,dx,dz,ddx,ddz}=evaluate(c,i/n);
    const speed=norm(dx,dz);
    if(speed<.01)return null;
    const curvature=Math.abs(dx*ddz-dz*ddx)/(speed**3);
    if(curvature>.45)return null;
    maxCurvature=Math.max(maxCurvature,curvature);
    curvatureSum+=curvature*curvature;
    minSpeed=Math.min(minSpeed,speed);
    const fx=dx/speed,fz=dz/speed;
    for(const [ox,oz,parkedRadius] of obstacles){
      const px=ox-x,pz=oz-z;
      // Exact distance from a parked center to the moving oriented rectangle.
      const f=Math.max(0,Math.abs(px*fx+pz*fz)-HALF_LENGTH);
      const r=Math.max(0,Math.abs(px*fz-pz*fx)-halfWidth);
      const gap=norm(f,r)-parkedRadius;
      if(gap<GAP)return null;
      minGap=Math.min(minGap,gap);
    }
    length+=norm(x-lastX,z-lastZ);
    lastX=x;lastZ=z;
    if(cumulative)cumulative[i]=length;
  }
  if(certify){
    // Bound rectangle movement between nearest samples: control-point
    // differences bound speed and acceleration for the entire cubic, hence
    // yaw rate <= maxAcceleration / minSpeed. This also bounds corner travel.
    const vmax=3*Math.max(norm(c.bx-c.ax,c.bz-c.az),
      norm(c.cx-c.bx,c.cz-c.bz),norm(c.cx,c.cz));
    const amax=6*Math.max(norm(c.cx-2*c.bx+c.ax,c.cz-2*c.bz+c.az),
      norm(c.bx-2*c.cx,c.bz-2*c.cz));
    const lowerSpeed=minSpeed-amax/(2*n);
    if(lowerSpeed<=0 || minGap-(vmax+radius*amax/lowerSpeed)/(2*n)<GAP)return null;
  }
  return {length,cumulative,score:length+8*maxCurvature+3*curvatureSum/n*length};
}

/**
 * Deterministic, forward-only cubic from the original bay to the center.
 * Poses are [x,z] pairs. initialYaw is the logical +Z front heading, before
 * model-specific axis/nose corrections. sample(t) uses normalized arc length;
 * Optional widths are full widths in metres, in the same order as poses.
 * sample(1-t) backs into the same bay with identical orientation.
 * Throws when no certified route is found, rather than crossing a parked car.
 */
export function createCrownRoute(poses,index,initialYaw,widths){
  const start=poses[index];
  if(!start || !Number.isFinite(initialYaw) ||
    !poses.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))
    throw new Error('Invalid Crown route inputs');
  if(widths===undefined)widths=poses.map(()=>DEFAULT_WIDTH);
  if(!Array.isArray(widths)||widths.length!==poses.length||
    !poses.every((_,i)=>Number.isFinite(widths[i])&&widths[i]>0))
    throw new Error('Invalid Crown route widths');
  const halfWidth=widths[index]/2,radius=norm(HALF_LENGTH,halfWidth);
  const [ax,az]=start,distance=norm(ax,az);
  if(distance<.01)throw new Error('Invalid Crown route start');
  const obstacles=poses.map(([x,z],i)=>[x,z,norm(HALF_LENGTH,widths[i]/2)])
    .filter((_,i)=>i!==index);
  const candidates=[];
  const fx=Math.sin(initialYaw),fz=Math.cos(initialYaw);
  const nx=-az/distance,nz=ax/distance;
  // The first control point fixes the initial tangent exactly; the second
  // searches both sides of the direct line, producing a smooth aisle detour.
  for(const lead of [1.5,2.5,3.5,5,7,9]){
    const bx=ax+lead*fx,bz=az+lead*fz;
    if(!inside(bx,bz,radius))continue;
    for(const fraction of [.15,.25,.35,.45,.55,.65]){
      for(let offset=-12;offset<=12;offset++){
        const cx=ax*fraction+nx*offset,cz=az*fraction+nz*offset;
        if(!inside(cx,cz,radius)||!inside(ax,az,radius))continue;
        const c={ax,az,bx,bz,cx,cz};
        const result=assess(c,obstacles,halfWidth,radius,COARSE);
        if(result)candidates.push({c,score:result.score});
      }
    }
  }
  candidates.sort((a,b)=>a.score-b.score);
  for(const {c} of candidates){
    const result=assess(c,obstacles,halfWidth,radius,FINE,true);
    if(!result)continue;
    const {length,cumulative}=result;
    const sample=progress=>{
      const p=Math.max(0,Math.min(1,progress));
      if(p===0)return {x:ax,z:az,yaw:initialYaw};
      let t=1;
      if(p<1){
        const target=p*length;
        let lo=0,hi=FINE;
        while(lo+1<hi){
          const mid=(lo+hi)>>1;
          if(cumulative[mid]<target)lo=mid;
          else hi=mid;
        }
        t=(lo+(target-cumulative[lo])/(cumulative[hi]-cumulative[lo]))/FINE;
      }
      const {x,z,dx,dz}=evaluate(c,t);
      const angle=Math.atan2(dx,dz);
      const yaw=initialYaw+((angle-initialYaw+Math.PI)%TAU+TAU)%TAU-Math.PI;
      return {x:p===1?0:x,z:p===1?0:z,yaw};
    };
    return {length,sample};
  }
  throw new Error('No collision-free Crown route for bay '+index);
}
