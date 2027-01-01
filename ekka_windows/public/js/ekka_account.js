// Ekka Windows: opportunities on the account, what a meeting is about, and the opportunity amounts
frappe.provide("ekka_windows");

(function () {
	const API = "ekka_windows.ekka_windows_core.accounts.";
	// "Yes" is the earlier way of writing 18%
	const GST_RATES = { "18%": 18, "9%": 9, yes: 18 };
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const day = function (value) {
		return value ? frappe.datetime.str_to_user(String(value).slice(0, 10)) : "";
	};
	const money = function (value) {
		return value === null || value === undefined || value === "" ? "" : format_currency(value, "INR");
	};
	const stage_colour = function (stage) {
		const row = ((frappe.boot && frappe.boot.ekka_pipeline) || []).filter(function (s) { return s.stage === stage; })[0];
		return row ? row.colour : "#8d99a6";
	};
	const link = function (doctype, name, label) {
		return '<a href="' + frappe.utils.get_form_link(doctype, name) + '">' + esc(label || name) + "</a>";
	};
	const plain = function (html) {
		return $("<div>").html(html || "").text().trim();
	};
	const table = function (heads, rows, empty) {
		if (!rows.length) return '<div class="ekka-tile-empty">' + esc(empty) + "</div>";
		return (
			'<div class="ekka-rep-table"><table><thead><tr>' + heads.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") +
			"</tr></thead><tbody>" + rows.map(function (cells) { return "<tr>" + cells.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>"; }).join("") +
			"</tbody></table></div>"
		);
	};
	const file_rows = function (files, with_opportunity) {
		return (files || []).map(function (f) {
			const cells = ['<a href="' + esc(f.file_url) + '" target="_blank">' + esc(f.file_name || f.file_url) + "</a>"];
			if (with_opportunity) cells.push(link("Opportunity", f.opportunity, f.opportunity_title));
			cells.push(esc(frappe.user.full_name(f.owner)), esc(day(f.creation)));
			return cells;
		});
	};
	const home_of = function (frm, fieldname) {
		const field = frm.fields_dict[fieldname];
		const tab = field && field.tab && field.tab.wrapper;
		return tab ? $(tab) : $(frm.layout.wrapper);
	};

	// ------------------------------------------------------------ account page

	ekka_windows.account_overview = function (frm) {
		$(frm.layout.wrapper).find(".ekka-acc-box").remove();
		if (frm.is_new()) return;
		const $home = home_of(frm, "customer_name");
		const $box = $(
			'<div class="ekka-acc-box"><div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Opportunities</span>' +
			'<span class="ekka-proj-count"></span><span class="ekka-proj-actions"><button class="btn btn-xs btn-default ekka-acc-new">New Opportunity</button></span></div>' +
			'<div class="ekka-acc-opps"></div></div>' +
			'<div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Notes</span><span class="ekka-proj-count ekka-acc-notes-count"></span></div><div class="ekka-acc-notes"></div></div>' +
			'<div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Attachments</span><span class="ekka-proj-count ekka-acc-files-count"></span></div><div class="ekka-acc-files"></div></div></div>'
		).appendTo($home);

		frappe.call({ method: API + "account_overview", args: { customer: frm.doc.name } }).then(function (r) {
			const data = r.message || {};
			const opps = data.opportunities || [];
			$box.find(".ekka-acc-new").toggle(!!data.can_create);
			$box.find(".ekka-proj-count").first().text(opps.length ? " " + opps.length : "");
			$box.find(".ekka-acc-opps").html(table(
				["Opportunity Name", "Total Amount", "Stage", "Closing Date", "Client ID", "Location", "Mobile", "Opportunity Owner"],
				opps.map(function (o) {
					return [
						link("Opportunity", o.name, o.title || o.name), esc(money(o.opportunity_amount)),
						'<span class="ekka-stage-pill" style="background:' + stage_colour(o.sales_stage) + ';color:#fff">' + esc(o.sales_stage) + "</span>",
						esc(day(o.expected_closing)), esc(o.custom_client_id), esc(o.custom_location), esc(o.custom_mobile),
						esc(frappe.user.full_name(o.opportunity_owner)),
					];
				}),
				"No opportunities for this account"
			));
			const notes = data.notes || [];
			$box.find(".ekka-acc-notes-count").text(notes.length ? " " + notes.length : "");
			$box.find(".ekka-acc-notes").html(table(
				["Note", "Opportunity", "Added By", "Added On"],
				notes.map(function (n) {
					return [esc(plain(n.note)), link("Opportunity", n.opportunity, n.opportunity_title), esc(frappe.user.full_name(n.added_by)), esc(day(n.added_on))];
				}),
				"No notes"
			));
			const files = data.files || [];
			$box.find(".ekka-acc-files-count").text(files.length ? " " + files.length : "");
			$box.find(".ekka-acc-files").html(table(["File", "Opportunity", "Added By", "Added On"], file_rows(files, true), "No attachments"));
		});

		$box.on("click", ".ekka-acc-new", function () {
			frappe.new_doc("Opportunity", { opportunity_from: "Customer", party_name: frm.doc.name, custom_account_name: frm.doc.name });
		});
	};

	// ------------------------------------------------------------ meeting page

	ekka_windows.meeting_related = function (frm) {
		$(frm.layout.wrapper).find(".ekka-meet-box").remove();
		if (frm.is_new()) return;
		const $home = home_of(frm, "subject");
		const $box = $('<div class="ekka-meet-box"></div>').appendTo($home);
		frappe.call({ method: API + "meeting_related", args: { event: frm.doc.name } }).then(function (r) {
			let html = "";
			(r.message || []).forEach(function (rel) {
				const label = rel.doctype === "Customer" ? "Account" : rel.doctype;
				html +=
					'<div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Related To: ' + esc(label) + " &middot; " +
					link(rel.doctype, rel.name, rel.title || rel.name) + '</span></div><div class="ekka-meet-details">' +
					(rel.details || []).filter(function (d) { return d[1] !== null && d[1] !== undefined && d[1] !== ""; }).map(function (d) {
						let value = d[1];
						if (/Amount|Remaining/.test(d[0])) value = money(value);
						else if (/Date/.test(d[0])) value = day(value);
						else if (/Owner/.test(d[0])) value = frappe.user.full_name(value);
						let cell = esc(value);
						if (d[0] === "Stage") cell = '<span class="ekka-stage-pill" style="background:' + stage_colour(d[1]) + ';color:#fff">' + esc(d[1]) + "</span>";
						if (d[0] === "Account Name") cell = link("Customer", d[1], d[1]);
						return '<div class="ekka-meet-item"><span class="ekka-meet-label">' + esc(d[0]) + "</span><span>" + cell + "</span></div>";
					}).join("") + "</div>" +
					(rel.doctype === "Opportunity" || rel.doctype === "Lead"
						? '<div class="ekka-meet-sub">Attachments of the ' + esc(label.toLowerCase()) + "</div>" +
						  table(["File", "Added By", "Added On"], file_rows(rel.files, false), "No attachments")
						: "") +
					"</div>";
			});
			$box.html(html);
		});
	};

	// ------------------------------------------------------------ opportunity amounts

	const gst_rate = function (value) {
		return GST_RATES[String(value || "").trim().toLowerCase().replace(/%+$/, "%")] || 0;
	};
	// keep_gst: the GST amount on the form stays (it was typed over, or only freight or advance changed)
	const calculate = function (frm, keep_gst) {
		const n = function (fieldname) { return flt(frm.doc[fieldname]); };
		if (!frm.fields_dict.custom_basic_amount) return;
		if (n("custom_basic_amount")) {
			const sub_total = n("custom_basic_amount") - n("custom_discount_amount");
			const rate = gst_rate(frm.doc.custom_gst_applied);
			const gst = !rate ? 0 : keep_gst === true ? flt(frm.doc.custom_gst_amount, 2) : flt(sub_total * rate / 100, 2);
			const total = sub_total + gst + n("custom_freight_amount");
			frm.set_value({
				custom_sub_total_amount: sub_total,
				custom_gst_amount: gst,
				opportunity_amount: total,
				custom_pending_amount: total - n("custom_advance_received"),
			});
		} else if (n("opportunity_amount")) {
			frm.set_value("custom_pending_amount", n("opportunity_amount") - n("custom_advance_received"));
		}
	};
	const amount_events = {};
	["custom_basic_amount", "custom_discount_amount", "custom_gst_applied"].forEach(function (fieldname) {
		amount_events[fieldname] = function (frm) { calculate(frm, false); };
	});
	["custom_freight_amount", "custom_advance_received", "custom_gst_amount"].forEach(function (fieldname) {
		amount_events[fieldname] = function (frm) { calculate(frm, true); };
	});
	amount_events.opportunity_amount = function (frm) {
		// typed directly, without a break-up: only the remaining amount follows
		if (!flt(frm.doc.custom_basic_amount) && flt(frm.doc.opportunity_amount)) {
			frm.set_value("custom_pending_amount", flt(frm.doc.opportunity_amount) - flt(frm.doc.custom_advance_received));
		}
	};
	frappe.ui.form.on("Opportunity", amount_events);

	// ------------------------------------------------------------ lost lead

	const LOST = "Lost lead";
	const lost_dialog = function (title, on_submit, on_cancel) {
		let done = false;
		const dialog = new frappe.ui.Dialog({
			title: __("Lost Lead") + (title ? ": " + title : ""),
			fields: [
				{ fieldname: "reason", label: __("Reason For Loss"), fieldtype: "Link", options: "Opportunity Lost Reason", reqd: 1 },
				{ fieldname: "remarks", label: __("Remarks"), fieldtype: "Small Text" },
			],
			primary_action_label: __("Mark Lost"),
			primary_action: function (values) {
				done = true;
				dialog.hide();
				on_submit(values);
			},
		});
		dialog.$wrapper.on("hidden.bs.modal", function () { if (!done && on_cancel) on_cancel(); });
		dialog.show();
	};

	frappe.ui.form.on("Lead", {
		refresh: function (frm) { frm.ekka_status = frm.doc.custom_lead_status; },
		custom_lead_status: function (frm) {
			if (!frm.fields_dict.custom_lost_reason) return;
			const previous = frm.ekka_status;
			if (frm.doc.custom_lead_status !== LOST) {
				frm.ekka_status = frm.doc.custom_lead_status;
				return;
			}
			if (frm.doc.custom_lost_reason || frm.ekka_asking) return;
			frm.ekka_asking = true;
			lost_dialog(frm.doc.lead_name, function (values) {
				frm.ekka_asking = false;
				frm.ekka_status = LOST;
				frm.set_value({ custom_lost_reason: values.reason, custom_lost_remarks: values.remarks || "" }).then(function () {
					if (!frm.is_new()) frm.save();
				});
			}, function () {
				// closed without a reason: the status goes back
				frm.ekka_asking = false;
				frm.set_value("custom_lead_status", previous && previous !== LOST ? previous : "Lead");
			});
		},
	});

	// a lead marked lost from the board or a list has no reason yet: ask for it
	const asked = {};
	const ask_reason = function (data) {
		if (!data || !data.lead || asked[data.lead]) return;
		const open_form = window.cur_frm && cur_frm.doctype === "Lead" && cur_frm.doc.name === data.lead && frappe.get_route()[0] === "Form";
		if (open_form) return;
		asked[data.lead] = true;
		const redraw = function () {
			delete asked[data.lead];
			if (!window.cur_list || cur_list.doctype !== "Lead" || frappe.get_route()[0] !== "List") return;
			if (cur_list.refresh) return cur_list.refresh();
			// the board has no refresh of its own: use the page's reload button
			$(".page-container:visible .page-icon-group button[data-original-title='Reload']").first().click();
		};
		lost_dialog(data.title, function (values) {
			frappe.call({
				method: "frappe.client.set_value",
				args: { doctype: "Lead", name: data.lead, fieldname: { custom_lost_reason: values.reason, custom_lost_remarks: values.remarks || "" } },
			}).then(redraw);
		}, function () {
			if (!data.previous) return redraw();
			frappe.call({
				method: "frappe.client.set_value",
				args: { doctype: "Lead", name: data.lead, fieldname: "custom_lead_status", value: data.previous },
			}).then(redraw);
		});
	};
	let checking = false;
	const check_pending = function () {
		if (checking) return;
		checking = true;
		frappe.call({ method: "ekka_windows.ekka_windows_core.accounts.pending_lost_leads" }).then(function (r) {
			checking = false;
			(r.message || []).forEach(ask_reason);
		}, function () { checking = false; });
	};
	$(function () {
		if (frappe.realtime && frappe.realtime.on) frappe.realtime.on("ekka_lost_lead", ask_reason);
		// the board saves a moved card in the background: look for a lead just marked lost
		$(document).ajaxSuccess(function (event, xhr, settings) {
			let sent = "";
			try { sent = decodeURIComponent(String((settings && settings.data) || "").replace(/\+/g, " ")); } catch (e) { sent = String((settings && settings.data) || ""); }
			if (sent.indexOf(LOST) === -1 || sent.indexOf("pending_lost_leads") !== -1) return;
			setTimeout(check_pending, 400);
		});
	});

	frappe.ui.form.on("Customer", {
		refresh: function (frm) { ekka_windows.account_overview(frm); },
	});
	frappe.ui.form.on("Event", {
		refresh: function (frm) { ekka_windows.meeting_related(frm); },
	});
})();
