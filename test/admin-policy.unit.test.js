const test = require('node:test');
const assert = require('node:assert/strict');
const {pageSize,roleChange} = require('../src/utils/adminPolicy');
const {validateTruthTable} = require('../src/utils/truthTable');
test('pagination bounds',()=>{assert.equal(pageSize(undefined),25);assert.equal(pageSize('100'),100);for(const value of ['0','101','1.5',[],{}])assert.throws(()=>pageSize(value));});
test('role policy blocks administrator mutation and escalation',()=>{const actor={_id:'a',role:'admin'};assert.throws(()=>roleChange(actor,actor,'student'));assert.throws(()=>roleChange(actor,{_id:'b',role:'admin'},'student'));assert.throws(()=>roleChange(actor,{_id:'b',role:'student'},'admin'));assert.equal(roleChange(actor,{_id:'b',role:'student'},'instructor'),true);assert.equal(roleChange(actor,{_id:'b',role:'student'},'student'),false);});
test('truth tables accept binary rows and reject duplicate combinations',()=>{assert.doesNotThrow(()=>validateTruthTable(['A'],['Y'],[{A:0,Y:1},{A:true,Y:false}]));assert.throws(()=>validateTruthTable(['A'],['Y'],[{A:0,Y:1},{A:false,Y:0}]));assert.throws(()=>validateTruthTable(['A'],['Y'],[{A:0,Y:2}]));assert.throws(()=>validateTruthTable(['A'],['A'],[]));assert.throws(()=>validateTruthTable(['__proto__'],['Y'],[]));});
