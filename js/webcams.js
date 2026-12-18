var webcams;
var webcams_by_name = {};
var selected_wc = undefined;

const WC_DATA_URL = BACKEND + 'img/data.json'
const WC_IMG_BASE = 'https://backend.skimo.cat/'   // images don't need CORS: always direct
const WC_PLAY_INTERVAL_MS = 450;

var wc_play_timer = null;
var wc_error_retries = 0;   // on open, step back over missing frames (empty files happen)
const WC_MAX_MISSING_FRAMES = 12;

// The badge says if the webcam works (green) or not (red)
function webcamIcon(ok) {
	return L.icon({
		iconUrl: ok ? 'svg/webcam-ok.svg' : 'svg/webcam-ko.svg',
		iconSize:     [30, 30],
		iconAnchor:   [14, 17],
		popupAnchor:  [0, -14]
	});
}

// Health check written by the fetcher (img/fetch.py): status ok/ko, reason, since, count.
// Older data.json files have no status: then only the age of the last image counts.
const WC_STALE_AFTER_S = 6 * 60 * 60;
function webcamStatus(wc) {
	if (wc.status) return wc;
	let last = wc.imgs[wc.imgs.length - 1].timestamp;
	return (Date.now() / 1000 - last > WC_STALE_AFTER_S) ? {status: 'ko', reason: 'stale', since: last} : {status: 'ok'};
}

function formatDayTime(t) {
	return fillTo(t.getDate(), 2) + "/" + fillTo(t.getMonth() + 1, 2) + " " + fillTo(t.getHours(), 2) + ":" + fillTo(t.getMinutes(), 2);
}

function webcamStatusText(st) {
	if (st.status === 'ok') return '';
	if (st.reason === 'frozen') return "No funciona: les últimes " + st.count + " imatges són idèntiques.";
	if (st.reason === 'stale') return "No funciona: no hi ha imatges noves des del " + formatDayTime(new Date(st.since * 1000)) + ".";
	if (st.reason === 'empty') return "No funciona: l'última imatge està buida.";
	return "No funciona.";
}

const wc_el = {
	dialog: document.getElementById('wc-overlay'),
	img: document.getElementById('wc-img'),
	range: document.getElementById('wc-range'),
	spinner: document.getElementById('wc-spinner'),
	error: document.getElementById('wc-error-message'),
	date: document.getElementById('wc-date'),
	play: document.getElementById('wc-play'),
};

function wcFrameUrl(i) {
	return WC_IMG_BASE + selected_wc.imgs[i].path;
}

function preloadImages() {
	let val = Number(wc_el.range.value);
	for (let i=1; i<=Math.min(val, 5); i++) {
		(new Image()).src = wcFrameUrl(val - i);
	}
}

function relativeTime(t) {
	let mins = Math.round((Date.now() - t.getTime()) / 60000);
	if (mins < 1) return "ara mateix";
	if (mins < 60) return "fa " + mins + " min";
	let hours = Math.floor(mins / 60);
	return "fa " + hours + " h" + (hours < 6 && mins % 60 ? " " + (mins % 60) + " min" : "");
}

function setWCDate() {
	let t = new Date(selected_wc.imgs[wc_el.range.value].timestamp * 1000);
	wc_el.date.innerHTML = formatDayTime(t) + "<small>" + relativeTime(t) + "</small>";
}

function updateWCImage() {
	wc_el.error.hidden = true;
	wc_el.img.classList.remove('is-broken');
	wc_el.spinner.hidden = false;
	setWCDate();
	wc_el.img.src = wcFrameUrl(Number(wc_el.range.value));
	if (!wc_play_timer) preloadImages();
}

function stepWC(delta) {
	let v = Number(wc_el.range.value) + delta;
	if (v < 0 || v > Number(wc_el.range.max)) return false;
	wc_el.range.value = v;
	updateWCImage();
	return true;
}

function stopWCPlay() {
	clearInterval(wc_play_timer);
	wc_play_timer = null;
	wc_el.play.querySelector('use').setAttribute('href', '#i-play');
	wc_el.play.setAttribute('aria-label', 'Reprodueix la seqüència');
}

function toggleWCPlay() {
	if (wc_play_timer) {
		stopWCPlay();
		return;
	}
	// Preload the whole sequence (only when asked: ~30 images)
	for (let i=0; i<selected_wc.imgs.length; i++) {
		(new Image()).src = wcFrameUrl(i);
	}
	if (Number(wc_el.range.value) >= Number(wc_el.range.max)) {
		wc_el.range.value = 0;
		updateWCImage();
	}
	wc_el.play.querySelector('use').setAttribute('href', '#i-pause');
	wc_el.play.setAttribute('aria-label', 'Atura la seqüència');
	wc_play_timer = setInterval(function () {
		if (!stepWC(1)) stopWCPlay();
	}, WC_PLAY_INTERVAL_MS);
}

function openWebcam(wc) {
	stopWCPlay();
	selected_wc = wc;
	wc_error_retries = WC_MAX_MISSING_FRAMES;

	document.getElementById("wc-title").textContent = wc.original_name;
	document.getElementById("wc-attribution").innerHTML = wc.attribution; // built and escaped by the backend
	document.getElementById("wc-source").hidden = !wc.attribution;
	let statusText = webcamStatusText(webcamStatus(wc));
	document.getElementById("wc-status").textContent = statusText;
	document.getElementById("wc-status").hidden = !statusText;
	wc_el.img.alt = 'Webcam ' + wc.original_name;

	wc_el.range.min = 0;
	wc_el.range.max = wc.imgs.length - 1;
	wc_el.range.value = wc.imgs.length - 1;
	updateWCImage();

	// Nearby webcams, as quick links
	let related = (wc.related || []).map(name => webcams_by_name[name]).filter(Boolean);
	let list = document.getElementById('wc-related-list');
	list.innerHTML = "";
	for (let r of related) {
		let chip = document.createElement('button');
		chip.type = 'button';
		chip.className = 'link-btn';
		chip.textContent = r.original_name;
		chip.addEventListener('click', () => openWebcam(r));
		list.appendChild(chip);
	}
	document.getElementById('wc-related').hidden = related.length === 0;

	if (!wc_el.dialog.open) {
		closeAllOverlays();
		wc_el.dialog.showModal();
		wc_el.dialog.focus();  // keyboard arrows work at once, no focus ring on the first link
	}
}

wc_el.img.addEventListener('load', function () {
	wc_el.spinner.hidden = true;
	wc_error_retries = 0;
});

wc_el.img.addEventListener('error', function () {
	// A missing/empty frame: when just opened, fall back to the previous one
	if (wc_error_retries > 0 && !wc_play_timer) {
		wc_error_retries--;
		if (stepWC(-1)) return;
	}
	wc_el.spinner.hidden = true;
	wc_el.img.classList.add('is-broken');
	wc_el.error.hidden = false;
});

wc_el.range.addEventListener('input', function () {
	stopWCPlay();
	updateWCImage();
});
document.getElementById('wc-prev').addEventListener('click', () => { stopWCPlay(); stepWC(-1); });
document.getElementById('wc-next').addEventListener('click', () => { stopWCPlay(); stepWC(1); });
wc_el.play.addEventListener('click', toggleWCPlay);
wc_el.dialog.addEventListener('close', stopWCPlay);
wc_el.dialog.addEventListener('keydown', function (e) {
	if (e.target === wc_el.range) return;  // the slider handles arrows itself
	if (e.key === 'ArrowLeft') { stopWCPlay(); stepWC(-1); e.preventDefault(); }
	if (e.key === 'ArrowRight') { stopWCPlay(); stepWC(1); e.preventDefault(); }
	if (e.key === ' ') { toggleWCPlay(); e.preventDefault(); }
});

function loadWebcams() {
	fetch(WC_DATA_URL)
	.then(res => res.json())
	.then((out) => {
		webcams = out;
		let now = Date.now() / 1000;
		for (let i=0; i<webcams.length; i++) {
			let wc = webcams[i];
			if (!wc.imgs || wc.imgs.length === 0) {
				continue;
			}
			// Only show webcams updated in the last 24h
			if ((now - wc.imgs[wc.imgs.length-1].timestamp) > (60 * 60 * 24)) {
				continue;
			}
			webcams_by_name[wc.name] = wc;
			let ok = webcamStatus(wc).status === 'ok';
			L.marker([wc.lat, wc.lon], {icon: webcamIcon(ok), title: wc.original_name + (ok ? '' : ' (no funciona)')})
				.addTo(map).on('click', () => openWebcam(wc));
		}
	})
	.catch(err => console.log("Error carregant les webcams: " + err.message));
}
