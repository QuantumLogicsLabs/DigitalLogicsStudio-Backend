const {createHttpError} = require('./httpError');
function validateTruthTable(inputs, outputs, rows) {
  const ports = [...inputs,...outputs];
  if (outputs.length > 32 || new Set(ports).size !== ports.length || ports.some(p => p.length > 64 || p.trim() !== p || /[.$\x00]/.test(p) || ['__proto__','constructor','prototype'].includes(p))) throw createHttpError(400,'Port names must be unique, safe and at most 64 characters; maximum 32 outputs.');
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== ports.length || ports.some(p => !Object.hasOwn(row,p) || ![0,1,false,true].includes(row[p]))) throw createHttpError(400,'Truth table rows must contain exactly the declared ports with binary values.');
    const key = inputs.map(p=>Number(row[p])).join('');
    if (seen.has(key)) throw createHttpError(400,'Truth table contains duplicate input combinations.');
    seen.add(key);
  }
}
module.exports = {validateTruthTable};
