// Ekka Windows: shows an alert on the phone or computer when the CRM is not open
const ICON = "/assets/ekka_windows/images/ekka-icon-192.png";

self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (event) { event.waitUntil(self.clients.claim()); });

const show = function (row, loud) {
	return self.registration.showNotification("Ekka Windows", {
		body: row.text,
		tag: "ekka-" + row.id,
		icon: ICON,
		badge: ICON,
		renotify: !!loud,
		requireInteraction: true,
		vibrate: [200, 100, 200],
		data: { doctype: row.doctype || "", name: row.name || "" },
	});
};

// the device is woken without any text; the alert itself is read from the CRM
self.addEventListener("push", function (event) {
	event.waitUntil(
		fetch("/api/method/ekka_windows.ekka_windows_core.push.latest", {
			credentials: "same-origin",
			headers: { Accept: "application/json" },
		})
			.then(function (response) { return response.ok ? response.json() : { message: [] }; })
			.catch(function () { return { message: [] }; })
			.then(function (data) {
				const rows = (data && data.message) || [];
				if (!rows.length) {
					return show({ id: "new", text: "You have a new alert. Open Ekka Windows to see it." }, true);
				}
				return Promise.all(rows.map(function (row, i) { return show(row, i === 0); }));
			})
	);
});

self.addEventListener("notificationclick", function (event) {
	const data = event.notification.data || {};
	event.notification.close();
	const slug = String(data.doctype || "").toLowerCase().replace(/ /g, "-");
	const url = slug && data.name ? "/desk/" + slug + "/" + encodeURIComponent(data.name) : "/desk";
	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
			const open = list.filter(function (client) { return client.url.indexOf("/desk") !== -1; })[0];
			if (open) {
				open.postMessage({ ekka_open: data });
				return open.focus();
			}
			return self.clients.openWindow(url);
		})
	);
});
