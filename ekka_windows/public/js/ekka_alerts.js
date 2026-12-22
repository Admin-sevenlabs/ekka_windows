// Ekka Windows: pop-up alerts, and the check-in and reminders of a meeting
frappe.provide("ekka_windows");

(function () {
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};

	// ------------------------------------------------------------ meeting reminder alarm

	const can_notify = function () { return "Notification" in window; };

	// three short tones; silent if the browser has not let the page play sound yet
	const beep = function () {
		try {
			const Ctx = window.AudioContext || window.webkitAudioContext;
			if (!Ctx) return;
			const ctx = new Ctx();
			[0, 0.35, 0.7].forEach(function (at) {
				const osc = ctx.createOscillator(), gain = ctx.createGain();
				osc.type = "sine";
				osc.frequency.value = 880;
				gain.gain.setValueAtTime(0.25, ctx.currentTime + at);
				gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.25);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(ctx.currentTime + at);
				osc.stop(ctx.currentTime + at + 0.26);
			});
			setTimeout(function () { ctx.close(); }, 1500);
		} catch (e) { /* no sound */ }
	};

	// the corner notification of Windows or the phone, for when the CRM is not the page in front
	const system_notice = function (data) {
		if (!can_notify() || Notification.permission !== "granted") return;
		try {
			const note = new Notification(data.title, { body: data.message, tag: "ekka-" + data.name, requireInteraction: true });
			note.onclick = function () {
				window.focus();
				note.close();
			};
		} catch (e) { /* phones without page notifications */ }
	};

	const reminder = function (data) {
		const d = new frappe.ui.Dialog({
			title: data.title,
			static: true,
			fields: [{ fieldtype: "HTML", options: '<div class="ekka-reminder-text">' + esc(data.message) + "</div>" }],
			primary_action_label: __("OK"),
			primary_action: function () { d.hide(); },
			secondary_action_label: __("Remind me in 5 minutes"),
			secondary_action: function () {
				d.hide();
				setTimeout(function () { reminder(data); }, 5 * 60 * 1000);
			},
		});
		if (data.doctype && data.name) {
			d.add_custom_action(__("Open meeting"), function () {
				d.hide();
				frappe.set_route("Form", data.doctype, data.name);
			});
		}
		d.$wrapper.addClass("ekka-reminder-dialog");
		d.show();
		beep();
		system_notice(data);
	};
	ekka_windows.show_reminder = reminder;

	// offered once a day until the user answers the browser's own question
	const offer_notifications = function () {
		if (!can_notify() || Notification.permission !== "default") return;
		const key = "ekka_notify_asked";
		const today = frappe.datetime.get_today();
		if (localStorage.getItem(key) === today) return;
		localStorage.setItem(key, today);
		const $alert = $(frappe.show_alert({
			message: __("Meeting reminders can also show when the CRM is in the background.") + ' <a class="ekka-allow-notify" href="#">' + __("Turn on") + "</a>",
			indicator: "blue",
		}, 25));
		$alert.on("click", ".ekka-allow-notify", function (e) {
			e.preventDefault();
			Notification.requestPermission();
			$alert.remove();
		});
	};

	$(function () {
		if (!frappe.realtime || !frappe.realtime.on) return;
		setTimeout(offer_notifications, 4000);
		frappe.realtime.on("ekka_alert", function (data) {
			if (!data || !data.message) return;
			if (data.kind === "reminder") {
				reminder(data);
				return;
			}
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
