const GPX_COLORS = ['blue', 'red', 'magenta', 'lime', 'gold']

var cims = [];

function getCims() {
	fetch(API_DOMAIN + "/cims/all")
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