// Ekka Windows: Opportunity Board (opportunities by pipeline stage)
frappe.provide("ekka_windows");

ekka_windows.CARD_LIMIT = 25;

ekka_windows.text_colour_for = function (hex) {
	const r = parseInt(hex.substr(1, 2), 16);
	const g = parseInt(hex.substr(3, 2), 16);
	const b = parseInt(hex.substr(5, 2), 16);
	return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? "#1f272e" : "#ffffff";
};

ekka_windows.render_board = function (page) {
	const pipeline = frappe.boot.ekka_pipeline || [];
	const esc = frappe.utils.escape_html;
	const $main = $(page.main || page.body || page).empty();
	const PALETTE = ["#1b2a5c", "#2e7d32", "#c9630a", "#6a1b9a", "#00838f", "#ad1457", "#4e342e", "#37474f"];
	const PLAIN = "#e2e6e9";
	const API = "ekka_windows.ekka_windows_core.board.";

	// every stage is on the board from the start, so a card can be taken straight to a won or lost stage
	const state = { category: "All", mine: false, rows: [], labels: {}, shown: {}, views: [], view: null, info: {}, choices: {}, open: {} };
	// on a phone the stages are a list: a stage opens on a tap and a card moves from its Move button
	const phone = function () { return window.innerWidth <= 767; };

	const $toolbar = $('<div class="ekka-board-toolbar"></div>').appendTo($main);
	// the kanban views of the board: what the columns are, what is totalled and what a card shows
	const $view = $('<select class="form-control input-sm ekka-board-view" style="width:auto"></select>').appendTo($toolbar);
	const $edit = $('<button class="btn btn-default btn-sm ekka-board-edit" title="Edit kanban view">&#9998;</button>').appendTo($toolbar).hide();
	const $create = $('<button class="btn btn-default btn-sm ekka-board-new">+ Kanban View</button>').appendTo($toolbar).hide();
	const $category = $(
		'<select class="form-control input-sm" style="width:auto">' +
			'<option value="All">All stages</option>' +
			'<option value="Open">Open stages</option>' +
			'<option value="Won">Won stages</option>' +
			'<option value="Lost">Closed Lost</option>' +
			"</select>"
	).appendTo($toolbar);
	const $mine = $(
		'<label style="margin:0;font-weight:400;font-size:13px"><input type="checkbox" style="margin-right:6px">My Opportunities</label>'
	).appendTo($toolbar);
	const $refresh = $('<button class="btn btn-default btn-sm">Refresh</button>').appendTo($toolbar);
	const $list = $('<button class="btn btn-default btn-sm">List view</button>').appendTo($toolbar);
	const $summary = $('<span class="ekka-board-summary"></span>').appendTo($toolbar);
	const $board = $('<div class="ekka-board"></div>').appendTo($main);

	if (!pipeline.length) {
		$board.html('<div class="ekka-board-empty">The pipeline is not available. Reload the page and try again.</div>');
		return;
	}

	const stages_in_view = function () {
		return pipeline.filter(function (s) {
			return state.category === "All" || s.category === state.category;
		});
	};
	const money = function (value) {
		return format_currency(value || 0, "INR", 0);
	};
	const by_stage_field = function () { return state.view.categorize === "sales_stage"; };

	// the columns of the chosen view
	const columns = function () {
		const single = state.view.header === "single";
		if (by_stage_field()) {
			return stages_in_view().map(function (s) {
				return { key: s.stage, label: s.stage, colour: single ? PLAIN : s.colour, probability: s.probability };
			});
		}
		const df = state.info[state.view.categorize] || {};
		let keys;
		if (df.fieldtype === "Select") {
			keys = String(df.options || "").split("\n").filter(function (o) { return o; });
		} else {
			keys = [];
			state.rows.forEach(function (row) {
				const v = row[state.view.categorize];
				if (v && keys.indexOf(v) === -1) keys.push(v);
			});
			keys.sort(function (x, y) { return String(state.labels[x] || x).localeCompare(String(state.labels[y] || y)); });
		}
		if (state.rows.some(function (row) { return !row[state.view.categorize]; })) keys.push("");
		return keys.map(function (key, i) {
			return { key: key, label: key ? (state.labels[key] || key) : __("None"), colour: single ? PLAIN : PALETTE[i % PALETTE.length] };
		});
	};

	const shown_value = function (row, fieldname) {
		const df = state.info[fieldname] || {};
		const value = row[fieldname];
		if (value === null || value === undefined || value === "") return "";
		if (fieldname === "sales_stage") {
			const stage = pipeline.filter(function (p) { return p.stage === value; })[0] || { colour: "#8d99a6" };
			return '<span class="ekka-card-stage" style="background:' + stage.colour + ";color:" + ekka_windows.text_colour_for(stage.colour) + '">' + esc(value) + "</span>";
		}
		if (df.fieldtype === "Currency") {
			if (!flt(value)) return "";
			return (fieldname === "opportunity_amount" ? "" : esc(df.label) + ": ") + esc(money(value));
		}
		if (df.fieldtype === "Datetime") return esc(frappe.datetime.str_to_user(value).slice(0, 16));
		if (df.fieldtype === "Date") return esc(frappe.datetime.str_to_user(value));
		if (df.fieldtype === "Check") return esc(df.label) + ": " + (cint(value) ? __("Yes") : __("No"));
		if (df.fieldtype === "Link" && df.options === "User") return esc(state.labels[value] || value);
		if (df.fieldtype === "Float" || df.fieldtype === "Int" || df.fieldtype === "Percent") return esc(df.label) + ": " + esc(value);
		return esc(value);
	};

	const card_html = function (row) {
		const lines = (state.view.fields || []).map(function (f) { return shown_value(row, f); }).filter(function (l) { return l; });
		return (
			'<div class="ekka-board-card" draggable="true" data-name="' + esc(row.name) + '">' +
			'<a class="ekka-card-title" href="/desk/opportunity/' + encodeURIComponent(row.name) + '">' +
			esc(row.title || row.name) +
			"</a>" +
			lines.map(function (line) { return '<div class="ekka-card-line">' + line + "</div>"; }).join("") +
			(phone() ? '<button type="button" class="btn btn-default btn-xs ekka-card-move">' + __("Move") + "</button>" : "") +
			"</div>"
		);
	};

	const render = function () {
		const field = state.view.categorize;
		const measure = state.view.aggregate;
		const groups = {};
		state.rows.forEach(function (row) {
			const key = row[field] || "";
			(groups[key] = groups[key] || []).push(row);
		});

		let total_count = 0;
		let total_amount = 0;
		const as_list = phone();
		$board.empty().toggleClass("ekka-board-phone", as_list);

		columns().forEach(function (col) {
			const rows = groups[col.key] || [];
			const amount = rows.reduce(function (sum, row) { return sum + flt(row[measure]); }, 0);
			total_count += rows.length;
			total_amount += amount;

			const limit = state.shown[col.key] || ekka_windows.CARD_LIMIT;
			const $col = $('<div class="ekka-board-col"></div>').attr("data-key", col.key).appendTo($board);
			if (as_list) $col.toggleClass("ekka-closed", !state.open[col.key]);
			$('<div class="ekka-board-col-head"></div>')
				.css({ background: col.colour, color: ekka_windows.text_colour_for(col.colour) })
				.html(
					esc(col.label) +
						' <span class="ekka-board-count">' + rows.length + "</span>" +
						(col.probability !== undefined ? " &middot; " + col.probability + "%" : "") +
						'<div class="ekka-board-col-meta">' + esc(money(amount)) + "</div>"
				)
				.appendTo($col);

			const $cards = $('<div class="ekka-board-cards"></div>').appendTo($col);
			if (!rows.length) {
				$cards.html('<div class="ekka-board-empty">No opportunities</div>');
			} else {
				$cards.html(rows.slice(0, limit).map(card_html).join(""));
				if (rows.length > limit) {
					$('<button class="ekka-board-more"></button>')
						.text("Show more (" + (rows.length - limit) + " more)")
						.appendTo($cards)
						.on("click", function () {
							state.shown[col.key] = limit + ekka_windows.CARD_LIMIT * 2;
							render();
						});
				}
			}
		});

		const total_label = (state.info[measure] || {}).label || "";
		$summary.text(total_count + " opportunities · " + total_label + " " + money(total_amount));
	};

	const load = function () {
		const stages = stages_in_view().map(function (s) { return s.stage; });
		const fields = (state.view.fields || []).concat([state.view.categorize, state.view.aggregate]);
		$board.html('<div class="ekka-board-empty">Loading…</div>');
		return frappe
			.call({ method: API + "rows", args: { stages: JSON.stringify(stages), mine: state.mine ? 1 : 0, fields: JSON.stringify(fields) } })
			.then(function (r) {
				const data = r.message || {};
				state.rows = data.rows || [];
				state.labels = data.labels || {};
				render();
			});
	};

	// ------------------------------------------------------------ kanban views

	const VIEW_KEY = "ekka_board_view";
	const fill_views = function (keep) {
		$view.empty();
		state.views.forEach(function (v) { $("<option></option>").attr("value", v.name).text(v.name).appendTo($view); });
		const wanted = keep || localStorage.getItem(VIEW_KEY);
		state.view = state.views.filter(function (v) { return v.name === wanted; })[0] || state.views[0];
		$view.val(state.view.name);
		$edit.toggle(!!state.choices.can_edit);
		$create.toggle(!!state.choices.can_edit);
	};
	const load_views = function (keep) {
		return frappe.call({ method: API + "views" }).then(function (r) {
			const data = r.message || {};
			state.views = data.views || [];
			state.choices = data;
			state.info = {};
			(data.fields || []).forEach(function (f) { state.info[f.fieldname] = f; });
			fill_views(keep);
		});
	};

	// Kanban View - Settings: name, Categorize By, Aggregate By, Header Style, and the fields of a card
	const settings = function (view, is_new) {
		let chosen = (view.fields || []).slice();
		const options = function (rows) { return rows.map(function (f) { return { value: f.fieldname, label: f.label }; }); };
		const d = new frappe.ui.Dialog({
			title: __("Kanban View - Settings"),
			fields: [
				{ fieldname: "name", label: __("Kanban View Name"), fieldtype: "Data", reqd: 1 },
				{ fieldname: "categorize", label: __("Categorize By"), fieldtype: "Select", reqd: 1, options: options(state.choices.categorize || []) },
				{ fieldname: "aggregate", label: __("Aggregate By"), fieldtype: "Select", reqd: 1, options: options(state.choices.aggregate || []) },
				{ fieldname: "header", label: __("Header Style"), fieldtype: "Select", options: [{ value: "multi", label: __("Multi Color") }, { value: "single", label: __("Single Color") }] },
				{ fieldname: "picker", fieldtype: "HTML" },
			],
			primary_action_label: __("Save"),
			primary_action: function (v) {
				frappe.call({
					method: API + "save_view",
					type: "POST",
					args: { view: JSON.stringify({ name: v.name, categorize: v.categorize, aggregate: v.aggregate, header: v.header, fields: chosen }), previous: is_new ? null : view.name },
					callback: function (r) {
						if (!r.message) return;
						d.hide();
						localStorage.setItem(VIEW_KEY, r.message);
						load_views(r.message).then(function () { state.shown = {}; load(); });
					},
				});
			},
		});
		const $picker = d.fields_dict.picker.$wrapper;
		const draw = function (search) {
			const term = String(search || "").toLowerCase();
			const all = state.choices.fields || [];
			const available = all.filter(function (f) {
				return chosen.indexOf(f.fieldname) === -1 && (!term || f.label.toLowerCase().indexOf(term) !== -1);
			});
			$picker.html(
				'<div class="ekka-kv-title">' + __("Select Fields") + '</div><div class="ekka-kv-cols">' +
				'<div class="ekka-kv-col"><div class="ekka-kv-head">' + __("Available") + "</div>" +
				'<input class="form-control input-sm ekka-kv-search" placeholder="' + __("Search") + '" value="' + esc(search || "") + '">' +
				'<div class="ekka-kv-list">' + available.map(function (f) {
					return '<div class="ekka-kv-item ekka-kv-add" data-f="' + esc(f.fieldname) + '">' + esc(f.label) + "<span>+</span></div>";
				}).join("") + "</div></div>" +
				'<div class="ekka-kv-col"><div class="ekka-kv-head">' + __("Selected") + "</div>" +
				'<div class="ekka-kv-list"><div class="ekka-kv-item ekka-kv-fixed">' + __("Opportunity Name") + " *</div>" + chosen.map(function (name, i) {
					return '<div class="ekka-kv-item" data-i="' + i + '">' + esc((state.info[name] || {}).label || name) +
						'<span><a href="#" class="ekka-kv-up">&uarr;</a><a href="#" class="ekka-kv-down">&darr;</a><a href="#" class="ekka-kv-drop">&times;</a></span></div>';
				}).join("") + "</div></div></div>"
			);
		};
		$picker.on("input", ".ekka-kv-search", function () {
			const text = $(this).val();
			draw(text);
			const el = $picker.find(".ekka-kv-search")[0];
			el.focus();
			el.setSelectionRange(text.length, text.length);
		});
		$picker.on("click", ".ekka-kv-add", function () {
			if (chosen.length >= 12) return frappe.show_alert({ message: __("A card shows at most 12 fields."), indicator: "orange" });
			chosen.push($(this).attr("data-f"));
			draw($picker.find(".ekka-kv-search").val());
		});
		$picker.on("click", ".ekka-kv-up, .ekka-kv-down, .ekka-kv-drop", function (e) {
			e.preventDefault();
			const i = cint($(this).closest(".ekka-kv-item").attr("data-i"));
			if ($(this).hasClass("ekka-kv-drop")) chosen.splice(i, 1);
			else {
				const j = $(this).hasClass("ekka-kv-up") ? i - 1 : i + 1;
				if (j < 0 || j >= chosen.length) return;
				const moved = chosen.splice(i, 1)[0];
				chosen.splice(j, 0, moved);
			}
			draw($picker.find(".ekka-kv-search").val());
		});
		if (!is_new && state.views.length > 1) {
			d.set_secondary_action_label(__("Delete"));
			d.set_secondary_action(function () {
				frappe.confirm(__("Delete the kanban view {0}?", [esc(view.name)]), function () {
					frappe.call({
						method: API + "delete_view",
						type: "POST",
						args: { name: view.name },
						callback: function () {
							d.hide();
							localStorage.removeItem(VIEW_KEY);
							load_views().then(function () { state.shown = {}; load(); });
						},
					});
				});
			});
		}
		d.show();
		d.set_values({ name: is_new ? "" : view.name, categorize: view.categorize, aggregate: view.aggregate, header: view.header || "multi" });
		draw("");
	};

	// ------------------------------------------------------------ moving a card

	const move = function (name, key, verified) {
		const row = state.rows.find(function (x) { return x.name === name; });
		const field = state.view.categorize;
		if (!row || (row[field] || "") === key) return Promise.resolve();
		if (!by_stage_field()) {
			const before = row[field];
			row[field] = key;
			render();
			return frappe
				.call({ method: "frappe.client.set_value", args: { doctype: "Opportunity", name: name, fieldname: field, value: key } })
				.then(function () {
					frappe.show_alert({ message: __("Moved to {0}", [key ? (state.labels[key] || key) : __("None")]), indicator: "green" });
				})
				.catch(function () {
					row[field] = before;
					render();
				});
		}
		const stage = key;
		const target = pipeline.filter(function (s) { return s.stage === stage; })[0];
		if (ekka_windows.out_of_order && ekka_windows.out_of_order(row.sales_stage, stage)) return Promise.resolve();
		if (target && ekka_windows.after_order && (ekka_windows.later_stage ? ekka_windows.later_stage(target) : target.category === "Won") && !ekka_windows.after_order(row.sales_stage)) {
			frappe.msgprint({ title: __("Order not confirmed yet"), message: __("Move the opportunity to {0} first.", [String(ekka_windows.ORDER_STAGE).bold()]), indicator: "orange" });
			return Promise.resolve();
		}
		// a won or lost stage first asks to verify the amount and closing date, as on the opportunity page
		if (target && (target.category === "Won" || target.category === "Lost") && !verified && ekka_windows.verify_stage_details) {
			const now = { amount: row.opportunity_amount, closing_date: row.expected_closing };
			ekka_windows.verify_stage_details(target.category, now, function (v) {
				const values = { sales_stage: stage, expected_closing: v.closing_date };
				if (flt(v.amount) !== flt(row.opportunity_amount)) values.opportunity_amount = flt(v.amount);
				if (target.category === "Lost") {
					values.lost_reasons = [{ lost_reason: v.reason }];
					values.custom_lost_remarks = v.remarks;
					values.custom_lost_to = v.lost_to || "";
				}
				move(name, stage, values);
			});
			return Promise.resolve();
		}
		const previous = row.sales_stage;
		row.sales_stage = stage;
		if (verified) {
			row.expected_closing = verified.expected_closing;
			if (verified.opportunity_amount !== undefined) row.opportunity_amount = verified.opportunity_amount;
		}
		render();
		return frappe
			.call({
				method: "frappe.client.set_value",
				args: { doctype: "Opportunity", name: name, fieldname: verified || "sales_stage", value: verified ? undefined : stage },
			})
			.then(function () {
				frappe.show_alert({ message: __("Moved to {0}", [stage]), indicator: "green" });
				// a move can take the card out of the stages on screen (for example Open to Won)
				if (!stages_in_view().some(function (s) { return s.stage === stage; })) {
					state.rows = state.rows.filter(function (x) { return x.name !== name; });
					render();
				}
			})
			.catch(function () {
				row.sales_stage = previous;
				render();
			});
	};
	ekka_windows.move_opportunity = move;

	// phone: a stage opens and closes on a tap, and a card moves from a list of the stages
	$board.on("click", ".ekka-board-col-head", function () {
		if (!phone()) return;
		const key = $(this).parent().attr("data-key") || "";
		state.open[key] = !state.open[key];
		render();
	});
	$board.on("click", ".ekka-card-move", function (e) {
		e.preventDefault();
		const name = $(this).closest(".ekka-board-card").attr("data-name");
		const row = state.rows.find(function (x) { return x.name === name; });
		if (!row) return;
		const now = row[state.view.categorize] || "";
		const choices = columns().filter(function (col) {
			if (col.key === now) return false;
			return !(by_stage_field() && ekka_windows.stage_before && ekka_windows.stage_before(now, col.key));
		}).map(function (col) {
			return { label: col.label, value: col.key || "__none" };
		});
		const dialog = new frappe.ui.Dialog({
			title: __("Move {0}", [row.title || row.name]),
			fields: [{ fieldname: "to", label: __("Move to"), fieldtype: "Select", options: choices, reqd: 1 }],
			primary_action_label: __("Move"),
			primary_action: function (values) {
				dialog.hide();
				move(name, values.to === "__none" ? "" : values.to);
			},
		});
		dialog.show();
	});

	// drag and drop
	$board.on("dragstart", ".ekka-board-card", function (e) {
		e.originalEvent.dataTransfer.setData("text/plain", $(this).attr("data-name"));
		e.originalEvent.dataTransfer.effectAllowed = "move";
		$(this).addClass("ekka-dragging");
	});
	$board.on("dragend", ".ekka-board-card", function () {
		$(this).removeClass("ekka-dragging");
		$board.find(".ekka-drop-target").removeClass("ekka-drop-target");
	});
	$board.on("dragover", ".ekka-board-col", function (e) {
		e.preventDefault();
		$board.find(".ekka-drop-target").not(this).removeClass("ekka-drop-target");
		$(this).addClass("ekka-drop-target");
	});
	// columns off screen: the board scrolls sideways while a card is held near its left or right edge
	$board.on("dragover", function (e) {
		const box = $board[0].getBoundingClientRect();
		const x = e.originalEvent.clientX;
		if (x > box.right - 90) $board[0].scrollLeft += 28;
		else if (x < box.left + 90) $board[0].scrollLeft -= 28;
	});
	$board.on("drop", ".ekka-board-col", function (e) {
		e.preventDefault();
		$(this).removeClass("ekka-drop-target");
		const name = e.originalEvent.dataTransfer.getData("text/plain");
		if (name) move(name, $(this).attr("data-key") || "");
	});

	$view.on("change", function () {
		const name = $(this).val();
		state.view = state.views.filter(function (v) { return v.name === name; })[0] || state.views[0];
		localStorage.setItem(VIEW_KEY, state.view.name);
		state.shown = {};
		load();
	});
	$edit.on("click", function () { settings(state.view, false); });
	$create.on("click", function () {
		settings({ name: "", categorize: "sales_stage", aggregate: state.view.aggregate, header: "multi", fields: (state.view.fields || []).slice() }, true);
	});
	$category.on("change", function () {
		state.category = $(this).val();
		state.shown = {};
		load();
	});
	$mine.find("input").on("change", function () {
		state.mine = this.checked;
		load();
	});
	$refresh.on("click", load);
	$list.on("click", function () {
		frappe.set_route("List", "Opportunity");
	});

	return load_views().then(load);
};

// the Opportunities list offers the kanban view beside the list
(function () {
	const add = function () {
		const route = frappe.get_route() || [];
		if (route[0] !== "List" || route[1] !== "Opportunity" || !window.cur_list || !cur_list.page) return;
		if (cur_list.page.wrapper.find(".ekka-kanban-btn").length) return;
		const $btn = cur_list.page.add_inner_button(__("Kanban"), function () { frappe.set_route("opportunity-board"); });
		if ($btn && $btn.addClass) $btn.addClass("ekka-kanban-btn");
	};
	$(function () {
		if (frappe.router && frappe.router.on) frappe.router.on("change", function () { setTimeout(add, 800); setTimeout(add, 2500); });
		setTimeout(add, 2500);
	});
})();
