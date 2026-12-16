// Ekka Windows: pop-up alerts, and the check-in and reminders of a meeting
frappe.provide("ekka_windows");

(function () {
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};

	$(function () {
		if (!frappe.realtime || !frappe.realtime.on) return;
		frappe.realtime.on("ekka_alert", function (data) {
			if (!data || !data.message) return;
			const link = data.doctype && data.name ? frappe.utils.get_form_link(data.doctype, data.name) : "";
			frappe.show_alert({
				message: "<b>" + esc(data.title) + "</b><br>" + esc(data.message) + (link ? '<br><a href="' + esc(link) + '">' + __("Open") + "</a>" : ""),
				indicator: data.colour || "blue",
			}, 20);
		});
	});

	// ------------------------------------------------------------ check-in

	const WHY = {
		1: __("Location is blocked for this site. Allow location in the browser settings and try again."),
		2: __("The location could not be found. Switch on GPS and try again."),
		3: __("Finding the location took too long. Please try again."),
	};

	const check_in = function (frm) {
		if (!navigator.geolocation) {
			frappe.msgprint(__("This browser cannot give the location."));
			return;
		}
		frappe.dom.freeze(__("Reading your location..."));
		navigator.geolocation.getCurrentPosition(function (position) {
			frappe.call({
				method: "ekka_windows.ekka_windows_core.alerts.check_in",
				type: "POST",
				args: { event: frm.doc.name, latitude: position.coords.latitude, longitude: position.coords.longitude },
				always: function () { frappe.dom.unfreeze(); },
				callback: function (r) {
					if (!r.message) return;
					frappe.show_alert({ message: __("Checked in"), indicator: "green" }, 6);
					frm.reload_doc();
				},
			});
		}, function (error) {
			frappe.dom.unfreeze();
			frappe.msgprint({ title: __("Check-in not saved"), message: WHY[error.code] || esc(error.message), indicator: "orange" });
		}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
	};

	frappe.ui.form.on("Event", {
		refresh: function (frm) {
			if (!frm.fields_dict.custom_check_in_time || frm.is_new()) return;
			if (!frm.doc.custom_check_in_time) {
				frm.add_custom_button(__("Check In"), function () { check_in(frm); });
				return;
			}
			const lat = Number(frm.doc.custom_latitude), lng = Number(frm.doc.custom_longitude);
			if (lat || lng) {
				frm.add_custom_button(__("Check-in on Map"), function () {
					window.open("https://www.google.com/maps?q=" + lat + "," + lng, "_blank", "noopener");
				});
			}
		},
	});
})();
