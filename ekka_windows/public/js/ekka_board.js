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

	// every stage is on the board from the start, so a card can be taken straight to a won or lost stage
	const state = { category: "All", mine: false, rows: [], shown: {}, measure: "opportunity_amount" };

	const $toolbar = $('<div class="ekka-board-toolbar"></div>').appendTo($main);
	// the three views of the board: the stage total is the Total Amount or the Pending Amount
	const $view = $(
		'<select class="form-control input-sm" style="width:auto">' +
			'<option value="opportunity_amount">Stage View</option>' +
			'<option value="custom_pending_amount">Pending Amount</option>' +
			'<option value="opportunity_amount:total">Total Amount</option>' +
			"</select>"
	).appendTo($toolbar);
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

	const card_html = function (row) {
		const stage = pipeline.filter(function (p) { return p.stage === row.sales_stage; })[0] || { colour: "#8d99a6" };
		const lines = [];
		if (row.custom_mobile) lines.push(esc(row.custom_mobile));
		if (row.description) lines.push(esc(row.description));
		lines.push(
			'<span class="ekka-card-stage" style="background:' + stage.colour + ";color:" + ekka_windows.text_colour_for(stage.colour) + '">' +
			esc(row.sales_stage) + "</span>"
		);
		if (row.custom_client_id) lines.push(esc(row.custom_client_id));
		if (row.account) lines.push(esc(row.account));
		if (row.owner_name) lines.push(esc(row.owner_name));
		const amount = row[state.measure];
		if (amount) lines.push((state.measure === "custom_pending_amount" ? "Pending " : "") + esc(money(amount)));
		if (row.modified) lines.push(esc(frappe.datetime.str_to_user(row.modified).slice(0, 16)));
		return (
			'<div class="ekka-board-card" draggable="true" data-name="' + esc(row.name) + '">' +
			'<a class="ekka-card-title" href="/desk/opportunity/' + encodeURIComponent(row.name) + '">' +
			esc(row.title || row.name) +
			"</a>" +
			lines
				.map(function (line) {
					return '<div class="ekka-card-line">' + line + "</div>";
				})
				.join("") +
			"</div>"
		);
	};

	const render = function () {
		const by_stage = {};
		state.rows.forEach(function (row) {
			(by_stage[row.sales_stage] = by_stage[row.sales_stage] || []).push(row);
		});

		let total_count = 0;
		let total_amount = 0;
		$board.empty();

		stages_in_view().forEach(function (stage) {
			const rows = by_stage[stage.stage] || [];
			const amount = rows.reduce(function (sum, row) {
				return sum + (row[state.measure] || 0);
			}, 0);
			total_count += rows.length;
			total_amount += amount;

			const limit = state.shown[stage.stage] || ekka_windows.CARD_LIMIT;
			const $col = $('<div class="ekka-board-col"></div>').attr("data-stage", stage.stage).appendTo($board);
			$('<div class="ekka-board-col-head"></div>')
				.css({ background: stage.colour, color: ekka_windows.text_colour_for(stage.colour) })
				.html(
					esc(stage.stage) +
						' <span class="ekka-board-count">' + rows.length + "</span> &middot; " + stage.probability + "%" +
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
							state.shown[stage.stage] = limit + ekka_windows.CARD_LIMIT * 2;
							render();
						});
				}
			}
		});

		$summary.text(total_count + " opportunities · " + money(total_amount));
	};

	const load = function () {
		const stages = stages_in_view().map(function (s) {
			return s.stage;
		});
		$board.html('<div class="ekka-board-empty">Loading…</div>');
		return frappe
			.call({
				method: "ekka_windows.ekka_windows_core.pipeline.board_rows",
				args: { stages: JSON.stringify(stages), mine: state.mine ? 1 : 0 },
			})
			.then(function (r) {
				state.rows = r.message || [];
				render();
			});
	};

	const move = function (name, stage, verified) {
		const row = state.rows.find(function (x) {
			return x.name === name;
		});
		if (!row || row.sales_stage === stage) return Promise.resolve();
		const target = pipeline.filter(function (s) { return s.stage === stage; })[0];
		// a won or lost stage first asks to verify the amount and closing date, as on the opportunity page
		if (target && (target.category === "Won" || target.category === "Lost") && !verified && ekka_windows.verify_stage_details) {
			const now = { amount: row.opportunity_amount, closing_date: row.expected_closing };
			ekka_windows.verify_stage_details(target.category, now, function (v) {
				const values = { sales_stage: stage, expected_closing: v.closing_date };
				if (flt(v.amount) !== flt(row.opportunity_amount)) values.opportunity_amount = flt(v.amount);
				if (target.category === "Lost") values.lost_reasons = [{ lost_reason: v.reason }];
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
	// stages off screen: the board scrolls sideways while a card is held near its left or right edge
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
		if (name) move(name, $(this).attr("data-stage"));
	});

	$view.on("change", function () {
		state.measure = $(this).val().split(":")[0];
		render();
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

	return load();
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
