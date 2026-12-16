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

	const move_to = function (frm, stage) {
		if (!stage || stage === frm.doc.sales_stage) return;
		if (!frm.perm || !frm.perm[0] || !frm.perm[0].write) return;
		const target = pipeline().filter(function (s) { return s.stage === stage; })[0];
		frm.set_value("sales_stage", stage).then(function () {
			// a lost stage first asks for the lost reason; that prompt saves the opportunity itself
			if (target && target.category === "Lost" && !(frm.doc.lost_reasons || []).length) {
				frm.trigger("set_as_lost_dialog");
				setTimeout(function () {
					const prompt = window.cur_dialog;
					if (!prompt || !prompt.$wrapper) return;
					// closing the prompt without a reason puts the stage back
					prompt.$wrapper.one("hidden.bs.modal", function () {
						setTimeout(function () { if (frm.is_dirty()) frm.reload_doc(); }, 1500);
					});
				}, 600);
				return;
			}
			frm.save();
		});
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

		let steps = "";
		// the won stages follow the open ones, so the bar reads in order up to the end
		open.concat(won).forEach(function (s) {
			const active = s.stage === current;
			steps +=
				'<a href="#" class="ekka-stage-step ekka-stage-go' + (active ? " ekka-active" : "") + '" data-stage="' + esc(s.stage) + '"' +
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
			menu_html("Closed Won", won, current, "won") + menu_html("Closed Lost", lost, current, "lost") + "</div></div>"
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
	const stage_choice = function (frm) {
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
		[["Open", __("Open")], ["Won", __("Closed Won")], ["Lost", __("Closed Lost")]].forEach(function (group) {
			html += '<optgroup label="' + esc(group[1]) + '">' + stages.filter(function (s) { return s.category === group[0]; }).map(function (s) {
				return '<option value="' + esc(s.stage) + '">' + esc(s.stage) + "</option>";
			}).join("") + "</optgroup>";
		});
		$pick.html(html).val(current);
	};

	frappe.ui.form.on("Opportunity", {
		sales_stage: function (frm) { stage_choice(frm); },
		refresh: function (frm) {
			stage_choice(frm);
			ekka_windows.stage_bar(frm);
			ekka_windows.stage_history(frm);
			// the stage decides whether an opportunity is open, won or lost; no separate Close / Reopen
			setTimeout(function () {
				["Close", "Reopen"].forEach(function (label) { frm.remove_custom_button(__(label)); });
			}, 400);
		},
	});
})();
