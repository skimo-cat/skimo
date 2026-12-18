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
var tpotresc_layer = L.tileLayer('https://api.topotresc.com/tiles/{z}/{x}/{y}.png', {attribution: 'Tiles © <a href="https://www.topotresc.com/">topotresc</a>'})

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

var map = L.map('map', {layers: [outdoors_layer]})
map.on('load', function() {
    loadWebcams();
    loadRefus();
    getBPAData();
});
map.setView([41.75, 1.65], 8);
// refusLayer selected by default
//map.addLayer(refusLayer);

var baseMaps = {
    "Relleu topogràfic": outdoors_layer,
    "Topogràfica hibrida": tpotresc_layer,
    "Satel·lit": satellite,
    "Topogràfic": serveiTopoCache,
    "Ortofoto": serveiOrtoCache,
    "Ortofoto hibrida": ortoHibridaICGC,
};

var overlayMaps = {
    "Refugis": refusLayer,
    "Gruix de neu": GNLayer,
    "Radar Pluja i Neu": plujaneu_layer,
    //"Cartografia ATES": atesLayer,
    //"Allaus habituals": allausLayer,
};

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


var layerControl = L.control.layers(baseMaps, overlayMaps).addTo(map);

var cimIcon = L.icon({
    iconUrl: 'svg/pic.svg',
    iconSize:     [29, 57], // size of the icon
    iconAnchor:   [10, 25], // point of the icon which will correspond to marker's location
    popupAnchor:  [-3, -30] // point from which the popup should open relative to the iconAnchor
});


var markers = [];
var gpx_open = [];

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
                    color: GPX_COLORS[j % GPX_COLORS.length]
                }
            });
        }
        route.gpx_object.addTo(map);
        gpx_open.push(route.gpx_object);
    }
}

function setMarkers() {
    for (let i=0; i<markers.length; i++) {
        markers[i].removeFrom(map);
    }
    markers = [];

    for (let i=0; i<cims.length; i++) {
        let cim = cims[i];
        markers.push(L.marker([cim.lat, cim.lon], {icon: cimIcon}).addTo(map).on('click', function (e) {
            SELECTED_CIM = cim.id;
            clearOpenTracks();
            createCimCard(cim);
            showCimTracks(cim);
        }));
    }
}


map.on('click', function(event) {
    clearOpenTracks();
    closeAllOverlays();
});
