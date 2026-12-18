/* Trilho — elevações via Open-Meteo Elevation API (Copernicus DEM GLO-90, global).
   API pública, sem chave, com CORS aberto (funciona a partir de file://). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Elevation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GLOBAL = typeof globalThis !== 'undefined' ? globalThis : null;
  var BASE = 'https://api.open-meteo.com/v1/elevation';
  var CHUNK = 100;       // máximo de coordenadas por pedido
  var PAUSE_MS = 250;    // pausa entre lotes (ser cortês com o serviço público)

  function defaultWait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function failureMessage(status) {
    if (status === 429) {
      return 'O serviço de elevação está ocupado (limite de pedidos). Tenta novamente dentro de 1 minuto.';
    }
    if (status === 400) return 'O serviço de elevação recusou os pontos (coordenadas inválidas?).';
    return 'O serviço de elevação respondeu com erro (' + status + ').';
  }

  /**
   * Devolve um array de elevações (metros, ou null) alinhado com points.
   * points: [{lat, lon}]. Opções (para testes): { fetchImpl, wait, pauseMs }.
   */
  async function lookup(points, opts) {
    opts = opts || {};
    var fetchImpl = opts.fetchImpl || ((typeof fetch === 'function' && GLOBAL) ? fetch.bind(GLOBAL) : null);
    var wait = opts.wait || defaultWait;
    var pause = opts.pauseMs != null ? opts.pauseMs : PAUSE_MS;
    var results = new Array(points.length).fill(null);
    if (!points.length) return results;
    if (!fetchImpl) throw new Error('O browser não suporta pedidos de elevação.');

    var calls = 0;
    for (var start = 0; start < points.length; start += CHUNK) {
      var chunk = points.slice(start, start + CHUNK);
      if (calls > 0 && pause > 0) await wait(pause);
      calls++;

      var lats = chunk.map(function (p) { return p.lat.toFixed(5); }).join(',');
      var lons = chunk.map(function (p) { return p.lon.toFixed(5); }).join(',');
      var url = BASE + '?latitude=' + lats + '&longitude=' + lons;

      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 25000) : null;
      var res;
      try {
        res = await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new Error('O pedido de elevação demorou demasiado. Tenta novamente.');
        }
        throw new Error('Sem ligação ao serviço de elevação. Verifica a ligação à internet.');
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!res.ok) throw new Error(failureMessage(res.status));
      var data;
      try { data = await res.json(); } catch (e) {
        throw new Error('Resposta inválida do serviço de elevação.');
      }
      var arr = data && data.elevation;
      if (!Array.isArray(arr) || arr.length !== chunk.length) {
        throw new Error('Resposta incompleta do serviço de elevação.');
      }
      for (var k = 0; k < chunk.length; k++) {
        var ele = arr[k];
        if (typeof ele === 'number' && Number.isFinite(ele)) results[start + k] = ele;
      }
    }
    return results;
  }

  return {
    lookup: lookup,
    SOURCE: 'Open-Meteo Elevation (Copernicus DEM GLO-90)',
    CHUNK: CHUNK
  };
});
