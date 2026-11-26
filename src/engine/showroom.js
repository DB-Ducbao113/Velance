/**
 * VÉLANCE V11 — the showroom is one real perspective scene on WebGPU
 * (three.js WebGPURenderer with automatic WebGL2 fallback, TSL node materials).
 * Architecture (floor, walls, columns, slatted ceiling, LED coves) is modeled
 * in meters; eight native GLBs park wheels-on-floor in marked bays.
 * Home: entrance camera, horizontal drag pans the hall with eased snapping.
 * Selected: other machines fade out, camera flies in, orbit on the left.
 */
import * as THREE from 'three';
import {
  Fn, uniform, float, vec3, vec4, mat3, mix, smoothstep, uv, texture, reflector, color as tslColor,
  materialColor, materialOpacity, vertexColor, instancedBufferAttribute,
  blendOverlay, acesFilmicToneMapping, sRGBTransferOETF, sRGBTransferEOTF
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { AFTERNOON_SUN, createAfternoonSky, createSkyDome, loadStadiumConcrete, createRoofShade, shapeSeatShell, createEconomicalSeat, spatialSeatBatches, addStadiumConstruction, batchStaticStadiumBoxes, simplifyStadiumMaterials } from './stadium-daylight.js';
import { createCarPaintMaterial } from 'tsl-carpaint';
import { loadOrder, gpuPowerPreference } from './load-policy.js';
import { galleryURL, acquireGalleryBuffer } from './entrance-prefetch.js?v=1';
import { modelResources, disposeModel, disposeResources, inputLifetime } from './resource-lifecycle.js';
import { createCrownRoute } from './crown-drive.js';
import { prepareWheelRig, rollWheels, releaseWheelRig, wheelTravelTable, sampleWheelTravel, copyWheelPhase } from './wheel-rig.js?v=wheel-cinematic-2';
import { createStadiumTurfMaterial } from './turf-material.js';
import { createStadiumCompletion } from './stadium-completion.js';
import { createLivingGrass, updateLivingGrass } from './living-grass.js';
import { createGrandExhibition, exhibitionCamera, chapterAt, EXHIBITION_CHAPTERS } from './grand-exhibition.js';
import { mobileCanvasPlan, mobileEvictionOrder, MOBILE_GALLERY_RESIDENT_LIMIT } from './mobile-resource-budget.js';

const BAY_W = 6.4;
const CAR_LEN = 4.6;
const CAR_Z = -5.3;
const WALL_Z = -8.0;
const HALL_DEPTH = 34;
const CEIL_Y = 5.35;
// The Crown: twelve vehicles on an elliptical outer circuit and four
// inner showpieces. Logical halves are retained only for keyboard browsing.
const CROWN_HALF=[[-24,-3.3],[-17.7,-9.1],[-9.1,-4.6],[-6.5,-12.3],
                  [6.5,-12.3],[9.1,-4.6],[17.7,-9.1],[24,-3.3]];
const CROWN_POSES=[...CROWN_HALF,...CROWN_HALF.map(([x,z])=>[x,-z])];
// GLB bounds audit: largest non-Porsche width 2.323 m; 911 max 2.755 m.
const CROWN_WIDTHS=CROWN_POSES.map((_,i)=>i===14?2.76:2.5);
const rowOf = i => (i < 8 ? 0 : 1);
const layoutCoord=(i,axis)=>{const a=Math.max(0,Math.min(15,Math.floor(i))),b=Math.min(a+1,rowOf(a)*8+7);return CROWN_POSES[a][axis]+(CROWN_POSES[b][axis]-CROWN_POSES[a][axis])*(i-a);};
const bayX=i=>layoutCoord(i,0);
const carZ=i=>layoutCoord(i,1);
const isInner=i=>i%8===2||i%8===5;
const carYaw=i=>Math.atan2(-bayX(i),-carZ(i))+(isInner(i)?.24:-.16);
const clusterOf=i=>Math.floor(i/4);
const revealGroup=i=>[0,2,3,1][clusterOf(i)];
const NOSE_BACK = new Set(['mclarenp1', 'aventador']);
// Opt-in, isolated 16-car Detail quality pilot. One Detail model remains
// resident at a time; Gallery assets and all Crown routes are unchanged.
const FLEET_DETAIL_FILES = Object.freeze([
  '01-bugatti-tourbillon-photoreal-v2.glb',
  '02-jesko25-fleet-quality.glb',
  '03-paganiutopia-fleet-quality.glb',
  '04-laferrari-fleet-quality.glb',
  '05-mclarenp1-fleet-quality.glb',
  '06-amgone-fleet-quality.glb',
  '07-sf90xx-fleet-quality.glb',
  '08-revuelto-fleet-quality.glb',
  '09-aventador-fleet-quality.glb',
  '10-porsche918-fleet-quality.glb',
  '11-huayra-fleet-quality.glb',
  '12-corvette-fleet-quality.glb',
  '13-senna-fleet-quality.glb',
  '14-mclaren765lt-fleet-quality.glb',
  '15-porsche911-fleet-quality.glb',
  '16-valkyrie-fleet-quality.glb',
]);
const HALL_W = 8 * BAY_W + 5;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeInOut = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
// The legacy cubic ease reached 3x average speed halfway through each flight.
// Smoothstep peaks at 1.5x and has zero velocity at both ends.
const cameraEase = t => t * t * (3 - 2 * t);
// C2 easing: both velocity AND acceleration are zero at the endpoints.
// The ordinary cubic easing joins with a nonzero acceleration and can feel
// abrupt when a virtual dolly is near a car.
const cinemaEase = t => t * t * t * (t * (t * 6 - 15) + 10);
const FLIGHT_SECONDS = Object.freeze({
  row: 1.6, overview: 1.9, select: 2.8, return: 1.65,
  entrance: 8.6, entranceHold: 4.2
});
const bayRevealOrder = i => revealGroup(i)*4+(i%4);
const flightSeconds = (from, to, minimum) => Math.max(minimum, from.distanceTo(to) / 9);
// Smooth spatial arc with zero velocity at the endpoints; avoids turning a
// direct linear dolly into a hard stop when the hero framing takes over.
function cubicPoint(out, a, b, c, d, t) {
  const s = 1 - t;
  return out.copy(a).multiplyScalar(s * s * s)
    .addScaledVector(b, 3 * s * s * t)
    .addScaledVector(c, 3 * s * t * t)
    .addScaledVector(d, t * t * t);
}
// Bézier's parameter is not distance: equal parameter steps can cross very
// different distances. Precompute cumulative arc lengths once per flight.
function cameraArcLut(a, b, c, d, samples = 72) {
  const positions = new Float32Array(samples + 1);
  const prev = a.clone(), current = new THREE.Vector3();
  let length = 0;
  for (let i = 1; i <= samples; i++) {
    cubicPoint(current, a, b, c, d, i / samples);
    length += prev.distanceTo(current);
    positions[i] = length;
    prev.copy(current);
  }
  return { positions, length, samples };
}
function arcParameter(lut, fraction) {
  if (fraction <= 0 || lut.length < 1e-6) return 0;
  if (fraction >= 1) return 1;
  const distance = fraction * lut.length;
  let lo = 0, hi = lut.samples;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (lut.positions[mid] < distance) lo = mid; else hi = mid;
  }
  return (lo + (distance - lut.positions[lo]) /
    Math.max(1e-8, lut.positions[hi] - lut.positions[lo])) / lut.samples;
}

const EXPOSURE = 1.06;
// HDR blending precedes tone mapping, so translucent layers need lower weights.
const K_ADD = .3, K_SMOKE = .18, K_LINE = .56;
const FOG_HOME = .0015, FOG_OVERVIEW = .0012;
const SHADOW_OPACITY = .65;

const ACES_IN = new THREE.Matrix3().set(.59719, .35458, .04823, .07600, .90834, .01566, .02840, .13383, .83777);
const ACES_OUT = new THREE.Matrix3().set(1.60475, -.53108, -.07367, -.10208, 1.10813, -.00605, -.00327, -.07276, 1.07602);
const ACES_IN_INV = ACES_IN.clone().invert();
const ACES_OUT_INV = ACES_OUT.clone().invert();
const toDisplay = rgb => sRGBTransferOETF(acesFilmicToneMapping(rgb, float(EXPOSURE)));
// Invert the output transform to composite the floor in display space.
const fromDisplay = Fn(([display]) => {
  const y = mat3(ACES_OUT_INV).mul(sRGBTransferEOTF(display)).clamp(0, 1);
  const a = y.mul(.983729).sub(1), b = y.mul(.432951).sub(.0245786), c = y.mul(.238081).add(.000090537);
  const x = b.add(b.mul(b).sub(a.mul(c).mul(4)).sqrt()).div(a.mul(-2));
  return mat3(ACES_IN_INV).mul(x).mul(.6 / EXPOSURE);
});
function displayToLinear(hex) {
  const rrtInverse = y => {
    y = clamp(y, 0, 1);
    const a = .983729 * y - 1, b = .432951 * y - .0245786, c = .238081 * y + .000090537;
    return (b + Math.sqrt(b * b - 4 * a * c)) / (-2 * a);
  };
  const v = new THREE.Vector3().setFromColor(new THREE.Color(hex)).applyMatrix3(ACES_OUT_INV);
  v.set(rrtInverse(v.x), rrtInverse(v.y), rrtInverse(v.z)).applyMatrix3(ACES_IN_INV).multiplyScalar(.6 / EXPOSURE);
  return new THREE.Color(v.x, v.y, v.z);
}
// Decals precede fading cars in the opaque list to avoid silhouette holes.
function floorDecal(material) {
  material.transparent = false;
  material.depthWrite = false;
  if (material.blending === THREE.NormalBlending) {
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
  }
  return material;
}
// Classic materials share one graph; opaque vertex alpha must not reach blending.
const OPAQUE_COLOR = vec4(materialColor.rgb.mul(vertexColor().rgb), 1);
function fadeReady(m) {
  m.userData.baseOpacity = m.opacity;
  if (m.transparent || m.alphaTest > 0) return;
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  if (!m.isNodeMaterial) {
    m.colorNode = OPAQUE_COLOR;
    m.vertexColors = false;
  }
  m.opacity = m.userData.baseOpacity = 1;
}
/* compileAsync() collects through frustum culling; lift it for the call. */
function cullOff(root) {
  const lifted = [];
  root.traverse(n => { if (n.frustumCulled && (n.isMesh || n.isSprite)) { n.frustumCulled = false; lifted.push(n); } });
  return () => { for (const n of lifted) n.frustumCulled = true; };
}

function canvasTexture(size, draw, repeat) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
function surfaceNoiseTexture(size=512, repeat=[6,6], seed=29) {
  const t=canvasTexture(size,(ctx,s)=>{
    ctx.fillStyle='#8a8a8a';ctx.fillRect(0,0,s,s);
    let n=seed;
    const rnd=()=>((n=(n*1664525+1013904223)>>>0)/4294967296);
    for(let i=0;i<s*s*.018;i++){
      const v=Math.floor(72+rnd()*110),a=.10+rnd()*.28,r=.35+rnd()*1.15;
      ctx.fillStyle=`rgba(${v},${v},${v},${a})`;
      ctx.fillRect(rnd()*s,rnd()*s,r,r);
    }
    ctx.globalAlpha=.08;ctx.strokeStyle='#fff';ctx.lineWidth=.45;
    for(let i=0;i<34;i++){
      ctx.beginPath();ctx.moveTo(rnd()*s,rnd()*s);ctx.lineTo(rnd()*s,rnd()*s);ctx.stroke();
    }
    ctx.globalAlpha=1;
  },repeat);
  t.colorSpace=THREE.NoColorSpace;
  return t;
}
function concreteTexture(size=768, repeat=[7,7], seed=41) {
  return canvasTexture(size,(ctx,s)=>{
    const g=ctx.createLinearGradient(0,0,s,s);g.addColorStop(0,'#5d6264');g.addColorStop(.5,'#747a7c');g.addColorStop(1,'#555b5e');
    ctx.fillStyle=g;ctx.fillRect(0,0,s,s);
    let n=seed;
    const rnd=()=>((n=(n*1103515245+12345)>>>0)/4294967296);
    for(let i=0;i<4200;i++){
      const light=rnd()>.48?205:38,alpha=.025+rnd()*.07,rad=.25+rnd()*1.2;
      ctx.fillStyle=`rgba(${light},${light},${light},${alpha})`;
      ctx.fillRect(rnd()*s,rnd()*s,rad,rad);
    }
    ctx.globalAlpha=.11;
    for(let i=0;i<28;i++){
      const x=rnd()*s,y=rnd()*s,rx=18+rnd()*70,ry=8+rnd()*30;
      const stain=ctx.createRadialGradient(x,y,0,x,y,Math.max(rx,ry));
      stain.addColorStop(0,rnd()>.5?'rgba(34,38,39,.28)':'rgba(210,205,190,.18)');stain.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=stain;ctx.fillRect(x-rx,y-ry,rx*2,ry*2);
    }
    ctx.globalAlpha=1;
  },repeat);
}
function marbleTexture(base, vein, repeat) {
  return canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = vein; ctx.globalAlpha = .04 + rnd() * .09; ctx.lineWidth = .6 + rnd() * 1.6;
      ctx.beginPath();
      let x = rnd() * s, y = rnd() * s; ctx.moveTo(x, y);
      for (let k = 0; k < 5; k++) { x += (rnd() - .5) * s * .5; y += (rnd() - .35) * s * .3; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    ctx.globalAlpha = .5; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, s, s);
    ctx.globalAlpha = 1;
  }, repeat);
}
function radialTexture(inner, outer, alphaCurve = null) {
  return canvasTexture(256, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, s * .04, s / 2, s / 2, s / 2);
    g.addColorStop(0, inner); g.addColorStop(1, outer);
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    if (!alphaCurve) return;
    const img = ctx.getImageData(0, 0, s, s);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.round(255 * alphaCurve(img.data[i] / 255));
    ctx.putImageData(img, 0, 0);
  });
}
function washTexture() {
  return canvasTexture(256, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s * .12, s * .02, s / 2, s * .42, s * .62);
    g.addColorStop(0, 'rgba(246,249,250,.82)');
    g.addColorStop(.45, 'rgba(218,229,235,.28)');
    g.addColorStop(1, 'rgba(218,229,235,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  });
}
function textTexture(text, { size = 256, font = '600 120px Georgia, serif', color = 'rgba(226,232,236,.92)', metallic = false } = {}) {
  return canvasTexture(size, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    if (metallic) {
      const g = ctx.createLinearGradient(0, s * .32, 0, s * .68);
      g.addColorStop(0, '#f4f7f8'); g.addColorStop(.3, '#dce3e7'); g.addColorStop(.52, '#7f8c95'); g.addColorStop(.74, '#eef2f4'); g.addColorStop(1, '#9aa6ae');
      ctx.fillStyle = g;
      if ('letterSpacing' in ctx) ctx.letterSpacing = '12px';
    } else ctx.fillStyle = color;
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, s / 2, s / 2);
  });
}
function smokeTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) {
      const x = s * (.2 + rnd() * .6), y = s * (.25 + rnd() * .5), r = s * (.08 + rnd() * .2);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(214,219,226,.16)');
      g.addColorStop(1, 'rgba(214,219,226,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  });
}
function shaftTexture() {
  return canvasTexture(128, (ctx, s) => {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, 'rgba(255,214,160,.5)');
    g.addColorStop(.5, 'rgba(255,205,150,.16)');
    g.addColorStop(1, 'rgba(255,200,140,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  });
}

function normalise(gltfScene, vehicle) {
  gltfScene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltfScene);
  if (box.isEmpty()) throw new Error('GLB has no visible mesh');
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  const scale = CAR_LEN / Math.max(size.x, size.z, .001);
  holder.scale.setScalar(scale);
  gltfScene.position.set(-center.x, -box.min.y, -center.z);
  holder.add(gltfScene);
  if (vehicle.axis === 'x') holder.rotation.y = -Math.PI / 2;
  return holder;
}

export class GarageShowroom {
  /* WebGPU first; three.js drops to WebGL2 by itself, or on ?backend=webgl. */
  static async create(options) {
    const showroom = new GarageShowroom(options);
    try { await showroom.init(); } catch (error) { await showroom.dispose(); throw error; }
    return showroom;
  }
  constructor({ stage, labelHost, vehicles, focus = 0, reduced = false, preloadEntrance = false, entranceSeed = null, onProgress = () => {}, onReady = () => {}, onError = () => {}, onFocus = () => {}, onSelect = () => {}, onOverview = () => {}, onDetailReady = () => {}, onDetailError = () => {}, onRendererFailure = () => {} }) {
    this.stage = stage; this.labelHost = labelHost; this.vehicles = vehicles;
    this.reduced = reduced; this.onProgress = onProgress; this.onReady = onReady;
    this.onError = onError; this.onFocus = onFocus; this.onSelect = onSelect; this.onOverview = onOverview;
    this.onDetailReady=onDetailReady;this.onDetailError=onDetailError;
    this.onRendererFailure=onRendererFailure;this.gpuUnavailable=false;
    // A phone in landscape is wider than 620 CSS px. Never send it desktop
    // shaders/GLBs merely because the user rotated the display.
    this.mobile = matchMedia('(max-width:620px)').matches||/iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent||'');
    // Distinct high-fidelity desktop and budgeted mobile Detail tiers.
    const tierParam=new URLSearchParams(location.search).get('modelTier');
    // A phone must never silently request multi-megabyte desktop Detail GLBs.
    this.assetTier=this.mobile?'mobile':tierParam==='mobile'?'mobile':'desktop';
    this.privateAssetPack=new URLSearchParams(location.search).get('assetPack')==='private';
    this.carQuality=this.privateAssetPack?(this.assetTier==='mobile'?'fleet':(new URLSearchParams(location.search).get('carQuality')||'fleet')):'canonical';
    this.mode = 'home';
    this.bayCount = 16;
    this.perRow = 8;
    // Both rows now hold real machines (front 01-08, rear 09-16); home browsing
    // stays inside one row at a time and the REAR ROW control flips between them.
    this.homeCount = this.bayCount;
    this.row = rowOf(focus); this.overview = false; this.ovPan = 0; this.ovTarget = 0; this.ovLimit = 8;
    this.ovHover = null; this.ovDrift = 0; this.ovOpenAt = 0; this.ovSweepX = 0;
    this.scrollProgress = 0; this.scrollMotionUntil = 0;
    this.scrollOverviewActive = false;
    this.parked = 0;
    this.position = focus; this.target = focus; this.focus = focus;
    this.drag = null; this.dragged = false; this.suppressUntil = 0;
    this.cars = new Map(); this.fades = new Map(); this.labels = []; this.placeholders = new Map();
    this.paintChoice = new Map();
    this.queue = []; this.queued = new Set(); this.loading = false;
    this.activeLoad = null; this.loadFailures = new Set();
    this.preloadEntrance = preloadEntrance; this.entrancePrepared = false;
    this.entranceSeed = entranceSeed;
    // The actual landing anticipates the sixteen-bay reveal. Direct gallery
    // visits still request only the focused model until an explicit overview.
    this.buffers = new Map(); this.bufferControllers = new Map(); this.dlControllers = new Set();
    this.bufferLimit=this.mobile?1:3;
    this.mobileLastUsed=new Map();this.mobileUseClock=0;this.mobileTrimTimer=null;
    this.mobileQualityTimer=null;this.mobileVisualPhase='home';
    this.dlActive = 0; this.dlWaiters = []; this.dlLimit = this.mobile ? 1 : 2;
    this.detailEpoch=0;this.detailTask=Promise.resolve();this.detailResident=null;this.pendingDetail=null;this.detailAbort=null;
    this.initialReady = false;
    this.loader = new GLTFLoader(); this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.loadTimes = {}; this.loadPhaseTimes={};this.prefetchPeak=0;this.downloadPeak=0; this.t0 = performance.now(); this.firstFrameAt = null;
    this.flight = null; this.selected = null;
    this.cinema = false; this.lightReveal = null;
    this.frameTimes = []; this.cadence = []; this.motionSamples=[];this.motionScale=1;this.wasInteracting=false;this.fps = null; this.lastDraw = 0; this.lastNow = 0;
    this.disposed = false;
    this.inputLifetime = inputLifetime();
    this.queueTask = Promise.resolve();
    this.compileQueue = Promise.resolve();
    this.backgroundIdleDeferrals = 0;
    this.detailIdleDeferrals = 0;
    this.reflectOn = true; this.reflectorDraws = 0; this.lastDrawCalls = 0; this.lastTriangles = 0;
    const ua=navigator.userAgent||'';
    this.webKit=/AppleWebKit/.test(ua)&&!/(Chrome|Chromium|Edg|OPR)/.test(ua);
    const params=new URLSearchParams(location.search);
    // Native Safari 27 recorded 46s pipeline compilation for one Gallery car.
    // Keep the diagnostic WebGPU override, but default WebKit to the lean path.
    this.smoothWebKit=this.webKit&&params.get('quality')!=='ultra';
    this.memoryConstrained=this.mobile||this.webKit||(navigator.deviceMemory>0&&navigator.deviceMemory<=4);
    this.progressiveEntrance=this.mobile||this.smoothWebKit;
    this.leanArchitecture=this.mobile||this.smoothWebKit;
    this.stage.classList.toggle('is-webkit-smooth',this.smoothWebKit);
    // DEV-only cinematic quality experiment; retain the mobile pixel limit.
    const quality=new URLSearchParams(location.search).get('quality');
    const eco=quality==='eco';
    this.mobileEco=eco;
    this.ultraQuality=!this.mobile&&quality==='ultra';
    this.studioQuality=!this.mobile&&(quality==='studio'||quality==='ultra');
    this.qhd=!this.mobile&&!eco&&(!this.memoryConstrained||this.studioQuality);
    // Studio should render at ~2x native CSS resolution, not 2.45x on top
    // of full premium geometry. This removes ~33% of the framebuffer pixels
    // on a 1440x900 viewport while retaining Retina-resolution detail.
    // Explicit Ultra remains the original unmodified 8MP / 2.45x option.
    const mobilePlan=this.mobile?mobileCanvasPlan({width:innerWidth,height:innerHeight,devicePixelRatio,eco}):null;
    this.pixelBudget=this.mobile?mobilePlan.pixelBudget:this.smoothWebKit?1050000:this.ultraQuality?5200000:this.studioQuality?3000000:this.qhd?2600000:2000000;
    this.basePixelRatio=this.mobile?mobilePlan.pixelRatio:this.smoothWebKit?1.05:eco?Math.min(devicePixelRatio||1,1.15):this.ultraQuality?2:this.studioQuality?1.5:this.qhd?1.5:Math.min(1.35,Math.max(devicePixelRatio||1,1.25));
    this.maxPixelRatio=this.mobile?mobilePlan.maxRatio:this.basePixelRatio;
    if(this.smoothWebKit){this.bufferLimit=1;this.dlLimit=1;}
    this.pixelRatio = this.basePixelRatio; this.ratioCooldown = 0;
    this.reflCam = null; this.reflSkip = false; this.reflDirty = true;
    this.lastOrbitAt = 0; this.lastSize = { w: 0, h: 0, pr: 0 };
    this.autoShot = null;
    this.studioActive = false;
    this.drive=null;this.driveRoutes=new Map();
    this.stage.dataset.drivePhase='idle';
    this.uploaded = new WeakSet();

    this.renderer = new THREE.WebGPURenderer({
      antialias: !this.smoothWebKit&&(this.studioQuality||!this.memoryConstrained), alpha: false, powerPreference: this.studioQuality?'high-performance':gpuPowerPreference(this.memoryConstrained),
      forceWebGL: params.get('backend')==='webgl'||(this.smoothWebKit&&params.get('backend')!=='webgpu')
    });
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.renderer.shadowMap.enabled = !this.smoothWebKit;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(displayToLinear(0x040506), 1);
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'garage-canvas';
  }
  async init() {
    await this.renderer.init();
    if (this.disposed) return;
    this.backend = this.renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
    // Three.js records device loss but does not rebuild the renderer. Stop
    // submitting work on a lost WebGPU device; the UI handles a single
    // controlled WebGL2 recovery instead of endless createCommandEncoder errors.
    const originalDeviceLost=this.renderer.onDeviceLost;
    this.renderer.onDeviceLost=info=>{
      originalDeviceLost?.call(this.renderer,info);
      this.handleRendererFailure(info?.message||'GPU device lost');
    };
    const originalBackendError=this.renderer.onError;
    this.renderer.onError=info=>{
      originalBackendError?.call(this.renderer,info);
      if(info?.api==='WebGPU'&&(info.type==='out-of-memory'||
         /createBuffer|createCommandEncoder|unable to create buffer/i.test(info.message||'')))
        this.handleRendererFailure(info.message||'WebGPU allocation failure');
    };
    if(this.backend==='webgpu')this.renderer.backend.device?.lost?.then(info=>{
      this.handleRendererFailure(info?.message||'WebGPU device lost');
    }).catch(error=>this.handleRendererFailure(error));
    // WebGL2 pays double for MSAA + full retina pixels; cap it harder there.
    if (this.backend === 'webgl2' && !this.mobile) {
      this.maxPixelRatio = Math.min(this.maxPixelRatio, this.studioQuality?2.15:this.qhd?2.25:1.65);
      this.basePixelRatio = Math.min(this.basePixelRatio, this.maxPixelRatio);
      this.pixelRatio = this.basePixelRatio;
      this.renderer.setPixelRatio(this.basePixelRatio);
    }
    MeshoptDecoder.useWorkers(this.memoryConstrained ? 1 : 2);
    this.ktx2 = new KTX2Loader().setTranscoderPath(new URL('../../vendor/three/addons/libs/basis/', import.meta.url).href).setWorkerLimit(this.mobile ? 1 : 2).detectSupport(this.renderer);
    this.loader.setKTX2Loader(this.ktx2);
    this.stage.prepend(this.canvas);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xbacbd6, FOG_HOME);
    this.camera = new THREE.PerspectiveCamera(this.mobile ? 60 : 50, 1, .25, 220);
    this.scene.add(this.camera);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const lowSky=this.mobile||this.backend==='webgl2';
    this.daylightSky=createAfternoonSky(this.mobile,lowSky);
    if(lowSky){
      const skyScene=new THREE.Scene(),dome=createSkyDome(this.daylightSky,this.mobile);
      skyScene.add(dome);
      this.envTarget=pmrem.fromScene(skyScene,.04);
      dome.scale.setScalar(155);this.scene.add(dome);
    }else{
      this.scene.background=this.daylightSky;
      this.envTarget=pmrem.fromEquirectangular(this.daylightSky);
    }
    this.env=this.envTarget.texture;
    pmrem.dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = .72;

    this.buildArchitecture();
    this.buildStudio();
    this.studioCurtain = document.createElement('div');
    this.studioCurtain.className = 'studio-curtain';
    this.studioCurtain.setAttribute('aria-hidden', 'true');
    this.stage.append(this.studioCurtain);
    this.buildLights();
    this.buildAtmosphere();
    this.buildDetailSet();
    this.buildLabels();
    this.buildPlaceholders();

    this.raycaster = new THREE.Raycaster();
    this.bindInput();
    this.resize();
    this.applyHomeCamera();
    // A hidden mobile portal must not wait for a full-scene shader warm-up:
    // Safari/WebGL can hold async pipeline compilation until the first draw.
    // Prepare only the focused Gallery GLB; desktop keeps full warm-up.
    // Native WebGL2 first-frame measurement exposed a synchronous 6s
    // architecture build. Warm visible static shaders under the portal;
    // never warm hidden studio geometry or the fifteen remaining vehicles.
    const warm = this.smoothWebKit?this.compile(this.scene,()=>{const savedPos=this.camera.position.clone(),savedQuat=this.camera.quaternion.clone();const shot=this.overviewPose();this.camera.position.copy(shot.pos);this.camera.lookAt(shot.look);return ()=>{this.camera.position.copy(savedPos);this.camera.quaternion.copy(savedQuat);};}).catch(error=>console.warn('[VÉLANCE] architecture warm-up:',error)):this.mobile?Promise.resolve():this.warmScene().catch(error => console.warn('[VÉLANCE] pipeline warm-up failed:', error));
    if (this.preloadEntrance) this.prepareEntrance();
    else this.prioritize(this.focus);
    await warm;
    if (this.disposed) return;
    this.refreshShadow();
    this.frame = this.frame.bind(this);
    this.renderer.setAnimationLoop(this.frame);
  }

  /* ---------------------------------------------------------- architecture */
  buildArchitecture() {
    const S = this.hallArchitecture = new THREE.Group();
    this.scene.add(S);
    const marbleFloor = canvasTexture(1024,(ctx,size)=>{
      ctx.fillStyle='#11171b';ctx.fillRect(0,0,size,size);
      let seed=17;const random=()=>((seed=seed*16807%2147483647)/2147483647);
      for(let i=0;i<14000;i++){
        const x=random()*size,y=random()*size;
        ctx.fillStyle=i%3?'rgba(206,218,225,.014)':'rgba(0,0,0,.042)';
        ctx.fillRect(x,y,1.1,1.1);
      }
    },[12,9]);
    this.marbleFloor = marbleFloor; // Also used by a TSL node, not always material.map.
    const panelMaterial = new THREE.MeshStandardMaterial({ color: 0x24282b, emissive:0x181a1d, emissiveIntensity:.5, roughness: .45, metalness: .35 });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x3a4044, roughness: .52, metalness: .65 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x22292e, roughness: .55, metalness: .42 });
    const led = new THREE.MeshStandardMaterial({ color: 0x293138, emissive: 0xe9f0f4, emissiveIntensity: 1.45, roughness: .34 });

    // Daylight court is opaque PBR stone, not a polished mirror. The old
    // under-floor reflector was still rendering an entire hidden second scene.
    const floorMat = new THREE.MeshBasicMaterial({map:marbleFloor,color:0x7b858b,toneMapped:false});
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(136, 108), floorMat);
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.y=-.032;
    S.add(this.floor);
    this.buildOverviewApron();

    const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(67,37), floorDecal(new THREE.ShadowMaterial({ opacity: SHADOW_OPACITY })));
    shadowCatcher.rotation.x = -Math.PI / 2; shadowCatcher.position.set(0, .024, 0);
    shadowCatcher.receiveShadow = true; shadowCatcher.renderOrder = 2;
    if(this.smoothWebKit){shadowCatcher.geometry.dispose();shadowCatcher.material.dispose();}else S.add(shadowCatcher);

    // Two facing walls of the rectangle: one marble panel per bay + wall-wash.
    // The south group hides in overview so the aerial camera sees the rear row.
    this.washes = []; this.bayFixtures = []; this.bayLowFixtures = [];
    this.southGroup = new THREE.Group();
    this.northGroup = new THREE.Group();
    S.add(this.southGroup, this.northGroup);
    const washTex = washTexture();
    const fixtureGeo = new THREE.BoxGeometry(4.85, .033, .09);
    for (let i = 0; i < this.bayCount; i++) {
      const rear = i >= 8;
      const wz = rear ? -WALL_Z : WALL_Z;
      const inward = rear ? -1 : 1;
      const parent = rear ? this.southGroup : this.northGroup;
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(BAY_W - .065, 4.68), panelMaterial);
      panel.position.set(bayX(i), 2.45, wz + inward * .02);
      if (rear) panel.rotation.y = Math.PI;
      parent.add(panel);
      const wash = new THREE.Mesh(new THREE.PlaneGeometry(BAY_W - .8, 4.3), floorDecal(new THREE.MeshBasicMaterial({ map: washTex, opacity: .5 * K_ADD, blending: THREE.AdditiveBlending })));
      wash.position.set(bayX(i), 2.5, wz + inward * .06);
      if (rear) wash.rotation.y = Math.PI;
      wash.renderOrder = 3;
      parent.add(wash); this.washes.push(wash);
      // Each bay has its own emissive practical fixture. The light sequence
      // changes material intensity, avoiding sixteen extra real-time lights.
      const fixture = new THREE.Mesh(
        fixtureGeo,
        new THREE.MeshStandardMaterial({ color: 0x343a3f, emissive: 0xf0f3f4, emissiveIntensity: .05, roughness: .30 })
      );
      fixture.position.set(bayX(i), 4.57, wz + inward * .3);
      parent.add(fixture); this.bayFixtures.push(fixture);
      // The cutaway exposes a real floor-level practical instead of leaving
      // the upper fixture floating when its supporting wall is hidden.
      const lowFixture=new THREE.Mesh(new THREE.BoxGeometry(1.85,.032,.10),fixture.material);
      lowFixture.position.set(bayX(i),.13,wz+inward*.48);lowFixture.visible=false;
      S.add(lowFixture);this.bayLowFixtures.push(lowFixture);
    }
    for (const rear of [false, true]) {
      const wz = rear ? -WALL_Z : WALL_Z;
      const inward = rear ? -1 : 1;
      const parent = rear ? this.southGroup : this.northGroup;
      const wallBase = new THREE.Mesh(new THREE.BoxGeometry(HALL_W, .22, .3), bronze);
      wallBase.position.set(0, .11, wz + inward * .12); parent.add(wallBase);
      const wallHead = new THREE.Mesh(new THREE.BoxGeometry(HALL_W, .5, .34), darkMetal);
      wallHead.position.set(0, 4.95, wz + inward * .14); parent.add(wallHead);
      const wallStrip = new THREE.Mesh(new THREE.BoxGeometry(HALL_W, .035, .05), led);
      wallStrip.position.set(0, 4.68, wz + inward * .3); parent.add(wallStrip);
      for (let k = 0; k <= 8; k++) {
        const x = bayX(0) - BAY_W / 2 + k * BAY_W;
        const col = new THREE.Mesh(new THREE.BoxGeometry(.065, CEIL_Y, .08), bronze);
        col.position.set(x, CEIL_Y / 2, wz + inward * .075); parent.add(col);
      }
    }

    // Side walls close the rectangle; the brand sign lives on the west wall.
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x343c42, emissive:0x1c2227, emissiveIntensity:.5, roughness: .68, metalness: .15 });
    this.sideGroups = new Map();
    for (const sx of [-1, 1]) {
      const side = new THREE.Group(); this.sideGroups.set(sx, side); S.add(side);
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(HALL_DEPTH - .8, CEIL_Y), sideMat);
      wall.rotation.y = sx * -Math.PI / 2; wall.position.set(sx * HALL_W / 2, CEIL_Y / 2, 0);
      side.add(wall);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(.035, .045, HALL_DEPTH - 1), led);
      strip.position.set(sx * (HALL_W / 2 - .05), 4.72, 0); side.add(strip);
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.2), new THREE.MeshBasicMaterial({ map: textTexture('VÉLANCE', { size: 512, font: '500 92px Georgia, serif', metallic: true }), transparent: true, depthWrite: false }));
    sign.rotation.y = Math.PI / 2; sign.position.set(-HALL_W / 2 + .06, 2.6, 0); this.sideGroups.get(-1).add(sign);

    // Recessed luminous ceiling panels (lifted away in overview).
    this.ceilGroup = new THREE.Group();
    S.add(this.ceilGroup);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(HALL_W, HALL_DEPTH), new THREE.MeshStandardMaterial({ color: 0x0c0f12, roughness: .8 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.set(0, CEIL_Y, 0); this.ceilGroup.add(ceil);
    const m4 = new THREE.Matrix4();
    const ceilingPanels = new THREE.InstancedMesh(new THREE.BoxGeometry(BAY_W-.8,.045,2.8),
      new THREE.MeshBasicMaterial({color:0xdbe2e6,toneMapped:false}),16);
    for (let i=0;i<16;i++) { m4.makeTranslation(bayX(i),CEIL_Y-.09,carZ(i)); ceilingPanels.setMatrixAt(i,m4); }
    this.ceilGroup.add(ceilingPanels);
    for (const z of [-2.9, 2.9]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(HALL_W - 1, .04, .09), led);
      strip.position.set(0, CEIL_Y - .17, z); this.ceilGroup.add(strip);
    }
    const ring = roundedRing(20.5, 7.4, 1.5, .1);
    const ringMesh = new THREE.Mesh(ring, led);
    ringMesh.rotation.x = Math.PI / 2; ringMesh.position.set(0, CEIL_Y - .16, 0);
    this.ceilGroup.add(ringMesh);

    // The exhibits share one open floor, without garage dividers or rings.
    this.bayArchitecture = new THREE.Group(); S.add(this.bayArchitecture);
    // Floor numbers, contact shadows, and light pools.
    const poolTex = radialTexture('rgba(224,232,236,.52)', 'rgba(205,217,223,0)');
    // Darkening also happens before tone mapping now: lift the alpha curve.
    const contactTex = radialTexture('rgba(22,27,31,.76)', 'rgba(22,27,31,0)', a => 1 - Math.pow(1 - a, 2.4));
    this.pools = []; this.contacts = []; this.floorNumbers = [];
    for (let i = 0; i < this.bayCount; i++) {
      const rear = i >= 8;
      const cz = carZ(i);
      const inward = rear ? -1 : 1;
      const wz = rear ? -WALL_Z : WALL_Z;
      const num = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), floorDecal(new THREE.MeshBasicMaterial({ map: textTexture(String(i + 1).padStart(2, '0'), { font: '500 105px Arial, sans-serif', color: 'rgba(230,235,238,.66)' }), opacity: K_LINE })));
      num.rotation.x = -Math.PI / 2; if (rear) num.rotation.z = Math.PI;
      num.position.set(bayX(i)+Math.sin(carYaw(i))*3.1,.034,cz+Math.cos(carYaw(i))*3.1); num.renderOrder = 4; S.add(num); this.floorNumbers.push(num);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(BAY_W - .6, 7.4), floorDecal(new THREE.MeshBasicMaterial({ map: poolTex, opacity: .27 * K_ADD, blending: THREE.AdditiveBlending })));
      pool.rotation.x = -Math.PI / 2; pool.position.set(bayX(i), .032, cz + inward * .25); pool.renderOrder = 3;
      S.add(pool); this.pools.push(pool);
      const contact = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 5.1), floorDecal(new THREE.MeshBasicMaterial({ map: contactTex })));
      contact.rotation.set(-Math.PI/2,carYaw(i),0,"YXZ"); contact.position.set(bayX(i), .041, cz); contact.renderOrder = 5;
      contact.visible = false;
      S.add(contact); this.contacts.push(contact);
    }
    this.ceilGroup.visible=this.northGroup.visible=this.southGroup.visible=false;
    for(const group of this.sideGroups.values())group.visible=false;
  }
  buildOverviewApron() {
    const group=this.overviewApron=new THREE.Group();
    this.buildOverviewGallery(group);
    this.scene.add(group);
  }
  buildOverviewGallery(parent) {
    const g=this.overviewGallery=new THREE.Group();parent.add(g);
    // One continuous walkable interior. The entire camera envelope is below
    // the roof and inside the finished, curved perimeter, not a cutaway model.
    const N=256, exponent=2/3.5;
    const point=(a,x,z,y)=>new THREE.Vector3(x*Math.sign(Math.cos(a))*Math.abs(Math.cos(a))**exponent,y,z*Math.sign(Math.sin(a))*Math.abs(Math.sin(a))**exponent);
    const archMat=(c,metalness,roughness,extra={})=>new THREE.MeshStandardMaterial({color:c,metalness,roughness,side:THREE.DoubleSide,...extra});
    const alum=archMat(0xb2bbbd,.48,.38),stone=archMat(0x99988f,.06,.86),recess=archMat(0x354044,.08,.92),lip=archMat(0xc6cdd0,.64,.25),pale=archMat(0xdce2e4,.58,.32),roof=archMat(0xa2aeb1,.35,.53);
    const seat=archMat(0x243037,.16,.64),riser=archMat(0x20272b,.08,.86),arenaEdge=archMat(0xb0bbc0,.84,.18);
    const monolithMat=new THREE.MeshStandardMaterial({
      color:0x161c20,metalness:.76,roughness:.24,
      emissive:0x090c0e,emissiveIntensity:.28,side:THREE.DoubleSide
    });
    const monolithSide=new THREE.MeshStandardMaterial({
      color:0x252d32,metalness:.83,roughness:.20,
      emissive:0x101519,emissiveIntensity:.22
    });
    // Ribbon geometry connects complete rounded-rectangle cross-sections.
    // Every internal facade has physical depth and no exposed back-side.
    function ribbon(ax,az,ay,bx,bz,by,mat, name='') {
      const pos=[],uvs=[],indices=[];
      for(let j=0;j<=N;j++){
        const a=j/N*Math.PI*2;
        for(const p of [point(a,ax,az,ay),point(a,bx,bz,by)])pos.push(p.x,p.y,p.z);
        uvs.push(j/N,0,j/N,1);
        if(j<N){const k=j*2;indices.push(k,k+1,k+2,k+1,k+3,k+2);}
      }
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
      geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));geo.setIndex(indices);geo.computeVertexNormals();
      const mesh=new THREE.Mesh(geo,mat);mesh.name=name;g.add(mesh);return mesh;
    }
    const facadeTex=canvasTexture(1024,(ctx,w)=>{
      const grad=ctx.createLinearGradient(0,0,0,w);
      grad.addColorStop(0,'#b5b9ba');grad.addColorStop(.055,'#9ca8ad');grad.addColorStop(.23,'#7e8e96');grad.addColorStop(.72,'#9ba9ad');grad.addColorStop(.96,'#c1c8c9');grad.addColorStop(1,'#d6d7d3');
      ctx.fillStyle=grad;ctx.fillRect(0,0,w,w);
      for(let i=0;i<w;i+=64){ctx.fillStyle='rgba(218,228,234,.075)';ctx.fillRect(i,0,1,w);ctx.fillStyle='rgba(0,0,0,.14)';ctx.fillRect(i+1,0,2,w);}
    },[8,1]);
    const phaseU=uniform(0),strengthU=uniform(.2),apertureU=uniform(0),floorPulseU=uniform(0);
    // Optical frieze embedded in the wall finish (not a floating effect).
    // Soft light follows two gently intersecting curves around the arena.
    const facade=new THREE.MeshBasicNodeMaterial({side:THREE.DoubleSide,toneMapped:false});
    const facadeBase=texture(facadeTex).rgb;
    const fTheta=uv().x.mul(6.2831853);
    const fSky=fTheta.mul(3).sub(phaseU.mul(.42)).sin().mul(.17).add(.58);
    const fEcho=fTheta.mul(2).add(phaseU.mul(.28)).sin().mul(.12).add(.40);
    const frieze=uv().y.sub(fSky).abs().mul(18).pow(2).negate().exp();
    const friezeTail=uv().y.sub(fEcho).abs().mul(7).pow(2).negate().exp();
    const friezeHead=fTheta.mul(2).sub(phaseU).cos().mul(.5).add(.5).pow(3);
    const friezeAmt=frieze.mul(.65).add(friezeTail.mul(.20)).mul(friezeHead.mul(.9).add(.1)).mul(strengthU).mul(.13).add(frieze.mul(apertureU).mul(.28)).clamp(0,1);
    facade.colorNode=mix(facadeBase,tslColor(0xdfe7eb),friezeAmt);
    const flowMat=new THREE.MeshBasicNodeMaterial({side:THREE.DoubleSide,toneMapped:false});
    // Shader ribbon circulates a restrained highlight through the concourse.
    // TSL is compiled by both renderer backends.
    const wave=uv().x.mul(12.5663706).sub(phaseU).cos().mul(.5).add(.5).pow(9);
    const echo=uv().x.mul(25.132741).sub(phaseU.mul(.75)).cos().mul(.5).add(.5).pow(4);
    flowMat.colorNode=mix(tslColor(0x4b545b),tslColor(0xf3f7f8),wave.mul(.82).add(echo.mul(.18)).mul(strengthU).add(.10).clamp(0,1));
    // A wide, depth-tested optical halo on the architectural surface; no
    // framebuffer-sized bloom target and no additional real-time lamps.
    const haloMat=new THREE.MeshBasicNodeMaterial({side:THREE.DoubleSide,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false});
    const haloY=uv().y.sub(.5).abs().mul(8).pow(2).negate().exp();
    haloMat.colorNode=tslColor(0xdce4e8);
    haloMat.opacityNode=haloY.mul(wave.mul(.72).add(.07)).mul(strengthU).mul(.27);
    const lightRing=(x,z,y,thick=.13)=>{
      ribbon(x-.025,z-.025,y,x-.025,z-.025,y+thick,flowMat,'circulating-light');
      ribbon(x-.045,z-.045,y-.55,x-.045,z-.045,y+.7,haloMat,'optical-halo');
    };
    // Light choreography across the continuous exhibition floor, using world
    // scale from its UVs. Expanding paired waves reveal successive groups;
    // they decay completely after the entrance instead of looping as a gimmick.
    const floorFXMat=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false});
    const px=uv().x.sub(.5).mul(62),pz=uv().y.sub(.5).mul(35);
    const radius=px.mul(px).add(pz.mul(pz)).sqrt();
    const crest=radius.sub(floorPulseU.mul(38)).abs();
    const primary=crest.mul(5.8).pow(2).negate().exp();
    const aura=crest.mul(.98).pow(2).negate().exp();
    const tail=crest.sub(2.6).abs().mul(2.4).pow(2).negate().exp();
    const mask=uv().x.sub(.5).abs().mul(2).pow(10).oneMinus().mul(uv().y.sub(.5).abs().mul(2).pow(12).oneMinus());
    floorFXMat.colorNode=tslColor(0xe6ecef);
    floorFXMat.opacityNode=primary.mul(.45).add(aura.mul(.13)).add(tail.mul(.16)).mul(mask).mul(apertureU);
    const floorFX=new THREE.Mesh(new THREE.PlaneGeometry(62,35),floorFXMat);floorFX.rotation.x=-Math.PI/2;floorFX.position.y=.05;floorFX.renderOrder=3;g.add(floorFX);
    // Regulation-like rectangular event field. It is still a polished VÉLANCE
    // presentation surface, but its geometry now reads unmistakably as a real
    // stadium pitch rather than four exhibition petals.
    const concreteScan=loadStadiumConcrete(this.leanArchitecture);
    const fieldMat=createStadiumTurfMaterial({mobile:this.mobile,anisotropy:this.renderer.capabilities?.getMaxAnisotropy?.()||8});
    const apronMat=new THREE.MeshStandardMaterial({...concreteScan,color:0xb6b5a9,roughness:.86,metalness:.02});
    // Cut out the middle of the concrete apron. A second coplanar full-size
    // plane underneath the turf caused depth fighting on mobile WebGL2.
    const apronProfile=new THREE.Shape();
    apronProfile.moveTo(-34.5,-21.5);apronProfile.lineTo(34.5,-21.5);apronProfile.lineTo(34.5,21.5);apronProfile.lineTo(-34.5,21.5);apronProfile.closePath();
    const pitchOpening=new THREE.Path();
    pitchOpening.moveTo(-32,-19);pitchOpening.lineTo(-32,19);pitchOpening.lineTo(32,19);pitchOpening.lineTo(32,-19);pitchOpening.closePath();
    apronProfile.holes.push(pitchOpening);
    const apronGeo=new THREE.ShapeGeometry(apronProfile);const apronUV=apronGeo.attributes.uv;for(let i=0;i<apronUV.count;i++)apronUV.setXY(i,apronUV.getX(i)/3.3,apronUV.getY(i)/2.2);apronUV.needsUpdate=true;
    const apron=new THREE.Mesh(apronGeo,apronMat);apron.rotation.x=-Math.PI/2;apron.position.y=.002;apron.name='stadium-field-apron';g.add(apron);
    const field=new THREE.Mesh(new THREE.PlaneGeometry(64,38),fieldMat);field.rotation.x=-Math.PI/2;field.position.y=.004;field.name='stadium-field';g.add(field);
    // Actual short turf leaves provide the missing parallax only for cameras
    // near the pitch. The scanned grass material remains the distance LOD.
    this.livingGrass=this.mobile?null:createLivingGrass({mobile:false});
    if(this.livingGrass)g.add(this.livingGrass);
    // The football pitch is now a private automotive exhibition court; the
    // match markings would make the display read as a parking lot on grass.
    const fieldLine=new THREE.MeshBasicMaterial({color:0xaebbc2,transparent:true,opacity:0,toneMapped:false});
    const fieldBox=(w,d,x,z)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,.018,d),fieldLine);m.position.set(x,.030,z);g.add(m);return m;};
    fieldBox(62,.055,0,-17.4);fieldBox(62,.055,0,17.4);fieldBox(.055,34.8,-30.9,0);fieldBox(.055,34.8,30.9,0);
    fieldBox(.045,34.8,0,0);
    const halfwayCircle=new THREE.Mesh(new THREE.RingGeometry(4.45,4.50,128),fieldLine);halfwayCircle.rotation.x=-Math.PI/2;halfwayCircle.position.y=.033;g.add(halfwayCircle);
    const centerSpot=new THREE.Mesh(new THREE.CircleGeometry(.10,24),fieldLine);centerSpot.rotation.x=-Math.PI/2;centerSpot.position.y=.034;g.add(centerSpot);
    // Vehicle service/tunnel axes remain flush and subtle.
    fieldBox(9.5,.035,-26.1,0);fieldBox(9.5,.035,26.1,0);
    // Two field-level vehicle tunnels integrated into the end stands.
    for(const sign of [-1,1]){
      const portal=new THREE.Mesh(new THREE.BoxGeometry(.85,3.45,6.2),recess);portal.position.set(sign*33.1,1.72,0);g.add(portal);portal.name='stadium-service-tunnel';
      const lintel=new THREE.Mesh(new THREE.BoxGeometry(.95,.18,6.55),alum);lintel.position.set(sign*32.98,3.50,0);g.add(lintel);
      for(const z of [-3.16,3.16]){const post=new THREE.Mesh(new THREE.BoxGeometry(.26,3.55,.16),alum);post.position.set(sign*32.98,1.76,z);g.add(post);}
      const tunnelGlow=new THREE.Mesh(new THREE.BoxGeometry(.08,.06,3.2),new THREE.MeshBasicMaterial({color:0xbcc8ce,toneMapped:false}));tunnelGlow.position.set(sign*32.62,3.18,0);g.add(tunnelGlow);tunnelGlow.name='stadium-service-tunnel-light';
    }
    // Technical / pit boxes outside the sidelines add scale without invading the car routes.
    const techMat=new THREE.MeshStandardMaterial({color:0x39444a,metalness:.42,roughness:.50});
    for(const z of [-19.65,19.65])for(const x of [-14,14]){
      const box=new THREE.Mesh(new THREE.BoxGeometry(10.6,.16,1.35),techMat);box.position.set(x,.09,z);g.add(box);box.name='stadium-technical-zone';
      const edge=new THREE.Mesh(new THREE.BoxGeometry(9.6,.025,.05),fieldLine);edge.position.set(x,.185,z+(z<0?.52:-.52));g.add(edge);
    }
    // Low glass dugouts on both touchlines. They sit entirely outside the 38m
    // field and remain below the vehicle sightlines/routes.
    const dugoutGlass=new THREE.MeshPhysicalMaterial({color:0x5f9eac,roughness:.10,metalness:.08,transparent:true,opacity:.26,depthWrite:false,transmission:0,forceSinglePass:true,thickness:.06});
    const dugoutFrame=new THREE.MeshStandardMaterial({color:0x9ca9af,metalness:.82,roughness:.18});
    const dugoutSeatMatrices=[],dugoutDummy=new THREE.Object3D();
    for(const z of [-20.15,20.15]){
      const dz=z<0?-1:1;
      const roofPod=new THREE.Mesh(new THREE.BoxGeometry(15.8,.16,2.35),dugoutFrame);roofPod.position.set(0,1.72,z);g.add(roofPod);roofPod.name='stadium-dugout-roof';
      const front=new THREE.Mesh(new THREE.BoxGeometry(15.45,1.45,.055),dugoutGlass);front.position.set(0,.92,z-dz*1.08);g.add(front);front.name='stadium-dugout-glass';
      for(const x of [-7.45,-3.75,0,3.75,7.45]){
        const post=new THREE.Mesh(new THREE.BoxGeometry(.065,1.48,.065),dugoutFrame);post.position.set(x,.92,z-dz*1.06);g.add(post);
      }
      for(let x=-6.4;x<=6.4;x+=1.28){
        dugoutDummy.position.set(x,.43,z+dz*.20);dugoutDummy.rotation.set(0,dz<0?0:Math.PI,0);dugoutDummy.scale.set(.88,.24,.54);dugoutDummy.updateMatrix();dugoutSeatMatrices.push(dugoutDummy.matrix.clone());
      }
    }
    const dugoutSeatMat=new THREE.MeshStandardMaterial({color:0x315a6a,roughness:.58,metalness:.12});
    const dugoutSeats=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),dugoutSeatMat,dugoutSeatMatrices.length);dugoutSeatMatrices.forEach((m,i)=>dugoutSeats.setMatrixAt(i,m));dugoutSeats.instanceMatrix.needsUpdate=true;dugoutSeats.name='stadium-dugout-seats';g.add(dugoutSeats);
    const barrierGlass=new THREE.MeshPhysicalMaterial({color:0x7eb7c5,roughness:.12,metalness:.06,transparent:true,opacity:.23,depthWrite:false,transmission:0,forceSinglePass:true,thickness:.04});
    const barrierRail=new THREE.MeshStandardMaterial({color:0xa8b3b8,metalness:.86,roughness:.18});
    for(const z of [-20.55,20.55]){
      const glass=new THREE.Mesh(new THREE.BoxGeometry(61,.78,.055),barrierGlass);glass.position.set(0,.58,z);g.add(glass);glass.name='stadium-front-barrier';
      const rail=new THREE.Mesh(new THREE.BoxGeometry(61,.055,.075),barrierRail);rail.position.set(0,.99,z);g.add(rail);
    }
    for(const x of [-32.0,32.0])for(const z of [-10.4,10.4]){
      const glass=new THREE.Mesh(new THREE.BoxGeometry(.055,.78,14.4),barrierGlass);glass.position.set(x,.58,z);g.add(glass);glass.name='stadium-front-barrier';
      const rail=new THREE.Mesh(new THREE.BoxGeometry(.075,.055,14.4),barrierRail);rail.position.set(x,.99,z);g.add(rail);
    }
    // Four architectural petals: gently curved exhibit islands, not 16
    // parking rectangles. The floor remains walkable and wheel height unchanged.
    const islandLevels=[],islandOutlineMats=[],islandCurves=[];
    for(let c=0;c<4;c++){
      const sx=c%2?1:-1,sz=c>=2?1:-1;
      const points=[[4,1.35],[12,1.05],[23.9,.85],[27.7,2.1],[28.5,5.9],
        [24.8,10.2],[16.0,14.8],[7.0,16.1],[3.5,13.9],[2.8,7.2]];
      const curve=new THREE.CatmullRomCurve3(points.map(([x,z])=>new THREE.Vector3(x*sx,0,z*sz)),true,'centripetal');
      islandCurves.push(curve);
      const ring=curve.getPoints(120);
      const shape=new THREE.Shape();
      ring.forEach((q,j)=>j?shape.lineTo(q.x,-q.z):shape.moveTo(q.x,-q.z));shape.closePath();
      const baseGeo=new THREE.ShapeGeometry(shape,16);
      const uvs=baseGeo.attributes.uv;
      for(let j=0;j<uvs.count;j++)uvs.setXY(j,(uvs.getX(j)*sx-2)/27,(-uvs.getY(j)*sz)/17);
      uvs.needsUpdate=true;
      const level=uniform(1);
      const islandMat=new THREE.MeshBasicNodeMaterial({side:THREE.DoubleSide,toneMapped:false});
      const gradient=uv().y.mul(.6).add(uv().x.mul(.15)).clamp(0,1);
      const microRib=uv().x.mul(72).add(uv().y.mul(17)).sin().abs().pow(18).mul(.045);
      const islandTone=gradient.mul(.46).mul(level.mul(.58).add(.42)).add(microRib).clamp(0,1);
      islandMat.colorNode=mix(tslColor(0x11171b),tslColor(0x20292f),islandTone);
      const island=new THREE.Mesh(baseGeo,islandMat);island.name='crown-petal-'+c;island.rotation.x=-Math.PI/2;island.position.y=.008;island.visible=false;g.add(island);
      const outlineMat=new THREE.MeshBasicMaterial({color:0x343d43,toneMapped:false});
      const outline=new THREE.Mesh(new THREE.TubeGeometry(curve,120,.014,5,true),outlineMat);
      outline.position.y=.018;outline.visible=false;g.add(outline);
      islandLevels.push(level);islandOutlineMats.push(outlineMat);
    }
    // One moving specular glint per gallery gives the floor a restrained
    // architectural motion cue. It disappears during entrance and focus.
    const glintTex=radialTexture('rgba(235,242,245,.64)','rgba(210,223,230,0)');
    const islandGlintMat=new THREE.MeshBasicMaterial({
      map:glintTex,transparent:true,opacity:0,depthWrite:false,
      blending:THREE.AdditiveBlending,toneMapped:false
    });
    const islandGlints=islandCurves.map((curve,c)=>{
      const glint=new THREE.Mesh(new THREE.PlaneGeometry(1.25,1.25),islandGlintMat);
      const q=curve.getPointAt(c*.23);
      glint.rotation.x=-Math.PI/2;glint.position.set(q.x,.055,q.z);
      glint.renderOrder=4;g.add(glint);return glint;
    });
    const galleryGlowTex=radialTexture('rgba(221,232,237,.34)','rgba(188,207,217,0)');
    const galleryGlowMats=[],galleryGlows=[];
    for(let c=0;c<4;c++){
      const sx=c%2?1:-1,sz=c>=2?1:-1;
      const mat=new THREE.MeshBasicMaterial({
        map:galleryGlowTex,transparent:true,opacity:.085,depthWrite:false,
        blending:THREE.AdditiveBlending,toneMapped:false
      });
      const glow=new THREE.Mesh(new THREE.PlaneGeometry(24,12.5),mat);
      glow.rotation.x=-Math.PI/2;glow.position.set(sx*15,.029,sz*8.4);glow.renderOrder=2;
      g.add(glow);galleryGlows.push(glow);galleryGlowMats.push(mat);
    }
    // A real stadium uses four linear grandstands around one rectangular field.
    // Manufacturer identity lives on the front fascia of those stands, like
    // sector signage, rather than on freestanding exhibition monoliths.
    const brandMarks=[],brandModelMarks=[],brandPanels=[],brandSectorByVehicle=[];
    const brandPanelGroup=new THREE.Group();brandPanelGroup.name='stadium-brand-fascia';g.add(brandPanelGroup);
    const brandTex=(label,sub=false)=>canvasTexture(1024,(ctx,s)=>{
      ctx.clearRect(0,0,s,s);
      ctx.textAlign='center';ctx.textBaseline='middle';
      const long=label.length>12;
      ctx.font=sub
        ? `500 ${long?62:72}px Arial Narrow, Helvetica Neue, sans-serif`
        : `600 ${long?102:label.length>9?118:142}px Arial Narrow, Helvetica Neue, sans-serif`;
      ctx.letterSpacing=sub?'10px':'7px';
      const grad=ctx.createLinearGradient(0,s*.35,0,s*.65);
      grad.addColorStop(0,'rgba(249,251,252,.96)');
      grad.addColorStop(.45,'rgba(190,201,208,.92)');
      grad.addColorStop(.66,'rgba(116,129,138,.88)');
      grad.addColorStop(1,'rgba(229,235,238,.94)');
      ctx.fillStyle=grad;
      ctx.shadowColor='rgba(225,235,240,.22)';ctx.shadowBlur=sub?5:12;
      ctx.fillText(label, s/2, s/2);
    });
    const accentForMake=(make)=>{
      const m=make.toUpperCase();
      if(m.includes('BUGATTI'))return 0x4fa3d1;
      if(m.includes('KOENIGSEGG'))return 0xf0a14a;
      if(m.includes('PAGANI'))return 0xa88e79;
      if(m.includes('FERRARI'))return 0xd94136;
      if(m.includes('MCLAREN'))return 0xf07a24;
      if(m.includes('MERCEDES'))return 0x69b7bf;
      if(m.includes('LAMBORGHINI'))return 0xc6aa42;
      if(m.includes('PORSCHE'))return 0x9f3449;
      if(m.includes('CHEVROLET'))return 0xd3b04c;
      if(m.includes('ASTON'))return 0x3f947f;
      return 0x8da4af;
    };
    const fasciaPositions=[
      ...[-24,-8,8,24].map(x=>({side:'north',x,z:-21.1,y:2.30,yaw:0})),
      ...[-24,-8,8,24].map(x=>({side:'south',x,z:21.1,y:2.30,yaw:Math.PI})),
      ...[-12,-4,4,12].map(z=>({side:'west',x:-32.1,z,y:2.30,yaw:Math.PI/2})),
      ...[-12,-4,4,12].map(z=>({side:'east',x:32.1,z,y:2.30,yaw:-Math.PI/2}))
    ];
    const fasciaVehicleOrder=[1,3,4,6, 9,11,12,14, 0,2,8,10, 5,7,13,15];
    for(let slot=0;slot<16;slot++){
      const i=fasciaVehicleOrder[slot],p=fasciaPositions[slot],root=new THREE.Group();root.position.set(p.x,p.y,p.z);root.rotation.y=p.yaw;root.userData.vehicleIndex=i;
      brandSectorByVehicle[i]=Math.floor(slot/4);
      const sidePanel=p.side==='west'||p.side==='east',panelW=sidePanel?6.55:13.8;
      const make=(this.vehicles[i]?.make||'VÉLANCE').toUpperCase();
      const model=(this.vehicles[i]?.name||'').toUpperCase();
      const accent=accentForMake(make);
      const body=new THREE.Mesh(new THREE.BoxGeometry(panelW,2.05,.42),monolithSide);root.add(body);
      const faceMat=monolithMat.clone();faceMat.emissive.setHex(accent);faceMat.emissiveIntensity=.012;
      const face=new THREE.Mesh(new THREE.PlaneGeometry(panelW-.65,1.62),faceMat);face.position.z=.225;root.add(face);
      const stripMat=new THREE.MeshBasicMaterial({color:accent,transparent:true,opacity:.34,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false});
      const slit=new THREE.Mesh(new THREE.PlaneGeometry(panelW-1.9,.040),stripMat);slit.position.set(0,.72,.245);root.add(slit);
      const logoColor=new THREE.Color(accent).lerp(new THREE.Color(0xffffff),.38);
      const logoMat=new THREE.MeshBasicMaterial({map:brandTex(make),color:logoColor,transparent:true,opacity:.42,depthWrite:false,toneMapped:false});
      const logo=new THREE.Mesh(new THREE.PlaneGeometry(sidePanel?4.65:8.8,1.28),logoMat);logo.position.set(0,.24,.245);root.add(logo);brandMarks[i]=logoMat;
      const modelMat=new THREE.MeshBasicMaterial({map:brandTex(model,true),transparent:true,opacity:.12,depthWrite:false,toneMapped:false});
      const modelMark=new THREE.Mesh(new THREE.PlaneGeometry(sidePanel?4.1:7.8,.52),modelMat);modelMark.position.set(0,-.50,.247);root.add(modelMark);brandModelMarks[i]=modelMat;
      brandPanelGroup.add(root);brandPanels[i]=root;
    }
    const medallionMat=new THREE.MeshBasicMaterial({color:0x89949b,toneMapped:false,side:THREE.DoubleSide});
    const crestAccent=new THREE.MeshBasicMaterial({color:0xbca170,toneMapped:false,side:THREE.DoubleSide});
    for(const radius of [1.9,2.1,2.5]){
      const m=new THREE.Mesh(new THREE.RingGeometry(radius-.022,radius+.022,96),medallionMat);
      m.rotation.x=-Math.PI/2;m.position.y=.022;g.add(m);
    }
    const idlePulseMat=new THREE.MeshBasicMaterial({
      color:0xcbd6dc,transparent:true,opacity:0,depthWrite:false,
      blending:THREE.AdditiveBlending,toneMapped:false,side:THREE.DoubleSide
    });
    const idlePulse=new THREE.Mesh(new THREE.RingGeometry(2.72,2.76,128),idlePulseMat);
    idlePulse.rotation.x=-Math.PI/2;idlePulse.position.y=.048;g.add(idlePulse);
    const centerWellTex=radialTexture('rgba(224,234,239,.28)','rgba(188,205,214,0)');
    const centerWellMat=new THREE.MeshBasicMaterial({
      map:centerWellTex,transparent:true,opacity:.12,depthWrite:false,
      blending:THREE.AdditiveBlending,toneMapped:false
    });
    const centerWell=new THREE.Mesh(new THREE.PlaneGeometry(10.5,10.5),centerWellMat);
    centerWell.rotation.x=-Math.PI/2;centerWell.position.y=.026;g.add(centerWell);
    const seamMats=[],seams=[];
    const seamAngles=[Math.PI/4,Math.PI*3/4,Math.PI*5/4,Math.PI*7/4];
    for(const angle of seamAngles){
      const dirX=Math.sin(angle),dirZ=Math.cos(angle),perpX=-dirZ,perpZ=dirX;
      const start=3.0,end=8.4,half=.026;
      const verts=[
        dirX*start+perpX*half,.041,dirZ*start+perpZ*half,
        dirX*start-perpX*half,.041,dirZ*start-perpZ*half,
        dirX*end+perpX*half,.041,dirZ*end+perpZ*half,
        dirX*end-perpX*half,.041,dirZ*end-perpZ*half
      ];
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
      geo.setIndex([0,1,2,2,1,3]);geo.computeVertexNormals();
      const mat=new THREE.MeshBasicMaterial({
        color:0xcbd6dc,transparent:true,opacity:.085,depthWrite:false,
        blending:THREE.AdditiveBlending,toneMapped:false,side:THREE.DoubleSide
      });
      const seam=new THREE.Mesh(geo,mat);seam.renderOrder=3;g.add(seam);
      seams.push(seam);seamMats.push(mat);
    }
    const crestGeo=new THREE.BufferGeometry();
    crestGeo.setAttribute('position',new THREE.Float32BufferAttribute([-1.1,.03,-.9,0,.03,1.1,0,.03,.72,-.85,.03,-.9,0,.03,.72,.85,.03,-.9,0,.03,1.1,1.1,.03,-.9,.85,.03,-.9],3));
    const crestMark=new THREE.Mesh(crestGeo,crestAccent);g.add(crestMark);
    this.driveCrest=crestMark;
    const arrivalMat=new THREE.MeshBasicMaterial({color:0xdfe7eb,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,toneMapped:false});
    const arrival=new THREE.Mesh(new THREE.RingGeometry(2.66,2.72,128),arrivalMat);arrival.rotation.x=-Math.PI/2;arrival.position.y=.061;g.add(arrival);this.driveArrival=arrival;
    const routeDots=new THREE.InstancedMesh(new THREE.CircleGeometry(.055,12).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:0xd8e0e4,toneMapped:false,transparent:true,opacity:.72,depthWrite:false}),96);
    routeDots.frustumCulled=false;routeDots.count=0;routeDots.visible=false;g.add(routeDots);this.driveDots=routeDots;
    const darkBronze=new THREE.Color(0x4a5156),litBronze=new THREE.Color(0xc8d0d5);

    // The straight grandstands are joined by fully modeled curved corner
    // sectors, concourses, roof structure, VIP suites and spectator terraces.
    const stadium=new THREE.Group();stadium.name='stadium-structure';g.add(stadium);
    const concrete=new THREE.MeshStandardMaterial({...concreteScan,color:0xd9d5cc,roughness:.88,metalness:.02});
    const seatMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.47,metalness:.02});
    const aisleMat=new THREE.MeshStandardMaterial({color:0xd0d5d7,roughness:.72,metalness:.10});
    const glassMat=new THREE.MeshPhysicalMaterial({color:0x9bc3c7,roughness:this.mobile?.18:.08,metalness:0,transparent:true,opacity:.34,depthWrite:false,transmission:0,forceSinglePass:true,thickness:.08,ior:1.5,clearcoat:this.mobile?0:.28,envMapIntensity:1.35,emissive:0x081316,emissiveIntensity:.10});
    const screenMat=new THREE.MeshBasicMaterial({color:0x10303d,toneMapped:false});
    const unitBox=new THREE.BoxGeometry(1,1,1);
    // The four stadium seat batches account for ~6.73M triangles in the
    // 16-car overview (300 triangles per seat component). A single fillet
    // segment preserves the rounded silhouette and material/colour while
    // removing the sub-pixel tessellation from 11,224 pan + back instances.
    // Premium vehicle meshes and seat placements are unchanged.
    // Each seat spans only a few mobile pixels. Keep colour, placement, tiers,
    // aisles, boxes and the stadium silhouette; remove invisible bevel faces.
    // 108 -> 12 triangles per seat component, without touching vehicle LODs.
    const seatPanGeo=this.leanArchitecture?shapeSeatShell(new THREE.BoxGeometry(.46,.12,.38)):createEconomicalSeat(.46,.12,.38);
    const seatBackGeo=this.leanArchitecture?shapeSeatShell(new THREE.BoxGeometry(.46,.46,.10),true):createEconomicalSeat(.46,.46,.10,true);
    const seatTransforms=[],seatBackTransforms=[],treadTransforms=[],stairTransforms=[],railTransforms=[],handrailTransforms=[],columnTransforms=[],mullionTransforms=[],scoreFrameTransforms=[],roofDetailTransforms=[],vipBackTransforms=[],vipDeskTransforms=[],roofCofferTransforms=[];
    const td=new THREE.Object3D();
    const addTransform=(arr,x,y,z,sx,sy,sz,yaw=0,pitch=0,roll=0)=>{td.position.set(x,y,z);td.rotation.set(pitch,yaw,roll,'YXZ');td.scale.set(sx,sy,sz);td.updateMatrix();arr.push(td.matrix.clone());};
    const aisleX=[-20,-10,0,10,20],aisleZ=[-10,0,10];
    const isAisle=(v,list)=>list.some(a=>Math.abs(v-a)<.72);
    // Lower retaining architecture closes the dead black gap between field and
    // seating. East/west leave a central vehicle-tunnel aperture.
    const retainingMat=new THREE.MeshStandardMaterial({...concreteScan,color:0xd3cfc5,roughness:.84,metalness:.03});
    for(const z of [-23.45,23.45]){
      const wall=new THREE.Mesh(new THREE.BoxGeometry(66,5.15,.72),retainingMat);wall.position.set(0,2.58,z);wall.name='stadium-retaining-wall';stadium.add(wall);
      const cap=new THREE.Mesh(new THREE.BoxGeometry(66.4,.16,.90),alum);cap.position.set(0,5.18,z);stadium.add(cap);
    }
    for(const x of [-34.55,34.55])for(const z of [-10.7,10.7]){
      const wall=new THREE.Mesh(new THREE.BoxGeometry(.72,5.15,14.2),retainingMat);wall.position.set(x,2.58,z);wall.name='stadium-retaining-wall';stadium.add(wall);
      const cap=new THREE.Mesh(new THREE.BoxGeometry(.90,.16,14.45),alum);cap.position.set(x,5.18,z);stadium.add(cap);
    }
    const pilasterMat=new THREE.MeshStandardMaterial({color:0x8b969b,roughness:.24,metalness:.78});
    for(let x=-28;x<=28;x+=8)for(const z of [-23.88,23.88]){const p=new THREE.Mesh(new THREE.BoxGeometry(.12,4.55,.10),pilasterMat);p.position.set(x,2.55,z);stadium.add(p);}
    for(let z=-14;z<=14;z+=7)for(const x of [-34.98,34.98]){const p=new THREE.Mesh(new THREE.BoxGeometry(.10,4.55,.12),pilasterMat);p.position.set(x,2.55,z);stadium.add(p);}
    const buildStand=(side,lowerRows,upperRows)=>{
      const ns=side==='north'||side==='south',sign=(side==='north'||side==='west')?-1:1;
      const lowerStart=ns?25.0:36.5,upperStart=ns?41.0:52.0;
      const alongMin=ns?-31:-17,alongMax=ns?31:17,seatPitch=this.mobile?.94:this.smoothWebKit?.82:.62;
      const aisles=ns?aisleX:aisleZ;
      const yaw=side==='north'?0:side==='south'?Math.PI:side==='west'?Math.PI/2:-Math.PI/2;
      const row=(r,start,y0,rise,depth,upper=false)=>{
        const outward=start+r*depth, y=y0+r*rise;
        const vomitoryAlong=ns?[-14,14]:[-7,7];
        const half=ns?32:18,open=!upper&&r>=4&&r<=7;
        const spans=[];let startAt=-half;
        if(open){for(const gap of vomitoryAlong){spans.push([startAt,gap-1.76]);startAt=gap+1.76;}}
        spans.push([startAt,half]);
        // Precast elements have true 3–4m expansion joints instead of a
        // continuous featureless slab. Each one remains an instance.
        for(const [lo,hi] of spans){const count=Math.max(1,Math.ceil((hi-lo)/3.6));for(let k=0;k<count;k++){
          const a=lo+(hi-lo)*(k+.5)/count,w=(hi-lo)/count-.012;
          addTransform(treadTransforms,ns?a:sign*outward,y-.15,ns?sign*outward:a,w,.30,.82,yaw);
        }}
        for(let a=alongMin;a<=alongMax+.001;a+=seatPitch){
          const inVomitory=!upper&&r>=4&&r<=7&&vomitoryAlong.some(v=>Math.abs(a-v)<1.75);
          if(isAisle(a,aisles)||inVomitory)continue;
          const x=ns?a:sign*outward,z=ns?sign*outward:a;
          addTransform(seatTransforms,x,y+.12,z,1,1,1,yaw);
          const bx=x-Math.sin(yaw)*.17,bz=z-Math.cos(yaw)*.17;
          addTransform(seatBackTransforms,bx,y+.36,bz,1,1,1,yaw);
        }
        for(const a of aisles){
          const x=ns?a:sign*outward,z=ns?sign*outward:a;
          addTransform(stairTransforms,x,y+.025,z,1.30,.05,.78,yaw);
          if(r%3===0){
            const sideOffset=ns?.82: .82;
            if(ns){
              addTransform(railTransforms,x-sideOffset,y+.46,z,.045,.90,.045,0);
              addTransform(railTransforms,x+sideOffset,y+.46,z,.045,.90,.045,0);
            }else{
              addTransform(railTransforms,x,y+.46,z-sideOffset,.045,.90,.045,0);
              addTransform(railTransforms,x,y+.46,z+sideOffset,.045,.90,.045,0);
            }
          }
        }
      };
      for(let r=0;r<lowerRows;r++)row(r,lowerStart,5.9,.44,.82,false);
      for(let r=0;r<upperRows;r++)row(r,upperStart,15.8,.48,.82,true);
      const addHandrails=(start,y0,rise,depth,rowCount)=>{
        const pitch=Math.atan2(rise,depth),segmentRows=3;
        for(const a of aisles)for(let r=0;r<rowCount-segmentRows;r+=segmentRows){
          const outward=start+(r+segmentRows*.5)*depth,y=y0+(r+segmentRows*.5)*rise+.78;
          const len=Math.hypot(segmentRows*depth,segmentRows*rise);
          for(const localX of [-.82,.82]){
            const baseX=ns?a:sign*outward,baseZ=ns?sign*outward:a;
            const x=baseX+Math.cos(yaw)*localX,z=baseZ-Math.sin(yaw)*localX;
            addTransform(handrailTransforms,x,y,z,.055,.055,len,yaw,pitch,0);
          }
        }
      };
      addHandrails(lowerStart,5.9,.44,.82,lowerRows);
      addHandrails(upperStart,15.8,.48,.82,upperRows);
      // Two actual vomitory openings per stand between lower tier blocks.
      for(const a of (ns?[-14,14]:[-7,7])){
        const outward=lowerStart+5.9*.82;
        const x=ns?a:sign*outward,z=ns?sign*outward:a;
        const tunnel=new THREE.Group();tunnel.position.set(x,7.05,z);tunnel.rotation.y=yaw;stadium.add(tunnel);tunnel.name='stadium-vomitory';
        const shell=(name,mat,dim,at)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...dim),mat);m.name=name;m.position.set(...at);tunnel.add(m);};
        // Hollow passage with real side walls, deep back and ceiling. The
        // entry is open toward the field, not a solid dark cuboid.
        for(const localX of [-1.65,1.65]){
          shell('stadium-vomitory-sidewall',concrete,[.21,2.8,4.80],[localX,0,0]);
          shell('stadium-vomitory-frame',alum,[.13,2.90,.20],[localX,0,2.39]);
        }
        shell('stadium-vomitory-ceiling',concrete,[3.62,.24,4.96],[0,1.43,0]);
        shell('stadium-vomitory-back',recess,[3.1,2.8,.19],[0,0,-2.39]);
        shell('stadium-vomitory-floor',concrete,[3.16,.17,4.8],[0,-1.40,0]);
        shell('stadium-vomitory-lintel',alum,[3.65,.22,.24],[0,1.43,2.45]);
        for(const at of [1.1,-.75])shell('stadium-vomitory-light',new THREE.MeshBasicMaterial({color:0xdce5e9,toneMapped:false}),[1.65,.055,.16],[0,1.28,at]);
      }
    };
    const lowerRows=12,upperRows=14;
    for(const side of ['north','south','west','east'])buildStand(side,lowerRows,upperRows);
    const seatPalette=[0x346c89,0x36857d,0x496b8e,0x9d8d65];
    const perStand=Math.max(1,Math.floor(seatTransforms.length/4));
    const seatColors=seatTransforms.map((m,i)=>{
      const base=new THREE.Color(seatPalette[Math.min(3,Math.floor(i/perStand))]);
      const band=((i/40)|0)%3;return base.offsetHSL(0,0,band===0?.08:band===1?.015:-.035);
    });
    spatialSeatBatches(stadium,'stadium-seats',seatPanGeo,seatMat,seatTransforms,seatColors);
    spatialSeatBatches(stadium,'stadium-seat-backs',seatBackGeo,seatMat,seatBackTransforms,seatColors);
    const treads=new THREE.InstancedMesh(unitBox,concrete,treadTransforms.length);treadTransforms.forEach((m,i)=>treads.setMatrixAt(i,m));treads.instanceMatrix.needsUpdate=true;treads.name='stadium-treads';stadium.add(treads);
    const stairs=new THREE.InstancedMesh(unitBox,aisleMat,stairTransforms.length);stairTransforms.forEach((m,i)=>stairs.setMatrixAt(i,m));stairs.instanceMatrix.needsUpdate=true;stairs.name='stadium-aisles';stadium.add(stairs);
    const railMat=new THREE.MeshStandardMaterial({color:0xa7b2b8,metalness:.82,roughness:.18});
    const railPosts=new THREE.InstancedMesh(unitBox,railMat,railTransforms.length);railTransforms.forEach((m,i)=>railPosts.setMatrixAt(i,m));railPosts.instanceMatrix.needsUpdate=true;railPosts.name='stadium-aisle-rails';stadium.add(railPosts);
    const handrails=new THREE.InstancedMesh(unitBox,railMat,handrailTransforms.length);handrailTransforms.forEach((m,i)=>handrails.setMatrixAt(i,m));handrails.instanceMatrix.needsUpdate=true;handrails.name='stadium-aisle-handrails';stadium.add(handrails);
    // Continuous concourses and glazed VIP suites between lower and upper decks.
    for(const sign of [-1,1]){
      const concNS=new THREE.Mesh(new THREE.BoxGeometry(70,.55,4.8),stone);concNS.position.set(0,12.25,sign*38.6);stadium.add(concNS);concNS.name='stadium-concourse';
      const vipNS=new THREE.Mesh(new THREE.BoxGeometry(66,3.35,.38),glassMat);vipNS.position.set(0,14.15,sign*40.6);stadium.add(vipNS);vipNS.name='stadium-vip-glass';
      const concEW=new THREE.Mesh(new THREE.BoxGeometry(4.8,.55,42),stone);concEW.position.set(sign*49.6,12.25,0);stadium.add(concEW);concEW.name='stadium-concourse';
      const vipEW=new THREE.Mesh(new THREE.BoxGeometry(.38,3.35,38),glassMat);vipEW.position.set(sign*51.6,14.15,0);stadium.add(vipEW);vipEW.name='stadium-vip-glass';
      const vipGlowMat=new THREE.MeshBasicMaterial({color:0xffc785,transparent:true,opacity:.18,toneMapped:false});
      const glowNS=new THREE.Mesh(new THREE.BoxGeometry(61,.07,.10),vipGlowMat);glowNS.position.set(0,15.46,sign*40.42);stadium.add(glowNS);glowNS.name='stadium-vip-light';
      const glowEW=new THREE.Mesh(new THREE.BoxGeometry(.10,.07,34),vipGlowMat);glowEW.position.set(sign*51.42,15.46,0);stadium.add(glowEW);glowEW.name='stadium-vip-light';
    }
    // VIP mullions make the suite band read as individual boxes.
    for(let x=-30;x<=30;x+=5){for(const z of [-40.78,40.78])addTransform(mullionTransforms,x,14.15,z,.07,3.35,.12,0);}
    for(let z=-16;z<=16;z+=4){for(const x of [-51.78,51.78])addTransform(mullionTransforms,x,14.15,z,.12,3.35,.07,0);}
    const mullions=new THREE.InstancedMesh(unitBox,railMat,mullionTransforms.length);mullionTransforms.forEach((m,i)=>mullions.setMatrixAt(i,m));mullions.instanceMatrix.needsUpdate=true;mullions.name='stadium-vip-mullions';stadium.add(mullions);
    // Real suite depth behind the glazing: dark rear wall, low desk ledge and
    // ceiling wash in each module. This is intentionally understated and only
    // becomes obvious once the camera descends toward the grandstand.
    for(let x=-27.5;x<=27.5;x+=5){for(const z of [-42.05,42.05]){
      addTransform(vipBackTransforms,x,14.05,z,4.30,2.55,.22,0);
      addTransform(vipDeskTransforms,x,13.32,z+(z<0?.42:-.42),3.55,.12,.56,0);
    }}
    for(let z=-14;z<=14;z+=4){for(const x of [-53.05,53.05]){
      addTransform(vipBackTransforms,x,14.05,z,.22,2.55,3.36,0);
      addTransform(vipDeskTransforms,x+(x<0?.42:-.42),13.32,z,.56,.12,2.70,0);
    }}
    const vipRearMat=new THREE.MeshStandardMaterial({color:0x251914,roughness:.50,metalness:.08,emissive:0x2a1609,emissiveIntensity:.32});
    const vipBacks=new THREE.InstancedMesh(unitBox,vipRearMat,vipBackTransforms.length);vipBackTransforms.forEach((m,i)=>vipBacks.setMatrixAt(i,m));vipBacks.instanceMatrix.needsUpdate=true;vipBacks.name='stadium-vip-suite-backs';stadium.add(vipBacks);
    const vipDeskMat=new THREE.MeshStandardMaterial({color:0x9b7650,roughness:.36,metalness:.42});
    const vipDesks=new THREE.InstancedMesh(unitBox,vipDeskMat,vipDeskTransforms.length);vipDeskTransforms.forEach((m,i)=>vipDesks.setMatrixAt(i,m));vipDesks.instanceMatrix.needsUpdate=true;vipDesks.name='stadium-vip-suite-desks';stadium.add(vipDesks);
    // Structural columns below VIP/concourse decks.
    for(let x=-30;x<=30;x+=10){for(const z of [-38.8,38.8])addTransform(columnTransforms,x,8.7,z,.42,6.6,.42,0);}
    for(let z=-15;z<=15;z+=10){for(const x of [-49.8,49.8])addTransform(columnTransforms,x,8.7,z,.42,6.6,.42,0);}
    const columns=new THREE.InstancedMesh(unitBox,concrete,columnTransforms.length);columnTransforms.forEach((m,i)=>columns.setMatrixAt(i,m));columns.instanceMatrix.needsUpdate=true;columns.name='stadium-concourse-columns';stadium.add(columns);
    // Two end scoreboards integrated into the VIP band.
    for(const sign of [-1,1]){
      const board=new THREE.Mesh(new THREE.PlaneGeometry(10.5,3.2),screenMat);board.position.set(sign*51.85,17.2,0);board.rotation.y=sign<0?Math.PI/2:-Math.PI/2;stadium.add(board);board.name='stadium-scoreboard';
      const boardText=new THREE.Mesh(new THREE.PlaneGeometry(8.8,1.3),new THREE.MeshBasicMaterial({map:textTexture('VÉLANCE · 16',{size:1024,font:'600 110px Arial Narrow, sans-serif',metallic:true}),transparent:true,depthWrite:false,toneMapped:false}));boardText.position.copy(board.position);boardText.position.x-=sign*.03;boardText.rotation.copy(board.rotation);stadium.add(boardText);
      const yaw=board.rotation.y;
      for(const ly of [-1.72,1.72])addTransform(scoreFrameTransforms,board.position.x,board.position.y+ly,board.position.z,10.9,.16,.28,yaw);
      for(const lx of [-5.37,5.37]){
        const fx=board.position.x+Math.cos(yaw)*lx,fz=board.position.z-Math.sin(yaw)*lx;
        addTransform(scoreFrameTransforms,fx,board.position.y,fz,.16,3.55,.28,yaw);
      }
    }
    for(const sign of [-1,1]){
      const board=new THREE.Mesh(new THREE.PlaneGeometry(16,4.8),screenMat);board.position.set(0,18.7,sign*40.9);board.rotation.y=sign<0?0:Math.PI;stadium.add(board);board.name='stadium-end-scoreboard';
      const boardText=new THREE.Mesh(new THREE.PlaneGeometry(13.8,2.0),new THREE.MeshBasicMaterial({map:textTexture('VÉLANCE  /  COLLECTION 16',{size:1024,font:'600 86px Arial Narrow, sans-serif',metallic:true}),transparent:true,depthWrite:false,toneMapped:false}));boardText.position.copy(board.position);boardText.position.z-=sign*.03;boardText.rotation.copy(board.rotation);stadium.add(boardText);
      const yaw=board.rotation.y;
      for(const ly of [-2.52,2.52])addTransform(scoreFrameTransforms,board.position.x,board.position.y+ly,board.position.z,16.5,.18,.30,yaw);
      for(const lx of [-8.12,8.12]){
        const fx=board.position.x+Math.cos(yaw)*lx,fz=board.position.z-Math.sin(yaw)*lx;
        addTransform(scoreFrameTransforms,fx,board.position.y,fz,.18,5.15,.30,yaw);
      }
      for(const lx of [-5.0,5.0]){
        const fx=board.position.x+Math.cos(yaw)*lx,fz=board.position.z-Math.sin(yaw)*lx;
        addTransform(scoreFrameTransforms,fx,15.55,fz,.20,1.65,.20,yaw);
      }
    }
    const scoreFrames=new THREE.InstancedMesh(unitBox,railMat,scoreFrameTransforms.length);scoreFrameTransforms.forEach((m,i)=>scoreFrames.setMatrixAt(i,m));scoreFrames.instanceMatrix.needsUpdate=true;scoreFrames.name='stadium-scoreboard-frames';stadium.add(scoreFrames);
    // Cantilever roof: four independent roof decks with a large rectangular sky opening.
    const roofY=28.6;
    const roofParts=[
      [0,roofY,-47,76,.72,18,0],[0,roofY,47,76,.72,18,0],
      [-59,roofY,0,18,.72,58,0],[59,roofY,0,18,.72,58,0]
    ];
    for(const [x,y,z,sx,sy,sz] of roofParts){const m=new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz),roof);m.position.set(x,y,z);stadium.add(m);m.name='stadium-cantilever-roof';}
    // Roof catwalks and safety rails at the inner cantilever edge.
    for(const z of [-37.0,37.0]){
      addTransform(roofDetailTransforms,0,27.55,z,70,.12,.72,0);
      addTransform(roofDetailTransforms,0,28.05,z,70,.07,.07,0);
    }
    for(const x of [-49.4,49.4]){
      addTransform(roofDetailTransforms,x,27.55,0,.72,.12,48,0);
      addTransform(roofDetailTransforms,x,28.05,0,.07,.07,48,0);
    }
    const roofDetails=new THREE.InstancedMesh(unitBox,railMat,roofDetailTransforms.length);roofDetailTransforms.forEach((m,i)=>roofDetails.setMatrixAt(i,m));roofDetails.instanceMatrix.needsUpdate=true;roofDetails.name='stadium-roof-catwalk';stadium.add(roofDetails);
    // Continuous inner-edge soffit light reveals the cantilever depth without
    // turning the roof into a bright event rig.
    const soffitMat=new THREE.MeshBasicMaterial({color:0xb9c5ca,transparent:true,opacity:.11,toneMapped:false});
    for(const z of [-37.15,37.15]){const m=new THREE.Mesh(new THREE.BoxGeometry(70,.045,.09),soffitMat);m.position.set(0,27.72,z);stadium.add(m);m.name='stadium-roof-soffit-light';}
    for(const x of [-49.55,49.55]){const m=new THREE.Mesh(new THREE.BoxGeometry(.09,.045,48),soffitMat);m.position.set(x,27.72,0);stadium.add(m);m.name='stadium-roof-soffit-light';}
    // Secondary roof coffers/acoustic baffles give the cantilever underside a
    // readable construction rhythm instead of one flat black slab.
    const cofferStep=this.mobile?8:4;
    for(let x=-34;x<=34;x+=cofferStep){
      addTransform(roofCofferTransforms,x,28.12,-46.8,.16,.18,16.2,0);
      addTransform(roofCofferTransforms,x,28.12,46.8,.16,.18,16.2,0);
    }
    for(let z=-24;z<=24;z+=cofferStep){
      addTransform(roofCofferTransforms,-58.8,28.12,z,16.2,.18,.16,0);
      addTransform(roofCofferTransforms,58.8,28.12,z,16.2,.18,.16,0);
    }
    const roofCofferMat=new THREE.MeshStandardMaterial({color:0xaeb9bc,metalness:.42,roughness:.42});
    const roofCoffers=new THREE.InstancedMesh(unitBox,roofCofferMat,roofCofferTransforms.length);roofCofferTransforms.forEach((m,i)=>roofCoffers.setMatrixAt(i,m));roofCoffers.instanceMatrix.needsUpdate=true;roofCoffers.name='stadium-roof-coffers';stadium.add(roofCoffers);
    // Floodlight modules have dark housings plus a bright lens, instanced in two draws.
    const floodHousingTransforms=[],floodFaceTransforms=[];
    for(let x=-32;x<=32;x+=4){for(const z of [-38.2,38.2]){
      const pitch=z<0?.20:-.20;
      addTransform(floodHousingTransforms,x,27.92,z,2.72,.30,.46,0,pitch,0);
      addTransform(floodFaceTransforms,x,27.78,z+(z<0?.12:-.12),2.38,.055,.30,0,pitch,0);
    }}
    for(let z=-22;z<=22;z+=4){for(const x of [-50.2,50.2]){
      const roll=x<0?-.20:.20;
      addTransform(floodHousingTransforms,x,27.92,z,.46,.30,2.72,0,0,roll);
      addTransform(floodFaceTransforms,x+(x<0?.12:-.12),27.78,z,.30,.055,2.38,0,0,roll);
    }}
    const floodHousingMat=new THREE.MeshStandardMaterial({color:0x31393e,metalness:.78,roughness:.26});
    const floodFaceMat=new THREE.MeshBasicMaterial({color:0xf1f5f6,toneMapped:false});
    const floodHousings=new THREE.InstancedMesh(unitBox,floodHousingMat,floodHousingTransforms.length);floodHousingTransforms.forEach((m,i)=>floodHousings.setMatrixAt(i,m));floodHousings.instanceMatrix.needsUpdate=true;floodHousings.name='stadium-flood-housings';stadium.add(floodHousings);
    const floodFaces=new THREE.InstancedMesh(unitBox,floodFaceMat,floodFaceTransforms.length);floodFaceTransforms.forEach((m,i)=>floodFaces.setMatrixAt(i,m));floodFaces.instanceMatrix.needsUpdate=true;floodFaces.name='stadium-flood-faces';stadium.add(floodFaces);
    // Round the four separated straight grandstands into one continuous,
    // architecturally legible stadium. The corner infill lives entirely
    // outside the certified 64 x 38 m vehicle presentation pitch.
    const completedBowl=createStadiumCompletion({
      mobile:this.leanArchitecture,
      concrete,
      roofMaterial:roof,
      railMaterial:railMat,
      seatPanGeometry:seatPanGeo,
      seatBackGeometry:seatBackGeo,
      seatMaterial:seatMat
    });
    stadium.add(completedBowl);
    addStadiumConstruction(stadium,{mobile:this.leanArchitecture,seatTransforms,stairTransforms,treadTransforms});
    if(this.smoothWebKit){this.staticBatches=batchStaticStadiumBoxes(stadium);this.simpleArchMaterials=simplifyStadiumMaterials(stadium);}
    if(this.leanArchitecture||this.backend!=='webgpu')g.add(createRoofShade(this.leanArchitecture));
    // Spatial exhibition is contained in the same real-world scene as the
    // car routes. All architectural objects are above car clearance or flush
    // with the field; the 16 original GLB anchors are retained untouched.
    this.grandExhibition=createGrandExhibition({mobile:this.mobile,concreteScan,lean:this.leanArchitecture});
    g.add(this.grandExhibition.root);
    this.grandExhibition.update({progress:0,selected:null,reduced:this.reduced});
    // Finished outer stadium shell, kept behind the upper decks.
    const rx=70,rz=58,cy=31;
    ribbon(rx,rz,0,rx,rz,cy,facade,'stadium-envelope');
    ribbon(rx-1.1,rz-1.0,22.7,rx,rz,22.7,alum,'stadium-upper-cornice');
    // A glazed clerestory, continuous behind the upper seating tier, closes
    // the old featureless black void visible between the bowl and the roof.
    // Its window mullions are structural scale cues, not a luminous UI grid.
    const clerestoryGlass=new THREE.MeshStandardMaterial({
      color:0x91b9cc,metalness:.22,roughness:.20,side:THREE.DoubleSide,
      emissive:0x6b96af,emissiveIntensity:.22
    });
    ribbon(68.6,56.5,23.05,68.6,56.5,27.75,clerestoryGlass,'stadium-clerestory-glazing');
    ribbon(68.5,56.4,23.10,68.5,56.4,23.23,lip,'stadium-clerestory-sill');
    ribbon(68.5,56.4,27.55,68.5,56.4,27.69,lip,'stadium-clerestory-header');
    const windowMullionMatrices=[];
    for(let i=0;i<120;i++){
      const a=i*Math.PI*2/120,p=point(a,68.55,56.45,25.36);
      addTransform(windowMullionMatrices,p.x,p.y,p.z,.12,4.36,.14,a);
    }
    const clerestoryMullions=new THREE.InstancedMesh(unitBox,railMat,windowMullionMatrices.length);
    windowMullionMatrices.forEach((m,i)=>clerestoryMullions.setMatrixAt(i,m));
    clerestoryMullions.instanceMatrix.needsUpdate=true;
    clerestoryMullions.name='stadium-clerestory-mullions';g.add(clerestoryMullions);
    lightRing(rx-1.18,rz-1.08,22.55,.08);
    this.exhibitionBounds={halfX:70,halfZ:58,floor:0,ceiling:31};
    const dummy=new THREE.Object3D(),u=new THREE.Vector3(0,1,0),delta=new THREE.Vector3();
    function beamMatrix(a,b,w,d){delta.subVectors(b,a);dummy.position.copy(a).add(b).multiplyScalar(.5);dummy.quaternion.setFromUnitVectors(u,delta.clone().normalize());dummy.scale.set(w,delta.length(),d);dummy.updateMatrix();return dummy.matrix;}
    // Floating metal fins form the kinetic canopy along both exhibition
    // flanks. Closed they fold toward the floor, open they fan outwards.
    // Each pivot is beyond the parked cars and all final car sightlines.
    const bladeGeo=new THREE.BufferGeometry(),bp=[],bi=[],bu=[];
    const edge=[];
    // Tapered, cambered aluminum blades: a real curved surface rather than
    // a rectangular plate. The light follows the moving leading edge.
    for(let j=0;j<=16;j++){
      const t=j/16,z=12.1*t,w=2.68*(1-.90*t**1.6);
      const camber=2.55*Math.sin(t*Math.PI*.88),sweep=2.1*t*t;
      for(const [x,dy] of [[-w,0],[w,0],[-w,-.14],[w,-.14]]){
        bp.push(x+sweep,camber+dy+x*.045*Math.sin(t*Math.PI),z);
        bu.push(x<0?0:1,t);
      }
      edge.push(new THREE.Vector3(-w+sweep,camber-w*.045*Math.sin(t*Math.PI)+.035,z));
      if(j<16){const k=j*4,n=k+4;bi.push(k,k+1,n,k+1,n+1,n,k+2,n+2,k+3,k+3,n+2,n+3,k,n,k+2,k+2,n,n+2,k+1,k+3,n+1,n+1,k+3,n+3);}
    }
    bi.push(0,2,1,1,2,3,64,65,66,65,67,66);
    bladeGeo.setAttribute('position',new THREE.Float32BufferAttribute(bp,3));bladeGeo.setAttribute('uv',new THREE.Float32BufferAttribute(bu,2));bladeGeo.setIndex(bi);bladeGeo.computeVertexNormals();
    const bladeMat=new THREE.MeshStandardMaterial({color:0x667078,metalness:.84,roughness:.24,emissive:0x161c20,emissiveIntensity:.22,side:THREE.DoubleSide});
    const blades=new THREE.InstancedMesh(bladeGeo,bladeMat,20);
    const bladeLight=new THREE.InstancedMesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge),32,.055,6,false),flowMat,20);
    blades.frustumCulled=false;bladeLight.frustumCulled=false;g.add(blades,bladeLight);
    // Stadium roof trusses stay linear and cantilever from each stand. Nothing
    // converges into a central arena crown.
    const haloRibs=new THREE.Group();haloRibs.name='stadium-roof-trusses';g.add(haloRibs);
    const roofBeams=[];
    const beam=(a,b,w=.30,d=.30)=>roofBeams.push(beamMatrix(a,b,w,d).clone());
    const longStep=this.mobile?8:4;
    for(let x=-32;x<=32;x+=longStep){
      beam(new THREE.Vector3(x,29.0,-56),new THREE.Vector3(x,27.9,-37),.34,.34);
      beam(new THREE.Vector3(x,29.0,56),new THREE.Vector3(x,27.9,37),.34,.34);
      if(x<32){
        beam(new THREE.Vector3(x,29.0,-55.6),new THREE.Vector3(x+longStep,27.9,-37.4),.11,.11);
        beam(new THREE.Vector3(x+longStep,29.0,-55.6),new THREE.Vector3(x,27.9,-37.4),.11,.11);
        beam(new THREE.Vector3(x,29.0,55.6),new THREE.Vector3(x+longStep,27.9,37.4),.11,.11);
        beam(new THREE.Vector3(x+longStep,29.0,55.6),new THREE.Vector3(x,27.9,37.4),.11,.11);
      }
    }
    for(let z=-22;z<=22;z+=longStep){
      beam(new THREE.Vector3(-68,29.0,z),new THREE.Vector3(-49.5,27.9,z),.34,.34);
      beam(new THREE.Vector3(68,29.0,z),new THREE.Vector3(49.5,27.9,z),.34,.34);
      if(z<22){
        beam(new THREE.Vector3(-67.6,29.0,z),new THREE.Vector3(-49.9,27.9,z+longStep),.11,.11);
        beam(new THREE.Vector3(-67.6,29.0,z+longStep),new THREE.Vector3(-49.9,27.9,z),.11,.11);
        beam(new THREE.Vector3(67.6,29.0,z),new THREE.Vector3(49.9,27.9,z+longStep),.11,.11);
        beam(new THREE.Vector3(67.6,29.0,z+longStep),new THREE.Vector3(49.9,27.9,z),.11,.11);
      }
    }
    const roofTrusses=new THREE.InstancedMesh(unitBox,alum,roofBeams.length);
    roofBeams.forEach((m,i)=>roofTrusses.setMatrixAt(i,m));roofTrusses.instanceMatrix.needsUpdate=true;haloRibs.add(roofTrusses);
    // LED fascia runs on the four concourse fronts and breaks the darkness like
    // a real stadium ribbon board.
    const ribbonColors=[0x64a7b9,0xc59359,0x9c5d70,0x6e9b78],ribbonMats=[];
    const fasciaLED=[
      [0,12.65,-36.1,62,.74,.10,0],[0,12.65,36.1,62,.74,.10,0],
      [-47.0,12.65,0,.10,.74,34,0],[47.0,12.65,0,.10,.74,34,0]
    ];
    fasciaLED.forEach(([x,y,z,sx,sy,sz],i)=>{
      const mat=new THREE.MeshBasicMaterial({color:ribbonColors[i],transparent:true,opacity:.25,toneMapped:false});ribbonMats.push(mat);
      const ledBar=new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz),mat);ledBar.position.set(x,y,z);haloRibs.add(ledBar);ledBar.name='stadium-led-ribbon';
    });
    const pivot=new THREE.Object3D();
    const update=(elapsed,now,selected,reduced)=>{
      const entrance=elapsed!==null;
      const opening=entrance?cameraEase(clamp((elapsed-1)/2,0,1)):1;
      const pulse=entrance?cameraEase(clamp((elapsed-2.8)/2.0,0,1)):1;
      const focus=selected!==null&&selected!==undefined;
      const t=reduced?0:now*.001;
      const scroll=!entrance&&!focus&&this.overview&&!reduced?this.scrollProgress:0;
      const scrollWave=Math.sin(Math.PI*scroll);
      phaseU.value=entrance?elapsed*4.0:focus?selected*.65+Math.sin(t*.8)*.4:t*.25+scroll*7.2;
      strengthU.value=entrance?.09+.91*cameraEase(clamp((elapsed-.7)/2.25,0,1)):focus?.85:.36+.22*scrollWave;
      apertureU.value=entrance?cameraEase(clamp((elapsed-2.8)/.4,0,1))*(1-cameraEase(clamp((elapsed-5.0)/.9,0,1))):0;
      floorPulseU.value=entrance?clamp((elapsed-2.8)/2.4,0,1):0;
      floorFX.visible=apertureU.value>.005;
      for(let c=0;c<4;c++){
        const chapter=[0,2,3,1][c];
        const level=entrance?cinemaEase(clamp((elapsed-3-chapter*.43)/.54,0,1)):focus?(clusterOf(selected)===c?1:.3):1;
        islandLevels[c].value=level;
        islandOutlineMats[c].color.copy(darkBronze).lerp(litBronze,level*.65);
        const q=islandCurves[c].getPointAt((t*.026+c*.235)%1);
        islandGlints[c].position.set(q.x,.055,q.z);
      }
      const glintTarget=(!entrance&&!focus&&this.overview&&!reduced) ? .34 : 0;
      islandGlintMat.opacity+=(glintTarget-islandGlintMat.opacity)*.045;
      const idleCenter=!entrance&&!focus&&this.overview&&!reduced;
      const centerWave=.5+.5*Math.sin(t*.9);
      idlePulse.visible=false;
      idlePulseMat.opacity=idleCenter ? .055+.055*(1-centerWave) : 0;
      idlePulse.scale.setScalar(1+.12*centerWave);
      centerWell.visible=false;
      centerWellMat.opacity=entrance?0:focus?.065:.145+.035*centerWave+.10*scrollWave;
      for(let i=0;i<seamMats.length;i++){
        const wave=.5+.5*Math.sin(t*.72+i*1.35);
        const chase=Math.max(0,1-Math.abs(scroll-(i+.5)/4)*4);
        seamMats[i].opacity=0;
      }
      for(let c=0;c<galleryGlowMats.length;c++){
        const chapter=[0,2,3,1][c];
        const intro=entrance?cameraEase(clamp((elapsed-2.9-chapter*.28)/.85,0,1)):1;
        const selectedCluster=focus&&clusterOf(selected)===c;
        const breathe=reduced?0:(.5+.5*Math.sin(t*.42+c*1.7));
        const scrollBand=Math.max(0,1-Math.abs(scroll-(c+.5)/4)*3.2);
        galleryGlowMats[c].opacity=entrance?.075*intro:focus?(selectedCluster?.14:.032):.092+.028*breathe+.11*scrollBand*scrollWave;
      }
      // Manufacturer reliefs wake with the gallery rather than behaving like
      // advertising screens. Scroll reveals the current sector; selection
      // resolves one wordmark while the rest recede into brushed metal.
      for(let i=0;i<brandMarks.length;i++){
        const intro=entrance?cameraEase(clamp((elapsed-2.65-bayRevealOrder(i)*.045)/1.15,0,1)):1;
        const sector=brandSectorByVehicle[i] ?? clusterOf(i);
        const scrollBand=Math.max(0,1-Math.abs(scroll-(sector+.5)/4)*3.6);
        const selectedMark=focus&&selected===i;
        const target=entrance?.07+.16*intro:focus?(selectedMark?.94:.07):.18+.30*scrollBand*scrollWave;
        const subTarget=entrance?.03+.06*intro:focus?(selectedMark?.32:.025):.07+.08*scrollBand*scrollWave;
        brandMarks[i].opacity+=(target-brandMarks[i].opacity)*.08;
        brandModelMarks[i].opacity+=(subTarget-brandModelMarks[i].opacity)*.08;
        const lift=selectedMark?.018:scrollBand*.006*scrollWave;
        brandPanels[i].scale.setScalar(1+lift);
      }
      haloRibs.rotation.set(0,0,0);
      ribbonMats.forEach((mat,i)=>{mat.opacity=entrance?.11+.16*pulse:.18+.13*scrollWave+.025*Math.sin(t*.55+i*1.7);});
      if(entrance)for(let j=0;j<20;j++){
        const side=j<10?1:-1,i=j%10;
        const local=entrance?cinemaEase(clamp((elapsed-.84-Math.abs(i-4.5)*.115)/1.67,0,1)):1;
        const idle=reduced||entrance||focus?0:Math.sin(t*.36+i*.37)*.035;
        // In the closed state blades arch inwards. Open they rotate above
        // the concourse, clearing the entire display and crane trajectory.
        pivot.position.set((i-4.5)*6.2,10.4,side*20.5);
        pivot.rotation.set(-.14-local*1.57+idle,side===1?Math.PI:0,(i-4.5)*.018*(1-local),'YXZ');
        pivot.updateMatrix();blades.setMatrixAt(j,pivot.matrix);bladeLight.setMatrixAt(j,pivot.matrix);
      }
      if(entrance){blades.instanceMatrix.needsUpdate=true;bladeLight.instanceMatrix.needsUpdate=true;}
      // The kinetic fins are the reveal mechanism. Once the collection settles
      // into overview, remove the foreground blades from the sightline so the
      // pavilion reads as a gallery rather than a mechanical barrier.
      const showFins=false;
      blades.visible=showFins;bladeLight.visible=showFins;
      return {phase:entrance?(elapsed<1?'closed':elapsed<3?'reveal':elapsed<5?'light-flow':'all-16'):focus?'focus':'idle',open:opening,pulse,elapsed:elapsed??7};
    };
    this.kineticUpdate=update;
    this.kinetic=update(null,0,null,true);
  }
  buildStudio() {
    // The detail room is a separate architectural set, sharing the renderer
    // and original GLB. Its walls are outside every allowed orbit radius.
    const g = this.studioGroup = new THREE.Group();
    this.studioRadius = 13.2;
    const wall = new THREE.MeshStandardMaterial({ color:0x22292d, emissive:0x151a1d, emissiveIntensity:.6, roughness:.86, metalness:.17, side:THREE.BackSide });
    const floor = new THREE.MeshStandardMaterial({ map:marbleTexture('#1c2228','rgba(180,180,170,.25)',[5,5]), color:0x657078, roughness:.66, metalness:.22 });
    const trim = new THREE.MeshStandardMaterial({color:0x51483b,emissive:0x271d13,emissiveIntensity:.38,roughness:.43,metalness:.55});
    const light = new THREE.MeshBasicMaterial({color:0xcdb38b});
    const frame = new THREE.MeshStandardMaterial({color:0x252c32,emissive:0x14191d,emissiveIntensity:.48,roughness:.62,metalness:.25});
    const dark = new THREE.MeshStandardMaterial({color:0x151b20,roughness:.8,metalness:.12});
    // Textured, indirectly lit architectural panels. A baked wash provides
    // stable photographic-looking illumination at every orbit angle without
    // increasing the number of scene lights or tracking the camera.
    const panelTex = canvasTexture(512,(ctx,s)=>{
      ctx.fillStyle='#30363a';ctx.fillRect(0,0,s,s);
      let seed=193;const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
      for(let i=0;i<16000;i++){
        const x=rnd()*s,y=rnd()*s;ctx.fillStyle=i%2?'rgba(205,207,198,.025)':'rgba(0,0,0,.035)';ctx.fillRect(x,y,1+rnd()*2,1+rnd()*2);
      }
      for(let i=0;i<26;i++){
        ctx.strokeStyle='rgba(185,181,168,.045)';ctx.lineWidth=.5+rnd()*1.2;ctx.beginPath();let x=rnd()*s,y=rnd()*s;ctx.moveTo(x,y);
        for(let j=0;j<5;j++){x+=(rnd()-.5)*s*.35;y+=(rnd()-.4)*s*.27;ctx.lineTo(x,y);}ctx.stroke();
      }
      const wash=ctx.createRadialGradient(s*.5,s*.05,0,s*.5,s*.25,s*.84);wash.addColorStop(0,'rgba(218,187,144,.68)');wash.addColorStop(.32,'rgba(165,137,106,.40)');wash.addColorStop(1,'rgba(165,137,106,0)');ctx.fillStyle=wash;ctx.fillRect(0,0,s,s);
      const low=ctx.createLinearGradient(0,s*.68,0,s);low.addColorStop(0,'rgba(0,0,0,0)');low.addColorStop(1,'rgba(0,0,0,.38)');ctx.fillStyle=low;ctx.fillRect(0,0,s,s);
    });
    const panel = new THREE.MeshBasicMaterial({map:panelTex,toneMapped:false});
    const finMat = new THREE.MeshStandardMaterial({color:0x414344,emissive:0x211d17,emissiveIntensity:.36,roughness:.44,metalness:.65});
    const finEdge = new THREE.MeshBasicMaterial({color:0x86745a,toneMapped:false});
    const room = new THREE.Mesh(new THREE.CylinderGeometry(this.studioRadius,this.studioRadius,7.6,64,1,true),wall); room.position.y=3.8; g.add(room);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(this.studioRadius,64),floor); ground.rotation.x=-Math.PI/2; ground.position.y=-.14;g.add(ground);
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(3.35,3.48,.14,96),floor);podium.position.y=-.07;g.add(podium);
    const podiumEdge = new THREE.Mesh(new THREE.TorusGeometry(3.42,.022,6,96),trim);podiumEdge.rotation.x=Math.PI/2;podiumEdge.position.y=-.055;g.add(podiumEdge);
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(3.34,64),floorDecal(new THREE.ShadowMaterial({opacity:.42}))); shadow.rotation.x=-Math.PI/2;shadow.position.y=.004;shadow.receiveShadow=true; shadow.renderOrder=2;g.add(shadow);
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(5.8,5.8),floorDecal(new THREE.MeshBasicMaterial({map:radialTexture('rgba(0,0,0,.65)','rgba(0,0,0,0)')}))); contact.rotation.x=-Math.PI/2;contact.position.y=.009;g.add(contact);
    // Twelve fixed architectural recesses with depth, thick pilasters, dark
    // fluted sides and concealed overhead light. There are no moving props.
    const slots=12, moduleW=5.9, radius=12.42;
    const place=(mesh,a,x,y,z)=>{mesh.position.set(Math.cos(a)*x+Math.sin(a)*z,y,-Math.sin(a)*x+Math.cos(a)*z);mesh.rotation.y=a;g.add(mesh);};
    const box=(w,h,d,mat,a,x,y,z)=>place(new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat),a,x,y,z);
    for(let i=0;i<slots;i++){
      const a=i*Math.PI*2/slots;
      box(moduleW,6.65,.22,frame,a,0,3.37,radius+.14);
      const inset = new THREE.Mesh(new THREE.PlaneGeometry(4.72,5.17),panel);
      place(inset,a,0,3.47,radius-.005);inset.rotation.y+=Math.PI;
      for(const side of [-1,1]){
        box(.31,6.78,.56,trim,a,side*2.69,3.39,radius-.16);
        for(let j=0;j<3;j++) box(.065,5.25,.10,dark,a,side*(2.24+j*.13),3.45,radius-.20);
      }
      box(5.10,.35,.54,frame,a,0,6.29,radius-.14);
      box(4.55,.065,.10,light,a,0,6.07,radius-.43);
      box(5.10,.22,.37,dark,a,0,.78,radius-.10);
      // Alternate stone display bays with sculpted, brushed-metal fins. Their
      // differing depths give the orbit genuine parallax instead of a flat
      // repeating cylinder; leave the fixed brand panel unobstructed.
      if(i%3===1){
        for(let j=0;j<9;j++){
          const depth=.17+.22*Math.sin(Math.PI*j/8);
          box(.28,4.80,depth,finMat,a,(j-4)*.49,3.33,radius-.08-depth/2);
          box(.024,4.80,.024,finEdge,a,(j-4)*.49-.13,3.33,radius-.095-depth);
        }
      }
    }
    // Architectural soffit and base molding stay outside camera clearance.
    for(const y of [.24,6.72]){
      const ring=new THREE.Mesh(new THREE.TorusGeometry(12.48,.11,6,96),trim);ring.rotation.x=Math.PI/2;ring.position.y=y;g.add(ring);
    }
    // Single fixed wall-mounted mark, readable only from its front face.
    this.studioMark=new THREE.Mesh(new THREE.PlaneGeometry(5.6,1.1),new THREE.MeshBasicMaterial({map:textTexture('VÉLANCE',{size:512,font:'500 92px Georgia, serif',metallic:true}),transparent:true,depthWrite:false}));
    this.studioMark.position.set(0,3.65,-radius+.045);this.studioMark.scale.setScalar(.74);g.add(this.studioMark);
    g.visible=false;this.scene.add(g);
  }
  // Nested reflection renders during compilation would force synchronous builds.
  patchReflector() {
    const base = this.refl.reflector;
    const update = base.updateBefore.bind(base);
    base.updateBefore = frame => {
      if (this.renderer._precompilationState) return false;
      if (!this.reflectOn) { this.reflectorDraws = 0; return; }
      // A static viewpoint reuses the previous mirror pass at half rate; any
      // camera move, fade or flight refreshes it every frame at full quality.
      // WebGL2 compiles mirror variants lazily per program, so there the pass
      // must keep running every frame to spread those builds across parks.
      if (this.backend !== 'webgpu') {
        const before0 = this.renderer.info.render.drawCalls;
        const result0 = update(frame);
        this.reflectorDraws = this.renderer.info.render.drawCalls - before0;
        return result0;
      }
      const c = this.camera, sig = this.reflCam;
      const moved = !sig || this.reflDirty || !!this.flight || this.fades.size > 0 ||
        Math.abs(c.position.x - sig[0]) + Math.abs(c.position.y - sig[1]) + Math.abs(c.position.z - sig[2]) > 1e-4 ||
        Math.abs(c.quaternion.x - sig[3]) + Math.abs(c.quaternion.y - sig[4]) + Math.abs(c.quaternion.z - sig[5]) + Math.abs(c.quaternion.w - sig[6]) > 1e-5;
      if (moved) {
        this.reflSkip = false; this.reflDirty = false;
        this.reflCam = [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w];
      } else if ((this.reflSkip = !this.reflSkip)) { this.reflectorDraws = 0; return; }
      const before = this.renderer.info.render.drawCalls;
      const result = update(frame);
      this.reflectorDraws = this.renderer.info.render.drawCalls - before;
      return result;
    };
  }

  // Light visibility changes rebuild lit pipelines; switch intensities instead.
  buildLights() {
    // Real stadiums mix cool roof floodlights with warmer hospitality/concourse
    // light. The split gives the architecture color separation without adding
    // a large number of expensive local lights.
    this.scene.add(new THREE.HemisphereLight(0xdceeff, 0xc8bda7, .95));
    this.spots = [];
    // Mobile fragments pay for every light in the scene: four travelling spots
    // cover the visible neighbourhood instead of eight fixed ones.
    const spotCount = this.leanArchitecture ? 1 : 2;
    for (let k = 0; k < spotCount; k++) {
      const spot = new THREE.SpotLight(0xe6f3ff, 118, 0, .66, .55, 1.8);
      spot.userData.gp = new THREE.Vector3(); spot.userData.gt = new THREE.Vector3();
      this.scene.add(spot, spot.target);
      this.spots.push(spot);
    }
    this.spotRow = -1;
    this.layoutSpots(this.row);
    this.keyShadow = new THREE.SpotLight(0xfff0dc, 0, 0, .6, .5, 1.8);
    this.keyShadow.castShadow = !this.smoothWebKit;
    const shadow = this.keyShadow.shadow;
    shadow.mapSize.set(this.mobile ? 256 : 1024, this.mobile ? 256 : 1024);
    shadow.bias = -.0004;
    shadow.radius = this.studioQuality ? 1.8 : 3;
    shadow.camera.near = 1; shadow.camera.far = 14;
    shadow.autoUpdate = false;
    this.scene.add(this.keyShadow, this.keyShadow.target);
    const fill = new THREE.DirectionalLight(0xffedcf, 2.65);
    fill.name='15:00 sunlight';fill.position.copy(AFTERNOON_SUN).multiplyScalar(92); this.scene.add(fill);
    // Desktop-only static roof/structure shadow. The map is generated once,
    // not every frame while the camera drives. Mobile uses the baked floor
    // mask and retains the existing small selected-car shadow map.
    if(!this.leanArchitecture&&this.backend==='webgpu'){
      fill.castShadow=true;const sh=fill.shadow;sh.mapSize.set(1024,1024);
      Object.assign(sh.camera,{left:-70,right:70,top:70,bottom:-70,near:1,far:180});sh.camera.updateProjectionMatrix();
      sh.normalBias=.065;sh.bias=-.00018;sh.radius=2;sh.autoUpdate=false;sh.needsUpdate=true;
      this.overviewGallery.traverse(n=>{if(!n.isMesh)return;const name=n.name||'';
        if(/stadium-(cantilever-roof|corner-roof$|roof-coffers|retaining-wall|concourse-columns|corner-supports|treads|corner-terraces)/.test(name))n.castShadow=true;
        if(!n.material?.transparent&&!/glint|glow|shadow|light|ribbon|flood|crest|route/.test(name))n.receiveShadow=true;
      });
      this.sunShadow=fill;
    }
    // Overview trades the bay spots for two directionals: the aerial map view
    // stays cheap enough to pan at full frame rate.
    const oKey = new THREE.DirectionalLight(0xffead2, 0); oKey.position.set(6, 14, 8); oKey.userData.on = .42;
    const oFill = new THREE.DirectionalLight(0xaed1e7, 0); oFill.position.set(-8, 10, -6); oFill.userData.on = .38;
    this.overviewLights = [oFill];
    this.scene.add(oFill);
  }
  // Eight spotlights are reused for whichever row is on screen, keeping the
  // per-fragment light count constant now that both rows hold machines.
  // Mobile keeps four and slides them with the focus (eased in the loop).
  layoutSpots(row) {
    const lo = row * this.perRow, hi = lo + this.perRow - 1;
    const center = clamp(this.mode==='selected'?this.selected:this.focus, lo, hi);
    if (this.spotRow === row && this.spotCenter === center) return;
    this.spotRow = row; this.spotCenter = center;
    const inward = row === 0 ? 1 : -1;
    for (let k = 0; k < this.spots.length; k++) {
      const i = clamp(center + (k===0?0:(center===hi?-1:1)),lo,hi);
      const spot = this.spots[k];
      const first = spot.userData.bay === undefined;
      spot.userData.bay = i;
      spot.userData.gp.set(bayX(i), CEIL_Y - .25, carZ(i) + inward * 1.45);
      spot.userData.gt.set(bayX(i), 0, carZ(i));
      if (first) { spot.position.copy(spot.userData.gp); spot.target.position.copy(spot.userData.gt); }
    }
  }
  rowBounds(row = this.row) { const lo = row * this.perRow; return [lo, lo + this.perRow - 1]; }
  refreshShadow() { if(this.mode==='selected'&&!this.smoothWebKit)this.keyShadow.shadow.needsUpdate = true; this.reflDirty = true; }

  /* Drifting ground smoke + volumetric light shafts + dust in the beam. */
  buildAtmosphere() {
    const S = this.scene;
    this.smoke = [];
    const smokeTex = smokeTexture();
    const count = this.mobile ? 4 : 10;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, color: 0xcfd4da, opacity: (.1 + (i % 4) * .03) * K_SMOKE });
      mat.rotation = (i * .7) % 6.28;
      const sp = new THREE.Sprite(mat);
      const x = -HALL_W / 2 + 4 + i * (HALL_W - 8) / Math.max(1, count - 1);
      sp.position.set(x, .7 + (i % 3) * .5, (i % 2 ? -2.2 : 2.2));
      const sc = 7 + (i % 3) * 3;
      sp.scale.set(sc, sc * .55, 1);
      sp.userData = { x, phase: i * 1.3, speed: .12 + (i % 5) * .03, base: mat.opacity };
      S.add(sp); this.smoke.push(sp);
    }
    this.shafts = [];
    const shaftTex = shaftTexture();
    const shaftGeo = new THREE.CylinderGeometry(.35, 2.3, CEIL_Y - .4, 12, 1, true);
    for (let i = 0; i < this.homeCount; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: shaftTex, transparent: true, opacity: .16 * K_ADD, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const cone = new THREE.Mesh(shaftGeo, mat);
      cone.position.set(bayX(i), (CEIL_Y - .4) / 2 + .1, carZ(i));
      cone.renderOrder = 6;
      S.add(cone); this.shafts.push(cone);
    }
    // Dust motes: one instanced draw of soft round sprites, animated on the GPU
    // (WebGPU point primitives are fixed at one pixel).
    const N = this.mobile ? 48 : 140;
    const seeds = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) seeds.set([(Math.random() - .5) * 3, Math.random() * 4, (Math.random() - .5) * 3, i], i * 4);
    const seed = instancedBufferAttribute(new THREE.InstancedBufferAttribute(seeds, 4));
    this.uMoteTime = uniform(0);
    const t = this.uMoteTime;
    const mat = new THREE.PointsNodeMaterial({ color: 0xdbe4e8, size: .035, transparent: true, opacity: .42 * K_ADD, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    mat.positionNode = vec3(seed.x.sub(t.mul(.6).add(seed.w).cos().mul(.05 / .6)), seed.y.add(t.mul(.12)).mod(4.2), seed.z);
    mat.opacityNode = materialOpacity.mul(smoothstep(.15, .5, uv().sub(.5).length()).oneMinus());
    this.motes = new THREE.Sprite(mat);
    this.motes.count = N;
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 7;
    S.add(this.motes);

    // Overview dressing: a neutral titanium sweep moves through the polished
    // floor while the champagne hover ring remains the only warm interaction cue.
    const sweepTex = canvasTexture(256, (ctx, s) => {
      const g = ctx.createLinearGradient(0, 0, s, 0);
      g.addColorStop(0, 'rgba(214,225,231,0)');
      g.addColorStop(.36, 'rgba(214,225,231,.04)');
      g.addColorStop(.5, 'rgba(236,242,245,.30)');
      g.addColorStop(.64, 'rgba(214,225,231,.04)');
      g.addColorStop(1, 'rgba(214,225,231,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    });
    this.ovSweep = new THREE.Mesh(new THREE.PlaneGeometry(10, 39), new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.ovSweep.rotation.set(-Math.PI/2,0,-.06); this.ovSweep.position.y = .012; this.ovSweep.renderOrder = 3;
    this.ovSweep.visible = false; S.add(this.ovSweep);
    this.ovHoverRing = new THREE.Mesh(new THREE.RingGeometry(2.5, 2.62, 64), new THREE.MeshBasicMaterial({ color: 0xe6cba0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.ovHoverRing.rotation.x = -Math.PI / 2; this.ovHoverRing.position.y = .02; this.ovHoverRing.renderOrder = 5;
    this.ovHoverRing.visible = false; S.add(this.ovHoverRing);
  }
  updateAtmosphere(now, dt) {
    const on = !this.overview || this.cinema;
    const t = now / 1000;
    for (const sp of this.smoke) {
      sp.visible = false;
      if (this.reduced) continue;
      const u = sp.userData;
      sp.position.x = u.x + Math.sin(t * u.speed + u.phase) * 1.6;
      sp.material.rotation += dt * .02;
      sp.material.opacity = u.base * (this.overview ? .55 : 1) * (1 + Math.sin(t * .3 + u.phase) * .3);
    }
    for (let i = 0; i < this.shafts.length; i++) {
      const cone = this.shafts[i];
      const focused = i === this.focus && this.mode === 'home' && !this.overview;
      const target = K_ADD * (this.cinema ? .34 * this.bayLightLevel(i) : !on ? 0 : this.mode === 'selected' ? (i === this.selected ? .22 : .05) : focused ? .26 : .1);
      cone.material.opacity += (target - cone.material.opacity) * Math.min(1, dt * 4);
      cone.visible = false;
    }
    this.motes.visible = false;
    this.motes.position.set(bayX(this.focus), 0, carZ(this.focus));
    if (!this.reduced && this.motes.visible) this.uMoteTime.value = t;
  }

  /* Selected-machine stage dressing: neutral studio wash plus one restrained
   * metallic ring; keep the vehicle and surrounding pavilion visually dominant. */
  buildDetailSet() {
    const g=new THREE.Group();
    // A soft floor wash, thin luminous rim and no floating walls or scenery
    // between the vehicle and the other fifteen parked exhibits.
    const tex=radialTexture('rgba(214,225,231,.32)','rgba(214,225,231,0)');
    const glow=new THREE.Mesh(new THREE.PlaneGeometry(8.2,8.2),new THREE.MeshBasicMaterial({map:tex,color:0xe2e9ed,transparent:true,opacity:.48*K_ADD,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.rotation.x=-Math.PI/2;glow.position.y=.065;g.add(glow);
    const ring=new THREE.Mesh(new THREE.RingGeometry(2.94,2.98,128),new THREE.MeshBasicMaterial({color:0xdce4e8,transparent:true,opacity:.72*K_ADD,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,toneMapped:false}));
    ring.rotation.x=-Math.PI/2;ring.position.y=.071;g.add(ring);
    g.visible=false;this.detailSet=g;this.scene.add(g);
  }
  placeDetailSet() {
    if(!this.detailSet)return;
    this.detailSet.position.set(0,0,0);this.detailSet.rotation.set(0,0,0);this.detailSet.visible=true;
  }

  /* ------------------------------------------------------------ pipelines */
  // Compilation runs share renderer state and must remain serialized.
  compile(root, prepare) {
    const run = async () => {
      if (this.disposed||this.gpuUnavailable) return;
      const restore = prepare();
      // compileAsync awaits pipeline preparation before its scene traversal;
      // restoring culling immediately skipped the very meshes being warmed.
      try { await this.renderer.compileAsync(root, this.camera, this.scene); }
      finally { restore(); }
    };
    return (this.compileQueue = this.compileQueue.then(run, run));
  }
  warmScene() {
    if(this.mobile){
      // Only warm visible shaders on phones. The desktop one-time warm-up
      // compiles hidden stadium/studio variants that a phone may never see,
      // extending first entry while Safari is already CPU-bound.
      return this.compile(this.scene,()=>()=>{});
    }
    return this.compile(this.scene, () => {
      const hidden = [this.detailSet, this.studioGroup, this.overviewApron, ...this.contacts].filter(o => !o.visible);
      for (const o of hidden) o.visible = true;
      const restoreCulling = cullOff(this.scene);
      return () => { for (const o of hidden) o.visible = false; restoreCulling(); };
    });
  }

  buildLabels() {
    this.labelHost.innerHTML = '';
    for (let i = 0; i < this.homeCount; i++) {
      const v = this.vehicles[i];
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'bay-label'; el.dataset.index = i;
      el.setAttribute('aria-label', `View bay ${i + 1}: ${v.make} ${v.name}`);
      el.innerHTML = `<span class="bay-label-no">${String(i + 1).padStart(2, '0')}</span><strong>${v.make} <em>${v.name}</em></strong><span class="bay-label-tag">${v.tag}</span><span class="bay-label-cta">VIEW THIS MACHINE ↗</span>`;
      this.inputLifetime.listen(el, 'click', () => {
        if (performance.now() < this.suppressUntil || this.dragged) return;
        if (this.mode !== 'home' || this.cinema || this.returning) return;
        this.onSelect(i);
      });
      this.labelHost.appendChild(el);
      this.labels.push(el);
    }
    // The portrait overview cannot fit sixteen model names next to the cars.
    // Keep numbered scene controls and provide a full collection picker that
    // reaches every vehicle, even while its model is still being prepared.
    const picker = document.createElement('div');
    picker.className = 'overview-picker'; picker.hidden = true;
    this.inputLifetime.listen(picker, 'keydown', e => { if (e.target.matches('select')) e.stopPropagation(); });
    const model = document.createElement('select');
    model.setAttribute('aria-label', 'Choose a vehicle from all sixteen bays');
    for (const [i, v] of this.vehicles.entries()) {
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = `${String(i + 1).padStart(2, '0')} · ${v.make} ${v.name}`;
      model.append(option);
    }
    model.value = String(this.focus);
    const view = document.createElement('button');
    view.type = 'button'; view.textContent = 'VIEW ↗';
    view.setAttribute('aria-label', 'View chosen vehicle');
    this.inputLifetime.listen(view, 'click', () => {
      if (this.mode === 'home' && this.overview && !this.cinema && !this.returning) this.onSelect(Number(model.value));
    });
    picker.append(model, view); this.stage.append(picker);
    this.overviewPicker = picker; this.overviewChoice = model;
  }

  /* ------------------------------------------------------------- loading */
  /* Only two compressed downloads are prefetched. Decode one GLB at a time;
     never keep an entire queue of parsed scenes/decoded textures. */
  motionBusy(){
    const now=performance.now();
    return !!this.flight||!!this.drag?.moved||now<this.scrollMotionUntil+550||
      (this.controls?.enabled&&now-this.lastOrbitAt<650)||
      (this.overview&&Math.abs(this.ovTarget-this.ovPan)>.015);
  }
  foregroundGallery(index){
    // Selection is urgent, as is the very first Gallery model. The staged
    // 16-car opening is the one special case where reveal waits for assets.
    return (this.mode==='selected'&&index===this.selected)||
      (!this.initialReady&&index===this.focus)||this.cinema;
  }
  backgroundRelevant(index){
    if(!this.scrollOverviewActive||this.mode!=='home')return true;
    const chapter=chapterAt(this.scrollProgress);
    return chapter===0||Math.floor(index/4)+1===chapter;
  }
  async backgroundIdle(index){
    while(!this.disposed){
      if(!this.backgroundRelevant(index))return false;
      if(this.mode==='selected'&&index!==this.selected){
        // A newly selected car missing its Gallery GLB must jump the queue.
        // Once its model is loaded, leave unrelated models paused until Back.
        if(!this.cars.has(this.selected)&&this.queued.has(this.selected))return false;
      }else if(this.foregroundGallery(index))return true;
      if(this.mode==='home'&&!this.motionBusy()&&!document.hidden&&!document.body.classList.contains('gate-open')){
        await new Promise(resolve=>{
          if(typeof requestIdleCallback==='function')requestIdleCallback(resolve,{timeout:140});
          else setTimeout(resolve,35);
        });
        if(this.mode==='home'&&!this.motionBusy())return true;
      }
      this.backgroundIdleDeferrals++;
      await new Promise(resolve=>setTimeout(resolve,85));
    }
    return false;
  }
  async detailIdle(index){
    while(!this.disposed&&this.mode==='selected'&&this.selected===index){
      // Don't decode/compile/upload the high-detail mesh while the lens is
      // moving. Manual rotation takes priority; AUTO starts after Detail.
      if(!this.flight&&performance.now()-this.lastOrbitAt>650&&!document.hidden){
        await new Promise(resolve=>{
          if(typeof requestIdleCallback==='function')requestIdleCallback(resolve,{timeout:140});
          else setTimeout(resolve,35);
        });
        if(!this.flight&&performance.now()-this.lastOrbitAt>650)return true;
      }
      this.detailIdleDeferrals++;
      await new Promise(resolve=>setTimeout(resolve,85));
    }
    return false;
  }
  async acquireDL() { while (this.dlActive >= this.dlLimit) await new Promise(r => this.dlWaiters.push(r)); this.dlActive++;this.downloadPeak=Math.max(this.downloadPeak,this.dlActive); }
  releaseDL() { this.dlActive--; (this.dlWaiters.shift() || (() => {}))(); if(!this.disposed)queueMicrotask(()=>this.prefetchAhead()); }
  evictBuffer(index){
    this.bufferControllers.get(index)?.abort();
    this.bufferControllers.delete(index);
    this.buffers.delete(index);
  }
  prefetch(index, required=false) {
    index %= this.vehicles.length;
    if (this.disposed||this.gpuUnavailable||this.cars.has(index)) return false;
    if (this.buffers.has(index)) return true;
    if(this.buffers.size>=this.bufferLimit){
      if(!required)return false;
      // Reservations for future bays are speculative, not asset failures.
      // The active car always takes priority; evict a distant reservation.
      const victim=[...this.buffers.keys()].reverse().find(i=>i!==this.activeLoad);
      if(victim===undefined)return false;
      this.evictBuffer(victim);
    }
    const vehicle = this.vehicles[index];
    const controller = new AbortController(); this.dlControllers.add(controller);this.bufferControllers.set(index,controller);
    const task = (async () => {
      await this.acquireDL();
      try {
        const url = galleryURL(vehicle.file, location.href);
        return await acquireGalleryBuffer({seed:this.entranceSeed,index,url,signal:controller.signal});
      } finally {
        this.dlControllers.delete(controller);
        if(this.bufferControllers.get(index)===controller)this.bufferControllers.delete(index);
        this.releaseDL();
      }
    })();
    task.catch(() => {});
    this.buffers.set(index, task);this.prefetchPeak=Math.max(this.prefetchPeak,this.buffers.size);
    return true;
  }
  prefetchAhead(){
    if(this.disposed||!this.loading||this.activeLoad===null||!this.buffers.has(this.activeLoad))return;
    if(this.motionBusy()&&!this.cinema)return;
    for(const i of this.queue){
      if(this.buffers.size>=this.bufferLimit||this.dlActive>=this.dlLimit||this.dlWaiters.length)break;
      if(i!==this.activeLoad&&!this.cars.has(i)&&!this.buffers.has(i))this.prefetch(i);
    }
  }
  prioritize(index) {
    index %= this.vehicles.length;
    this.markMobileUsed(index);
    if (this.cars.has(index) || this.activeLoad === index || this.disposed) return;
    this.loadFailures.delete(index);
    this.queue = this.queue.filter(i => i !== index);
    this.queue.unshift(index); this.queued.add(index);
    this.runQueue();this.prefetchAhead();
  }
  sortQueue() { const col = this.focus % this.vehicles.length; this.queue.sort((a, b) => Math.abs(a - col) - Math.abs(b - col)); }
  enqueueAround(center) {
    center %= this.vehicles.length;
    // Explicit full-gallery gesture only. Never call this at initial boot.
    const order = loadOrder(center, this.vehicles.length, { all: true });
    for (const i of order) if (!this.cars.has(i) && i !== this.activeLoad && !this.queued.has(i)) { this.queue.push(i); this.queued.add(i); }
    this.runQueue();
  }
  enqueueChapter(chapter){
    if(chapter<1||chapter>4||this.mode!=='home')return;
    // Cancel stale pending chapter work. A visitor who swipes from origins to
    // future should not wait for twelve invisible models to decode first.
    this.queue=this.queue.filter(i=>Math.floor(i/4)+1===chapter);
    this.queued=new Set(this.queue);
    for(const i of [...this.buffers.keys()])
      if(i!==this.activeLoad&&!this.queued.has(i))this.evictBuffer(i);
    // Demand only the four cars actually featured by the current story beat.
    for(let i=(chapter-1)*4;i<chapter*4;i++){
      if(!this.cars.has(i)&&i!==this.activeLoad&&!this.queued.has(i)){
        this.queue.push(i);this.queued.add(i);
      }
    }
    this.runQueue();
  }
  prepareEntrance() {
    if (this.entrancePrepared || this.disposed) return;
    this.entrancePrepared = true;
    this.revealOrder = Array.from({ length: this.vehicles.length }, (_, i) => i).sort((a, b) => bayRevealOrder(a) - bayRevealOrder(b));
    if(this.progressiveEntrance){
      // Enter with the focused car, never block on 16 pipeline builds.
      this.prioritize(this.focus);
      return;
    }
    this.queue = this.revealOrder.filter(i => !this.cars.has(i) && i !== this.activeLoad);
    this.queued = new Set(this.queue);
    this.runQueue();
  }
  runQueue() {
    if (this.loading || this.disposed) return this.queueTask;
    this.queueTask = this.drainQueue();
    return this.queueTask;
  }
  async drainQueue() {
    this.loading = true;
    try {
      while (this.queue.length) {
        if (this.disposed||this.gpuUnavailable) return;
        const index = this.queue.shift(); this.queued.delete(index);
        if (this.cars.has(index)) continue;
        this.activeLoad = index;
        this.loadFailures.delete(index);
        this.labels[index].classList.remove('is-error');
        const vehicle = this.vehicles[index];
        const started = performance.now();
        let holder=null,rawScene=null;
        try {
          if(!await this.backgroundIdle(index)){
            if(!this.disposed&&this.backgroundRelevant(index)&&!this.queued.has(index)&&!this.cars.has(index)){
              this.queue.push(index);this.queued.add(index);
            }
            continue;
          }
          if(!this.prefetch(index,true)&&!this.buffers.has(index)){
            if(!this.queued.has(index)){this.queue.unshift(index);this.queued.add(index);}
            await new Promise(resolve=>setTimeout(resolve,50));
            continue;
          }
          this.prefetchAhead();
          const phase={};let phaseAt=performance.now();
          const buffer = await this.buffers.get(index);phase.wait=performance.now()-phaseAt;
          // Retain the active reservation until the iteration finally releases it.
          if (this.disposed||this.gpuUnavailable) return;
          if(!await this.backgroundIdle(index)){
            if(this.backgroundRelevant(index)&&!this.queued.has(index)){this.queue.push(index);this.queued.add(index);}
            continue;
          }
          phaseAt=performance.now();rawScene=(await this.loader.parseAsync(buffer,new URL('./assets/models/gallery/',location.href).href)).scene;phase.decode=performance.now()-phaseAt;
          if(this.disposed||this.gpuUnavailable)return;
          if(!await this.backgroundIdle(index)){
            if(this.backgroundRelevant(index)&&!this.queued.has(index)){this.queue.push(index);this.queued.add(index);}
            continue;
          }
          phaseAt=performance.now();holder=this.prepareModel(rawScene,index,'gallery');phase.prepare=performance.now()-phaseAt;
          if(this.privateAssetPack&&this.smoothWebKit&&!this.mobile){await this.attachOverviewLOD(holder,vehicle);if(this.disposed||this.gpuUnavailable)return;}
          if(this.drive?.index===index)prepareWheelRig(holder,vehicle);
          const casts = this.mode === 'selected' && index === this.selected;
          holder.traverse(n => { if (n.isMesh) n.castShadow = casts; });
          // Never compile a new machine mid-drag: the pipeline build would
          // hitch the very motion the visitor is steering.
          if(!await this.backgroundIdle(index)){
            if(this.backgroundRelevant(index)&&!this.queued.has(index)){this.queue.push(index);this.queued.add(index);}
            continue;
          }
          if (this.disposed||this.gpuUnavailable) return;
          phaseAt=performance.now();await this.compile(holder, () => {
            const restore=cullOff(holder),lod=holder.userData.overviewLOD;
            if(lod)lod.visible=true;
            return ()=>{restore();if(lod)lod.visible=false;};
          });phase.compile=performance.now()-phaseAt;
          if(this.gpuUnavailable)return;
          if(!await this.backgroundIdle(index)){
            if(this.backgroundRelevant(index)&&!this.queued.has(index)){this.queue.push(index);this.queued.add(index);}
            continue;
          }
          if (this.disposed||this.gpuUnavailable) return;
          if (this.mode === 'selected' && index !== this.selected) { this.setCarAlpha(holder, 1); holder.visible = true; }
          holder.traverse(n => { if (n.isMesh) n.castShadow = this.mode === 'selected' && index === this.selected; });
          // Home culling never renders distant cars, so their textures would
          // all lazy-upload in one stall the first time overview reveals them.
          phaseAt=performance.now();this.uploadModel(holder);phase.upload=performance.now()-phaseAt;
          if (this.cinema) holder.visible = false;
          this.scene.add(holder);
          this.cars.set(index, holder);
          this.markMobileUsed(index);
          if(this.drive?.index===index)this.updateDrivePose(this.drive.progress);
          // On-demand selection may precede this Gallery asset. Keep the
          // compact Gallery load first, then schedule the heavy Detail tier;
          // otherwise both downloads compete and the camera stares at an
          // empty numbered bay while waiting for its first real model.
          // Detail decode/compile begins after the hero flight has landed.
          this.installDetail();
          this.parked++;
          this.contacts[index].visible = true;
          const ph = this.placeholders.get(index);
          if (ph) ph.userData.dying = true;
          this.refreshShadow();
          this.loadPhaseTimes[vehicle.id]=phase;this.loadTimes[vehicle.id] = Math.round(performance.now() - started);
          this.labels[index].classList.add('is-loaded');
          this.onProgress(this.parked, this.vehicles.length, index);
          if (!this.initialReady) { this.initialReady = true; this.onReady(); }
          this.scheduleMobileTrim();
        } catch (err) {
          if (!this.disposed&&!this.gpuUnavailable) { this.loadFailures.add(index); this.labels[index].classList.add('is-error'); this.onError(index, err.message || String(err)); }
        } finally {
          try{
            if(holder&&holder!==this.cars.get(index)&&holder!==this.detailResident?.gallery)disposeModel(holder);
            else if(!holder&&rawScene)disposeModel(rawScene);
          }catch(error){if(!this.gpuUnavailable)console.warn('[VÉLANCE / BAY] Model cleanup failed:',error);}
          this.buffers.delete(index);
          this.activeLoad = null;
        }
      }
    } finally {
      this.loading = false;
      if (!this.disposed && this.queue.length) queueMicrotask(() => this.runQueue());
    }
  }
  prepareModel(scene,index,tier){
    const vehicle=this.vehicles[index],holder=normalise(scene,vehicle);
    holder.rotation.y+=carYaw(index)+(NOSE_BACK.has(vehicle.id)?Math.PI:0);
    holder.position.set(bayX(index),0,carZ(index));
    const decode=scene.userData.velancePositionDecode;
    if(decode!==undefined){
      const allowed=tier==='gallery'||(tier==='detail'&&this.assetTier==='mobile');
      if(!allowed||!Number.isFinite(decode?.scale)||decode.scale<=0||!Array.isArray(decode.offset)||decode.offset.length!==3||!decode.offset.every(Number.isFinite))throw new Error('Invalid Gallery/mobile position decode');
      holder.userData.positionDecode=decode;
    }
    holder.userData.index=index;holder.userData.tier=tier;
    this.finishMaterials(holder);this.collectPaint(holder);
    this.applyPaint(holder,this.paintChoice.get(index));
    holder.userData.index=index;holder.userData.tier=tier;holder.userData.triangles=0;
    holder.traverse(n=>{if(n.isMesh){holder.userData.triangles+=(n.geometry.index?.count??n.geometry.attributes.position.count)/3;if(this.sunShadow)n.receiveShadow=true;}});
    return holder;
  }
  async attachOverviewLOD(holder,vehicle){
    const controller=new AbortController();this.dlControllers.add(controller);
    let model=null;
    try{
      const url=new URL(`./assets/models/gallery/overview-${vehicle.file}`,location.href);
      const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw Error('LOD HTTP '+response.status);
      model=(await this.loader.parseAsync(await response.arrayBuffer(),new URL('./assets/models/gallery/',location.href).href)).scene;
      if(this.disposed||this.gpuUnavailable){disposeModel(model);return;}
      // Same source coordinates as the Gallery GLB; preserve its exact pivot,
      // normalization and wheel-on-floor placement. The original remains first.
      const original=holder.children[0];model.position.copy(original.position);model.quaternion.copy(original.quaternion);model.scale.copy(original.scale);
      model.name='parked-overview-lod';model.visible=false;
      model.traverse(n=>{if(n.isMesh){n.castShadow=false;n.receiveShadow=false;}});
      holder.add(model);holder.userData.overviewLOD=model;holder.userData.fullGallery=original;
    }catch(error){if(model)disposeModel(model);if(!controller.signal.aborted&&!this.disposed)console.warn('[VÉLANCE] overview LOD fallback:',vehicle.id,error.message);}
    finally{this.dlControllers.delete(controller);}
  }
  updateOverviewLODs(){
    let count=0;
    for(const [i,car] of this.cars){
      const u=car.userData,lod=u.overviewLOD,full=u.fullGallery;if(!lod||!full)continue;
      // Keep real, full meshes on every active or customised vehicle. A
      // hysteresis band avoids toggling representations near a camera cut.
      const distance=this.camera.position.distanceTo(car.position);
      const parked=this.mode==='home'&&this.overview&&!this.returning&&!this.cinema&&!u.wheelRig&&!this.paintChoice.get(i);
      const use=parked&&distance>(lod.visible?13:15);
      full.visible=!use;lod.visible=use;if(use&&car.visible)count++;
    }
    this.activeOverviewLODs=count;
  }
  uploadModel(holder){for(const t of modelResources(holder).textures)if(!this.uploaded.has(t)){this.renderer.initTexture?.(t);this.uploaded.add(t);}}
  requestDetail(index){
    this.cancelDetail();const epoch=this.detailEpoch,controller=new AbortController();this.detailAbort=controller;
    const current=()=>!this.disposed&&!this.gpuUnavailable&&epoch===this.detailEpoch&&this.mode==='selected'&&this.selected===index;
    // Wait for older canceled decodes to finish before starting another high
    // tier. Abort fetch immediately, release a late parse deterministically.
    const run=async()=>{
      if(!current())return;
      let raw=null,holder=null,retained=false;
      try{
        // Private visual QA: pilot/v2 retain their original two-car scope;
        // fleet mode replaces Detail for all 16 without touching Gallery.
        const qualitySelection=this.carQuality;
        const pilotName=index===0?'01-bugatti-tourbillon-pbr-pilot.glb':index===5?'06-mercedes-amg-one-pbr-pilot.glb':null;
        const v2Name=index===0?'01-bugatti-tourbillon-photoreal-v2.glb':index===5?'06-mercedes-amg-one-photoreal-v2.glb':null;
        const adaptiveMobile=this.assetTier==='mobile'&&this.privateAssetPack;
        const detailName=adaptiveMobile?`mobile-${String(index+1).padStart(2,'0')}-${this.vehicles[index].id}.glb`:qualitySelection==='fleet'?FLEET_DETAIL_FILES[index]:qualitySelection==='v2'&&v2Name?v2Name:qualitySelection==='pilot'&&pilotName?pilotName:this.vehicles[index].file;
        const folder=adaptiveMobile?'mobile-detail':this.assetTier==='mobile'?'gallery':'detail';
        const url=new URL(`./assets/models/${folder}/${encodeURIComponent(detailName)}`,location.href);
        const res=await fetch(url,{signal:controller.signal,cache:'force-cache'});
        if(!res.ok)throw new Error(`HTTP ${res.status}`);
        const buffer=await res.arrayBuffer();if(!current())return;
        if(!await this.detailIdle(index)||!current())return;
        const gltf=await this.loader.parseAsync(buffer,new URL(`./assets/models/${folder}/`,location.href).href);
        raw=gltf.scene;
        // The premium Valkyrie retains a door animation. Its unposed root puts
        // the door meshes below ground and shifts normalization of the wheels.
        // Sample its authored initial pose (matches the static Gallery/mobile
        // assets) once; no persistent animation mixer or frame work is needed.
        if(this.vehicles[index].id==='valkyrie'&&gltf.animations.length){
          const mixer=new THREE.AnimationMixer(raw);
          mixer.clipAction(gltf.animations[0]).play();
          mixer.setTime(0);raw.updateMatrixWorld(true);
        }
        if(!current())return;
        if(!await this.detailIdle(index)||!current())return;
        holder=this.prepareModel(raw,index,'detail');
        prepareWheelRig(holder,this.vehicles[index]);
        holder.traverse(n=>{if(n.isMesh)n.castShadow=true;});
        if(!await this.detailIdle(index)||!current())return;
        await this.compile(holder,()=>cullOff(holder));if(!current())return;
        if(!await this.detailIdle(index)||!current())return;
        this.uploadModel(holder);if(!current())return;
        this.pendingDetail={index,holder};retained=true;this.installDetail();
        if(current()&&!this.mobile)this.setAutoShot(true);
      }catch(error){if(current()){this.onDetailError(index,error.message||String(error));if(!this.mobile)this.setAutoShot(true);}}
      finally{if(!retained)disposeModel(holder||raw);if(this.detailAbort===controller)this.detailAbort=null;}
    };
    this.detailTask=this.detailTask.then(run,run);
  }
  installDetail(){
    const pending=this.pendingDetail;
    if(!pending||!this.studioActive||this.mode!=='selected'||this.selected!==pending.index||!this.cars.has(pending.index))return;
    const {index,holder}=pending,gallery=this.cars.get(index);
    this.pendingDetail=null;gallery.removeFromParent();
    holder.position.copy(gallery.position);holder.rotation.copy(gallery.rotation);
    if(this.drive)copyWheelPhase(gallery,holder);
    holder.visible=true;this.applyPaint(holder,this.paintChoice.get(index));this.setCarAlpha(holder,1);
    this.scene.add(holder);this.cars.set(index,holder);this.detailResident={index,holder,gallery};
    this.refreshShadow();this.onDetailReady(index);
  }
  cancelDetail(){
    this.detailEpoch++;this.detailAbort?.abort();this.detailAbort=null;
    if(this.pendingDetail){disposeModel(this.pendingDetail.holder);this.pendingDetail=null;}
  }
  releaseDetail(){
    const d=this.detailResident;if(!d)return;
    this.detailResident=null;const visible=d.holder.visible;
    this.cars.set(d.index,d.gallery);d.gallery.visible=visible;
    d.gallery.position.copy(d.holder.position);d.gallery.rotation.copy(d.holder.rotation);
    this.applyPaint(d.gallery,this.paintChoice.get(d.index));this.setCarAlpha(d.gallery,1);
    d.gallery.traverse(n=>{if(n.isMesh)n.castShadow=false;});
    if(!this.disposed)this.scene.add(d.gallery);
    disposeModel(d.holder);
  }
  /* Glossy showroom paint: clearcoat on body materials, stronger env response
   * on metals/chrome, anisotropic filtering on every texture. */
  finishMaterials(holder) {
    // Preserve grazing-angle body decals/paint when the selected car fills
    // the screen; distant Gallery textures can use the cheaper 4x sampling.
    const aniso = Math.min(this.mobile?(holder.userData.tier==='detail'?8:4):this.studioQuality?16:8, this.renderer.getMaxAnisotropy());
    const swapped = new Map();
    const fadeMats = new Set(), opaqueMeshes = [], cutoutMeshes = [];
    holder.traverse(n => {
      if (!n.isMesh) return;
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      mats.forEach((mat, mi) => {
        if (!mat) return;
        let m = swapped.get(mat);
        if (!m) { m = this.tuneMaterial(mat, holder.userData.index, holder.userData.tier); swapped.set(mat, m); fadeMats.add(m); }
        if (m !== mat) { if (Array.isArray(n.material)) n.material[mi] = m; else n.material = m; }
        this.tagPaint(m);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'clearcoatNormalMap']) {
          const tex=m[key];
          if (!tex) continue;
          tex.anisotropy = aniso;
          if(this.studioQuality&&tex.isTexture&&!tex.isCompressedTexture&&!tex.isVideoTexture){
            tex.magFilter=THREE.LinearFilter;
            tex.minFilter=THREE.LinearMipmapLinearFilter;
            tex.generateMipmaps=true;
            tex.needsUpdate=true;
          }
        }
      });
      const m = Array.isArray(n.material) ? n.material[0] : n.material;
      if (m.alphaTest > 0) cutoutMeshes.push(n);
      else if (!m.transparent) opaqueMeshes.push(n);
    });
    Object.assign(holder.userData, { fadeMats: [...fadeMats], opaqueMeshes, cutoutMeshes });
  }
  /* Whole-car fade: opaque parts blend at renderOrder 10 so they composite over
   * the decals with depth intact (no x-ray); cutouts switch at the midpoint. */
  setCarAlpha(car, alpha) {
    const u = car.userData;
    u.displayAlpha = alpha;
    for (const m of u.fadeMats) m.opacity = m.userData.baseOpacity * alpha;
    const order = alpha < .999 ? 10 : 0;
    for (const n of u.opaqueMeshes) n.renderOrder = order;
    for (const n of u.cutoutMeshes) n.visible = !n.userData.velanceWheelHidden && alpha > .5;
  }
  tuneMaterial(mat, index=null, tier=null) {
    const name = (mat.name || '').toLowerCase();
    // 765LT: three overlapping transparent source layers created a pale grey
    // windshield even after the first two were adjusted in Blender. Match the
    // verified studio smoked-glass finish, only for isolated fleet Detail.
    if(index===13&&tier==='detail'&&this.carQuality==='fleet'&&
       (name==='material.001'||name==='material.006'||name==='material.010')){
      mat.color.setRGB(.014,.019,.025);
      mat.metalness=.07;
      mat.roughness=.10;
      mat.transmission=0;
      mat.opacity=1;
      mat.transparent=false;
      mat.clearcoat=.87;
      mat.clearcoatRoughness=.075;
      mat.envMapIntensity=.59;
      return mat;
    }
    // The Aventador's source glTF marks its front glazing as bright glass;
    // with no reliable cabin lighting the live stadium displayed a solid
    // white windscreen. Keep a low-roughness smoke reflection in fleet Detail.
    if(index===8&&tier==='detail'&&this.carQuality==='fleet'&&
       (name==='glass'||name==='glass.front')){
      mat.color.setRGB(.010,.015,.022);
      mat.metalness=.06;mat.roughness=.11;
      mat.transmission=0;mat.opacity=1;mat.transparent=false;
      mat.clearcoat=.94;mat.clearcoatRoughness=.055;
      mat.envMapIntensity=.68;
      return mat;
    }
    // The Bugatti source contains no lit interior below its windscreen. A
    // transmitting glass shader displays the bright stage as a flat rectangle.
    // The dark reflective sample was selected from four real WebGPU captures.
    if(index===0&&tier==='detail'&&['v2','fleet'].includes(this.carQuality)&&name==='glassmtl'){
      mat.color.set('#070b13');
      mat.metalness=.08;
      mat.roughness=.085;
      mat.transmission=0;
      mat.clearcoat=1;
      mat.clearcoatRoughness=.035;
      mat.opacity=1;
      mat.transparent=false;
      mat.envMapIntensity=.60;
      return mat;
    }
    // AMG ONE's source model has no credible cockpit under the main windshield.
    // Its original dark tint looks more plausible in live WebGPU/WebGL2 than a
    // bright transmitted sky grey. Restrict this to isolated v2/fleet Detail.
    if(index===5&&tier==='detail'&&['v2','fleet'].includes(this.carQuality)&&(name==='window_1'||name==='window_b')){
      mat.color.setRGB(.009,.014,.021);
      mat.metalness=.07;
      mat.roughness=.085;
      mat.transmission=0;
      mat.clearcoat=.96;
      mat.clearcoatRoughness=.055;
      mat.opacity=1;
      mat.transparent=false;
      mat.envMapIntensity=1.35;
      return mat;
    }
    // A single transmitting Gallery windshield triggers an opaque-scene
    // prepass for every car and the entire stadium. Use alpha glazing at
    // Gallery distance and on phones; preserve the premium desktop Detail.
    if(mat.transmission>0&&(tier==='gallery'||this.mobile||this.smoothWebKit)){
      const transmission=mat.transmission;
      mat.transmission=0;mat.transparent=true;mat.depthWrite=false;mat.forceSinglePass=true;
      mat.opacity=Math.min(mat.opacity,clamp(1-transmission*.68,.24,.82));
      mat.envMapIntensity=this.mobile?.85:1.05;
      return mat;
    }
    if(tier==='gallery'||this.smoothWebKit){
      // Keep authored base/normal/roughness/metalness maps. The additional
      // physical lobes cost disproportionately at Gallery screen size.
      if(mat.isMeshPhysicalMaterial){mat.clearcoat=0;mat.sheen=0;mat.iridescence=0;mat.anisotropy=0;mat.dispersion=0;}
      mat.envMapIntensity=1.05;
      if(mat.transparent)mat.forceSinglePass=true;
      return mat;
    }
    if (/glass|window|light|lamp|emissive|tyre|tire|rubber|tread/.test(name) || mat.transmission > 0 || mat.opacity < .99) {
      mat.envMapIntensity = /glass|window/.test(name) ? (this.studioQuality?1.18:1.0) : (this.studioQuality?.9:.8);
      return mat;
    }
    // Leave physically authored trim and carbon alone; only broaden paint
    // highlights, keeping existing roughness textures and the base colour.
    const trim = /wheel|carbon|interior|intor|seat|engine|brake|caliper|calliper|disk|mirror|grill|badge|plate|speaker|susp|chrome/.test(name);
    const paint = !trim && (/paint|carpaint|body_color|coloured|_spec_|siny/.test(name) || (!mat.map && mat.roughness <= .28));
    if (paint) {
      let m = mat;
      if (!mat.isMeshPhysicalMaterial) {
        m = new THREE.MeshPhysicalMaterial({
          color: mat.color, map: mat.map, metalness: mat.metalness, roughness: mat.roughness,
          normalMap: mat.normalMap, normalScale: mat.normalScale, roughnessMap: mat.roughnessMap, metalnessMap: mat.metalnessMap,
          aoMap: mat.aoMap, aoMapIntensity: mat.aoMapIntensity, emissive: mat.emissive, emissiveMap: mat.emissiveMap, emissiveIntensity: mat.emissiveIntensity,
          alphaMap: mat.alphaMap, vertexColors: mat.vertexColors, flatShading: mat.flatShading,
          side: mat.side, transparent: mat.transparent, opacity: mat.opacity, alphaTest: mat.alphaTest, depthWrite: mat.depthWrite
        });
        m.name = mat.name;
      }
      m.clearcoat = Math.max(m.clearcoat || 0, this.studioQuality?.97:.94);
      m.clearcoatRoughness = this.studioQuality
        ? clamp(m.clearcoatRoughness||.07,.045,.085)
        : Math.max(m.clearcoatRoughness || 0, .12);
      if (!m.roughnessMap) m.roughness = this.studioQuality
        ? clamp(m.roughness ?? .16,.10,.24)
        : Math.max(m.roughness ?? .16,.16);
      m.envMapIntensity = this.studioQuality?1.30:1.1;
      return m;
    }
    mat.envMapIntensity = mat.metalness > .6 && mat.roughness < .45 ? (this.studioQuality?1.18:1.05) : (this.studioQuality?.9:.8);
    return mat;
  }
  /* Body-finish configurator: remember which materials carry the exterior
   * paint so a swatch can retint them without touching glass/trim/rubber. */
  tagPaint(m) {
    if (m.userData.isPaint) return;
    const name = (m.name || '').toLowerCase();
    if (/glass|window|light|lamp|rubber|tire|tyre|wheel|carbon|interior|intor|seat|engine|brake|caliper|calliper|disk|mirror|grill|badge|plate|speaker|susp|chrome/.test(name)) return;
    const chroma = Math.max(m.color.r, m.color.g, m.color.b) - Math.min(m.color.r, m.color.g, m.color.b);
    if (/paint|carpaint|body_color|coloured/.test(name) || (!m.map && chroma > .12)) {
      m.userData.isPaint = true;
      m.userData.baseColor = m.color.clone();
      m.userData.baseMap = m.map || null;
    }
  }
  collectPaint(holder) {
    const tris = new Map();
    holder.traverse(n => {
      if (!n.isMesh) return;
      const g = n.geometry;
      const count = (g.index ? g.index.count : g.attributes.position.count) / 3;
      for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
        if (m) tris.set(m, (tris.get(m) || 0) + count);
      }
    });
    let paint = [...tris.keys()].filter(m => m.userData.isPaint);
    // Keep only substantial panels: tiny saturated badges/calipers must not retint.
    const total = [...tris.values()].reduce((a, b) => a + b, 0);
    const min = Math.max(1500, total * .02);
    paint = paint.filter(m => (tris.get(m) || 0) >= min);
    if (!paint.length) {
      const skip = /glass|window|light|lamp|rubber|tire|tyre|wheel|carbon|interior|engine|brake|disk|mirror|grill|badge|plate|speaker|susp/;
      const ranked = [...tris.entries()]
        .filter(([m]) => !skip.test((m.name || '').toLowerCase()) && !m.transparent)
        .sort((a, b) => b[1] - a[1]);
      if (ranked.length) {
        const m = ranked[0][0];
        m.userData.isPaint = true;
        m.userData.baseColor = m.color.clone();
        m.userData.baseMap = m.map || null;
        paint = [m];
      }
    }
    if(holder.userData.tier==='gallery'||this.smoothWebKit){
      holder.userData.paintMats=paint;
      for(const m of holder.userData.fadeMats)fadeReady(m);
      return;
    }
    const converted = new Map(paint.map(m => {
      const decode=holder.userData.positionDecode;
      const finish = createCarPaintMaterial(m, {
        coordinateScale: holder.scale.x*(decode?.scale??1),
        coordinateOffset: decode?decode.offset.map(v=>v*holder.scale.x):[0,0,0]
      });
      // The shader factory defaults to a very sharp .06 clearcoat. Broaden
      // this lobe locally for the showroom; keep the standalone package intact.
      finish.clearcoatRoughness = this.studioQuality
        ? clamp(m.clearcoatRoughness||.07,.045,.085)
        : Math.max(m.clearcoatRoughness || 0,.12);
      if (!finish.roughnessMap) finish.roughness = this.studioQuality
        ? clamp(finish.roughness ?? .16,.10,.24)
        : Math.max(finish.roughness ?? .16,.16);
      finish.envMapIntensity = this.studioQuality ? Math.max(1.20,Math.min(finish.envMapIntensity ?? 1,1.30)) : Math.min(finish.envMapIntensity ?? 1, 1.1);
      return [m, finish];
    }));
    holder.traverse(n => { if (n.isMesh && converted.has(n.material)) n.material = converted.get(n.material); });
    holder.userData.paintMats = [...converted.values()];
    holder.userData.fadeMats = holder.userData.fadeMats.map(m => converted.get(m) || m);
    for (const m of holder.userData.fadeMats) fadeReady(m);
  }
  applyPaint(holder, hex) {
    for (const m of holder.userData.paintMats || []) {
      if (hex) {
        // Baked base-color textures would multiply the chosen finish away.
        if (m.map) { m.map = null; m.needsUpdate = true; }
        m.color.set(hex);
      } else {
        if (m.userData.baseMap && !m.map) { m.map = m.userData.baseMap; m.needsUpdate = true; }
        m.color.copy(m.userData.baseColor);
      }
    }
    holder.userData.paint = hex || null;
  }
  setPaint(index, hex) {
    this.paintChoice.set(index, hex || null);
    const car = this.cars.get(index);
    if (car) this.applyPaint(car, hex || null);
    return !!car;
  }
  getPaint(index) { return this.paintChoice.get(index) || null; }
  makePlaceholder(i) {
    const existing=this.placeholders.get(i);
    if(existing){
      existing.userData.dying=false;
      existing.material.opacity=.45;
      existing.visible=true;
      return;
    }
    if(!this.placeholderGeo)this.placeholderGeo=silhouetteGeometry();
    const v=this.vehicles[i];
    const mat=new THREE.MeshStandardMaterial({color:0x161d25,metalness:.75,roughness:.3,transparent:true,opacity:.45,envMapIntensity:.5,depthWrite:false});
    const m=new THREE.Mesh(this.placeholderGeo,mat);
    m.position.set(bayX(i),0,carZ(i));
    m.rotation.y=carYaw(i)+(NOSE_BACK.has(v.id)?Math.PI:0);
    m.renderOrder=1;m.userData.index=i;
    this.scene.add(m);this.placeholders.set(i,m);
  }
  buildPlaceholders() {
    this.placeholderGeo=silhouetteGeometry();
    for(let i=0;i<this.homeCount;i++)this.makePlaceholder(i);
  }
  markMobileUsed(index) {
    if(this.mobile&&index!=null)this.mobileLastUsed.set(index,++this.mobileUseClock);
  }
  scheduleMobileTrim() {
    if(!this.mobile||this.disposed||this.cars.size<=MOBILE_GALLERY_RESIDENT_LIMIT)return;
    clearTimeout(this.mobileTrimTimer);
    this.mobileTrimTimer=setTimeout(()=>this.trimMobileGallery(),1150);
  }
  trimMobileGallery() {
    this.mobileTrimTimer=null;
    if(this.disposed||this.gpuUnavailable||!this.mobile||this.cars.size<=MOBILE_GALLERY_RESIDENT_LIMIT)return;
    // Do not destroy GPU attributes while the camera, shader compiler or
    // Detail replacement might still be referencing them.
    if(this.mode!=='home'||this.cinema||this.flight||this.returning||this.loading||this.motionBusy()){
      this.scheduleMobileTrim();return;
    }
    const protectedIndices=new Set([this.focus,this.selected,this.activeLoad,this.drive?.index]);
    const victims=mobileEvictionOrder([...this.cars.keys()],this.mobileLastUsed,protectedIndices);
    for(const i of victims){
      const car=this.cars.get(i);
      if(!car||car===this.detailResident?.holder||car===this.detailResident?.gallery)continue;
      this.cars.delete(i);this.mobileLastUsed.delete(i);
      car.removeFromParent();this.parked=Math.max(0,this.parked-1);
      this.contacts[i].visible=false;
      this.labels[i].classList.remove('is-loaded');
      this.makePlaceholder(i);
      // Leave two frames between detaching and releasing GPU buffers. The
      // model cannot be in a subsequent render list after it is detached.
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        try{disposeModel(car);}catch(error){
          if(!this.disposed&&!this.gpuUnavailable)console.warn('[VÉLANCE / MOBILE] Eviction cleanup:',error);
        }
      }));
    }
  }
  scheduleMobileResolution(detail) {
    if(!this.mobile||this.disposed)return;
    this.mobileVisualPhase=detail?'detail':'home';
    clearTimeout(this.mobileQualityTimer);
    this.mobileQualityTimer=setTimeout(()=>{
      this.mobileQualityTimer=null;
      if(this.disposed||this.gpuUnavailable)return;
      if(this.flight||this.returning||this.motionBusy()||document.hidden){
        this.scheduleMobileResolution(this.mobileVisualPhase==='detail');return;
      }
      const w=Math.max(1,this.stage.clientWidth),h=Math.max(1,this.stage.clientHeight);
      const plan=mobileCanvasPlan({width:w,height:h,devicePixelRatio,eco:this.mobileEco,detail:this.mobileVisualPhase==='detail'});
      if(Math.abs(plan.pixelRatio*this.motionScale-this.pixelRatio)<.04)return;
      this.pixelBudget=plan.pixelBudget;
      this.basePixelRatio=plan.pixelRatio;
      this.maxPixelRatio=plan.maxRatio;
      this.pixelRatio=Math.max(.75,Math.floor(plan.pixelRatio*this.motionScale*100)/100);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.lastSize.pr=0;
      this.resize();
    },750);
  }

  /* --------------------------------------------------------------- input */
  bindInput() {
    const stage = this.stage;
    const listen = (type, handler, options) => this.inputLifetime.listen(stage, type, handler, options);
    listen('pointerdown', e => {
      if (this.mode !== 'home' || this.cinema || this.returning || e.target.closest('button,.overview-picker') || e.button !== 0) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, initial: this.position, base: Math.round(this.position), initialPan: this.ovPan, moved: false, lastVal: this.overview ? this.ovPan : this.position, lastT: performance.now(), vel: 0 };
      this.dragged = false; stage.style.cursor = '';
    });
    listen('pointermove', e => {
      const p = this.drag;
      if (!p || p.id !== e.pointerId || this.mode !== 'home' || this.cinema) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.moved && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) { this.drag = null; return; }
      if (!p.moved && Math.abs(dx) < 8) return;
      if (!p.moved) { p.moved = true; this.dragged = true; stage.classList.add('dragging'); try { stage.setPointerCapture(e.pointerId); } catch {} }
      const now = performance.now();
      const dtp = Math.max(.001, (now - p.lastT) / 1000);
      if (this.overview) {
        const span = this.mobile ? 90 : 150;
        const target = clamp(p.initialPan - dx / span, -this.ovLimit, this.ovLimit);
        p.vel = p.vel * .7 + ((target - p.lastVal) / dtp) * .3;
        p.lastVal = target; this.ovTarget = target;
      } else {
        // One car per gesture: ease toward the neighbour, then hard-stop (detent).
        // The rear row faces the opposite way, so screen-left is index+1 there.
        const span = this.mobile ? 150 : 200;
        const dir = this.row === 1 ? -1 : 1;
        const [lo, hi] = this.rowBounds();
        const pos = clamp(p.base + clamp(-dx * dir / span, -1, 1), lo, hi);
        this.position = pos;
        this.setFocus(Math.round(pos), true);
      }
      p.lastT = now;
    });
    const end = e => {
      const p = this.drag;
      if (!p || e.pointerId !== p.id) return;
      const moved = p.moved; this.drag = null; stage.classList.remove('dragging');
      if (!moved) return;
      this.suppressUntil = performance.now() + 350;
      // Release with momentum: a flick glides onward, then settles to a bay.
      if (this.overview) this.ovTarget = clamp(this.ovTarget + p.vel * .12, -this.ovLimit, this.ovLimit);
      else {
        const [lo, hi] = this.rowBounds();
        this.setFocus(clamp(Math.round(this.position), lo, hi));
        // During drag, focus updates are silent. Commit the settled selection
        // to the UI only once after the gesture ends.
        this.onFocus(this.focus);
      }
      clearTimeout(this.dragResetTimer);
      this.dragResetTimer = setTimeout(() => { this.dragged = false; }, 40);
    };
    listen('pointerup', e => {
      const wasDrag = this.drag?.moved;
      end(e);
      if (!wasDrag && this.mode === 'home' && !this.cinema && !this.returning && !e.target.closest('button,.overview-picker') && performance.now() > this.suppressUntil) {
        const hit = this.pickCar(e.clientX, e.clientY);
        if (hit !== null) this.onSelect(hit);
      }
    });
    listen('pointercancel', end);
    // Overview hover: cheap floor-plane pick (no per-mesh raycast) lights a ring
    // under the pointed bay and glows its label.
    listen('pointermove', e => {
      if (this.mode !== 'home' || !this.overview || this.drag?.moved || e.target.closest('.overview-picker')) return;
      this.ovHover = this.pickBay(e.clientX, e.clientY);
      stage.style.cursor = this.ovHover !== null ? 'pointer' : '';
    });
    listen('pointerleave', () => { this.ovHover = null; stage.style.cursor = ''; });
    listen('dragstart', e => e.preventDefault());
    listen('wheel', e => {
      if (this.mode !== 'home' || this.returning || this.cinema || e.target.closest('.overview-picker') || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (this.overview) { this.ovTarget = clamp(this.ovTarget + (e.deltaX > 0 ? 2.5 : -2.5), -this.ovLimit, this.ovLimit); return; }
      // Touchpad: one car per swipe, then a short lock so it cannot chain.
      const now = performance.now();
      if (now < (this.wheelLock || 0)) return;
      this.wheelLock = now + 420;
      if (e.deltaX > 0) this.next(); else this.prev();
    }, { passive: false });
    this.inputLifetime.listen(window, 'resize', () => this.resize(), { passive: true });
  }
  /* Screen-right / screen-left: the rear row faces the other way, so its
   * index order runs opposite to the front row on screen. */
  // Do not sweep 45 meters across the entire hall when an arrow wraps a row.
  next() { if (this.cinema || this.returning || this.overview || this.mode !== 'home') return; const [lo, hi] = this.rowBounds(); this.setFocus(clamp(this.focus + (this.row === 1 ? -1 : 1), lo, hi)); }
  prev() { if (this.cinema || this.returning || this.overview || this.mode !== 'home') return; const [lo, hi] = this.rowBounds(); this.setFocus(clamp(this.focus + (this.row === 1 ? 1 : -1), lo, hi)); }
  pickCar(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const groups = [...this.cars.values(), ...this.placeholders.values()].filter(o => o.visible);
    const hits = this.raycaster.intersectObjects(groups, true);
    if (!hits.length) return null;
    let node = hits[0].object;
    while (node && node.userData.index === undefined) node = node.parent;
    return node?.userData.index ?? null;
  }
  /* Map a pointer to a bay by intersecting the floor plane (y=0) — far cheaper
   * than raycasting every parked mesh, and exact enough for a hover ring. */
  pickBay(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-4) return null;
    const t = -ray.origin.y / ray.direction.y;
    if (t < 0) return null;
    const x = ray.origin.x + ray.direction.x * t, z = ray.origin.z + ray.direction.z * t;
    // Nearest actual exhibit, rather than the obsolete rectangular bay grid.
    let nearest=null,d2=3.3*3.3;
    for(let i=0;i<this.bayCount;i++){
      const d=(bayX(i)-x)**2+(carZ(i)-z)**2;
      if(d<d2){d2=d;nearest=i;}
    }
    return nearest;
  }
  setFocus(i, silent = false) {
    if (this.returning) return;
    const [lo, hi] = this.rowBounds(rowOf(clamp(i, 0, this.bayCount - 1)));
    const next = clamp(i, lo, hi);
    this.target = next;
    this.row = rowOf(next);
    if (next !== this.focus) { this.focus = next; if (!silent) this.onFocus(next); }
    if (this.reduced) this.position = next;
    // Pointer-drag previews do not trigger expensive downloads until release.
    if (!silent) this.prioritize(next);
  }
  /* Flip between the front and rear gallery with a short crane across the hall. */
  toggleRow() {
    if (this.mode !== 'home' || this.overview || this.flight) return this.row;
    const row = 1 - this.row;
    const index = row * this.perRow + (this.focus % this.perRow);
    this.row = row; this.focus = index; this.target = index; this.position = index;
    this.layoutSpots(row);
    this.prioritize(index);
    const { pos, look } = this.homePose(index);
    this.flight = { t: 0, dur: this.reduced ? 0 : flightSeconds(this.camera.position, pos, FLIGHT_SECONDS.row), fromPos: this.camera.position.clone(), fromLook: this.currentLook(), toPos: pos, toLook: look, done: null };
    this.onFocus(index);
    return row;
  }

  /* ------------------------------------------------------ camera & modes */
  homePose(pos) {
    const rear = Math.round(pos) >= this.perRow;
    const x = bayX(pos);
    const z=carZ(pos);
    return {pos:new THREE.Vector3(x*.76,2.25,0),look:new THREE.Vector3(x,1.02,z)};
  }
  applyHomeCamera() {
    const { pos, look } = this.homePose(this.position);
    this.camera.position.copy(pos); this.camera.lookAt(look);
  }
  overviewPose(fov = this.mobile ? 60 : 50) {
    // Fit the actual rotated exhibit footprints at every supported viewport.
    // Drag now makes a small orbital arc around the collection, not a rail pan.
    const aspect=this.stage.clientWidth/Math.max(1,this.stage.clientHeight)||1;
    const portrait=this.mobile||aspect<1.1;
    this.ovLimit=3.2;
    const yaw=(portrait?-Math.PI*.42:-.038)+this.ovPan*.032;
    const elevation=(portrait?48:30)*Math.PI/180;
    const sy=Math.sin(yaw),cy=Math.cos(yaw),se=Math.sin(elevation),ce=Math.cos(elevation);
    const dir=new THREE.Vector3(sy*ce,se,cy*ce),right=new THREE.Vector3(cy,0,-sy),up=new THREE.Vector3(-sy*se,ce,-cy*se);
    const look=new THREE.Vector3(0,.45,0),tanV=Math.tan(fov*Math.PI/360);
    let dist=portrait?34:44;
    const p=new THREE.Vector3();
    for(let i=0;i<this.bayCount;i++){
      const a=carYaw(i),sa=Math.sin(a),ca=Math.cos(a);
      for(const x of [-1.46,1.46])for(const z of [-2.5,2.5])for(const y of [0,1.75]){
        p.set(bayX(i)+x*ca+z*sa,y-.45,carZ(i)-x*sa+z*ca);
        const depth=p.dot(dir);
        dist=Math.max(dist,depth+Math.abs(p.dot(right))/(tanV*aspect*.87),depth+Math.abs(p.dot(up))/(tanV*.74));
      }
    }
    dist=Math.min(dist+1.0,68);
    return {pos:look.clone().addScaledVector(dir,dist),look};
  }
  applyOverviewCamera() {
    const { pos, look } = this.overviewPose();
    const sp=this.reduced?0:this.scrollProgress;
    // Lift gently while scrolling so the camera clears the spectators and
    // balcony guardrail. The previous -5.6 m drop ended inside upper seats.
    if(sp>0){
      const side=(this.mobile?1.7:3.6)*Math.sin(sp*Math.PI*.82);
      pos.x+=side;
      pos.y+=sp*(this.mobile?.30:2.0);
      pos.z-=sp*(this.mobile?.9:2.0);
      look.x+=side*.24;
      look.y+=sp*.32;
    }
    if(this.grandExhibition && !this.reduced) {
      const shot=exhibitionCamera(sp,{mobile:this.mobile});
      pos.set(...shot.pos);
      look.set(...shot.look);
      // Keep the existing small deliberate drag orbit without breaking the
      // authored scroll camera sequence and without changing car positions.
      pos.x+=this.ovPan*.32;
      look.x+=this.ovPan*.18;
    }
    // Real document scrolling used to update scrollProgress while the engine
    // remained in Home, so none of the chapter cameras actually rendered.
    // Blend the first 7% from the existing bay camera into the opening aerial
    // instead of snapping abruptly when the sticky scroll region starts.
    if(this.scrollOverviewActive&&sp<.075){
      const k=cameraEase(clamp(sp/.075,0,1));
      const home=this.homePose(this.position);
      const destination=pos.clone(),aim=look.clone();
      pos.copy(home.pos).lerp(destination,k);
      look.copy(home.look).lerp(aim,k);
    }
    // Idle cinematic breathing: a slow dolly + lateral sway keeps the aerial
    // alive; it eases out while the visitor pans or a flight is running.
    if (!this.reduced && this.overview && !this.smoothWebKit) {
      const idle = !this.drag?.moved && !this.flight ? 1 : 0;
      this.ovDrift += (idle - this.ovDrift) * .04;
      const t = performance.now() / 1000, k = this.ovDrift;
      pos.x += Math.sin(t * .11) * 1.1 * k;
      pos.y += Math.sin(t * .07) * .5 * k;
      pos.z += Math.cos(t * .09) * .7 * k;
      look.x += Math.sin(t * .11) * .5 * k;
    }
    this.camera.position.copy(pos); this.camera.lookAt(look);
  }
  setScrollProgress(value=0){
    const next=clamp(Number(value)||0,0,1);
    if(Math.abs(next-this.scrollProgress)<.0005&&this.exhibitionChapter!==undefined)return;
    this.scrollProgress=next;
    // The STORY is scroll-driven, not opt-in through the separate ALL 16
    // button. Enter the aerial mode as soon as the document scroll advances,
    // so frame() applies exhibitionCamera instead of overwriting every scroll
    // shot with the static close-up homePose.
    if(this.mode==='home'&&!this.cinema&&!this.returning&&!this.flight){
      if(next>.005&&!this.overview){
        this.scrollOverviewActive=true;
        this.applyOverviewState(true,false);
        // Chapter-specific on-demand loads replace the previous 16-car burst
        // on the very first wheel movement.
      }else if(next<=.003&&this.scrollOverviewActive){
        this.scrollOverviewActive=false;
        this.applyOverviewState(false,false);
      }
    }
    const chapter=chapterAt(next);
    if(this.exhibitionChapter!==chapter){
      this.exhibitionChapter=chapter;
      if(this.mode==='home')this.enqueueChapter(chapter);
      this.stage.dispatchEvent(new CustomEvent('velance:exhibition-chapter',{
        detail:{index:chapter,chapter:EXHIBITION_CHAPTERS[chapter]}
      }));
    }
    this.grandExhibition?.update({progress:next,selected:this.mode==='selected'?this.selected:null,reduced:this.reduced});
    this.scrollMotionUntil=performance.now()+180;
    this.stage.style.setProperty('--showroom-scroll',next.toFixed(4));
    this.stage.style.setProperty('--showroom-scan-x',(8+84*next).toFixed(2)+'%');
    this.stage.style.setProperty('--showroom-effect-opacity','0');
  }
  applyOverviewState(on, resize = true) {
    this.overview = on;
    this.stage.classList.toggle('is-overview', on);
    if (on) {
      this.ovOpenAt = performance.now();
      if (!this.returning && this.overviewChoice) this.overviewChoice.value = String(this.focus);
    } else this.ovHover = null;
    this.ovSweep.visible = on;
    this.ceilGroup.visible = false;
    this.southGroup.visible = false;
    if (this.refl) {
      this.reflectOn = !on;
      this.uVeil.value = on ? 1 : .78;
      if (on) this.uReflect.value = 0;
    }
    this.scene.fog.density = on ? FOG_OVERVIEW : FOG_HOME;
    // Overview must reveal every bay: undo the home neighbourhood culling so
    // distant machines are not left hidden when the aerial view opens.
    if (on) {
      for (const [i, car] of this.cars) if (!this.fades.has(i)) car.visible = true;
      for (const [i, ph] of this.placeholders) if (!this.fades.has(i)) ph.visible = !this.cars.has(i);
    }
    if (resize) this.resize();
    this.reflDirty = true;
    if (!on) { this.ovPan = 0; this.ovTarget = 0; }
    this.onOverview(on);
  }
  toggleOverview() {
    if (this.mode !== 'home' || this.returning || this.flight?.cinema) return;
    const on = !this.overview;
    this.scrollOverviewActive=false;
    this.applyOverviewState(on, false);
    if (on&&!this.mobile) this.enqueueAround(this.focus);
    const to = on ? this.overviewPose() : this.homePose(this.position);
    this.flight = { t: 0, dur: this.reduced ? 0 : flightSeconds(this.camera.position, to.pos, FLIGHT_SECONDS.overview), fromPos: this.camera.position.clone(), fromLook: this.currentLook(), toPos: to.pos, toLook: to.look, done: null };
  }
  heroYaw(index) {
    return (this.drive?.index===index?this.drive.route.sample(1).yaw:carYaw(index))+(this.mobile?.77:.58)*(bayX(index)<0?-1:1);
  }
  heroPose(index) {
    const look=new THREE.Vector3(0,.78,0);
    const yaw=this.heroYaw(index),dist=this.mobile?9.6:6.6;
    return {look,pos:look.clone().add(new THREE.Vector3(Math.sin(yaw)*dist,1.42,Math.cos(yaw)*dist))};
  }
  setAutoShot(on) {
    this.autoShot = null;
    if (on && !this.mobile && !this.reduced && this.mode === 'selected' && this.studioActive && this.controls?.enabled) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      this.autoShot = { elapsed: 0, yaw: Math.atan2(offset.x, offset.z), radius: Math.hypot(offset.x, offset.z), height: offset.y, direction: this.heroYaw(this.selected) < 0 ? -1 : 1 };
      this.reflectOn = false; this.pendingReflectRestore = 0;
    } else if (this.mode === 'selected' && !this.flight && !this.studioActive) this.pendingReflectRestore = 1.15;
    this.stage.dispatchEvent(new CustomEvent('velance:auto-shot', { detail: !!this.autoShot }));
  }
  advanceAutoShot(dt) {
    const shot = this.autoShot;
    if (!shot || !this.controls?.enabled || !this.cars.has(this.selected)) return;
    shot.elapsed += Math.min(dt, .034);
    // A short settling beat, then a continuous 360-degree track. Vary the
    // radius and elevation slowly instead of spinning the model or hard-cutting.
    const t = Math.max(0, shot.elapsed - 1.25);
    const ramp = 1.1;
    const travel = t < ramp ? t * t / (2 * ramp) : t - ramp / 2;
    const phase = travel * Math.PI * 2 / 14;
    const yaw = shot.yaw + shot.direction * (phase + .16 * Math.sin(phase * 2));
    const amount = (1 - Math.cos(phase)) / 2;
    const radius = shot.radius * (1 - .045 * amount);
    const height = shot.height + (this.mobile ? .35 : .55) * Math.sin(phase) ** 2;
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3(Math.sin(yaw) * radius, height, Math.cos(yaw) * radius));
    this.camera.lookAt(this.controls.target);
  }
  setStudio(on) {
    this.studioActive = on;
    if(this.mobile)this.scheduleMobileResolution(on);
    this.studioGroup.visible = false;
    this.hallArchitecture.visible = true;
    if (on) {
      this.studioGroup.position.set(0,0,0);
      this.overviewApron.visible = true;
      this.reflectOn = false; this.pendingReflectRestore = 0;
      this.detailSet.visible = true;
      for (const car of this.cars.values()){this.setCarAlpha(car,1);car.visible=true;}
      for (const ph of this.placeholders.values()) ph.visible = false;
      this.installDetail();
    } else this.releaseDetail();
    this.refreshShadow();
  }
  studioFade(value) {
    this.studioCurtain.style.opacity = String(clamp(value, 0, 1));
  }
  select(index,hostEl,onReveal=()=>{},onLanded=()=>{}) {
    if(this.mode!=='home'||this.cinema||this.returning)return false;
    let route;
    try{route=this.driveRoutes.get(index)||createCrownRoute(CROWN_POSES,index,carYaw(index),CROWN_WIDTHS);this.driveRoutes.set(index,route);}
    catch(error){console.warn('[VÉLANCE / DRIVE] route unavailable:',error);return false;}
    const wasOverview=this.overview;
    this.selectionOrigin={overview:wasOverview,pan:this.ovPan,focus:this.focus,row:this.row,fov:this.camera.fov};
    this.mode='selected';this.selected=index;this.focus=this.target=this.position=index;this.row=rowOf(index);this.onFocus(index);
    this.markMobileUsed(index);
    this.grandExhibition?.update({progress:this.scrollProgress,selected:index,reduced:this.reduced});
    this.drag=null;this.dragged=false;this.ovHover=null;this.stage.style.cursor='';this.stage.classList.remove('dragging');
    if(this.ovHoverRing){this.ovHoverRing.visible=false;this.ovHoverRing.material.opacity=0;}
    this.fades.clear();this.prioritize(index);
    this.stage.classList.add('is-selected');
    if(this.refl){this.reflectOn=false;this.uReflect.value=0;}
    this.drive={index,route,phase:'waiting',progress:0,origin:this.selectionOrigin,hostEl,onReveal,onLanded};
    const activeCar=this.cars.get(index);if(activeCar?.userData.overviewLOD){activeCar.userData.overviewLOD.visible=false;activeCar.userData.fullGallery.visible=true;}
    prepareWheelRig(activeCar,this.vehicles[index]);
    this.setDrivePhase('waiting');
    this.applyOverviewState(true,false);
    if(this.overviewChoice)this.overviewChoice.value=String(index);
    for(const car of this.cars.values()){this.setCarAlpha(car,1);car.visible=true;}
    for(const [i,ph] of this.placeholders)ph.visible=!this.cars.has(i);
    if(!this.mobile)this.enqueueAround(index);
    // The car must remain parked until the lens has ACQUIRED its real bay.
    // Previously a settled overview began driving from an unrelated camera
    // shot; the lens only caught up after 22% of the route, leaving an empty
    // numbered bay in the user's viewport. Both Home and scroll selection now
    // acquire the same tracking pose before moving any model.
    const to=this.driveTrackingPose(index);
    const begin=()=>this.startDrive(false,0);
    if(this.reduced){this.camera.position.copy(to.pos);this.camera.lookAt(to.look);begin();}
    else {
      const fromPos=this.camera.position.clone(),distance=fromPos.distanceTo(to.pos);
      this.flight={t:0,dur:clamp(distance/13,1.1,3.2),fromPos,fromLook:this.currentLook(),toPos:to.pos,toLook:to.look,acquiring:true,done:begin};
    }
    return true;
  }
  setDrivePhase(phase) {
    if(this.drive)this.drive.phase=phase;
    if(this.grandExhibition)this.grandExhibition.ceremonyOverhead.visible=phase==='arrived'||phase==='approach'||phase==='detail';
    this.stage.dataset.drivePhase=phase;
    const status=this.stage.querySelector('#driveStatus');
    if(status){
      const labels={waiting:'PREPARING THE MACHINE',outbound:'ROLLING TO THE CENTER',arrived:'ARRIVED · CENTRAL STAGE',unavailable:'MODEL UNAVAILABLE · ARCHIVE',returning:'RETURNING TO EXHIBIT','return-camera':'RETURNING TO COLLECTION'};
      const text=labels[phase];
      status.hidden=!text;
      if(text){const v=this.vehicles[this.drive?.index];status.querySelector('strong').textContent=v?v.make+' '+v.name:'THE COLLECTION';status.querySelector('span').textContent=text;}
    }
    this.stage.dispatchEvent(new CustomEvent('velance:drive-phase',{detail:phase}));
  }
  updateDrivePose(progress) {
    const d=this.drive;if(!d)return;
    d.progress=clamp(progress,0,1);
    this.stage.style.setProperty('--drive-progress',String(d.progress));
    const q=d.route.sample(d.progress), car=this.cars.get(d.index);
    const vehicle=this.vehicles[d.index], offset=(vehicle.axis==='x'?-Math.PI/2:0)+(NOSE_BACK.has(vehicle.id)?Math.PI:0);
    if(car){
      car.position.set(q.x,0,q.z);
      car.rotation.y=q.yaw+offset;
      if(car.userData.wheelRig && d.travelHolder!==car){
        d.travelHolder=car;d.wheelTravel=wheelTravelTable(car,d.route,offset);
      }
      rollWheels(car,this.reduced?0:d.route.length*d.progress,q.yaw,this.reduced?null:sampleWheelTravel(d.wheelTravel,d.progress));
    }
    const ph=this.placeholders.get(d.index);
    if(ph&&!car){ph.position.set(q.x,0,q.z);ph.rotation.y=q.yaw+(NOSE_BACK.has(vehicle.id)?Math.PI:0);}
    const contact=this.contacts[d.index],pool=this.pools[d.index];
    contact.position.set(q.x,.041,q.z);contact.rotation.set(-Math.PI/2,q.yaw,0,'YXZ');
    pool.position.set(q.x,.032,q.z);
    this.driveArrival.material.opacity=.22+.55*d.progress;
    const m=new THREE.Matrix4();
    const steps=64,span=d.phase==='returning'?d.progress:1-d.progress,visible=Math.min(steps,Math.max(0,Math.ceil(span*steps)));
    for(let k=0;k<visible;k++){const a=d.route.sample(d.progress+(d.phase==='returning'?-1:1)*span*(k+1)/(visible+1));m.makeTranslation(a.x,.057,a.z);this.driveDots.setMatrixAt(k,m);}
    this.driveDots.count=visible;this.driveDots.instanceMatrix.needsUpdate=true;this.driveDots.visible=visible>0&&!this.reduced;
    this.driveCrest.visible=d.progress<.8;
  }
  driveShotOffset(q,sideSign,progress=0){
    // Continuous dolly: front three-quarter departure, low side tracking,
    // then a gradual forward arc into the arrival shot. No hard cuts/zoom.
    const sweep=Math.sin(Math.PI*clamp(progress,0,1))**2;
    const angle=THREE.MathUtils.lerp(.94,1.38,sweep);
    const aspect=this.stage.clientWidth/Math.max(1,this.stage.clientHeight);
    const fit=CAR_LEN*.5/(Math.tan(this.camera.fov*Math.PI/360)*aspect*.78);
    const distance=Math.max(this.mobile?7.6:5.9,fit)*(1-.07*sweep);
    const lateral=sideSign*Math.sin(angle)*distance,forward=Math.cos(angle)*distance;
    return new THREE.Vector3(
      Math.cos(q.yaw)*lateral+Math.sin(q.yaw)*forward,
      THREE.MathUtils.lerp(this.mobile?1.28:1.05,this.mobile?.67:.48,sweep),
      -Math.sin(q.yaw)*lateral+Math.cos(q.yaw)*forward
    );
  }
  driveShotClearance(q,offset,index){
    // Use the original parked footprints to keep a low lens out of parked
    // cars. A smooth temporary crane lift clears difficult crossing sightlines.
    const length2=offset.x*offset.x+offset.z*offset.z;
    let risk=0;
    for(let i=0;i<CROWN_POSES.length;i++){
      if(i===index)continue;
      const [x,z]=CROWN_POSES[i],dx=x-q.x,dz=z-q.z;
      const t=clamp((dx*offset.x+dz*offset.z)/length2,.15,1);
      const d=Math.hypot(dx-offset.x*t,dz-offset.z*t);
      const clearance=Math.hypot(CAR_LEN*.5,CROWN_WIDTHS[i]*.5);
      risk=Math.max(risk,1-cameraEase(clamp((d-clearance+.4)/1.7,0,1)));
    }
    const px=q.x+offset.x,pz=q.z+offset.z;
    risk=Math.max(risk,cameraEase(clamp((Math.abs(px)-30)/4,0,1)),cameraEase(clamp((Math.abs(pz)-15)/4,0,1)));
    return risk;
  }
  driveShotPlan(index){
    const d=this.drive,route=d?.index===index?d.route:this.driveRoutes.get(index);
    if(d?.shotPlan)return d.shotPlan;
    const count=96,choices=[];
    for(const sideSign of [-1,1]){
      const risk=[];
      for(let i=0;i<=count;i++){
        const p=i/count,q=route.sample(p);
        risk.push(this.driveShotClearance(q,this.driveShotOffset(q,sideSign,p),index));
      }
      choices.push({sideSign,risk,score:risk.reduce((s,x)=>s+x*x,0)});
    }
    choices.sort((a,b)=>a.score-b.score);
    const best=choices[0],lift=best.risk.map((_,i)=>{
      let max=0;for(let j=Math.max(0,i-7);j<=Math.min(count,i+7);j++)
        max=Math.max(max,best.risk[j]*Math.exp(-Math.pow((i-j)/5,2)));
      return max;
    });
    const plan={sideSign:best.sideSign,lift,count};
    if(d)d.shotPlan=plan;
    return plan;
  }
  driveTrackingPose(index,progress=0){
    const route=this.drive?.index===index?this.drive.route:this.driveRoutes.get(index);
    const q=route.sample(progress),plan=this.driveShotPlan(index);
    const look=new THREE.Vector3(q.x,.83,q.z);
    const offset=this.driveShotOffset(q,plan.sideSign,progress);
    const t=clamp(progress,0,1)*plan.count,lo=Math.min(plan.count-1,Math.floor(t));
    offset.y+=2.25*THREE.MathUtils.lerp(plan.lift[lo],plan.lift[lo+1],cameraEase(t-lo));
    return {look,pos:look.clone().add(offset),offset,sideSign:plan.sideSign};
  }
  updateDriveCamera(f) {
    const d=this.drive;
    if(!d||f.reverse)return;
    const shot=this.driveTrackingPose(d.index,d.progress);
    this.camera.position.copy(shot.pos);
    this.camera.lookAt(shot.look);
  }
  startDrive(reverse,fromProgress=1) {
    const d=this.drive;if(!d)return;
    const duration=this.reduced?0:clamp(d.route.length*(reverse?fromProgress:1)/4.25,2.4,7.6);
    if(reverse)this.setDrivePhase('returning');
    // Fixed tracking vector faces inward from each starting bay and follows
    // the route point. No roadside collision or curve-induced camera spin.
    const tracking=this.driveTrackingPose(d.index,reverse?fromProgress:0);
    this.flight={t:0,dur:duration+(reverse||this.reduced?0:.38),travel:duration,driveMotion:true,reverse,fromProgress,
      fromPos:this.camera.position.clone(),fromLook:this.currentLook(),
      driveOffset:tracking.offset,
      driveSideSign:tracking.sideSign,
      driveAim:new THREE.Vector3(),driveCameraPos:new THREE.Vector3(),
      done:()=>{if(reverse)this.finishDriveReturn();else this.startCenterApproach();}};
    this.stage.dataset.drivePhase=reverse?'returning':'waiting';
    this.updateDrivePose(reverse?fromProgress:0);
  }
  startCenterApproach(){
    const d=this.drive;if(!d||this.mode!=='selected')return;
    this.setDrivePhase('approach');this.driveDots.visible=false;
    const {index,hostEl,onReveal,onLanded}=d;
    const fromPos=this.camera.position.clone(),fromQuat=this.camera.quaternion.clone(),fromLook=this.currentLook(),fromFov=this.camera.fov;
    const wasOverview=true;
    this.applyOverviewState(false,false);
    this.reflectOn=false;if(this.uReflect)this.uReflect.value=0;
    const { look: center, pos: endPos } = this.heroPose(index);
    this.detailHost = hostEl;
    const sz = index < this.perRow ? 1 : -1;
    const side = Math.sign(endPos.x - center.x);
    const high = fromPos.y > CEIL_Y;
    // Crane across the hall above the roof, then swing around the car from
    // the central aisle. The final tangent is lower and more lateral.
    const c1 = high
      ? new THREE.Vector3(THREE.MathUtils.lerp(fromPos.x, center.x, .72), Math.max(8, fromPos.y * .82), fromPos.z * .28)
      : new THREE.Vector3(THREE.MathUtils.lerp(fromPos.x, center.x, .45) - side * 1.6, 3.5, clamp(fromPos.z, -2.8, 2.8));
    const c2 = new THREE.Vector3(clamp(endPos.x - side * 3.2, -HALL_W / 2 + 2, HALL_W / 2 - 2), high ? 7.2 : 3.4, clamp(endPos.z + sz * 1.4, -3.4, 3.4));
    const arcLut = cameraArcLut(fromPos, c1, c2, endPos);
    // The artwork and spec panel start revealing late in the camera movement.
    // Delay high-resolution editorial image work until the camera has landed.
    this.controls = new OrbitControls(this.camera, hostEl);
    this.controls.enabled = false;
    this.controls.addEventListener('change', () => { this.lastOrbitAt = performance.now(); });
    this.controls.addEventListener('start', () => this.setAutoShot(false));
    this.controls.enableDamping = true; this.controls.dampingFactor = .07;
    this.controls.enablePan = false; this.controls.enableZoom = false;
    this.controls.rotateSpeed = .55;
    this.controls.minDistance = 4.4; this.controls.maxDistance = 10.5;
    // The camera remains below the fixed studio wall even after manual orbit
    // and restarting AUTO from the highest permitted viewpoint.
    this.controls.minPolarAngle = 1.0; this.controls.maxPolarAngle = 1.46;
    hostEl.style.touchAction = 'none';
    this.controls.target.copy(center);
    // OrbitControls' constructor calls update() with its default origin.
    // Restore the actual opening frame until the intentional handoff.
    this.camera.position.copy(fromPos); this.camera.quaternion.copy(fromQuat);
    this.pendingReflectRestore = 0;
    // The car casts its first shadow well before landing so the last frame
    // does not force a new shadow-map pass just as orbit is enabled.
    const car = this.cars.get(index);
    if (car) car.traverse(n => { if (n.isMesh) n.castShadow = true; });
    this.keyShadow.position.copy(AFTERNOON_SUN).multiplyScalar(7.5);
    this.keyShadow.target.position.copy(center);
    this.keyShadow.intensity = 0;
    this.refreshShadow();
    this.placeDetailSet(index);
    // Prewarm the scene dressing now; reveal it through opacity instead of
    // toggling it on for the first time halfway through a GPU-heavy flight.
    this.detailSet.visible = true;
    for (const piece of this.detailSet.children) {
      if (piece.userData.originalOpacity === undefined) piece.userData.originalOpacity = piece.material.opacity;
      piece.material.opacity = 0;
    }
    this.flight = {
      t: 0, dur: this.reduced ? 0 : clamp(arcLut.length / 10.5, FLIGHT_SECONDS.select, 5.2),
      // The selected car must never be faded with the fifteen background
      // exhibits. The previous flight omitted index, so i===f.index was
      // always false and the hero car faded to 34% before Detail installed.
      selection: true, index, fromPos, fromLook,
      c1, c2, toPos: endPos, toLook: center, framing: 0,
      fromQuat, fromFov, arcLut, wasOverview, aimQuat: new THREE.Quaternion(), aimMatrix: new THREE.Matrix4(),
      onReveal,
      done: () => {
        this.camera.fov = fromFov;
        this.frameViewOffset(1);
        this.controls.enabled = true;
        this.controls.update();
        // Rebuild the expensive mirror only after the final camera frame and
        // the selected UI have settled. A mirror pass mid-flight caused a
        // measured ~100 ms WebGL2 stall on the first cold enable.
        this.setStudio(true); this.studioFade(0);
        this.setDrivePhase('detail');
        onLanded();
        // Let the Gallery car complete the full camera flight. Upgrade to
        // premium Detail only after the lens is stationary; desktop orbit
        // resumes once Detail is ready (or Gallery fallback if unavailable).
        this.setAutoShot(false);
        this.requestDetail(index);
      }
    };
  }
  frameViewOffset(amount = 1) {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    const progress = clamp(amount, 0, 1);
    this.framing = progress;
    if (progress <= 0) {
      this.camera.clearViewOffset();
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      return;
    }
    if (this.mobile) {
      // Fit the car's projected span to the detail host width, then centre the
      // look-at point in that host instead of the full-height stage.
      const host = this.detailHost;
      const hostW = host?.offsetWidth > 40 ? host.offsetWidth : w * .9;
      let centerY = host ? host.offsetHeight / 2 : h * .29;
      // Layout coordinates exclude the panel's reveal/exit CSS transform.
      for (let el = host; el && el !== this.stage.parentElement; el = el.offsetParent) centerY += el.offsetTop;
      const fullH = 2 * 9.6 * Math.tan(this.camera.fov * Math.PI / 360) * hostW / 4.6;
      const interpolatedH = h + (fullH - h) * progress;
      this.camera.setViewOffset(w, interpolatedH, 0, (fullH / 2 - centerY) * progress, w, h);
    } else this.camera.setViewOffset(w * (1 + .42 * progress), h, w * .42 * progress, 0, w, h);
    this.camera.updateProjectionMatrix();
  }
  clearSelection() {
    if (this.mode !== 'selected') return;
    const index = this.selected;
    if(this.drive&&['waiting','outbound','arrived','unavailable'].includes(this.drive.phase)){this.cancelDriveBeforeApproach();return;}
    const origin = this.selectionOrigin || { overview: false, pan: 0, focus: index, row: rowOf(index), fov: this.mobile ? 60 : 50 };
    const fromPos = this.camera.position.clone(), fromQuat = this.camera.quaternion.clone();
    const fromFraming = this.framing || 0, fromFov = this.camera.fov;
    const look = this.currentLook();
    const fromStudio = this.studioActive;
    this.setDrivePhase('return-camera');
    this.cancelDetail();
    this.setAutoShot(false);
    this.controls?.dispose(); this.controls = null;
    if (this.detailHost) this.detailHost.style.touchAction = '';
    this.mode = 'home'; this.selected = null;
    this.returning = true;
    this.stage.classList.add('is-returning');
    this.drag = null; this.dragged = false; this.ovHover = null;
    this.stage.classList.remove('dragging'); this.stage.style.cursor = '';
    const detailAlpha = this.detailSet.children[0].material.opacity / (this.detailSet.children[0].userData.originalOpacity||1);
    const shadowIntensity = this.keyShadow.intensity;
    this.stage.classList.remove('is-selected');
    this.fades.clear();
    this.focus = origin.overview ? origin.focus : index;
    this.row = origin.overview ? origin.row : rowOf(index);
    this.position = this.target = this.focus;
    this.ovPan = this.ovTarget = origin.pan; this.ovDrift = 0;
    this.applyOverviewState(true, false);
    this.onFocus(this.focus);
    const restoreAlpha = new Map([...this.cars].map(([i, car]) => [i, car.userData.displayAlpha ?? 1]));
    for (const [i, ph] of this.placeholders) ph.visible = !this.cars.has(i) && (origin.overview || rowOf(i) === this.row);
    const car = this.cars.get(index);
    if (car) car.traverse(n => { if (n.isMesh) n.castShadow = false; });
    this.pendingReflectRestore = 0;
    this.reflectOn = false;
    this.refreshShadow();
    const { pos, look: homeLook } = this.overviewPose(origin.fov);
    const c1 = fromPos.clone().lerp(pos, .24); c1.y = Math.max(c1.y, fromStudio ? 9.5 : origin.overview ? 7.5 : 2.8);
    if (origin.overview) c1.z = clamp(fromPos.z, -3.5, 3.5);
    const c2 = fromPos.clone().lerp(pos, .76); if (origin.overview || fromStudio) c2.y = Math.max(origin.overview ? 8 : 5.8, c2.y);
    const arcLut = cameraArcLut(fromPos, c1, c2, pos);
    const toQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, homeLook, this.camera.up));
    this.flight = { t: 0, returning: true, dur: this.reduced ? 0 : clamp(arcLut.length / 11, FLIGHT_SECONDS.return, 4.6),
      fromPos, fromLook: look, toPos: pos, toLook: homeLook, c1, c2, arcLut, fromQuat, toQuat,
      fromFov, toFov: origin.fov, fromFraming, framing: fromFraming, restoreAlpha, detailAlpha, shadowIntensity, fromStudio, index,
      done: () => {
        this.setStudio(false);this.studioFade(0);this.detailSet.visible=false;this.keyShadow.intensity=0;
        this.camera.fov=origin.fov;this.frameViewOffset(0);this.detailHost=null;
        for(const car of this.cars.values()){this.setCarAlpha(car,1);car.visible=true;}
        if(this.drive)this.startDrive(true,this.drive.progress);
        else this.finishDriveReturn(origin);
      } };
  }
  cancelDriveBeforeApproach(){
    const d=this.drive;if(!d)return;
    this.flight=null;this.cancelDetail();this.setAutoShot(false);this.mode='home';this.selected=null;this.returning=true;
    this.stage.classList.remove('is-selected');this.stage.classList.add('is-returning');this.fades.clear();
    // If cancellation interrupts the prelude, finish returning to overview
    // before driving back; a zero-distance cancellation needs no model motion.
    this.applyOverviewState(true,false);
    if(d.progress>0)this.startDrive(true,d.progress);
    else this.finishDriveReturn(d.origin);
  }
  finishDriveReturn(fallbackOrigin){
    const d=this.drive,origin=d?.origin||fallbackOrigin||this.selectionOrigin;
    if(d){
      this.updateDrivePose(0);
      releaseWheelRig(this.cars.get(d.index));
      this.driveDots.visible=false;this.driveArrival.material.opacity=0;this.driveCrest.visible=true;
      // Restore the original parked lighting anchor as well as the model.
      const i=d.index;this.pools[i].position.set(bayX(i),.032,carZ(i)+(i<8?1:-1)*.25);
    }
    this.drive=null;this.setDrivePhase('idle');
    this.grandExhibition?.update({progress:this.scrollProgress,selected:null,reduced:this.reduced});
    this.selectionOrigin=null;this.detailHost=null;
    this.focus=origin?.focus??this.focus;this.row=origin?.row??this.row;this.position=this.target=this.focus;
    this.ovPan=this.ovTarget=origin?.pan??0;this.ovDrift=0;
    this.applyOverviewState(!!origin?.overview,false);this.onFocus(this.focus);
    this.camera.fov=origin?.fov??this.camera.fov;this.frameViewOffset(0);
    const done=()=>{
      this.returning=false;this.stage.classList.remove('is-returning');this.reflectOn=!this.overview;this.reflDirty=true;
      this.scheduleMobileTrim();this.scheduleMobileResolution(false);
    };
    if(origin?.overview||this.reduced){if(origin?.overview)this.applyOverviewCamera();else this.applyHomeCamera();done();}
    else {const to=this.homePose(this.focus);this.flight={t:0,dur:1.25,fromPos:this.camera.position.clone(),fromLook:this.currentLook(),toPos:to.pos,toLook:to.look,done};}
  }
  currentLook() {
    const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir);
    return this.camera.position.clone().add(dir.multiplyScalar(10));
  }
  bayLightLevel(i) {
    if (!this.lightReveal) return 1;
    if (!this.cars.has(i)) return 0;
    if (this.reduced) return 1;
    return cameraEase(clamp((this.lightReveal.elapsed - revealGroup(i)*.43) / .54, 0, 1));
  }
  finishCinema(stayOverview = false) {
    this.cinema = false;
    if(this.grandExhibition)this.grandExhibition.threshold.visible=false;
    this.lightReveal = null;
    if (this.overview && !stayOverview) this.applyOverviewState(false);
    else if (stayOverview) {
      for (const car of this.cars.values()) car.visible = true;
      this.ovSweep.visible = true;
      this.onOverview(true);
    }
    this.stage.classList.remove('is-cinema-descending');
    this.reflectOn = !stayOverview;
    this.reflDirty = true;
  }
  /* Reveal real cars in order; the first visit stays at the collection view. */
  entrance({ stayOverview = false } = {}) {
    if ((this.reduced && !stayOverview) || this.mode !== 'home' || this.overview || this.flight) return false;
    this.prepareEntrance();
    if(this.progressiveEntrance){
      // The portal remains cinematic, but constrained devices enter a real, on-demand
      // collection without blocking on fifteen offscreen shader compilations.
      this.applyOverviewState(!!stayOverview,false);
      if(stayOverview)this.applyOverviewCamera();else this.applyHomeCamera();
      if(stayOverview&&!this.mobile){
        // Start the remaining collection only after the gate is gone. The
        // idle scheduler then yields to scroll, drag and selected-car loads.
        setTimeout(()=>{if(!this.disposed&&this.mode==='home'&&this.overview&&!this.scrollOverviewActive)this.enqueueAround(this.focus);},1600);
      }
      return true;
    }
    if(this.grandExhibition)this.grandExhibition.threshold.visible=true;
    const { pos, look } = this.homePose(this.position);
    this.cinema = true;
    this.stage.classList.remove('is-cinema-descending');
    // Start after the entrance gate has lifted so the first bay is visible.
    this.lightReveal = { elapsed: -.95 };
    this.applyOverviewState(true);
    for (const car of this.cars.values()) car.visible = false;
    for (const ph of this.placeholders.values()) ph.visible = false;
    this.ovSweep.visible = false;
    for (const spot of this.spots) spot.intensity = 0;
    for (const light of this.overviewLights) light.intensity = 0;
    for (const fixture of this.bayFixtures) fixture.material.emissiveIntensity = .05;
    for (const wash of this.washes) wash.material.opacity = 0;
    for (const pool of this.pools) pool.material.opacity = 0;
    for (const shaft of this.shafts) shaft.material.opacity = 0;
    // Reflections remain off throughout the overhead reveal, then ramp in.
    this.reflectOn = false;
    if (this.refl) this.uReflect.value = 0;
    const over = this.overviewPose();
    const from = stayOverview ? {
      pos:this.mobile?new THREE.Vector3(0,2.15,23.5):new THREE.Vector3(0,2.15,24),
      look:new THREE.Vector3(0,11.5,0)
    } : over;
    this.camera.position.copy(from.pos);
    this.camera.lookAt(from.look);
    this.flight = {
      t: 0, dur: stayOverview ? 7 : FLIGHT_SECONDS.entrance, hold: stayOverview ? 0 : FLIGHT_SECONDS.entranceHold,
      cinema: true, stayOverview, fromPos: from.pos, fromLook: from.look,
      toPos: stayOverview ? over.pos : pos, toLook: stayOverview ? over.look : look,
      done: () => this.finishCinema(stayOverview)
    };
    return true;
  }
  resetView() {
    if (this.mode !== 'selected' || !this.controls?.enabled || this.flight) return;
    this.setAutoShot(false);
    const { pos, look } = this.heroPose(this.selected);
    this.camera.position.copy(pos); this.controls.target.copy(look);
    this.controls.update();
    this.setAutoShot(true);
  }
  resize() {
    const w = Math.max(1, this.stage.clientWidth), h = Math.max(1, this.stage.clientHeight);
    // A pixel budget matters more than DPR on a large Retina display.
    // Safari also avoids adaptive framebuffer reallocations during orbit.
    if(w!==this.lastSize.w||h!==this.lastSize.h){
      const qualityCeiling=this.studioQuality
        ? Math.min(this.maxPixelRatio,this.ultraQuality?2:1.5)
        : this.qhd ? Math.min(this.maxPixelRatio,1.5) : this.maxPixelRatio;
      if(this.mobile){
        const plan=mobileCanvasPlan({width:w,height:h,devicePixelRatio,eco:this.mobileEco,detail:this.mobileVisualPhase==='detail'});
        this.pixelBudget=plan.pixelBudget;this.maxPixelRatio=plan.maxRatio;
        this.basePixelRatio=plan.pixelRatio;
      }else this.basePixelRatio=Math.min(this.maxPixelRatio,Math.sqrt(this.pixelBudget/(w*h)),qualityCeiling);
      this.pixelRatio=Math.max(.75,Math.floor(this.basePixelRatio*this.motionScale*100)/100);this.renderer.setPixelRatio(this.pixelRatio);
    }
    const pr = this.renderer.getPixelRatio();
    // Reallocating the drawing buffer stalls ~90ms; only do it on real changes.
    if (w !== this.lastSize.w || h !== this.lastSize.h || pr !== this.lastSize.pr) {
      this.lastSize = { w, h, pr };
      this.renderer.setSize(w, h, false);
      // ~512 px tall mirror, like the old fixed 512² target but aspect-correct.
      if (this.refl) { this.refl.reflector.resolutionScale = Math.min(.5, 512 / (h * pr)); this.reflDirty = true; }
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.returning) this.frameViewOffset(this.flight?.framing ?? this.framing ?? 0);
    else if (this.mode === 'selected') this.frameViewOffset(this.flight?.selection ? this.flight.framing : this.drive&&this.drive.phase!=='detail'?0:1);
    else if (this.overview && !this.flight) this.applyOverviewCamera();
  }

  /* ---------------------------------------------------------------- loop */
  handleRendererFailure(error){
    if(this.disposed||this.gpuUnavailable)return;
    this.gpuUnavailable=true;
    try{if(this.renderer.hasInitialized())this.renderer.setAnimationLoop(null);}catch{/* device is invalid */}
    for(const controller of this.dlControllers)controller.abort();
    this.queue.length=0;this.queued.clear();
    try{this.onRendererFailure(error?.message||String(error));}
    catch(callbackError){console.error('[VÉLANCE / GPU] Recovery handler failed:',callbackError);}
  }
  frame(now) {
    // Compile and upload during the portal, but do not draw a second scene
    // behind its opaque animated overlay. The first visible frame is ENTER.
    if (this.disposed||this.gpuUnavailable||document.hidden||document.body.classList.contains('gate-open')) {this.lastNow=0;this.wasInteracting=false;return;}
    const rect = this.stage.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= innerHeight) return;
    const settling = this.mode === 'home' && !this.flight && (this.overview ? Math.abs(this.ovTarget - this.ovPan) > .001 : Math.abs(this.target - this.position) > .002);
    const orbitActive = !!this.controls?.enabled && (!!this.autoShot || now - this.lastOrbitAt < 160);
    const interacting = !!this.drag?.moved || !!this.flight || orbitActive || settling || this.fades.size > 0 || now < this.scrollMotionUntil;
    const idleInterval = 1000 / (this.mobile ? 24 : 30);
    if (!interacting && now - this.lastDraw < idleInterval-1.5) return;
    const dt = Math.min(.05, (now - (this.lastNow || now)) / 1000) || .016;
    if (interacting && this.lastNow) {
      const interval=now-this.lastNow;
      if(this.wasInteracting&&interval>0&&interval<250){
        this.cadence.push(interval);
        this.motionSamples.push(interval);
        if(this.motionSamples.length>90)this.motionSamples.shift();
      }
      if (this.cadence.length > 90) this.cadence.shift();
    }
    this.wasInteracting=interacting;
    this.lastNow = now; this.lastDraw = now;
    const t0 = performance.now();

    // eased hall pan (or overview glide)
    if (this.mode === 'home' && !this.flight) {
      if (this.overview) {
        const d = this.ovTarget - this.ovPan;
        if (Math.abs(d) > .001) this.ovPan += d * (1 - Math.exp(-dt / .3));
        this.applyOverviewCamera();
      } else {
        // While dragging, the camera follows the finger directly (no snap-fight);
        // on release it eases toward the momentum target.
        if (!this.drag?.moved) {
          const diff = this.target - this.position;
          if (Math.abs(diff) > .0005) {
            // Cap the maximum distance per second for far-away bay jumps too.
            this.position += clamp(diff * (1 - Math.exp(-dt / .34)), -dt * 1.6, dt * 1.6);
            if (Math.abs(this.target - this.position) < .002) this.position = this.target;
            const [lo, hi] = this.rowBounds();
            this.focus = clamp(Math.round(this.position), lo, hi);
          }
        }
        this.applyHomeCamera();
      }
    }
    // Cap elapsed time per rendered frame: a slow shader/texture upload cannot
    // teleport the camera forward by several meters after one missed frame.
    if (this.flight) {
      const f = this.flight;
      let elapsed = (f.elapsed || 0) + Math.min(dt, .034);
      if (f.cinema) {
        const waiting = this.revealOrder.find(i => !this.cars.has(i) && !this.loadFailures.has(i));
        // Never advance past an unprepared bay. Previously lit cars remain lit
        // while the bounded background queue catches up; a failed bay stays dark.
        if (waiting !== undefined) elapsed = Math.min(elapsed, 3 + revealGroup(waiting)*.43);
        else if (this.reduced) elapsed = f.dur;
        this.lightReveal.elapsed = elapsed - 3;
      }
      // Never begin a phantom procession before the actual Gallery GLB is
      // resident, even if an async download is between queue states.
      const waitingDrive=f.driveMotion&&!f.reverse&&!this.cars.has(this.drive.index)&&!this.loadFailures.has(this.drive.index);
      const waitingAcquire=f.acquiring&&!this.cars.has(this.drive.index)&&!this.loadFailures.has(this.drive.index);
      if(waitingDrive||waitingAcquire)elapsed=0;
      f.elapsed = elapsed;
      f.t = waitingDrive||waitingAcquire?0:f.dur === 0 ? 1 : Math.min(1, f.elapsed / f.dur);
      if (f.cinema && !f.stayOverview && f.elapsed >= f.hold) this.stage.classList.add('is-cinema-descending');
      const k = cameraEase(f.hold ? clamp((f.elapsed - f.hold) / (f.dur - f.hold), 0, 1) : f.t);
      if(f.driveMotion){
        const d=this.drive;
        if(!waitingDrive){
          if(!f.reverse&&!this.cars.has(d.index)&&this.loadFailures.has(d.index)){
            if(d.phase!=='unavailable'){
              this.setDrivePhase('unavailable');this.updateDrivePose(1);
              const ph=this.placeholders.get(d.index);if(ph)ph.visible=false;
              f.elapsed=0;
            }
            f.t=this.reduced||f.elapsed>=.45?1:0;
          }else{
            const fraction=f.travel===0?1:clamp(elapsed/f.travel,0,1);
            if(!f.reverse){const phase=fraction>=1?'arrived':'outbound';if(d.phase!==phase)this.setDrivePhase(phase);}
            this.updateDrivePose(f.reverse?f.fromProgress*(1-cinemaEase(fraction)):cinemaEase(fraction));
            if(!f.reverse)this.updateDriveCamera(f);
          }
        }
      } else if (f.selection) {
        const progress = cameraEase(f.t);
        const bezierT = arcParameter(f.arcLut, progress);
        cubicPoint(this.camera.position, f.fromPos, f.c1, f.c2, f.toPos, bezierT);
        // Acquire the subject early, then keep the lens on it throughout the
        // crane and lateral dolly instead of rotating toward a static endpoint.
        f.aimQuat.setFromRotationMatrix(f.aimMatrix.lookAt(this.camera.position, f.toLook, this.camera.up));
        this.camera.quaternion.slerpQuaternions(f.fromQuat, f.aimQuat, cameraEase(clamp(f.t / .34, 0, 1)));
        this.camera.fov = f.fromFov - 5 * Math.sin(Math.PI * f.t) ** 2;
        f.framing = cinemaEase(clamp((f.t - .48) / .49, 0, 1));
        this.frameViewOffset(f.framing);
        const light = cameraEase(clamp((f.t - .2) / .43, 0, 1));
        const detail = cameraEase(clamp((f.t - .34) / .43, 0, 1));
        // Parked exhibits remain present, but recede into the architecture so
        // the central car reads as a curated hero instead of another grid item.
        for (const [i,car] of this.cars) {
          if (i === f.index) continue;
          this.setCarAlpha(car, THREE.MathUtils.lerp(1,.34,detail));
          car.visible = true;
        }
        // Build the highlight from near-dark to a clean studio rim.
        // Both camera projection and light levels are settled before orbit.
        this.keyShadow.intensity = 80 * light;
        for (const piece of this.detailSet.children) {
          piece.material.opacity = piece.userData.originalOpacity * detail;
        }
        if (f.t >= .79 && !f.revealed) { f.revealed = true; f.onReveal(); }
        if (f.t >= .87 && !this.studioActive) this.setStudio(true);
        this.studioFade(0);
      } else if (f.returning) {
        cubicPoint(this.camera.position, f.fromPos, f.c1, f.c2, f.toPos, arcParameter(f.arcLut, k));
        this.camera.quaternion.slerpQuaternions(f.fromQuat, f.toQuat, k);
        this.camera.fov = THREE.MathUtils.lerp(f.fromFov, f.toFov, k);
        f.framing = f.fromFraming * (1 - cameraEase(clamp(f.t / .65, 0, 1)));
        this.frameViewOffset(f.framing);
        const reveal = cameraEase(clamp((f.t - .12) / .60, 0, 1));
        for (const [i, car] of this.cars) {
          const a = THREE.MathUtils.lerp(f.restoreAlpha.get(i) ?? 1, 1, reveal);
          this.setCarAlpha(car, a);
          car.visible = a > .01 && (this.overview || (rowOf(i) === this.row && Math.abs(i - this.focus) <= (this.mobile ? 1 : 2)));
        }
        this.keyShadow.intensity = f.shadowIntensity * (1 - reveal);
        for (const piece of this.detailSet.children) piece.material.opacity = piece.userData.originalOpacity * f.detailAlpha * (1 - reveal);
        if (f.fromStudio) {
          if (f.t >= .20 && this.studioActive) this.setStudio(false);
          this.studioFade(0);

        } else this.studioFade(0);
      } else {
        const sk=f.cinema&&f.stayOverview?cameraEase(clamp((f.elapsed-4.65)/2.35,0,1)):k;
        this.camera.position.lerpVectors(f.fromPos, f.toPos, sk);
        const look = new THREE.Vector3().lerpVectors(f.fromLook, f.toLook, sk);
        if(f.cinema&&f.stayOverview){
          // Three beats, joined continuously: look up through the wings,
          // track alongside the lit cars, then crane vertically before
          // moving backwards to the collection view.
          const e=f.elapsed,travel=cinemaEase(clamp(e/4.65,0,1));
          const rise=cinemaEase(clamp((e-4.45)/2.55,0,1));
          const retreat=cinemaEase(clamp((e-5.0)/2.0,0,1));
          const track=this.mobile?new THREE.Vector3(-10,5.6,0):new THREE.Vector3(-2,5.6,12);
          this.camera.position.lerpVectors(f.fromPos,track,travel);
          this.camera.position.y=THREE.MathUtils.lerp(this.camera.position.y,f.toPos.y,rise);
          this.camera.position.x=THREE.MathUtils.lerp(this.camera.position.x,f.toPos.x,retreat);
          this.camera.position.z=THREE.MathUtils.lerp(this.camera.position.z,f.toPos.z,retreat);
          const tilt=cinemaEase(clamp((e-1.6)/2.6,0,1));
          look.copy(f.fromLook).lerp(new THREE.Vector3(this.mobile?2:1,0,-1),tilt).lerp(f.toLook,retreat);
        }
        this.camera.lookAt(look);
      }
      if (f.t >= 1) { this.flight = null; this.cadence.length = 0; f.done?.(); }
    }
    if (this.pendingReflectRestore > 0 && !this.flight) {
      // Never re-enable a costly mirror pass while the visitor is orbiting.
      // The reflection can catch up only after the view has been idle.
      if (now - this.lastOrbitAt > 650) {
        this.pendingReflectRestore = Math.max(0, this.pendingReflectRestore - dt);
      }
      if (this.pendingReflectRestore === 0 && this.mode === 'selected') {
        this.reflectOn = true;
        this.reflDirty = true;
      }
    }
    if (this.controls?.enabled) {
      this.advanceAutoShot(dt);
      this.controls.update();
    }

    // whole-car fades for non-selected machines
    for (const [i, fade] of this.fades) {
      const k = Math.min(1, (now - fade.start) / 600);
      const alpha = fade.from + (fade.to - fade.from) * easeInOut(k);
      const car = this.cars.get(i);
      if (car) {
        car.visible = alpha > .01;
        this.setCarAlpha(car, alpha);
      }
      if (rowOf(i) === this.spotRow) { const sp = this.spots.find(s => s.userData.bay === i); if (sp) sp.intensity = 110 * (.25 + .75 * alpha); }
      if (k >= 1) this.fades.delete(i);
    }

    // ghost silhouettes breathe until their real GLB parks, then dissolve
    for (const [i, ph] of this.placeholders) {
      if (ph.userData.dying) {
        ph.material.opacity -= dt * 2.4;
        if (ph.material.opacity <= 0) {
          this.scene.remove(ph); ph.material.dispose(); this.placeholders.delete(i);
          if (!this.placeholders.size) { this.placeholderGeo.dispose(); this.placeholderGeo = null; }
        }
      } else if (!this.reduced) {
        ph.material.opacity = .4 + Math.sin(now / 900 + i * 1.7) * .08;
      }
    }

    // focused-bay light breathing + emphasis; overview cross-fades to its two
    // directionals by intensity alone
    const ease = Math.min(1, dt * 5);
    const breathe = this.reduced ? 0 : Math.sin(now / 1700) * .05;
    const litRow = this.mode === 'selected' ? rowOf(this.selected) : this.row;
    this.layoutSpots(litRow);
    const selectionLight = this.flight?.selection
      ? cameraEase(clamp((this.flight.t - .2) / .43, 0, 1)) : 1;
    for (const spot of this.spots) {
      const i = spot.userData.bay ?? litRow * this.perRow;
      const focused = i === this.focus && this.mode === 'home' && !this.overview;
      const base = this.overview&&!this.cinema?0:this.mode === 'selected' ? (i === this.selected ? 48 + 117 * selectionLight : 11 + 15 * selectionLight) : this.cinema ? 85 * this.bayLightLevel(i) : this.overview ? 0 : (focused ? 250 : 95);
      spot.intensity += (base * .30 * (1 + (focused ? breathe : 0)) - spot.intensity) * ease;
      if(this.drive?.index===i){
        const moving=this.cars.get(i)?.position;
        if(moving){spot.position.lerp(new THREE.Vector3(moving.x,CEIL_Y-.25,moving.z+1.1),ease);spot.target.position.lerp(moving,ease);}
      }else{spot.position.lerp(spot.userData.gp,ease);spot.target.position.lerp(spot.userData.gt,ease);}
    }
    // Overview: a slow champagne band crosses the floor; each bay brightens as
    // it passes, bays cascade alight on open, and the hovered bay gets a ring.
    if (this.overview && !this.cinema) {
      const sp=this.reduced?0:this.scrollProgress;
      this.ovSweepX = sp>0
        ? THREE.MathUtils.lerp(-HALL_W/2-8,HALL_W/2+8,sp)
        : ((now / 1000 * 2.35) % (HALL_W + 16)) - HALL_W / 2 - 8;
      this.ovSweep.position.x = this.ovSweepX;
      const sweepTarget=(sp>0 ? (.055+.085*Math.sin(Math.PI*sp)) : .095)*K_ADD;
      this.ovSweep.material.opacity += (sweepTarget - this.ovSweep.material.opacity) * ease;
    }
    for (let i = 0; i < this.bayCount; i++) {
      const focused = i === this.focus && this.mode === 'home' && !this.overview;
      let washTarget = K_ADD * (this.mode === 'selected' ? (i === this.selected ? .2 + .8 * selectionLight : .06) : this.overview ? .5 : focused ? .8 : .38);
      let poolTarget = K_ADD * (this.mode === 'selected' ? (i === this.selected ? .1 + .64 * selectionLight : .04) : this.overview ? .16 : focused ? .5 : .22);
      if (this.cinema) {
        const reveal = this.bayLightLevel(i);
        washTarget = K_ADD * 1.3 * reveal;
        poolTarget = K_ADD * .46 * reveal;
      } else if (this.overview) {
        const reveal = this.reduced ? 1 : easeInOut(clamp((now - this.ovOpenAt - i * 45) / 600, 0, 1));
        const d = bayX(i) - this.ovSweepX;
        const pulse = Math.exp(-(d * d) / 34);
        const hov = i === this.ovHover ? .22 : 0;
        washTarget = K_ADD * (.20 + .12 * pulse + hov*.30) * reveal;
        poolTarget = K_ADD * (hov*.05) * reveal;
      }
      // A genuinely unavailable model must not look like a successfully lit bay
      // when the entrance hands off to the steady collection view.
      const missing = this.overview && this.loadFailures.has(i) && !this.cars.has(i);
      if (missing) { washTarget = 0; poolTarget = 0; }
      this.washes[i].material.opacity += (washTarget - this.washes[i].material.opacity) * ease;
      this.pools[i].material.opacity += (poolTarget - this.pools[i].material.opacity) * ease;
      const fixtureTarget = missing ? .05 : this.cinema ? .05 + 5 * this.bayLightLevel(i) : this.mode === 'selected' ? (i === this.selected ? .5 + 4.2 * selectionLight : .35) : focused ? 3.1 : 1.25;
      this.bayFixtures[i].material.emissiveIntensity += (fixtureTarget - this.bayFixtures[i].material.emissiveIntensity) * ease;
    }
    if (this.ovHoverRing) {
      const on = this.overview && this.mode==='home' && !this.returning && this.ovHover !== null;
      if (on) this.ovHoverRing.position.set(bayX(this.ovHover), .02, carZ(this.ovHover));
      const target = on ? .5 * K_ADD : 0;
      this.ovHoverRing.material.opacity += (target - this.ovHoverRing.material.opacity) * ease;
      this.ovHoverRing.visible = this.ovHoverRing.material.opacity > .01 * K_ADD;
    }
    for (const light of this.overviewLights) light.intensity += ((this.overview ? light.userData.on * (this.cinema ? .12 + .88*cameraEase(clamp((this.lightReveal.elapsed+.1)/1.7,0,1)) : 1) : 0) - light.intensity) * ease;
    const scrollLift=this.overview&&!this.cinema&&!this.reduced?.08*Math.sin(Math.PI*this.scrollProgress):0;
    this.scene.environmentIntensity += ((this.overview && !this.cinema ? .70+scrollLift : .66)-this.scene.environmentIntensity)*ease;
    if (this.refl) this.uReflect.value += ((this.reflectOn ? 1 : 0) - this.uReflect.value) * Math.min(1, dt * 6);

    // Home only renders the focused neighbourhood; distant machines stay culled.
    // Transparent dressing (washes, pools, shafts, contacts) is culled with them
    // so mobile never pays full-hall additive overdraw.
    const hood = this.mobile ? 1 : 2;
    const lowCam = this.camera.position.y < CEIL_Y - .5;
    this.northGroup.visible=this.southGroup.visible=this.ceilGroup.visible=false;
    for(const group of this.sideGroups.values())group.visible=false;
    this.overviewApron.visible=true;
    // The exhibition court is continuous stone; the grass is the stadium's
    // preserved landscape border, hidden beneath the flush exhibition floor.
    updateLivingGrass(this.livingGrass,this.camera,!this.studioActive&&!this.grandExhibition);
    if(!this.studioActive)this.kinetic=this.kineticUpdate(this.cinema ? this.flight?.elapsed??0 : null,now,this.mode==='selected'?this.selected:null,this.reduced);
    for (let i = 0; i < this.bayCount; i++) {
      this.bayLowFixtures[i].visible=false;
      this.floorNumbers[i].visible = !this.overview;
      const on = this.overview || this.mode==='selected' ? true : rowOf(i) === this.row && Math.abs(i - this.focus) <= hood;
      this.washes[i].visible = false;
      this.pools[i].visible = false;
      this.shafts[i].visible = false; // cinematic lighting is integrated into the architecture
      const revealed = !this.cinema || this.bayLightLevel(i) > 0;
      this.contacts[i].visible = on && this.cars.has(i) && revealed;
      if (this.cinema) {
        const car = this.cars.get(i);
        if (car) car.visible = revealed;
        const ph = this.placeholders.get(i);
        if (ph) ph.visible = false;
      }
    }
    if (this.mode === 'home' && !this.overview && !this.returning) {
      for (const [i, car] of this.cars) { const near = rowOf(i) === this.row && Math.abs(i - this.focus) <= hood; if (!near) car.visible = false; else if (!this.fades.has(i)) car.visible = true; }
      for (const [i, ph] of this.placeholders) { const near = rowOf(i) === this.row && Math.abs(i - this.focus) <= hood; if (!near) ph.visible = false; else if (!this.fades.has(i)) ph.visible = !this.cars.has(i); }
    }
    this.updateAtmosphere(now, dt);
    if (this.studioActive) {
      for (const cone of this.shafts) cone.visible = false;
      for (const smoke of this.smoke) smoke.visible = false;
      this.ovSweep.visible = false; this.ovHoverRing.visible = false;
    } else this.ovSweep.visible = false;
    this.stage.dataset.kineticPhase=this.kinetic?.phase||"idle";
    if(this.smoothWebKit&&!this.mobile)this.updateOverviewLODs();
    try{this.renderer.render(this.scene, this.camera);}
    catch(error){this.handleRendererFailure(error);return;}
    // info resets every animation frame: read the totals for this one now
    this.lastDrawCalls = this.renderer.info.render.drawCalls;
    this.lastTriangles = this.renderer.info.render.triangles;
    if (this.firstFrameAt === null) this.firstFrameAt = performance.now();

    const pickerVisible = this.mode === 'home' && this.overview && !this.cinema && !this.returning;
    if (this.overviewPicker && this.overviewPicker.hidden === pickerVisible) this.overviewPicker.hidden = !pickerVisible;
    const picked = pickerVisible ? Number(this.overviewChoice.value) : -1;
    // Labels projected from world anchors; portrait overview uses bay numbers.
    if (this.mode === 'home') {
      const w = rect.width, h = rect.height;
      const v = new THREE.Vector3();
      for (let i=0;i<this.labels.length;i++){
        const el=this.labels[i];
        if(this.overview){
          const a=carYaw(i),offset=isInner(i)?2.85:-2.85;
          v.set(bayX(i)+Math.sin(a)*offset,.25,carZ(i)+Math.cos(a)*offset);
        }else v.set(bayX(i),2.05,carZ(i));
        v.project(this.camera);
        const x=(v.x*.5+.5)*w,y=(-v.y*.5+.5)*h;
        const inside=v.z<1&&(this.overview?x>16&&x<w-16&&y>16&&y<h-16:x>-160&&x<w+160)&&(this.overview||rowOf(i)===this.row);
        const transform=`translate(-50%,${this.overview?-50:-100}%) translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
        if(el.style.transform!==transform)el.style.transform=transform;
        const off=!inside||this.cinema;
        el.classList.toggle('is-off',off);
        el.tabIndex=off||this.returning?-1:0;
        el.classList.toggle('is-focused',i===this.focus&&!this.overview);
        el.classList.toggle('is-hover',this.overview&&i===this.ovHover);
        el.classList.toggle('is-picked',picked===i);
        el.style.maxWidth='';
      }
    }

    const ms = performance.now() - t0;
    this.frameTimes.push(ms);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    if (this.cadence.length >= 20) {
      const avg = this.cadence.reduce((a, b) => a + b, 0) / this.cadence.length;
      this.fps = Math.round(1000 / avg);
    }
    // Use measured interactive intervals, not intentional idle throttling.
    // Adapt only at a settled frame: no reallocations while a finger is down,
    // during a flight/return, or while a Gallery/Detail upload is pending.
    if(!interacting&&!this.flight&&!this.returning&&!this.drag?.moved&&!this.loading&&!this.pendingDetail&&this.motionSamples.length>=30&&now>this.ratioCooldown){
      const samples=this.motionSamples.slice().sort((a,b)=>a-b);
      const median=samples[Math.floor(samples.length/2)],p90=samples[Math.floor(samples.length*.9)];
      let next=this.motionScale;
      if(median>22||p90>34)next=Math.max(.72,next-.12);
      else if(median<18.5&&p90<22)next=Math.min(1,next+.06);
      this.motionSamples.length=0;
      if(Math.abs(next-this.motionScale)>.01){
        this.motionScale=next;this.pixelRatio=Math.max(.75,Math.floor(this.basePixelRatio*next*100)/100);
        this.ratioCooldown=now+5000;this.cadence.length=0;
        this.renderer.setPixelRatio(this.pixelRatio);this.resize();
      }
    }
  }
  stats() {
    const info = this.renderer.info;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    return {
      backend: this.backend,
      gpuUnavailable:this.gpuUnavailable,
      mode: this.mode, focus: this.focus, selected: this.selected,
      row: this.row, overview: this.overview,
      loaded: this.parked, total: this.vehicles.length, bays: this.bayCount, queued: this.queue.length,
      fps: this.fps,
      renderMsAvg: +(sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length)).toFixed(2),
      renderMsP95: +(sorted[Math.floor(sorted.length * .95)] || 0).toFixed(2),
      drawCalls: this.lastDrawCalls, reflectorDraws: this.reflectorDraws, triangles: this.lastTriangles,
      pixelRatio: this.pixelRatio, motionScale:this.motionScale,
      qualityPreset:this.ultraQuality?'ultra':this.studioQuality?'studio':'standard',
      assetTier:this.assetTier,
      mobileVisualPhase:this.mobileVisualPhase,
      mobileResidentCount:this.mobile?this.cars.size:null,
      mobileResidentLimit:this.mobile?MOBILE_GALLERY_RESIDENT_LIMIT:null,
      geometries: info.memory.geometries, textures: info.memory.textures, programs: info.memory.programs,
      memoryConstrained:this.memoryConstrained, smoothWebKit:this.smoothWebKit, progressiveEntrance:this.progressiveEntrance, staticBatches:this.staticBatches, simpleArchMaterials:this.simpleArchMaterials, activeOverviewLODs:this.activeOverviewLODs??0, canvasPixels:this.canvas.width*this.canvas.height,
      detailResident:this.detailResident?1:0,detailPending:this.pendingDetail?1:0,prefetchBuffers:this.buffers.size,
      loadTimes: this.loadTimes,loadPhaseTimes:this.loadPhaseTimes,prefetchPeak:this.prefetchPeak,downloadPeak:this.downloadPeak,
      backgroundIdleDeferrals:this.backgroundIdleDeferrals,detailIdleDeferrals:this.detailIdleDeferrals,
      firstFrameMs: this.firstFrameAt === null ? null : Math.round(this.firstFrameAt - this.t0),
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null
    };
  }
  dispose() {
    if (this.disposeTask) return this.disposeTask;
    this.disposed = true;
    clearTimeout(this.mobileTrimTimer);clearTimeout(this.mobileQualityTimer);
    this.inputLifetime.close();
    clearTimeout(this.dragResetTimer);
    if (this.drag && this.stage.hasPointerCapture?.(this.drag.id)) {
      try { this.stage.releasePointerCapture(this.drag.id); } catch { /* pointer ended concurrently */ }
    }
    this.drag = null;
    this.stage.classList.remove('dragging');
    this.stage.style.cursor = '';
    this.cancelDetail();this.releaseDetail();
    this.entranceSeed?.cancel();this.entranceSeed=null;
    for (const c of this.dlControllers) c.abort();
    const downloads = [...this.buffers.values()];
    this.dlControllers.clear();this.bufferControllers.clear();
    this.buffers.clear();this.queue.length=0;this.queued.clear();
    this.controls?.dispose();
    if (this.renderer.hasInitialized()) this.renderer.setAnimationLoop(null);
    this.overviewPicker?.remove();
    this.studioCurtain?.remove();
    this.labels.forEach(label => label.remove());
    this.canvas.remove();
    // Leave the renderer and decoders alive until an already-started parse or
    // compile settles. Late holders are disposed by their owning queue's finally.
    this.disposeTask = (async () => {
      await Promise.allSettled([this.queueTask, this.detailTask, this.compileQueue, ...downloads]);
      this.ktx2?.dispose();
      for (const car of this.cars.values()) disposeModel(car);
      this.cars.clear();
      this.scene?.traverse(node => { if (node.isLight) node.shadow?.dispose?.(); });
      disposeResources(this.scene, [this.marbleFloor,this.daylightSky]);
      this.refl?.dispose?.();
      this.envTarget?.dispose();
      this.scene?.clear();
      await this.renderer.dispose().catch(() => {});
    })();
    return this.disposeTask;
  }
}

function silhouetteGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-2.25, .22);
  s.lineTo(-2.28, .5);
  s.quadraticCurveTo(-1.7, .74, -.95, .8);
  s.quadraticCurveTo(-.35, 1.08, .45, 1.06);
  s.quadraticCurveTo(1.25, 1.0, 1.85, .74);
  s.quadraticCurveTo(2.28, .6, 2.28, .42);
  s.lineTo(2.25, .22);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.86, bevelEnabled: true, bevelThickness: .1, bevelSize: .09, bevelSegments: 2, steps: 1, curveSegments: 8 });
  g.translate(0, 0, -.93);
  g.rotateY(Math.PI / 2);
  return g;
}

function roundedRing(w, h, r, thickness) {
  const shape = new THREE.Shape();
  const hw = w / 2, hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh); shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r); shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh); shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r); shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  const hole = new THREE.Path();
  const iw = hw - thickness, ih = hh - thickness, ir = Math.max(.1, r - thickness);
  hole.moveTo(-iw + ir, -ih);
  hole.lineTo(iw - ir, -ih); hole.quadraticCurveTo(iw, -ih, iw, -ih + ir);
  hole.lineTo(iw, ih - ir); hole.quadraticCurveTo(iw, ih, iw - ir, ih);
  hole.lineTo(-iw + ir, ih); hole.quadraticCurveTo(-iw, ih, -iw, ih - ir);
  hole.lineTo(-iw, -ih + ir); hole.quadraticCurveTo(-iw, -ih, -iw + ir, -ih);
  shape.holes.push(hole);
  return new THREE.ShapeGeometry(shape, 12);
}
