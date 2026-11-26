import * as THREE from 'three';
import { cameraPosition, color as tslColor, mix, normalMap, positionWorld, smoothstep, texture, uv, vec2 } from 'three/tsl';

// The stadium occupies 64 x 38 metres. A single flat green colour loses all
// texture at broadcast-camera distances, so the diffuse map carries mowing,
// broad colour variation and fine individual grass fibres at different scales.
// The repeating height map supplies short-blade relief when the camera drops.
function randomSource(initial) {
  let seed = initial >>> 0;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return [canvas, canvas.getContext('2d', { alpha: false })];
}

function grassColourCanvas(size, mobile) {
  const [canvas, ctx] = makeCanvas(size);
  const random = randomSource(0x567e1a);

  // Lateral mower passes alternate the direction of the fibres. A natural
  // pitch has restrained, imperfect stripes rather than broad dark panels.
  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#2f6337');
  base.addColorStop(.47, '#285930');
  base.addColorStop(1, '#366b3a');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let stripe = 0; stripe < 16; stripe++) {
    const from = stripe * size / 16;
    const width = size / 16;
    const mow = ctx.createLinearGradient(from, 0, from + width, 0);
    const shade = stripe % 2 ? 'rgba(14,34,19,.12)' : 'rgba(169,202,128,.078)';
    mow.addColorStop(0, 'rgba(0,0,0,0)');
    mow.addColorStop(.16, shade);
    mow.addColorStop(.85, shade);
    mow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mow;
    ctx.fillRect(from, 0, width, size);
  }

  // Soil, chlorophyll and worn spots vary at metre scale. Blurred translucent
  // patches prevent the precise stripe layout from looking computer-generated.
  for (let i = 0; i < 390; i++) {
    const x = random() * size, y = random() * size;
    const radius = size * (.007 + random() * .046);
    const tint = random() > .56
      ? `rgba(175,193,88,${.025 + random() * .09})`
      : `rgba(12,42,22,${.035 + random() * .12})`;
    const patch = ctx.createRadialGradient(x, y, 0, x, y, radius);
    patch.addColorStop(0, tint);
    patch.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = patch;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // Draw the fibres as four batched canvas paths. This adds real visible leaf
  // shape and colour without hundreds of thousands of GPU draw calls.
  const strokes = mobile ? 95000 : 190000;
  const fibreColours = [
    'rgba(13,48,22,.36)',
    'rgba(158,189,100,.24)',
    'rgba(91,145,63,.45)',
    'rgba(200,210,133,.13)'
  ];
  ctx.lineCap = 'round';
  for (let layer = 0; layer < fibreColours.length; layer++) {
    ctx.beginPath();
    ctx.lineWidth = layer === 3 ? .55 : .75;
    ctx.strokeStyle = fibreColours[layer];
    for (let i = layer; i < strokes; i += fibreColours.length) {
      const x = random() * size, y = random() * size;
      const length = 1.4 + random() * (mobile ? 4.2 : 6.1);
      const lean = (random() - .5) * 2.2;
      ctx.moveTo(x, y);
      ctx.lineTo(x + lean, y - length);
    }
    ctx.stroke();
  }
  return canvas;
}

function scannedTurfTexture(kind, size, anisotropy) {
  // ambientCG Grass005, CC0: a short, dense turf surface with true colour and
  // OpenGL tangent-space normals. Keep source files in material-sources.
  const file = `stadium-grass005-${kind}-${size}k.webp`;
  const map = new THREE.TextureLoader().load(new URL(`../../assets/environment/${file}`, import.meta.url).href);
  map.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = anisotropy;
  return map;
}

export function createStadiumTurfMaterial({ mobile = false, anisotropy = 8 } = {}) {
  if(mobile){
    // At phone viewing distances the stadium field is a background surface.
    // One scanned Grass005 texture preserves colour without compiling the
    // desktop triple-sample TSL shader or synthesizing 95k canvas strokes.
    const photo=scannedTurfTexture('color',1,Math.min(anisotropy,2));
    photo.repeat.set(24,14);
    const mat=new THREE.MeshStandardMaterial({name:'Stadium turf mobile',map:photo,color:0x9cbb9c,roughness:.95,metalness:0});
    mat.userData.turfDetail='ambientCG Grass005 CC0 mobile PBR colour';
    return mat;
  }
  const diffuse = new THREE.CanvasTexture(grassColourCanvas(mobile ? 1536 : 2048, mobile));
  diffuse.colorSpace = THREE.SRGBColorSpace;
  diffuse.anisotropy = Math.min(anisotropy, mobile ? 4 : 8);

  const photo = scannedTurfTexture('color', mobile ? 1 : 2, Math.min(anisotropy, mobile ? 4 : 8));
  const normals = scannedTurfTexture('normal', mobile ? 1 : 2, Math.min(anisotropy, mobile ? 4 : 8));
  const details = uv().mul(vec2(24, 14));
  const material = new THREE.MeshStandardNodeMaterial({
    name: 'Stadium living turf',
    map: diffuse,
    color: 0xffffff,
    roughness: .95,
    metalness: 0
  });
  // The full-pitch map carries mowing and wear; the scanned maps supply
  // photographed leaf-level detail at a physically consistent local scale.
  // At broadcast height the wide mowing/colour transitions dominate. At
  // ground level the PBR scan takes over, exposing dense real leaf structure.
  const cameraDistance = positionWorld.sub(cameraPosition).length();
  const closeDetail = smoothstep(8, 34, cameraDistance).oneMinus();
  const scanWeight = closeDetail.mul(.31).add(.36);
  material.colorNode = mix(texture(diffuse).rgb, texture(photo, details).rgb.mul(tslColor(0xa8c5aa)), scanWeight);
  material.normalNode = normalMap(texture(normals, details), vec2(.65, .65));
  // The scene resource collector owns direct material textures; register TSL
  // sample sources as well so both scans are freed when leaving the gallery.
  material.turfScannedColorTexture = photo;
  material.turfScannedNormalTexture = normals;
  material.userData.turfDetail = 'mowing / worn patches / ambientCG Grass005 leaf-level CC0 scans';
  material.userData.turfDetailRepeat = [24, 14];
  return material;
}
