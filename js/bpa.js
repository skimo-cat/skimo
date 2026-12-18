// Butlletí de Perill d'Allaus (BPA) de l'ICGC
// https://bpa.icgc.cat/api/apiext/butlletiglobal?values=2022-03-10;1
// https://bpa.icgc.cat/zones/zones.geojson

var bpa_data;          // undefined: loading, null: failed, array: loaded

// Zones: 1 Aran - Franja Nord Pallaresa, 2 Ribagorçana - Vall Fosca, 3 Pallaresa,
// 4 Perafita-Puigpedrós, 5 Vessant Nord Cadí-Moixeró, 6 Prepirineu, 7 Ter-Freser
//
// Cim id -> BPA zone. Computed from the zones geojson (a summit within 300 m of a
// zone counts, as many summits sit on the border). Cims missing here are outside
// Catalonia (Andorra, France, Aragon) and get a link to avalanches.org instead.
// A `zona_allaus_cat` field sent by the backend takes precedence.
const ZONA_ALLAUS_PER_CIM = {
	1: 7, 5: 7, 6: 5, 7: 4, 9: 4, 10: 4, 21: 3, 22: 3, 23: 3, 24: 1, 25: 1, 26: 2,
	27: 1, 28: 1, 29: 6, 31: 2, 38: 1, 39: 1, 40: 1, 41: 1, 42: 1, 47: 3, 51: 1, 52: 1
};

const NIVELLS_PERILL = ['Sense grau', 'Feble', 'Moderat', 'Marcat', 'Fort', 'Molt fort'];

const bpa_icons_prefix = 'img/icons-avalanche/svg/'
const bpa_icons = [
	'Icon-Avalanche-Danger-Level-No-Rating-EAWS.svg',
	'Icon-Avalanche-Danger-Level-Dry-Snow-1-EAWS.svg',
	'Icon-Avalanche-Danger-Level-Dry-Snow-2-EAWS.svg',
	'Icon-Avalanche-Danger-Level-Dry-Snow-3-EAWS.svg',
	'Icon-Avalanche-Danger-Level-Dry-Snow-4-5-EAWS.svg',
	'Icon-Avalanche-Danger-Level-Dry-Snow-4-5-EAWS.svg'
].map(function (x) {return bpa_icons_prefix + x});

function getBPAData() {
	let curr_date = new Date();
	let dia = curr_date.getDate();
	let any = curr_date.getFullYear();
	let mes = curr_date.getMonth() + 1;

	const bpa_data_url = "https://bpa.icgc.cat/api/apiext/butlletiglobal?values=" + any + "-" + fillTo(mes, 2) + "-" + fillTo(dia, 2) + ";1";
	fetch(bpa_data_url)
	.then(res => res.json())
	.then((out) => {
		bpa_data = out;
	})
	.catch(err => {
		console.log("Error carregant el BPA: " + err.message);
		if (bpa_data === undefined) bpa_data = null;
	})
	.finally(() => {
		// The cim panel may already be open, waiting for this data
		let cim = getSelectedCim();
		if (cim) renderAvalancheInfo(cim);
	});
}

// Refresh BPA data every 30 minutes just in case
window.setInterval(function(){
  getBPAData();
}, 30 * 60 * 1000);

function getZonaAllaus(cim) {
	return cim.zona_allaus_cat || ZONA_ALLAUS_PER_CIM[cim.id] || null;
}

function formatDiaMes(iso_date) {
	let parts = (iso_date || "").split("-");
	return parts.length === 3 ? parts[2] + "/" + parts[1] : "";
}

function renderAvalancheInfo(cim) {
	let box = document.getElementById("cim-avalanche");
	let zona_id = getZonaAllaus(cim);
	box.className = "aval";

	if (!zona_id) {
		box.innerHTML = '<img class="aval-icon" src="' + bpa_icons[0] + '" alt="">' +
			'<p class="aval-level">Perill d\'allaus</p>' +
			'<p class="aval-text">Fora de les zones del butlletí de Catalunya. Consulta el butlletí oficial a ' +
			'<a href="https://www.avalanches.org/" target="_blank" rel="noopener">avalanches.org</a>.</p>';
		return;
	}

	if (bpa_data === undefined) {
		box.innerHTML = '<img class="aval-icon" src="' + bpa_icons[0] + '" alt="">' +
			'<p class="aval-level">Perill d\'allaus</p><p class="aval-text">Carregant el butlletí…</p>';
		return;
	}

	let zona = Array.isArray(bpa_data) ? bpa_data.find(z => z.id_zona == zona_id) : null;
	if (!zona) {
		box.innerHTML = '<img class="aval-icon" src="' + bpa_icons[0] + '" alt="">' +
			'<p class="aval-level">Perill d\'allaus</p>' +
			'<p class="aval-text">No s\'ha pogut carregar el butlletí. Consulta\'l a ' +
			'<a href="https://bpa.icgc.cat/" target="_blank" rel="noopener">bpa.icgc.cat</a>.</p>';
		return;
	}

	let nivell = parseInt(zona.grau_perill_primari, 10) || 0;
	box.classList.add("danger-" + nivell);

	let html = '<img class="aval-icon" src="' + bpa_icons[Math.min(nivell, 5)] + '" alt="Grau de perill ' + nivell + '">';
	html += '<p class="aval-level">' + (nivell ? nivell + ' · ' : '') + NIVELLS_PERILL[Math.min(nivell, 5)] +
		' <small>' + escapeHTML(zona.nom_zona) + '</small></p>';
	html += '<p class="aval-text">' + (nivell ? escapeHTML((zona.perill_text || "").trim()) : "L'ICGC no ha emès grau de perill per aquesta zona.") + '</p>';

	html += '<div class="aval-extra">';
	if (zona.problems && zona.problems.length) {
		html += '<div class="chips">' + zona.problems.map(p => '<span class="chip">' + icon('alert') + escapeHTML(p.tipus_situacio) + '</span>').join("") + '</div>';
	}
	let textos = [zona.text_estat_mantell, zona.text_distribucio, zona.text_tendencia].filter(Boolean);
	if (textos.length) {
		html += '<details><summary>Estat del mantell i tendència</summary>' + textos.map(t => '<p>' + escapeHTML(t) + '</p>').join("") + '</details>';
	}
	html += '<p class="aval-src">Butlletí de l\'ICGC' + (zona.datavalidesabutlleti ? ', vàlid el ' + formatDiaMes(zona.datavalidesabutlleti) : '') +
		' · <a href="https://bpa.icgc.cat/" target="_blank" rel="noopener">Veure complet</a></p>';
	html += '</div>';

	box.innerHTML = html;
}
