/* Trilho — utilitários geográficos e de formatação (PT-PT). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Geo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RAD = Math.PI / 180;
  var EARTH_R = 6371008.8;

  /** Distância em metros entre dois pontos {lat, lon} (fórmula de Haversine). */
  function haversine(a, b) {
    var dLat = (b.lat - a.lat) * RAD;
    var dLon = (b.lon - a.lon) * RAD;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function totalDistance(points) {
    var total = 0;
    for (var i = 1; i < points.length; i++) total += haversine(points[i - 1], points[i]);
    return total;
  }

  /** Resumo altimétrico: null se houver menos de 2 pontos com elevação. */
  function elevationSummary(points) {
    var gain = 0, loss = 0, min = Infinity, max = -Infinity, count = 0, prev = null;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p.ele == null || !Number.isFinite(p.ele)) continue;
      var e = p.ele;
      count++;
      if (e < min) min = e;
      if (e > max) max = e;
      if (prev !== null) {
        var d = e - prev;
        if (d > 0) gain += d; else loss -= d;
      }
      prev = e;
    }
    if (count < 2) return null;
    return { gain: gain, loss: loss, min: min, max: max, count: count };
  }

  /* ── Ramer–Douglas–Peucker (iterativo, sem recursão) ─────────── */

  function sqSegDist(px, py, ax, ay, bx, by) {
    var x = ax, y = ay;
    var dx = bx - ax, dy = by - ay;
    if (dx !== 0 || dy !== 0) {
      var t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
      if (t > 1) { x = bx; y = by; }
      else if (t > 0) { x = ax + t * dx; y = ay + t * dy; }
    }
    dx = px - x; dy = py - y;
    return dx * dx + dy * dy;
  }

  /** Simplifica uma linha de objetos com coordenadas numéricas .x/.y. */
  function rdp(samples, epsilon) {
    var n = samples.length;
    if (n <= 2) return samples.slice();
    var epsSq = epsilon * epsilon;
    var keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    var stack = [[0, n - 1]];
    while (stack.length) {
      var seg = stack.pop();
      var first = seg[0], last = seg[1];
      var maxDist = epsSq, index = -1;
      var ax = samples[first].x, ay = samples[first].y;
      var bx = samples[last].x, by = samples[last].y;
      for (var i = first + 1; i < last; i++) {
        var d = sqSegDist(samples[i].x, samples[i].y, ax, ay, bx, by);
        if (d > maxDist) { maxDist = d; index = i; }
      }
      if (index !== -1) {
        keep[index] = 1;
        stack.push([first, index], [index, last]);
      }
    }
    var out = [];
    for (var k = 0; k < n; k++) if (keep[k]) out.push(samples[k]);
    return out;
  }

  /** RDP sobre pontos {lat, lon, ...} com tolerância em metros. */
  function rdpLatLon(points, toleranceMeters) {
    if (points.length <= 2) return points.slice();
    var lat0 = points[0].lat;
    var lon0 = points[0].lon;
    var cos = Math.cos(lat0 * RAD);
    var projected = new Array(points.length);
    for (var i = 0; i < points.length; i++) {
      projected[i] = {
        x: (points[i].lon - lon0) * RAD * EARTH_R * cos,
        y: (points[i].lat - lat0) * RAD * EARTH_R,
        i: i
      };
    }
    return rdp(projected, toleranceMeters).map(function (s) { return points[s.i]; });
  }

  /**
   * Prepara um track importado para edição: se tiver mais de maxPoints
   * pontos, simplifica com tolerância crescente (começa em 3 m) até caber.
   */
  function simplifyForEditing(points, maxPoints) {
    var limit = maxPoints || 300;
    if (!points || points.length <= limit) {
      return { points: (points || []).slice(), tolerance: 0 };
    }
    var tol = 3;
    var simplified = rdpLatLon(points, tol);
    while (simplified.length > limit && tol < 2000) {
      tol *= 1.7;
      simplified = rdpLatLon(points, tol);
    }
    if (simplified.length > limit) {
      // Caso patológico (milhares de pontos quase coincidentes): amostragem uniforme.
      var step = (points.length - 1) / (limit - 1);
      var sampled = [];
      for (var k = 0; k < limit; k++) sampled.push(points[Math.round(k * step)]);
      return { points: sampled, tolerance: Math.round(tol * 10) / 10 };
    }
    return { points: simplified, tolerance: Math.round(tol * 10) / 10 };
  }

  /* ── Formatação PT-PT ─────────────────────────────────────────── */

  function formatDecimal(value, decimals) {
    if (!Number.isFinite(value)) return '—';
    var d = Math.max(0, Math.min(6, decimals | 0));
    var s = value.toFixed(d);
    if (Number(s) === 0) s = (0).toFixed(d);
    return s.replace('.', ',');
  }

  /** Número principal de distância em km (sem unidade), com casas adaptadas à magnitude. */
  function formatKm(meters) {
    var km = Math.max(0, Number.isFinite(meters) ? meters : 0) / 1000;
    if (km === 0) return '0,00';
    if (km < 9.995) return formatDecimal(km, 2);
    if (km < 99.95) return formatDecimal(km, 1);
    return formatDecimal(km, 0);
  }

  /** Distância legível: "420 m", "3,47 km", "134 km". */
  function formatDistance(meters) {
    var m = Math.max(0, Number.isFinite(meters) ? meters : 0);
    var rounded = Math.round(m);
    if (rounded < 1000) return rounded + ' m';
    return formatKm(m) + ' km';
  }

  function formatCoord(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
    var ns = lat >= 0 ? 'N' : 'S';
    var ew = lon >= 0 ? 'E' : 'O';
    return Math.abs(lat).toFixed(4) + '° ' + ns + ' · ' + Math.abs(lon).toFixed(4) + '° ' + ew;
  }

  function formatPair(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
    return lat.toFixed(5) + ', ' + lon.toFixed(5);
  }

  /** Nome de ficheiro seguro: "Serra do Açor — teste" → "serra-do-acor-teste". */
  function slugify(text) {
    var s = String(text == null ? '' : text);
    if (s.normalize) s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s.length > 60) s = s.slice(0, 60).replace(/-+$/g, '');
    return s || 'rota';
  }

  function normalizeLon(lon) {
    return ((lon + 180) % 360 + 360) % 360 - 180;
  }

  function round6(n) {
    return Math.round(n * 1e6) / 1e6;
  }

  return {
    EARTH_R: EARTH_R,
    haversine: haversine,
    totalDistance: totalDistance,
    elevationSummary: elevationSummary,
    rdp: rdp,
    rdpLatLon: rdpLatLon,
    simplifyForEditing: simplifyForEditing,
    formatDecimal: formatDecimal,
    formatKm: formatKm,
    formatDistance: formatDistance,
    formatCoord: formatCoord,
    formatPair: formatPair,
    slugify: slugify,
    normalizeLon: normalizeLon,
    round6: round6
  };
});
