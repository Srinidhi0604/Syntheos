(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AlphaFoldView = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BANDS = [
    { key: 'very-high', label: 'Very high', min: 90, color: '#0053d6' },
    { key: 'confident', label: 'Confident', min: 70, color: '#65cbf3' },
    { key: 'low', label: 'Low', min: 50, color: '#ffdb13' },
    { key: 'very-low', label: 'Very low', min: -Infinity, color: '#ff7d45' }
  ];

  var PAE_STOPS = [
    [0, 26, 107, 160],
    [0.25, 101, 190, 214],
    [0.5, 255, 222, 89],
    [0.75, 244, 144, 66],
    [1, 189, 45, 38]
  ];

  function valueOf(residue) {
    if (!residue) return null;
    var value = residue.plddt != null ? residue.plddt : residue.b;
    return Number.isFinite(value) ? value : null;
  }

  function bandOf(plddt) {
    if (!Number.isFinite(plddt)) return null;
    if (plddt >= 90) return BANDS[0];
    if (plddt >= 70) return BANDS[1];
    if (plddt >= 50) return BANDS[2];
    return BANDS[3];
  }

  function confidenceAvailable(residues) {
    if (!Array.isArray(residues)) return false;
    return residues.some(function (residue) {
      var value = valueOf(residue);
      return value != null && value > 0;
    });
  }

  function summarize(residues) {
    var list = Array.isArray(residues) ? residues : [];
    var counts = { 'very-high': 0, confident: 0, low: 0, 'very-low': 0 };
    var total = 0;
    var sum = 0;
    for (var i = 0; i < list.length; i++) {
      var value = valueOf(list[i]);
      if (value == null || value <= 0) continue;
      total++;
      sum += value;
      counts[bandOf(value).key]++;
    }
    return {
      available: total > 0,
      count: total,
      mean: total ? Math.round((sum / total) * 10) / 10 : null,
      counts: counts
    };
  }

  function downsample(matrix, maxSize) {
    if (!Array.isArray(matrix) || !matrix.length) return null;
    var n = matrix.length;
    for (var r = 0; r < n; r++) {
      if (!Array.isArray(matrix[r]) || matrix[r].length !== n) return null;
    }
    var limit = Math.max(1, Math.floor(maxSize || 260));
    if (n <= limit) {
      var identity = [];
      for (var k = 0; k <= n; k++) identity.push(k);
      return {
        matrix: matrix,
        size: n,
        sourceSize: n,
        binStarts: identity,
        method: 'none',
        factor: 1
      };
    }
    var m = Math.min(limit, n);
    var starts = [];
    for (var b = 0; b <= m; b++) starts.push(Math.floor((b * n) / m));
    starts[m] = n;
    var out = new Array(m);
    for (var i = 0; i < m; i++) {
      out[i] = new Array(m);
      for (var j = 0; j < m; j++) {
        var worst = -Infinity;
        for (var x = starts[i]; x < starts[i + 1]; x++) {
          var row = matrix[x];
          for (var y = starts[j]; y < starts[j + 1]; y++) {
            var v = row[y];
            if (Number.isFinite(v) && v > worst) worst = v;
          }
        }
        out[i][j] = Number.isFinite(worst) ? worst : null;
      }
    }
    return {
      matrix: out,
      size: m,
      sourceSize: n,
      binStarts: starts,
      method: 'max',
      factor: n / m
    };
  }

  function paeColor(value, domainMax) {
    var max = Number.isFinite(domainMax) && domainMax > 0 ? domainMax : 31.75;
    var t = Number.isFinite(value) ? Math.max(0, Math.min(1, value / max)) : 1;
    var upper = PAE_STOPS.length - 1;
    for (var i = 0; i < upper; i++) {
      var a = PAE_STOPS[i];
      var b = PAE_STOPS[i + 1];
      if (t >= a[0] && t <= b[0]) {
        var f = (t - a[0]) / (b[0] - a[0]);
        var rgb = [1, 2, 3].map(function (c) {
          return Math.round(a[c] + (b[c] - a[c]) * f);
        });
        return 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
      }
    }
    var last = PAE_STOPS[upper];
    return 'rgb(' + last[1] + ',' + last[2] + ',' + last[3] + ')';
  }

  function paeDomain(raw) {
    var declared = raw && Number.isFinite(raw.maxPredictedAlignedError)
      ? raw.maxPredictedAlignedError
      : (raw && Number.isFinite(raw.max) ? raw.max : null);
    var max = 0;
    if (raw && Array.isArray(raw.pae)) {
      for (var i = 0; i < raw.pae.length; i++) {
        var row = raw.pae[i];
        if (!Array.isArray(row)) continue;
        for (var j = 0; j < row.length; j++) {
          if (Number.isFinite(row[j]) && row[j] > max) max = row[j];
        }
      }
    }
    var domain = Math.max(declared || 0, max, 0.1);
    return {
      max: Math.max(max, declared || 0),
      domain: domain
    };
  }

  function paeResidue(meta, index, size) {
    var residues = meta && Array.isArray(meta.residues) ? meta.residues : [];
    if (!residues.length) return null;
    if (residues.length === size && Number.isInteger(index) && index >= 0 && index < size) {
      return residues[index];
    }
    for (var i = 0; i < residues.length; i++) {
      if (residues[i].sequenceIndex === index + 1) return residues[i];
    }
    return null;
  }

  function findResidue(meta, mutation) {
    var residues = meta && Array.isArray(meta.residues) ? meta.residues : [];
    var position = mutation && Number.isInteger(mutation.position) ? mutation.position : Number(mutation && mutation.position);
    if (!Number.isInteger(position) || position < 1) return null;
    for (var i = 0; i < residues.length; i++) {
      if (residues[i].sequenceIndex === position) return residues[i];
    }
    for (var j = 0; j < residues.length; j++) {
      if (String(residues[j].resi) === String(position) &&
          (!mutation.chain || !residues[j].chain || residues[j].chain === mutation.chain)) {
        return residues[j];
      }
    }
    return null;
  }

  function validateMutation(meta, mutation) {
    if (!meta || !Array.isArray(meta.residues) || !meta.residues.length) {
      return { ok: false, reason: 'Structure metadata is not loaded, so the mutation marker cannot be placed.', residue: null };
    }
    var position = Number(mutation && mutation.position);
    if (!Number.isInteger(position) || position < 1) {
      return { ok: false, reason: 'The mutation position is not a valid residue number.', residue: null };
    }
    var wild = String(mutation && (mutation.wild || (mutation.code || '').charAt(0)) || '').toUpperCase();
    if (meta.sequence && wild) {
      var actualWild = String(meta.sequence).charAt(position - 1).toUpperCase();
      if (actualWild && actualWild !== wild) {
        return {
          ok: false,
          reason: 'Reference sequence at position ' + position + ' is ' + actualWild + ', not ' + wild + '.',
          residue: null
        };
      }
    }
    var residue = findResidue(meta, mutation);
    if (!residue) {
      var observed = meta.residues.map(function (r) { return r.sequenceIndex; }).filter(Number.isInteger);
      if (observed.length) {
        var first = Math.min.apply(null, observed);
        var last = Math.max.apply(null, observed);
        if (position >= first && position <= last) {
          return {
            ok: false,
            reason: 'Residue ' + position + ' is not present in the modeled coordinates (missing or unresolved in this model).',
            residue: null
          };
        }
        return {
          ok: false,
          reason: 'Residue ' + position + ' is outside the residues modeled by this structure (' + first + '–' + last + ').',
          residue: null
        };
      }
      return { ok: false, reason: 'This model has no residue mapping for position ' + position + '.', residue: null };
    }
    if (wild && residue.aa && String(residue.aa).toUpperCase() !== wild) {
      return {
        ok: false,
        reason: 'Model residue ' + position + ' is ' + residue.aa + ', not the expected reference ' + wild + '.',
        residue: null
      };
    }
    return { ok: true, reason: '', residue: residue };
  }

  return {
    BANDS: BANDS,
    bandOf: bandOf,
    valueOf: valueOf,
    confidenceAvailable: confidenceAvailable,
    summarize: summarize,
    downsample: downsample,
    paeColor: paeColor,
    paeDomain: paeDomain,
    paeResidue: paeResidue,
    findResidue: findResidue,
    validateMutation: validateMutation
  };
});
