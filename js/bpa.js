// Butlletí de Perill d'Allaus (BPA) de l'ICGC
// https://bpa.icgc.cat/api/apiext/butlletiglobal?values=2022-03-10;1
// https://bpa.icgc.cat/zones/zones.geojson
// and, for the cims in Aragon, the Gobierno de Aragón's (https://aludes.aragon.es/): its latest bulletin in the
// EAWS format (CAAML v6 JSON; Spanish, English or French only)
// https://static-aludes.aragon.es/bulletins/latest/ES-AR_es_CAAMLv6.json
// https://regions.avalanches.org/micro-regions/ES-AR_micro-regions.geojson.json

var bpa_data;          // undefined: loading, null: failed, array: loaded
var aludes_data;       // the same, Aragon's: {bulletins: [...]}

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
// Cim id -> Aragon's zone, the same way from its geojson. A `zona_allaus_arago` field sent by the backend takes precedence.
const ZONA_ALLAUS_ARAGO_PER_CIM = {
	44: 'ES-AR-15', 45: 'ES-AR-17', 46: 'ES-AR-15', 48: 'ES-AR-08', 49: 'ES-AR-11', 50: 'ES-AR-17',
	53: 'ES-AR-17', 54: 'ES-AR-04', 55: 'ES-AR-04'
};
const NIVELLS_EAWS = {low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5};
const PROBLEMES_EAWS = {
	new_snow: 'Neu recent', wind_slab: 'Neu ventada', persistent_weak_layers: 'Capes febles persistents',
	wet_snow: 'Neu humida', gliding_snow: 'Lliscaments basals', cornices: 'Cornises',
	no_distinct_avalanche_problem: 'Sense problema definit', favourable_situation: 'Situació favorable'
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
	fetch("https://static-aludes.aragon.es/bulletins/latest/ES-AR_es_CAAMLv6.json")
	.then(res => res.ok ? res.json() : Promise.reject(new Error(res.status)))
	.then(out => { aludes_data = out; })
	.catch(err => {
		console.log("Error carregant el butlletí d'Aragó: " + err.message);
		if (aludes_data === undefined) aludes_data = null;
	})
	.finally(() => {
		let cim = getSelectedCim();
		if (cim) renderAvalancheInfo(cim);
	});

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

	let zona_arago = !zona_id && (cim.zona_allaus_arago || ZONA_ALLAUS_ARAGO_PER_CIM[cim.id]);
	if (zona_arago) return renderAvalancheAragon(box, cim, zona_arago);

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

// ----- Aragon (EAWS bulletin): the danger at the cim's height, as its levels change with height
function renderAvalancheAragon(box, cim, zona_id) {
	const link = '<a href="https://aludes.aragon.es/" target="_blank" rel="noopener">aludes.aragon.es</a>';
	let head = '<img class="aval-icon" src="' + bpa_icons[0] + '" alt=""><p class="aval-level">Perill d\'allaus</p>';
	if (aludes_data === undefined) {
		box.innerHTML = head + '<p class="aval-text">Carregant el butlletí…</p>';
		return;
	}
	let bulletin = aludes_data && (aludes_data.bulletins || []).find(b => (b.regions || []).some(r => r.regionID === zona_id));
	if (!bulletin) {
		box.innerHTML = head + '<p class="aval-text">No s\'ha pogut carregar el butlletí d\'Aragó. Consulta\'l a ' + link + '.</p>';
		return;
	}
	let zona = bulletin.regions.find(r => r.regionID === zona_id);
	let height = Number(cim.height) || 0;
	// a rating applies at a height above its lowerBound and below its upperBound (both in m; "treeline": counted as applying)
	let applies = e => {
		let lo = parseFloat(e && e.lowerBound), hi = parseFloat(e && e.upperBound);
		return !(height && ((lo && height < lo) || (hi && height >= hi)));
	};
	let ratings = (bulletin.dangerRatings || []).map(r => ({level: NIVELLS_EAWS[r.mainValue] || 0, elevation: r.elevation || {}}));
	let at = ratings.filter(r => applies(r.elevation));
	let nivell = Math.max(0, ...(at.length ? at : ratings).map(r => r.level));
	box.classList.add("danger-" + nivell);

	// "Marcat per sobre de 2.300 m · Moderat per sota" when it changes with height
	let bound = ratings.map(r => parseFloat(r.elevation.lowerBound || r.elevation.upperBound)).find(Boolean);
	let per_alcada = '';
	if (bound && ratings.length > 1) {
		let above = Math.max(0, ...ratings.filter(r => parseFloat(r.elevation.lowerBound) === bound).map(r => r.level));
		let below = Math.max(0, ...ratings.filter(r => parseFloat(r.elevation.upperBound) === bound).map(r => r.level));
		if (above !== below) per_alcada = NIVELLS_PERILL[above] + ' per sobre de ' + bound.toLocaleString('ca') + ' m · ' + NIVELLS_PERILL[below].toLowerCase() + ' per sota';
	}
	let text = (s) => String(s || '').split(/<br\s*\/?>/i).map(t => t.replace(/<[^>]+>/g, '').trim()).filter(Boolean);
	let resum = [per_alcada, ...text(bulletin.avalancheActivity && bulletin.avalancheActivity.highlights || bulletin.highlights)].filter(Boolean);

	let html = '<img class="aval-icon" src="' + bpa_icons[Math.min(nivell, 5)] + '" alt="Grau de perill ' + nivell + '">';
	html += '<p class="aval-level">' + (nivell ? nivell + ' · ' : '') + NIVELLS_PERILL[Math.min(nivell, 5)] +
		(per_alcada ? ' al cim' : '') + ' <small>' + escapeHTML((zona.name || '').trim()) + '</small></p>';
	html += '<p class="aval-text">' + (nivell ? resum.map(escapeHTML).join('\n') : 'Sense grau de perill per aquesta zona.') + '</p>';

	html += '<div class="aval-extra">';
	let problems = (bulletin.avalancheProblems || []).filter(p => PROBLEMES_EAWS[p.problemType]);
	if (problems.length) {
		html += '<div class="chips">' + problems.map(p => {
			let e = p.elevation || {}, where = e.lowerBound ? ' &gt;' + escapeHTML(e.lowerBound) + ' m' : e.upperBound ? ' &lt;' + escapeHTML(e.upperBound) + ' m' : '';
			return '<span class="chip">' + icon('alert') + PROBLEMES_EAWS[p.problemType] + where + '</span>';
		}).join("") + '</div>';
	}
	let tendencia = (bulletin.tendency || []).map(t => t.highlights);
	let textos = [bulletin.avalancheActivity && bulletin.avalancheActivity.comment, bulletin.snowpackStructure && bulletin.snowpackStructure.comment,
		...tendencia, bulletin.travelAdvisory && bulletin.travelAdvisory.comment].flatMap(text);
	if (textos.length) {
		html += '<details><summary>Estat del mantell i tendència <small>(en castellà)</small></summary>' + textos.map(t => '<p>' + escapeHTML(t) + '</p>').join("") + '</details>';
	}
	let fins = bulletin.validTime && bulletin.validTime.endTime ? new Date(bulletin.validTime.endTime) : null;
	let caducat = fins && fins < new Date();
	html += '<p class="aval-src">Butlletí del Govern d\'Aragó' + (fins ? ', vàlid fins ' + fins.toLocaleString('ca', {timeZone: 'Europe/Madrid', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit'}) : '') +
		(caducat ? ' (caducat)' : '') + ' · <a href="https://aludes.aragon.es/" target="_blank" rel="noopener">Veure complet</a></p>';
	html += '</div>';

	box.innerHTML = html;
}
