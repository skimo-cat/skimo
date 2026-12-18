// Track colours: distinct from each other and readable on topo and satellite maps
const GPX_COLORS = ['#2563eb', '#dc2626', '#9333ea', '#ea580c', '#0d9488']

var cims = [];

function getCims() {
	fetch(API_DOMAIN + "cims/all")
	.then(function (response) {
		if (response.ok) {
			response.json().then(function (data) {
				if (data.status != "ok") {
					alert(data.message);
					return;
				}
				cims = data.cims;
				setMarkers();
			});
		} else {
			alert("Error del servidor");
		}
	})
	.catch(err => {
		alert("Error del servidor");
	})
}

getCims();