// The map's views, chosen as in weather maps: a column of buttons (an icon and its name; on phones a short one), one
// per layer, grouped; and at its foot the base map, shown as a picture of it, that opens a choice of all of them.
// Layers that paint the whole map in colour ({paint: true}: the radar, the forecast's snow) are shown one at a time.
// As Leaflet's layer control, it fires overlayadd / overlayremove / baselayerchange on the map with {layer, name}.
const LP_GROUPS = {forecast: 'Previsió', now: 'Observacions', map: 'Mapa'};
const LP_THUMB = {z: 11, lat: 42.42, lon: 2.13};   // Puigmal, inside every base map's area

var LayerPicker = L.Control.extend({
    options: {position: 'topright'},

    // baseMaps: {name: layer}; overlays: [[layer, name, {label, icon, group, paint}]]
    initialize(baseMaps, overlays = []) {
        this._bases = Object.entries(baseMaps).map(([name, layer]) => ({name, layer}));
        this._overlays = [];
        overlays.forEach(args => this.addOverlay(...args));
    },
    addOverlay(layer, name, opts = {}) {
        this._overlays.push({layer, name, label: opts.label || name, short: opts.short || opts.label || name, icon: opts.icon || 'i-layers', group: opts.group || 'map', paint: !!opts.paint});
        if (this._map) this._render();
        return this;
    },

    onAdd(map) {
        this._div = L.DomUtil.create('div', 'lp');
        L.DomEvent.disableClickPropagation(this._div);
        L.DomEvent.disableScrollPropagation(this._div);
        this._div.addEventListener('click', e => this._click(e));
        // layers turned on or off by anyone (a panel's close button, code): the buttons follow
        this._onLayer = e => {
            let o = this._overlays.find(o => o.layer === e.layer);
            if (o) { map.fire(e.type === 'layeradd' ? 'overlayadd' : 'overlayremove', {layer: o.layer, name: o.name}); this._state(); }
        };
        map.on('layeradd layerremove', this._onLayer);
        this._onOutside = e => { if (!this._div.contains(e.target)) this._showBases(false); };
        document.addEventListener('pointerdown', this._onOutside);
        this._onKey = e => { if (e.key === 'Escape') this._showBases(false); };
        document.addEventListener('keydown', this._onKey);
        this._render();
        return this._div;
    },
    onRemove(map) {
        map.off('layeradd layerremove', this._onLayer);
        document.removeEventListener('pointerdown', this._onOutside);
        document.removeEventListener('keydown', this._onKey);
    },

    _render() {
        let row = (o, i) => `<button type="button" class="lp-row" data-i="${i}" title="${o.label}" aria-label="${o.label}">` +
            `<svg class="i"><use href="#${o.icon}"/></svg><span>${o.label}</span><small>${o.short}</small></button>`;
        let html = Object.entries(LP_GROUPS).map(([g, title]) => {
            let rows = this._overlays.map((o, i) => o.group === g ? row(o, i) : '').join('');
            if (g === 'map') rows += `<button type="button" class="lp-row lp-base" title="Mapa base" aria-label="Mapa base" aria-haspopup="true">` +
                `<img class="lp-thumb" alt=""><span>Mapa base</span><small>Mapa</small></button>`;
            return rows && `<div class="lp-group"><h4>${title}</h4>${rows}</div>`;
        }).join('');
        html += `<div class="lp-bases" hidden>${this._bases.map((b, i) =>
            `<button type="button" class="lp-basechoice" data-b="${i}"><img alt="" data-src="${lpThumbUrl(b.layer)}"><span>${b.name}</span></button>`).join('')}</div>`;
        this._div.innerHTML = html;
        this._state();
    },
    _state() {   // which are on
        let map = this._map;
        this._div.querySelectorAll('.lp-row[data-i]').forEach(b => b.setAttribute('aria-pressed', map.hasLayer(this._overlays[b.dataset.i].layer)));
        let base = this._bases.find(b => map.hasLayer(b.layer)) || this._bases[0];
        this._div.querySelectorAll('.lp-basechoice').forEach(b => b.setAttribute('aria-pressed', this._bases[b.dataset.b] === base));
        let thumb = this._div.querySelector('.lp-thumb'), url = lpThumbUrl(base.layer);
        if (thumb.getAttribute('src') !== url) thumb.src = url;
        this._div.querySelector('.lp-base').title = `Mapa base: ${base.name}`;
    },
    _showBases(show) {
        let pop = this._div.querySelector('.lp-bases');
        if (!pop || pop.hidden === !show) return;
        pop.hidden = !show;
        this._div.querySelector('.lp-base').setAttribute('aria-expanded', show);
        if (show) pop.querySelectorAll('img[data-src]').forEach(img => { img.src = img.dataset.src; img.removeAttribute('data-src'); });   // only once opened
    },
    _click(e) {
        let map = this._map, b = e.target.closest('button');
        if (!b) return;
        if (b.classList.contains('lp-base')) return this._showBases(this._div.querySelector('.lp-bases').hidden);
        if (b.dataset.b !== undefined) {
            let chosen = this._bases[b.dataset.b];
            if (!map.hasLayer(chosen.layer)) {
                this._bases.forEach(x => x !== chosen && map.hasLayer(x.layer) && map.removeLayer(x.layer));
                map.addLayer(chosen.layer);
                chosen.layer.bringToBack?.();
                map.fire('baselayerchange', {layer: chosen.layer, name: chosen.name});
            }
            this._showBases(false);
            return this._state();
        }
        let o = this._overlays[b.dataset.i];
        if (map.hasLayer(o.layer)) return map.removeLayer(o.layer);
        if (o.paint) this._overlays.forEach(x => x !== o && x.paint && map.hasLayer(x.layer) && map.removeLayer(x.layer));
        map.addLayer(o.layer);
    },
});

// A picture of a base map: one of its tiles (WMS: the same square, asked for in Web Mercator)
function lpThumbUrl(layer) {
    let {z, lat, lon} = LP_THUMB, n = 2 ** z;
    let x = Math.floor((lon + 180) / 360 * n), y = Math.floor((1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2 * n);
    if (layer.wmsParams) {
        let size = 2 * Math.PI * 6378137 / n, west = -Math.PI * 6378137 + x * size, north = Math.PI * 6378137 - y * size;
        let params = {...layer.wmsParams, [parseFloat(layer.wmsParams.version) >= 1.3 ? 'crs' : 'srs']: 'EPSG:3857'};
        return layer._url + L.Util.getParamString(params, layer._url) + `&bbox=${west},${north - size},${west + size},${north}`;
    }
    let subdomains = layer.options.subdomains;
    return L.Util.template(layer._url, {...layer.options, s: typeof subdomains === 'string' ? subdomains[0] : subdomains?.[0], x, y, z, r: ''});
}
