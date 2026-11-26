import assert from 'node:assert/strict';
import test from 'node:test';
import { mobileCanvasPlan, mobileEvictionOrder, MOBILE_GALLERY_RESIDENT_LIMIT } from '../../../src/engine/mobile-resource-budget.js';

test('mobile home and detail have independent pixel ceilings', () => {
  const home = mobileCanvasPlan({width:430,height:775,devicePixelRatio:3});
  const detail = mobileCanvasPlan({width:430,height:775,devicePixelRatio:3,detail:true});
  assert.ok(home.pixelRatio <= 1.35);
  assert.ok(detail.pixelRatio > home.pixelRatio);
  assert.ok(home.pixelRatio**2*430*775 <= 620_000 + 2000);
  assert.ok(detail.pixelRatio**2*430*775 <= 900_000 + 2000);
});
test('eco preset keeps smaller buffers while still allowing detail clarity',()=>{
  const home = mobileCanvasPlan({width:430,height:775,devicePixelRatio:3,eco:true});
  const detail = mobileCanvasPlan({width:430,height:775,devicePixelRatio:3,eco:true,detail:true});
  assert.ok(detail.pixelRatio > home.pixelRatio);
  assert.ok(detail.pixelBudget < 900_000);
});
test('tiny viewport and non-retina never request more resolution than device',()=>{
  const p=mobileCanvasPlan({width:350,height:300,devicePixelRatio:1});
  assert.equal(p.pixelRatio,1);
});
test('mobile trim protects focused vehicle and releases least recently used',()=>{
  const ids=[0,1,2,3,4];const ages=new Map([[0,1],[1,2],[2,3],[3,4],[4,5]]);
  const evicted=mobileEvictionOrder(ids,ages,new Set([0,4]));
  assert.equal(MOBILE_GALLERY_RESIDENT_LIMIT,3);
  assert.deepEqual(evicted,[1,2]);
});
test('no eviction when resident count fits budget',()=>{
  assert.deepEqual(mobileEvictionOrder([0,1],new Map(),new Set([0])),[]);
});
