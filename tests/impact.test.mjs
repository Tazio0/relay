import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeImpact } from '../.test-build/impact.js';
import { resources, dependencies } from '../.test-build/example.js';
test('propagates downstream and excludes unrelated resources', () => {
 const r = analyzeImpact(resources, dependencies, ['schema']);
 assert.deepEqual(r.affected.map(x=>x.id), ['api','docs','release','tests','ui']);
 assert.equal(r.complete,true);
 assert.deepEqual(r.affected.find(x=>x.id==='release').path,['schema','api','tests','release']);
 assert.equal(r.affected.find(x=>x.id==='docs').confidence,'inferred');
});
test('cycles terminate and changed roots are excluded', () => {
 const r = analyzeImpact(resources,[...dependencies,{prerequisite:'release',dependent:'schema',evidence:'cycle',confidence:'confirmed'}],['schema']);
 assert.equal(r.affected.length,5); assert.equal(r.complete,true);
});
test('budget exhaustion is explicit',()=>{
 const r=analyzeImpact(resources,dependencies,['schema'],1); assert.equal(r.complete,false); assert.equal(r.examinedEdges,1);
});
test('confirmed evidence supersedes inferred evidence',()=>{
 const r=analyzeImpact(resources,[...dependencies,{prerequisite:'schema',dependent:'docs',evidence:'confirmed reference',confidence:'confirmed'}],['schema']);
 assert.equal(r.affected.find(x=>x.id==='docs').confidence,'confirmed');
});
test('rejects unknown resources',()=>assert.throws(()=>analyzeImpact(resources,dependencies,['missing'])));
test('input order does not change impact',()=>assert.deepEqual(analyzeImpact(resources,dependencies,['schema']),analyzeImpact([...resources].reverse(),[...dependencies].reverse(),['schema'])));
test('no changes produces no impacts',()=>assert.deepEqual(analyzeImpact(resources,dependencies,[]),{affected:[],complete:true,examinedEdges:0}));
