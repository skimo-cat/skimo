// Pluja o neu


L.TileLayerNoFlickering = L.TileLayer.extend({
        _refreshTileUrl: function(tile, url) {
                //use a image in background, so that only replace the actual tile, once image is loaded in cache!
                var img = new Image();
                img.onload = function() {
                        L.Util.requestAnimFrame(function() {
                                 tile.el.src = url;
                        });
                }
                img.src = url;
        },
        refresh: function() {
                //prevent _tileOnLoad/_tileReady re-triggering a opacity animation
                var leaflet_map = this._map;
                var wasAnimated = leaflet_map._fadeAnimated;
                leaflet_map._fadeAnimated = false;

                for (var key in this._tiles) {
                        var tile = this._tiles[key];
                        if (tile.current && tile.active) {
                                var oldsrc = tile.el.src;
                                var newsrc = this.getTileUrl(tile.coords);
                                if (oldsrc != newsrc) {
                                        //L.DomEvent.off(tile, 'load', this._tileOnLoad); ... this doesnt work!

                                        this._refreshTileUrl(tile,newsrc);
                                }
                        }
                }

                if (wasAnimated)
                        setTimeout(function() { leaflet_map._fadeAnimated = wasAnimated; }, 5000);
        }
});
L.tileLayerNoFlickering = function(url, options) {
    return new L.TileLayerNoFlickering(url, options);
}

const max_range_steps = 30;

// https://static-m.meteo.cat/tiles/plujaneu/{any}/{mes}/{dia}/{hora}/{minut}/{z}/000/000/{x}/000/000/{y}.png
var fillTo=function(a,b){null===b&&(b=3);var c=b-a.toString().length;b="";for(var d=0;d<c;d++)b=b.concat("0");return b.concat(a)};
var range_element = document.getElementById('plujaoneu-range');
var plujaneu_layer = L.tileLayerNoFlickering('https://static-m.meteo.cat/tiles/plujaneu/{any}/{mes}/{dia}/{hora}/{minut}/{z}/000/000/{x}/000/000/{y}.png', {attribution: '© <a href="https://www.meteo.cat/">Meteocat</a>', opacity:0.85, maxNativeZoom:7});
plujaneu_layer.getTileUrl = function(a) {let r=range_values[max_range_steps-1-range_element.value]; return L.Util.template(this._url,L.extend({any:r.any,mes:fillTo(r.mes, 2),dia:fillTo(r.dia, 2),hora:fillTo(r.hora, 2),minut:fillTo(r.min, 2),z:fillTo(a.z,2),x:fillTo(a.x,3),y:fillTo(Math.abs(a.y-127),3)}))};

const increment_mins = 6;
// Meteocat publishes each 6-minute frame with a delay of 6-12 minutes: skip the
// newest slots so the default (most recent) frame is never a 404.
const radar_latency_mins = 12;

var range_values = new Array();

setRangeValues();

// range_values[0] is the most recent frame, range_values[max_range_steps-1] the oldest
function setRangeValues() {
	range_values.length = 0;
	const step_ms = increment_mins * 60 * 1000;
	let t = Date.now() - radar_latency_mins * 60 * 1000;
	t -= t % step_ms; // epoch is UTC-aligned and 6 divides 60, so this lands on hh:00, hh:06, ...

	for (let i=0; i<max_range_steps; i++) {
		let curr_date = new Date(t - i * step_ms);
		range_values.push({
			'any': curr_date.getUTCFullYear(),
			'dia': curr_date.getUTCDate(),
			'mes': curr_date.getUTCMonth() + 1,
			'hora': curr_date.getUTCHours(),
			'min': curr_date.getUTCMinutes(),
			'utctime': curr_date.getTime()
		});
	}
}

function logoOverlaps() {
	return window.innerWidth < 445;
}

function setDateText(r) {
	let t = new Date(r.utctime);
	let dia = t.getDate();
	let any = t.getFullYear();
	let mes = t.getMonth() + 1;
	let hora = t.getHours();
	let min = t.getMinutes();
	document.getElementById("plujaoneu-text").innerHTML = fillTo(dia, 2) + "/" + fillTo(mes, 2) + "/" + any + " " + fillTo(hora, 2) + ":" + fillTo(min, 2);
}

function onLayerAddPlujaoNeu(e) {
	setRangeValues();
	let r = range_values[max_range_steps - 1 - range_element.value];
	setDateText(r);
	document.getElementById('plujaoneu-overlay').style.display = 'block';
	if (logoOverlaps()) {
		document.getElementById('logo-overlay').style.display = 'none';
	}
}

function updatePlujaoNeuTiles () {
	plujaneu_layer.refresh();

	let r = range_values[max_range_steps - 1 - range_element.value];
	setDateText(r);
}

function onRemoveLayerAddPlujaoNeu(e) {
	document.getElementById('plujaoneu-overlay').style.display = 'none';
	document.getElementById('logo-overlay').style.display = 'block';
}