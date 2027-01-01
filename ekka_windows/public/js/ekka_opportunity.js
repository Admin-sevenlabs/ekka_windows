// Ekka Windows: stage bar and stage history on the Opportunity form
frappe.provide("ekka_windows");

(function () {
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const text_on = function (hex) {
		return ekka_windows.text_colour_for ? ekka_windows.text_colour_for(hex) : "#1f272e";
	};
	const day = function (value) {
		return value ? frappe.datetime.str_to_user(String(value).slice(0, 10)) : "";
	};
	const pipeline = function () {
		return (frappe.boot && frappe.boot.ekka_pipeline) || [];
	};

	// The stages that follow Order Confirmed are offered only once an opportunity has reached it
	const GATE = "Order Confirmed";
	// the won stages, and the two Dispatch Closed stages that sit with the open ones
	const later = function (s) { return !!s && (s.category === "Won" || /^Dispatch Closed/i.test(s.stage)); };
	ekka_windows.later_stage = later;
	ekka_windows.after_order = function (current) {
		const stages = pipeline();
		if (!stages.some(function (s) { return s.stage === GATE; })) return true;
		const now = stages.filter(function (s) { return s.stage === current; })[0];
		return current === GATE || later(now);
	};
	ekka_windows.ORDER_STAGE = GATE;

	// Up to Order Confirmed the stages are taken in order: one step forward at a time, any step back.
	// Returns the stage that has to come first, or "" when the move is in order.
	ekka_windows.stage_before = function (current, target) {
		const chain = pipeline().filter(function (s) { return s.category === "Open" && !later(s); }).map(function (s) { return s.stage; });
		const from = chain.indexOf(current), to = chain.indexOf(target);
		if (from === -1 || to === -1) return "";
		return to > from + 1 ? chain[from + 1] : "";
	};
	ekka_windows.out_of_order = function (current, target) {
		const first = ekka_windows.stage_before(current, target);
		if (!first) return false;
		frappe.msgprint({
			title: __("Stages go in order"),
			message: __("The next stage is {0}. A stage in between cannot be skipped.", [String(first).bold()]),
			indicator: "orange",
		});
		return true;
	};

	// the reasons in the order the team is used to; any other reason follows
	const REASON_ORDER = ["Price", "Lack of response", "Missed Follow Ups", "Future Interest", "Competitor Brands"];

	// A won or lost stage first asks to verify the amount and closing date; a lost stage also asks the reason.
	// Used by the opportunity page and by the board. now: {amount, closing_date, reason}
	ekka_windows.verify_stage_details = function (category, now, on_save, on_cancel) {
		const lost = category === "Lost";
		const ask = function (reasons) {
			const fields = [
				{
					fieldtype: "HTML",
					options: '<p class="ekka-verify-note">Since <b>Stage IS ' + (lost ? "Closed Lost" : "Closed Won") + "</b>, verify the following details</p>",
				},
				{ fieldname: "amount", label: __("Total Amount"), fieldtype: "Currency", options: "INR", default: now.amount },
				{ fieldname: "closing_date", label: __("Closing Date"), fieldtype: "Date", reqd: 1, default: now.closing_date },
			];
			if (lost) {
				fields.push({ fieldname: "reason", label: __("Reason For Loss"), fieldtype: "Select", options: [""].concat(reasons).join("\n"), reqd: 1, default: now.reason || "" });
				// what was lost and to whom is always written down
				fields.push({ fieldname: "remarks", label: __("Lost Remarks"), fieldtype: "Small Text", reqd: 1, default: now.remarks || "" });
				fields.push({
					fieldname: "lost_to", label: __("Competitor / Brand Chosen"), fieldtype: "Data", default: now.lost_to || "",
					mandatory_depends_on: 'eval:doc.reason=="Competitor Brands"',
				});
			}
			let saved = false;
			const d = new frappe.ui.Dialog({
				title: __("Verify Details"),
				fields: fields,
				primary_action_label: __("Save"),
				secondary_action_label: __("Cancel"),
				secondary_action: function () { d.hide(); },
				primary_action: function (v) {
					saved = true;
					d.hide();
					on_save(v);
				},
			});
			// closed without saving: the stage stays where it was
			d.onhide = function () { if (!saved && on_cancel) on_cancel(); };
			d.show();
		};
		if (!lost) return ask([]);
		frappe.db.get_list("Opportunity Lost Reason", { fields: ["name"], limit: 100 }).then(function (rows) {
			const names = (rows || []).map(function (row) { return row.name; });
			const known = REASON_ORDER.filter(function (name) { return names.indexOf(name) !== -1; });
			const others = names.filter(function (name) { return REASON_ORDER.indexOf(name) === -1; }).sort();
			ask(known.concat(others));
		});
	};

	const move_to = function (frm, stage) {
		if (!stage || stage === frm.doc.sales_stage) return;
		if (!frm.perm || !frm.perm[0] || !frm.perm[0].write) return;
		const target = pipeline().filter(function (s) { return s.stage === stage; })[0];
		if (ekka_windows.out_of_order(frm.doc.sales_stage, stage)) {
			stage_choice(frm);
			return;
		}
		if (later(target) && !ekka_windows.after_order(frm.doc.sales_stage)) {
			frappe.msgprint({ title: __("Order not confirmed yet"), message: __("Move the opportunity to {0} first.", [GATE.bold()]), indicator: "orange" });
			stage_choice(frm);
			return;
		}
		if (target && (target.category === "Won" || target.category === "Lost")) {
			const lost = target.category === "Lost";
			const now = {
				amount: frm.doc.opportunity_amount,
				closing_date: frm.doc.expected_closing,
				reason: ((frm.doc.lost_reasons || [])[0] || {}).lost_reason,
				remarks: frm.doc.custom_lost_remarks,
				lost_to: frm.doc.custom_lost_to,
			};
			ekka_windows.verify_stage_details(target.category, now, function (v) {
				const values = { sales_stage: stage, expected_closing: v.closing_date };
				if (flt(v.amount) !== flt(frm.doc.opportunity_amount)) values.opportunity_amount = flt(v.amount);
				if (lost) {
					frm.clear_table("lost_reasons");
					frm.add_child("lost_reasons", { lost_reason: v.reason });
					frm.refresh_field("lost_reasons");
					values.custom_lost_remarks = v.remarks;
					values.custom_lost_to = v.lost_to || "";
				}
				frm.set_value(values).then(function () { frm.save(); });
			}, function () { stage_choice(frm); });
			return;
		}
		frm.set_value("sales_stage", stage).then(function () { frm.save(); });
	};

	const menu_html = function (title, stages, current, side) {
		return (
			'<div class="dropdown ekka-stage-pick ekka-stage-' + side + '"><button class="btn btn-xs dropdown-toggle" data-toggle="dropdown" title="' +
			esc(title) + '">' + (side === "won" ? "&#128077;" : "&#128078;") + '</button><div class="dropdown-menu dropdown-menu-right"><div class="ekka-stage-menu-title">' +
			esc(title) + "</div>" +
			stages.map(function (s) {
				return (
					'<a class="dropdown-item ekka-stage-go" href="#" data-stage="' + esc(s.stage) + '">' +
					'<span class="ekka-stage-tick">' + (s.stage === current ? "&#10003;" : "") + '</span><span class="ekka-dot" style="background:' +
					s.colour + '"></span>' + esc(s.stage) + "</a>"
				);
			}).join("") +
			"</div></div>"
		);
	};

	ekka_windows.stage_bar = function (frm) {
		const $layout = $(frm.layout.wrapper);
		$layout.children(".ekka-stage-bar").remove();
		const stages = pipeline();
		if (frm.is_new() || !stages.length) return;
		const current = frm.doc.sales_stage;
		const open = stages.filter(function (s) { return s.category === "Open"; });
		const won = stages.filter(function (s) { return s.category === "Won"; });
		const lost = stages.filter(function (s) { return s.category === "Lost"; });
		const now = stages.filter(function (s) { return s.stage === current; })[0];
		const started = frm.doc.custom_zoho_created_on || frm.doc.creation;
		const reached = ekka_windows.after_order(current);

		let steps = "";
		// the won stages follow the open ones, so the bar reads in order up to the end
		(reached ? open.concat(won) : open.filter(function (s) { return !later(s); })).forEach(function (s) {
			const active = s.stage === current;
			steps +=
				'<a href="#" class="ekka-stage-step ekka-stage-go' + (active ? " ekka-active" : "") +
				(ekka_windows.stage_before(current, s.stage) ? " ekka-stage-locked" : "") + '" data-stage="' + esc(s.stage) + '"' +
				(active ? ' style="background:' + s.colour + ";color:" + text_on(s.colour) + '"' : "") + ">" + esc(s.stage) + "</a>";
		});
		let closed = "";
		if (now && now.category === "Lost") {
			closed =
				'<span class="ekka-stage-now" style="background:' + now.colour + ";color:" + text_on(now.colour) + '">' + esc(now.stage) + "</span>";
		} else if (!now && current) {
			closed = '<span class="ekka-stage-now">' + esc(current) + "</span>";
		}

		const $bar = $(
			'<div class="ekka-stage-bar"><div class="ekka-stage-dates"><span><b>START</b><br>' + esc(day(started)) +
			"</span><span>" + closed + '</span><span class="ekka-right"><b>CLOSING</b><br>' + esc(day(frm.doc.expected_closing)) +
			'</span></div><div class="ekka-stage-row"><button class="btn btn-xs ekka-stage-left">&lsaquo;</button><div class="ekka-stage-steps">' +
			steps + '</div><button class="btn btn-xs ekka-stage-right">&rsaquo;</button>' +
			(reached ? menu_html("Closed Won", won, current, "won") : "") + menu_html("Closed Lost", lost, current, "lost") + "</div></div>"
		).prependTo($layout);

		const $steps = $bar.find(".ekka-stage-steps");
		$bar.find(".ekka-stage-left").on("click", function () { $steps[0].scrollBy({ left: -320, behavior: "smooth" }); });
		$bar.find(".ekka-stage-right").on("click", function () { $steps[0].scrollBy({ left: 320, behavior: "smooth" }); });
		$bar.on("click", ".ekka-stage-go", function (e) {
			e.preventDefault();
			move_to(frm, $(this).attr("data-stage"));
		});
		const $active = $steps.find(".ekka-active");
		if ($active.length) {
			const shift = $active[0].getBoundingClientRect().left - $steps[0].getBoundingClientRect().left;
			$steps[0].scrollLeft = Math.max($steps[0].scrollLeft + shift - 120, 0);
		}
	};

	ekka_windows.stage_history = function (frm) {
		const tab = frm.layout.tabs && frm.layout.tabs[0] && frm.layout.tabs[0].wrapper;
		const $home = tab ? $(tab) : $(frm.layout.wrapper);
		$(frm.layout.wrapper).find(".ekka-stage-history").remove();
		if (frm.is_new()) return;
		const $box = $('<div class="ekka-stage-history"><div class="ekka-stage-history-title">Stage History</div><div class="ekka-rep-table"></div></div>').appendTo($home);
		frappe.call({ method: "ekka_windows.ekka_windows_core.stage_history.get_history", args: { opportunity: frm.doc.name } }).then(function (r) {
			const rows = r.message || [];
			const colours = {};
			pipeline().forEach(function (s) { colours[s.stage] = s.colour; });
			const money = function (value) {
				// an amount that was not filled in is kept as zero; show it blank
				return value ? esc(format_currency(value, "INR", 2)) : "";
			};
			let html =
				"<table><thead><tr><th>Stage</th><th class=\"ekka-num\">Total Amount</th><th>Probability (%)</th>" +
				"<th>Closing Date</th><th>Stage Duration (Calendar Days)</th><th>Modified Time</th><th>Modified By</th></tr></thead><tbody>";
			rows.forEach(function (row) {
				const colour = colours[row.stage] || "#e2e6e9";
				html +=
					'<tr><td><span class="ekka-stage-pill" style="background:' + colour + ";color:" + text_on(colour) + '">' + esc(row.stage) + "</span></td>" +
					'<td class="ekka-num">' + money(row.amount) + "</td><td>" + esc(Number(row.probability || 0)) + "</td><td>" + esc(day(row.closing_date)) + "</td><td>" +
					(row.duration === null || row.duration === undefined ? "" : esc(row.duration)) + "</td><td>" +
					esc(row.stage_time ? frappe.datetime.str_to_user(row.stage_time) : "") + "</td><td>" + esc(row.changed_by) + "</td></tr>";
			});
			if (!rows.length) html += '<tr><td colspan="7" class="ekka-tile-empty">No records found</td></tr>';
			$box.find(".ekka-rep-table").html(html + "</tbody></table>");
		});
	};

	// Stage is picked from a list. The plain link field opened the stage record instead of changing it.
	function stage_choice(frm) {
		const field = frm.fields_dict.sales_stage;
		const stages = pipeline();
		if (!field || !field.$wrapper || !field.$input || !stages.length) return;
		field.$wrapper.addClass("ekka-stage-field");
		let $pick = field.$wrapper.find("select.ekka-stage-select");
		if (!$pick.length) {
			$pick = $('<select class="form-control ekka-stage-select"></select>').insertAfter(field.$wrapper.find(".link-field"));
			$pick.on("change", function () {
				const stage = $(this).val();
				if (frm.is_new()) frm.set_value("sales_stage", stage);
				else move_to(frm, stage);
			});
		}
		const current = frm.doc.sales_stage || "";
		let html = stages.some(function (s) { return s.stage === current; }) ? "" : '<option value="' + esc(current) + '">' + esc(current) + "</option>";
		const reached = !frm.is_new() && ekka_windows.after_order(current);
		[["Open", __("Open")], ["Won", __("Closed Won")], ["Lost", __("Closed Lost")]].forEach(function (group) {
			if (group[0] === "Won" && !reached) return;
			html += '<optgroup label="' + esc(group[1]) + '">' + stages.filter(function (s) {
				return s.category === group[0] && (reached || !later(s)) && (frm.is_new() || !ekka_windows.stage_before(current, s.stage));
			}).map(function (s) {
				return '<option value="' + esc(s.stage) + '">' + esc(s.stage) + "</option>";
			}).join("") + "</optgroup>";
		});
		$pick.html(html).val(current);
	}

	// Connections: the lead, account and contact this opportunity comes from.
	// A card with nothing behind it is hidden; a card opens its record; nothing is created from here.
	const source_cards = function (frm) {
		if (!frm.dashboard || !frm.dashboard.links_area) return;
		const $area = frm.dashboard.links_area.body;
		const found = (frm.dashboard.internal_links_found || []);
		let shown = 0;
		$area.addClass("ekka-source-cards");
		$area.find(".document-link").each(function () {
			const $card = $(this);
			const doctype = $card.attr("data-doctype");
			const row = found.filter(function (f) { return f.doctype === doctype; })[0];
			const names = (row && row.names) || [];
			$card.toggle(names.length > 0);
			if (!names.length) return;
			shown += 1;
			if (doctype === "Customer") {
				$card.find(".badge-link").contents().filter(function () { return this.nodeType === 3 && $.trim(this.nodeValue); }).first().replaceWith(__("Account"));
			}
			$card.find(".badge-link, .count").off("click").on("click", function (e) {
				e.preventDefault();
				e.stopImmediatePropagation();
				if (names.length === 1) {
					frappe.set_route("Form", doctype, names[0]);
				} else {
					frappe.route_options = { name: ["in", names] };
					frappe.set_route("List", doctype, "List");
				}
			});
		});
		$area.closest(".form-links").toggle(shown > 0);
	};

	frappe.ui.form.on("Opportunity", {
		dashboard_update: function (frm) { source_cards(frm); },
		sales_stage: function (frm) { stage_choice(frm); },
		refresh: function (frm) {
			// the cards are filled again for every record; until then none of the last record's show
			if (frm.dashboard && frm.dashboard.links_area) {
				frm.dashboard.internal_links_found = [];
				frm.dashboard.links_area.body.find(".document-link").hide();
			}
			stage_choice(frm);
			ekka_windows.stage_bar(frm);
			ekka_windows.stage_history(frm);
			// the stage decides whether an opportunity is open, won or lost; no separate Close / Reopen
			setTimeout(function () {
				["Close", "Reopen"].forEach(function (label) { frm.remove_custom_button(__(label)); });
			}, 400);
		},
	});

	// the owner is the user who makes the record; only a System Manager changes it
	frappe.ui.form.on("Opportunity", {
		refresh: function (frm) {
			if (frm.fields_dict.opportunity_owner) frm.set_df_property("opportunity_owner", "read_only", frappe.user.has_role("System Manager") ? 0 : 1);
		},
	});
})();
