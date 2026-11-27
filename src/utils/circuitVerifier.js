const { createHttpError } = require('./httpError');
const fail = message => { throw createHttpError(400, message); };
const arity = { NOT: 1, BUF: 1, AND: 2, OR: 2, XOR: 2, NAND: 2, NOR: 2, XNOR: 2 };
function evaluate(type, a, b) {
  switch (type) {
    case 'NOT': return 1-a; case 'BUF': return a;
    case 'AND': return a & b; case 'OR': return a | b; case 'XOR': return a ^ b;
    case 'NAND': return 1-(a & b); case 'NOR': return 1-(a | b); case 'XNOR': return 1-(a ^ b);
  }
}
// Graph references are input:<port> or gate:<id>. Output keys are catalog ports.
function verifyCircuit(problem, circuit) {
  const { inputs, outputs, truthTable } = problem;
  if (!inputs?.length || inputs.length > 10 || !outputs?.length || outputs.length > 32 || truthTable?.length !== 2 ** inputs.length) fail('Problem has no supported complete truth table.');
  require('./truthTable').validateTruthTable(inputs, outputs, truthTable);
  if (!circuit || !Array.isArray(circuit.gates) || circuit.gates.length > 256 || !circuit.outputs || typeof circuit.outputs !== 'object' || Array.isArray(circuit.outputs)) fail('Invalid circuit graph.');
  const sources = new Set(inputs.map(p => `input:${p}`));
  const gates = new Map();
  for (const gate of circuit.gates) {
    if (!gate || typeof gate.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(gate.id) || !Object.hasOwn(arity, gate.type) || !Array.isArray(gate.inputs) || gate.inputs.length !== arity[gate.type] || gate.inputs.some(x => typeof x !== 'string')) fail('Invalid gate.');
    const ref = `gate:${gate.id}`;
    if (gates.has(ref)) fail('Duplicate gate identifier.');
    gates.set(ref, gate);
  }
  const order = [], visiting = new Set(), visited = new Set();
  function visit(ref) {
    if (sources.has(ref) || visited.has(ref)) return;
    if (!gates.has(ref)) fail('Unknown circuit reference.');
    if (visiting.has(ref)) fail('Circuit contains a cycle.');
    visiting.add(ref); const gate = gates.get(ref);
    gate.inputs.forEach(visit); visiting.delete(ref); visited.add(ref); order.push([ref, gate]);
  }
  for (const ref of gates.keys()) visit(ref);
  if (Object.keys(circuit.outputs).length !== outputs.length || outputs.some(p => !Object.hasOwn(circuit.outputs,p) || typeof circuit.outputs[p] !== 'string')) fail('Output mapping must match catalog ports.');
  outputs.forEach(p => visit(circuit.outputs[p]));
  let passed = 0;
  for (const row of truthTable) {
    const values = new Map(inputs.map(p => [`input:${p}`, Number(row[p])]));
    for (const [ref, gate] of order) values.set(ref, evaluate(gate.type, ...gate.inputs.map(x => values.get(x))));
    if (outputs.every(p => values.get(circuit.outputs[p]) === Number(row[p]))) passed++;
  }
  return { correct: passed === truthTable.length, passed, total: truthTable.length };
}
module.exports = { verifyCircuit };
