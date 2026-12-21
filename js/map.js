var outdoors_layer = L.tileLayer('https://tile.thunderforest.com/outdoors/{z}/{x}/{y}.png?apikey=7c352c8ff1244dd8b732e349e0b0fe8d', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
});
//var Esri_WorldImagery = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
//    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
//});

// Fatmap (previous satellite provider) shut down in 2024
var satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
});

var atesLayer = L.tileLayer.wms('https://geoserver.atesmaps.org/wms?TRANSPARENT=true&', {
    layers: ' ATES:ates_all',
    transparent: true,
    format: 'image/png',
    attribution: '<a href="https://atesmaps.org">Atesmaps</a>'
});

var allausLayer = L.tileLayer.wms('https://geoserver.atesmaps.org/wms?TRANSPARENT=true&', {
    layers: ' ATES:allaus_all',
    transparent: true,
    format: 'image/png',
    attribution: '<a href="https://atesmaps.org">Atesmaps</a>'
});

// ----
const serveiTopoCache = L.tileLayer.wms("https://geoserveis.icgc.cat/icc_mapesmultibase/utm/wms/service?", {
layers: 'topo',
format: 'image/jpeg',
continuousWorld: true,
attribution: 'Institut Cartogràfic i Geològic de Catalunya',
});

const serveiOrtoCache = L.tileLayer.wms("https://geoserveis.icgc.cat/icc_mapesmultibase/utm/wms/service?", {
layers: 'orto',
format: 'image/jpeg',
continuousWorld: true,
attribution: 'Institut Cartogràfic i Geològic de Catalunya',
});


const ortoHibridaICGC = L.tileLayer('https://geoserveis.icgc.cat/servei/catalunya/mapa-base/wmts/orto-hibrida/MON3857NW/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: 'Institut Cartogràfic i Geològic de Catalunya CC-BY-4.0'
});
// ----

var map = L.map('map', {layers: [outdoors_layer], zoomControl: false});
L.control.zoom({position: 'bottomright'}).addTo(map);
map.on('load', function() {
    loadWebcams();
    loadRefus();
    getBPAData();
});
// Start framing the Pyrenees, where all the cims are (adapts to the screen size)
// Initial view only (the map never moves on its own afterwards).
// On narrow screens fitting the whole range zooms out too far: show the Catalan Pyrenees.
if (window.innerWidth < 600) {
    map.setView([42.5, 1.25], 8);
} else {
    map.fitBounds([[42.15, -0.55], [42.85, 2.3]]);
}

var baseMaps = {
    "Relleu topogràfic": outdoors_layer,
    "Satel·lit": satellite,
    "Topogràfic": serveiTopoCache,
    "Ortofoto": serveiOrtoCache,
    "Ortofoto hibrida": ortoHibridaICGC,
};

// Where ski tourers go: a heatmap of 34.455 routes (tiles made by dev/heatmap/render.py)
var heatmapLayer = L.tileLayer((DEV ? 'dev/heatmap/tiles/' : 'https://backend.skimo.cat/img/heatmap/') + '{z}/{x}/{y}.png', {
    minZoom: 6, maxNativeZoom: 15, maxZoom: 19, opacity: 0.85, zIndex: 6,   // above the snow forecast's (5)
    bounds: [[42.10, 0.35], [42.94, 2.55]], attribution: 'Mapa de calor: skimo.cat'   // where it has routes
});

// [layer, name (for overlayadd / overlayremove), how it is shown in the picker]
var overlayMaps = [
    [plujaneu_layer, "Radar Pluja i Neu", {label: "Radar", icon: "i-radar", group: "now", paint: true}],
    [GNLayer, "Gruix de neu", {label: "Gruix de neu", short: "Gruix", icon: "i-depth", group: "now"}],
    [refusLayer, "Refugis", {label: "Refugis", icon: "i-hut", group: "map"}],
    [heatmapLayer, "Mapa de calor", {label: "Mapa de calor", short: "Calor", icon: "i-heat", group: "map"}],
    //[atesLayer, "Cartografia ATES", {group: "map"}],
    //[allausLayer, "Allaus habituals", {group: "map"}],
];

map.on('overlayadd', function (e) {
    if (e.name === 'Radar Pluja i Neu') {
       onLayerAddPlujaoNeu(e);
    }
    if (e.name === 'Gruix de neu') {
        openGNPopups();
    }
});

map.on('overlayremove', function (e) {
    if (e.name === 'Radar Pluja i Neu') {
       onRemoveLayerAddPlujaoNeu(e);
    }
    if (e.name === 'Gruix de neu') {
        closeGNPopups();
    }
});


var layerControl = new LayerPicker(baseMaps, overlayMaps).addTo(map);   // js/layer-picker.js

var cimIcon = L.icon({
    iconUrl: 'svg/pic.svg',
    iconSize:     [28, 36],
    iconAnchor:   [14, 35],
    popupAnchor:  [0, -32]
});

var cimIconSelected = L.icon({
    iconUrl: 'svg/pic-selected.svg',
    iconSize:     [36, 46],
    iconAnchor:   [18, 45],
    popupAnchor:  [0, -42]
});

var markers = [];
var gpx_open = [];
var selected_marker = null;

function clearOpenTracks() {
    let track;
    while ((track = gpx_open.pop())) {
        track.removeFrom(map);
    }
}

function showCimTracks(cim) {
    for (let j=0; j<cim.routes.length; j++) {
        let route = cim.routes[j];
        if (route.gpx_object === undefined) {
            if (!route.gpx) {
                continue;
            }
            route.gpx_object = new L.GPX(route.gpx, {
                async: true,
                marker_options: {
                    startIconUrl: '',
                    endIconUrl: '',
                    shadowUrl: ''
                },
                polyline_options: {
                    color: GPX_COLORS[j % GPX_COLORS.length],
                    weight: 4,
                    opacity: 0.9,
                    // Don't let a click on the track reach the map (which would close the panel)
                    bubblingMouseEvents: false
                }
            }).on('loaded', () => highlightSelectedTrack());
            // Clicking a track selects its route in the panel
            route.gpx_object.on('click', () => setRouteOnCimCard(route));
        }
        route.gpx_object.addTo(map);
        gpx_open.push(route.gpx_object);
    }
    highlightSelectedTrack();
}

// The selected route's track is drawn on top and thicker; the others thinner
function highlightSelectedTrack() {
    let cim = getSelectedCim();
    if (!cim) return;
    for (let route of cim.routes) {
        if (!route.gpx_object) continue;
        let selected = route.id === SELECTED_ROUTE;
        route.gpx_object.setStyle({weight: selected ? 6 : 4, opacity: selected ? 1 : 0.7});
        if (selected && map.hasLayer(route.gpx_object)) route.gpx_object.bringToFront();
    }
}

function selectCim(cim, marker) {
    deselectCim();
    SELECTED_CIM = cim.id;
    selected_marker = marker;
    marker.setIcon(cimIconSelected).setZIndexOffset(1000);
    createCimCard(cim);
    showCimTracks(cim);
    window.onCimSelected?.(cim);   // the forecast's panel, if shown (js/meteo/forecast.js)
}

function deselectCim() {
    clearOpenTracks();
    if (selected_marker) {
        selected_marker.setIcon(cimIcon).setZIndexOffset(0);
        selected_marker = null;
    }
    SELECTED_CIM = null;
    SELECTED_ROUTE = null;
}

function setMarkers() {
    for (let i=0; i<markers.length; i++) {
        markers[i].removeFrom(map);
    }
    markers = [];

    for (let i=0; i<cims.length; i++) {
        let cim = cims[i];
        let marker = L.marker([cim.lat, cim.lon], {icon: cimIcon, title: cim.name, riseOnHover: true}).addTo(map);
        marker.on('click', () => selectCim(cim, marker));
        markers.push(marker);
    }
}


// Clicking the map (not a marker) dismisses the cim panel
map.on('click', function(event) {
    if (!document.getElementById('cim-info-overlay').hidden) {
        closeCimCard();
    }
    closeAllOverlays();
});
