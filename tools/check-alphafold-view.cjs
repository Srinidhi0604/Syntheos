'use strict';
const assert = require('assert');
const AF = require('../src/main/resources/static/alphafold-view.js');

assert.strictEqual(AF.bandOf(90).key, 'very-high');
assert.strictEqual(AF.bandOf(89.9).key, 'confident');
assert.strictEqual(AF.bandOf(70).key, 'confident');
assert.strictEqual(AF.bandOf(69.9).key, 'low');
assert.strictEqual(AF.bandOf(50).key, 'low');
assert.strictEqual(AF.bandOf(49.9).key, 'very-low');
assert.strictEqual(AF.bandOf(null), null);

assert.strictEqual(AF.confidenceAvailable([{ plddt: 0 }, { plddt: null }]), false);
assert.strictEqual(AF.confidenceAvailable([{ plddt: 75 }, { b: 60 }]), true);

const summary = AF.summarize([{ plddt: 95 }, { plddt: 80 }, { plddt: 60 }, { plddt: 20 }, { plddt: 0 }, { b: 72 }]);
assert.strictEqual(summary.available, true);
assert.strictEqual(summary.count, 5);
assert.strictEqual(summary.mean, 65.4);
assert.deepStrictEqual(summary.counts, { 'very-high': 1, confident: 2, low: 1, 'very-low': 1 });

const small = AF.downsample([[0, 2], [1, 3]], 10);
assert.strictEqual(small.method, 'none');
assert.strictEqual(small.size, 2);
assert.deepStrictEqual(small.binStarts, [0, 1, 2]);
assert.strictEqual(small.matrix[1][1], 3);
assert.strictEqual(AF.downsample([[1, 2]], 4), null);
assert.strictEqual(AF.downsample([[1, 2], [3, 4]], 1).size, 1);

const raw = [];
const n = 600;
for (let i = 0; i < n; i++) {
  raw[i] = new Array(n);
  for (let j = 0; j < n; j++) raw[i][j] = i + j;
}
const rawCopy = raw[0][0];
const ds = AF.downsample(raw, 260);
assert.strictEqual(ds.method, 'max');
assert.strictEqual(ds.sourceSize, 600);
assert.strictEqual(ds.size, 260);
assert.strictEqual(ds.binStarts[0], 0);
assert.strictEqual(ds.binStarts[260], 600);
assert.strictEqual(ds.matrix[0][0], 2 * (ds.binStarts[1] - 1));
assert.strictEqual(ds.matrix[1][2], (ds.binStarts[2] - 1) + (ds.binStarts[3] - 1));
assert.strictEqual(raw[0][0], rawCopy);
assert.strictEqual(raw.length, 600);

assert.notStrictEqual(AF.paeColor(0, 31.75), AF.paeColor(31.75, 31.75));
assert.strictEqual(AF.paeColor(-5, 20), AF.paeColor(0, 20));
assert.strictEqual(AF.paeColor(99, 20), AF.paeColor(20, 20));
const domain = AF.paeDomain({ max: 14, pae: [[0, 3], [3, 0]] });
assert.strictEqual(domain.domain, 14);
assert.strictEqual(domain.max, 14);
assert.strictEqual(AF.paeDomain({ pae: [[0, 9], [9, 0]] }).domain, 9);

const meta = {
  sequence: 'ACDEFGHIKL',
  residues: [
    { chain: 'A', resi: '101', aa: 'A', sequenceIndex: 1 },
    { chain: 'A', resi: '102', aa: 'C', sequenceIndex: 2 },
    { chain: 'A', resi: '106', aa: 'G', sequenceIndex: 6 }
  ]
};
assert.strictEqual(AF.paeResidue(meta, 0, 3).resi, '101');
assert.strictEqual(AF.paeResidue(meta, 5, 10).resi, '106');
assert.strictEqual(AF.paeResidue(meta, 3, 10), null);
assert.strictEqual(AF.findResidue(meta, { position: 6 }).resi, '106');

const ok = AF.validateMutation(meta, { position: 1, wild: 'A' });
assert.strictEqual(ok.ok, true);
assert.strictEqual(ok.residue.resi, '101');
assert.match(AF.validateMutation(meta, { position: 4, wild: 'E' }).reason, /not present in the modeled coordinates/);
assert.match(AF.validateMutation(meta, { position: 20, wild: 'X' }).reason, /outside the residues modeled/);
assert.match(AF.validateMutation(meta, { position: 1, wild: 'G' }).reason, /Reference sequence at position 1 is A/);
assert.strictEqual(AF.validateMutation(meta, { position: 2, wild: 'C' }).ok, true);
assert.match(AF.validateMutation({ residues: [] }, { position: 1, wild: 'A' }).reason, /not loaded/);
assert.match(AF.validateMutation(meta, { position: 0, wild: 'A' }).reason, /not a valid residue number/);

console.log('PASS: AlphaFold view helpers (confidence bands, summary, PAE downsampling/colour/domain, mutation mapping)');
