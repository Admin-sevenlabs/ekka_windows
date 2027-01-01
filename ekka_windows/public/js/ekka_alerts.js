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
		// a device that is woken by the server shows the notice itself
		if (ekka_windows.push_ready) return;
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
		});
		if (data.kind === "reminder") {
			d.set_secondary_action_label(__("Remind me in 5 minutes"));
			d.set_secondary_action(function () {
				d.hide();
				setTimeout(function () { reminder(data); }, 5 * 60 * 1000);
			});
		}
		if (data.doctype && data.name) {
			d.add_custom_action(data.kind === "reminder" ? __("Open meeting") : __("Open"), function () {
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

	// ------------------------------------------------------------ notifications while the CRM is closed

	const WORKER = "/assets/ekka_windows/js/ekka_sw.js?v=1";
	const can_push = function () { return can_notify() && "serviceWorker" in navigator && "PushManager" in window; };
	const key_bytes = function (text) {
		const raw = atob((text + "===".slice((text.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
		return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
	};
	const when_active = function (reg) {
		return new Promise(function (resolve) {
			if (reg.active) return resolve(reg);
			const worker = reg.installing || reg.waiting;
			if (!worker) return resolve(reg);
			worker.addEventListener("statechange", function () {
				if (worker.state === "activated") resolve(reg);
			});
		});
	};
	const call = function (method, args) {
		return new Promise(function (resolve) {
			frappe.call({ method: "ekka_windows.ekka_windows_core.push." + method, type: args ? "POST" : "GET", args: args || {}, callback: function (r) { resolve(r.message); }, error: function () { resolve(null); } });
		});
	};

	// registers this device; resolves true when it will be woken for alerts
	let push_running = null;
	const push_on = function (fresh) {
		if (!can_push() || Notification.permission !== "granted") return Promise.resolve(false);
		if (push_running) return push_running;
		push_running = navigator.serviceWorker.register(WORKER).then(when_active).then(function (reg) {
			return call("public_key").then(function (key) {
				if (!key) throw new Error(__("The CRM did not answer. Check the internet connection."));
				const ask = function () { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key_bytes(key) }); };
				return reg.pushManager.getSubscription().then(function (sub) {
					return sub || ask();
				}).catch(function () {
					// registered earlier with another key: start again
					return reg.pushManager.getSubscription().then(function (sub) {
						return sub ? sub.unsubscribe().then(ask) : ask();
					});
				});
			});
		}).then(function (sub) {
			if (!sub || !sub.endpoint) throw new Error(__("This browser did not give a notification address."));
			const mark = "ekka_push_" + frappe.session.user;
			if (!fresh && localStorage.getItem(mark) === sub.endpoint) return true;
			return call("subscribe", { endpoint: sub.endpoint }).then(function (name) {
				if (!name) throw new Error(__("This device could not be saved for notifications."));
				localStorage.setItem(mark, sub.endpoint);
				return true;
			});
		}).then(function () {
			ekka_windows.push_ready = true;
			ekka_windows.push_error = null;
			push_running = null;
			if (fresh) {
				frappe.show_alert({ message: __("Notifications are on for this device. A test notification is on its way."), indicator: "green" }, 8);
				call("test", {});
			}
			notify_button();
			return true;
		}).catch(function (e) {
			push_running = null;
			ekka_windows.push_ready = false;
			ekka_windows.push_error = (e && e.message) || String(e);
			notify_button();
			return false;
		});
		return push_running;
	};
	ekka_windows.push_on = push_on;

	// A button that stays on screen until this device gets notifications
	const HOW_TO_ALLOW = __("Notifications are blocked for this site on this device.") + "<br><br>" +
		__("Phone or tablet: open the browser menu, Site settings, Notifications, and choose Allow. For the installed app: press and hold its icon, App info, Notifications, and switch them on.") + "<br><br>" +
		__("Computer: click the lock icon left of the address, and set Notifications to Allow. Then reload the page.");
	const notify_button = function () {
		$(".ekka-notify-btn").remove();
		if (!frappe.session || frappe.session.user === "Guest") return;
		const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
		let label, act, mute_key = "";
		if (!can_push()) {
			if (!ios) return;
			label = __("Get notifications");
			mute_key = "ios";
			act = function () {
				frappe.msgprint({ title: __("Notifications on iPhone and iPad"), message: __("Tap the Share button of Safari, choose Add to Home Screen, and open Ekka Windows from the new icon. Then tap Turn on notifications there.") });
			};
		} else if (Notification.permission === "denied") {
			label = __("Notifications are blocked");
			mute_key = "denied";
			act = function () { frappe.msgprint({ title: __("Allow notifications"), message: HOW_TO_ALLOW, indicator: "orange" }); };
		} else if (Notification.permission === "default") {
			label = __("Turn on notifications");
			act = function () {
				const done = function () {
					if (Notification.permission === "granted") push_on(true);
					else notify_button();
				};
				const asked = Notification.requestPermission(done);
				if (asked && asked.then) asked.then(done);
			};
		} else if (ekka_windows.push_error) {
			label = __("Notifications did not start. Tap to try again");
			act = function () {
				push_on(true).then(function (ok) {
					if (!ok) frappe.msgprint({ title: __("Notifications did not start"), message: frappe.utils.escape_html(ekka_windows.push_error || ""), indicator: "orange" });
				});
			};
		} else {
			return;
		}
		const today = frappe.datetime.get_today();
		if (mute_key && localStorage.getItem("ekka_notify_hide_" + mute_key) === today) return;
		const $btn = $('<div class="ekka-notify-btn"><a href="#" class="ekka-notify-go"></a><button class="ekka-notify-x" aria-label="Close">&times;</button></div>');
		$btn.find(".ekka-notify-go").text(label).on("click", function (e) {
			e.preventDefault();
			act();
		});
		$btn.find(".ekka-notify-x").on("click", function () {
			if (mute_key) localStorage.setItem("ekka_notify_hide_" + mute_key, today);
			$btn.remove();
		});
		$btn.appendTo(document.body);
	};
	ekka_windows.notify_button = notify_button;

	// ------------------------------------------------------------ alert cards

	// Every new alert of the bell also shows as a card that stays until it is closed,
	// on a phone, a tablet or a computer. Alerts that came while the CRM was closed show on opening it.
	const shown = {};
	const recent_reminders = {};
	const seen_key = function () { return "ekka_alert_seen_" + frappe.session.user; };
	const plain = function (html) {
		try {
			return (new DOMParser().parseFromString(String(html || ""), "text/html").body.textContent || "").trim();
		} catch (e) { return ""; }
	};

	const holder = function () {
		let $box = $(".ekka-alert-cards");
		if (!$box.length) {
			$box = $('<div class="ekka-alert-cards"><div class="ekka-alert-all"><a href="#">' + __("Close all") + "</a></div></div>").appendTo(document.body);
			$box.on("click", ".ekka-alert-all a", function (e) {
				e.preventDefault();
				$box.find(".ekka-alert-card").remove();
				tidy();
			});
		}
		return $box;
	};
	const tidy = function () {
		const $box = $(".ekka-alert-cards");
		const count = $box.find(".ekka-alert-card").length;
		$box.toggle(count > 0);
		$box.find(".ekka-alert-all").toggle(count > 1);
	};

	const card = function (row) {
		const text = plain(row.subject);
		if (!text) return;
		const $card = $(
			'<div class="ekka-alert-card"><button class="ekka-alert-close" aria-label="Close">&times;</button>' +
			'<div class="ekka-alert-text">' + esc(text) + "</div>" +
			'<div class="ekka-alert-foot"><span>' + esc(frappe.datetime.prettyDate(row.creation)) + "</span>" +
			(row.document_type && row.document_name ? '<a href="#" class="ekka-alert-open">' + __("Open") + "</a>" : "") + "</div></div>"
		);
		const read = function () {
			frappe.call({ method: "frappe.desk.doctype.notification_log.notification_log.mark_as_read", args: { docname: row.name } });
		};
		$card.on("click", ".ekka-alert-close", function () {
			$card.remove();
			tidy();
		});
		$card.on("click", ".ekka-alert-open", function (e) {
			e.preventDefault();
			read();
			$card.remove();
			tidy();
			frappe.set_route("Form", row.document_type, row.document_name);
		});
		holder().append($card);
		tidy();
	};

	let fetching = null;
	const fetch_alerts = function (quiet) {
		clearTimeout(fetching);
		fetching = setTimeout(function () {
			if (!frappe.session || !frappe.session.user || frappe.session.user === "Guest") return;
			let since = localStorage.getItem(seen_key());
			const floor = frappe.datetime.add_days(frappe.datetime.now_datetime(), -1);
			if (!since || since < floor) since = floor;
			frappe.call({
				method: "frappe.client.get_list",
				args: {
					doctype: "Notification Log",
					filters: { for_user: frappe.session.user, read: 0, creation: [">", since] },
					fields: ["name", "subject", "type", "document_type", "document_name", "creation"],
					order_by: "creation desc",
					limit_page_length: 6,
				},
				callback: function (r) {
					const rows = (r.message || []).filter(function (row) { return !shown[row.name]; }).reverse();
					if (!rows.length) return;
					let fresh = 0;
					rows.forEach(function (row) {
						shown[row.name] = 1;
						if (row.creation > since) since = row.creation;
						// a meeting reminder already on screen as an alarm is not repeated as a card
						if (recent_reminders[row.document_type + "/" + row.document_name]) return;
						card(row);
						fresh += 1;
					});
					localStorage.setItem(seen_key(), since);
					if (fresh && !quiet) {
						beep();
						const last = rows[rows.length - 1];
						system_notice({ title: __("Ekka Windows"), message: plain(last.subject), name: last.name });
					}
				},
			});
		}, quiet ? 2500 : 1500);
	};

	$(function () {
		if (!frappe.realtime || !frappe.realtime.on) return;
		// the device is registered again on every visit, so a changed address is picked up
		setTimeout(function () { push_on(false).then(notify_button); }, 3000);
		if ("serviceWorker" in navigator) {
			// a notification tapped on the device opens its record here
			navigator.serviceWorker.addEventListener("message", function (e) {
				const d = e.data && e.data.ekka_open;
				if (d && d.doctype && d.name) frappe.set_route("Form", d.doctype, d.name);
			});
		}
		fetch_alerts(true);
		document.addEventListener("visibilitychange", function () {
			if (!document.hidden) fetch_alerts(true);
		});
		frappe.realtime.on("notification", function () { fetch_alerts(false); });
		frappe.realtime.on("ekka_alert", function (data) {
			if (!data || !data.message) return;
			if (data.kind === "reminder" || data.kind === "alarm") {
				if (data.name) {
					const key = data.doctype + "/" + data.name;
					recent_reminders[key] = 1;
					setTimeout(function () { delete recent_reminders[key]; }, 60000);
				}
				reminder(data);
				return;
			}
			fetch_alerts(false);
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
					frappe.show_alert({ message: __("Checked in") + (r.message.place ? ": " + esc(r.message.place) : ""), indicator: "green" }, 8);
					frm.reload_doc();
				},
			});
		}, function (error) {
			frappe.dom.unfreeze();
			frappe.msgprint({ title: __("Check-in not saved"), message: WHY[error.code] || esc(error.message), indicator: "orange" });
		}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
	};

	// Check in from the opportunity: on its open meeting, or on a meeting made at that moment when it has none
	const check_in_record = function (frm, event) {
		if (!navigator.geolocation) {
			frappe.msgprint(__("This browser cannot give the location."));
			return;
		}
		frappe.dom.freeze(__("Reading your location..."));
		navigator.geolocation.getCurrentPosition(function (position) {
			frappe.call({
				method: "ekka_windows.ekka_windows_core.alerts.check_in_record",
				type: "POST",
				args: { doctype: frm.doctype, name: frm.doc.name, event: event || "", latitude: position.coords.latitude, longitude: position.coords.longitude },
				always: function () { frappe.dom.unfreeze(); },
				callback: function (r) {
					if (!r.message) return;
					frappe.show_alert({ message: __("Checked in") + (r.message.place ? ": " + esc(r.message.place) : ""), indicator: "green" }, 8);
					frm.reload_doc();
				},
			});
		}, function (error) {
			frappe.dom.unfreeze();
			frappe.msgprint({ title: __("Check-in not saved"), message: WHY[error.code] || esc(error.message), indicator: "orange" });
		}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
	};
	const start_check_in = function (frm) {
		frappe.call({
			method: "ekka_windows.ekka_windows_core.alerts.meetings_to_check_in",
			args: { doctype: frm.doctype, name: frm.doc.name },
			callback: function (r) {
				const rows = r.message || [];
				if (rows.length < 2) {
					check_in_record(frm, rows.length ? rows[0].name : "");
					return;
				}
				const dialog = new frappe.ui.Dialog({
					title: __("Check in to which meeting?"),
					fields: [{
						fieldname: "event", label: __("Meeting"), fieldtype: "Select", reqd: 1, default: rows[0].name,
						options: rows.map(function (row) {
							return { value: row.name, label: (row.subject || row.name) + (row.starts_on ? " · " + frappe.datetime.str_to_user(row.starts_on) : "") };
						}),
					}],
					primary_action_label: __("Check In"),
					primary_action: function (values) {
						dialog.hide();
						check_in_record(frm, values.event);
					},
				});
				dialog.show();
			},
		});
	};
	frappe.ui.form.on("Opportunity", {
		refresh: function (frm) {
			const $layout = $(frm.layout.wrapper);
			$layout.children(".ekka-checkin-bar").remove();
			if (frm.is_new()) return;
			frm.add_custom_button(__("Check In"), function () { start_check_in(frm); });
			// on a phone the button above sits inside the menu, so the record shows its own
			setTimeout(function () {
				$layout.children(".ekka-checkin-bar").remove();
				const $bar = $('<div class="ekka-checkin-bar ekka-checkin-phone"><button type="button" class="btn btn-primary ekka-checkin-btn"></button></div>');
				const $stage = $layout.children(".ekka-stage-bar");
				if ($stage.length) $bar.insertAfter($stage.last()); else $bar.prependTo($layout);
				$bar.find("button").text(__("Check In")).on("click", function () { start_check_in(frm); });
			}, 120);
		},
	});

	frappe.ui.form.on("Event", {
		refresh: function (frm) {
			$(frm.layout.wrapper).children(".ekka-checkin-bar").remove();
			if (!frm.fields_dict.custom_check_in_time || frm.is_new()) return;
			if (!frm.doc.custom_check_in_time) {
				frm.add_custom_button(__("Check In"), function () { check_in(frm); });
				// on a phone the button above sits inside the menu, so the meeting opens with its own
				$('<div class="ekka-checkin-bar"><button type="button" class="btn btn-primary ekka-checkin-btn"></button></div>')
					.prependTo(frm.layout.wrapper)
					.find("button").text(__("Check In")).on("click", function () { check_in(frm); });
				return;
			}
			$('<div class="ekka-checkin-bar ekka-checkin-done"></div>')
				.text(__("Checked in") + (frm.doc.custom_check_in_by ? " · " + frm.doc.custom_check_in_by : "") +
					(frm.doc.custom_check_in_location ? " · " + frm.doc.custom_check_in_location : ""))
				.prependTo(frm.layout.wrapper);
			const lat = Number(frm.doc.custom_latitude), lng = Number(frm.doc.custom_longitude);
			if (lat || lng) {
				frm.add_custom_button(__("Check-in on Map"), function () {
					window.open("https://www.google.com/maps?q=" + lat + "," + lng, "_blank", "noopener");
				});
			}
		},
	});
})();
