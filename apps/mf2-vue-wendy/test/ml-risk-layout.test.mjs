import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse,compileTemplate} from '@vue/compiler-sfc';
const source=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
const {descriptor}=parse(source);
test('risk badge contains status only, not paragraphs or technical details',()=>{
 const block=descriptor.template.content.match(/<span\b[^>]*data-risk[\s\S]*?<\/span>/)?.[0];
 assert.ok(block,'Risk uses a compact inline badge');
 assert.doesNotMatch(block,/<p\b|Variables|accionRecomendada/);
});
test('ML metadata remains available in keyboard-native disclosure',()=>{
 const block=descriptor.template.content.match(/<details class="ml-details">[\s\S]*?<\/details>/)?.[0];
 assert.ok(block);assert.match(block,/<summary>Detalles del análisis<\/summary>/);
 for(const hook of ['data-prediction-imputed','data-cluster-imputed','data-cluster-estimated','data-spending-real','data-spending-estimated','data-spending-unavailable'])assert.ok(block.includes(hook),hook);
});
test('Vue template still compiles',()=>{
 const result=compileTemplate({source:descriptor.template.content,filename:'App.vue',id:'ml-risk-layout'});
 assert.deepEqual(result.errors,[]);
});
