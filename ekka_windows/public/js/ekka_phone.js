// Ekka Windows: what the team asked for on the phone and in the side menu
frappe.provide("ekka_windows");

(function () {
	const is_manager = function () {
		return !!(frappe.user && frappe.user.has_role && frappe.user.has_role("System Manager")) && !localStorage.getItem("ekka_as_user");
	};

	// ------------------------------------------------------------ side menu

	// Contacts and Calls stay in the background: only a System Manager sees them in the menu
	const HIDDEN = ["/contact", "/sales-call"];
	// Accounts opens on its kanban; the list stays a choice of the view switch
	const ACCOUNT_BOARD = "/desk/customer/view/kanban/" + encodeURIComponent("Accounts by Category");
	const ends_with = function (href, tail) {
		href = String(href || "").split("?")[0].replace(/\/+$/, "");
		return href.slice(-tail.length) === tail;
	};
	const side_menu = function () {
		const manager = is_manager();
		$(".body-sidebar a.item-anchor, .body-sidebar a").each(function () {
			const href = this.getAttribute("href");
			if (!href) return;
			if (!manager && HIDDEN.some(function (tail) { return ends_with(href, tail); })) {
				$(this).closest(".sidebar-item-container, .standard-sidebar-item").addClass("ekka-hidden-item");
			}
			if (ends_with(href, "/customer")) this.setAttribute("href", ACCOUNT_BOARD);
		});
		// the same two on Home: their shortcuts and their counts
		if (!manager) {
			$("#page-Workspaces .shortcut-widget-box, #page-Workspaces .number-widget-box").each(function () {
				const title = $.trim($(this).find(".widget-title, .widget-label").first().text());
				if (/^(Contacts?|Calls?)$/i.test(title)) $(this).addClass("ekka-hidden-item");
			});
		}
	};

	// ------------------------------------------------------------ phone search: the four lists the team works in

	const PINS = [
		["Leads", "/desk/lead"],
		["Opportunities", "/desk/opportunity"],
		["Accounts", ACCOUNT_BOARD],
		["Meetings", "/desk/event"],
	];
	const pins = function () {
		const route = frappe.get_route() || [];
		const $body = $("#page-search .island-page-body").first();
		if (route[0] !== "search" || !$body.length || $body.children(".ekka-pins").length) return;
		const $pins = $('<div class="ekka-pins"></div>').prependTo($body);
		PINS.forEach(function (pin) {
			$('<a class="ekka-pin"></a>').attr("href", pin[1]).text(__(pin[0])).appendTo($pins);
		});
	};

	// ------------------------------------------------------------ records: no calls

	// Calls are not used: the Log a Call button and the Calls list leave the record
	const no_calls = function (frm) {
		const field = frm.fields_dict.custom_ekka_activities_html;
		if (!field) return;
		const wrapper = $(field.wrapper)[0];
		const hide = function () {
			$(wrapper).find("button").filter(function () { return $.trim($(this).text()) === "Log a Call"; }).hide();
			$(wrapper).find("div").filter(function () {
				return this.children.length === 0 && /^Calls \(\d+\)$/.test($.trim($(this).text()));
			}).each(function () { $(this).hide().nextAll().hide(); });
		};
		hide();
		if (wrapper._ekka_no_calls) return;
		wrapper._ekka_no_calls = new MutationObserver(hide);
		wrapper._ekka_no_calls.observe(wrapper, { childList: true, subtree: true });
	};
	["Lead", "Opportunity", "Customer", "Contact"].forEach(function (doctype) {
		frappe.ui.form.on(doctype, { refresh: function (frm) { no_calls(frm); setTimeout(function () { no_calls(frm); }, 800); } });
	});

	// ------------------------------------------------------------ meetings: three kinds

	// New meetings are Pre-Survey, Final Survey or Services; an earlier meeting keeps the kind it has
	const MEETING_KINDS = ["Pre-Survey", "Final Survey", "Services"];
	frappe.ui.form.on("Event", {
		refresh: function (frm) {
			const field = frm.fields_dict.custom_meeting_stage;
			if (!field) return;
			if (!field._ekka_all) field._ekka_all = String(field.df.options || "").split("\n");
			const current = frm.doc.custom_meeting_stage || "";
			const options = field._ekka_all.filter(function (option) {
				return !option || option === current || MEETING_KINDS.some(function (kind) { return option.indexOf(kind + " ") === 0; });
			});
			frm.set_df_property("custom_meeting_stage", "options", options.join("\n"));
		},
	});

	// ------------------------------------------------------------ records: owner and times on top

	const OWNER = { Lead: "lead_owner", Opportunity: "opportunity_owner" };
	const person = function (user) {
		const info = (frappe.boot.user_info || {})[user] || {};
		return info.fullname || user;
	};
	const when = function (value) {
		return value ? frappe.datetime.str_to_user(String(value).split(".")[0]) : "";
	};
	const facts = function (frm) {
		const $layout = $(frm.layout.wrapper);
		$layout.children(".ekka-facts").remove();
		if (frm.is_new()) return;
		const esc = frappe.utils.escape_html;
		const owner = frm.doc[OWNER[frm.doctype]] || "";
		const owner_label = (frm.fields_dict[OWNER[frm.doctype]] || { df: {} }).df.label || __("Owner");
		const assigned = ((frm.get_docinfo && frm.get_docinfo() || {}).assignments || []).map(function (a) {
			return a.owner;
		});
		const $facts = $(
			'<div class="ekka-facts">' +
				'<div class="ekka-facts-owner"><span>' + esc(__(owner_label)) + '</span><b class="ekka-facts-who">' +
				esc(owner ? person(owner) : __("Not set")) + "</b></div>" +
				(assigned.length ? '<div class="ekka-facts-owner"><span>' + __("Assigned To") + '</span><b class="ekka-facts-team">' + esc(assigned.map(person).join(", ")) + "</b></div>" : "") +
				'<div class="ekka-facts-times">' +
				"<span>" + __("Created") + " <b>" + esc(when(frm.doc.custom_zoho_created_on || frm.doc.creation)) + "</b></span>" +
				"<span>" + __("Last Modified") + " <b>" + esc(when(frm.doc.modified)) + "</b></span>" +
				'<span class="ekka-facts-activity" style="display:none">' + __("Last Activity") + " <b></b></span>" +
				"</div></div>"
		);
		const $bar = $layout.children(".ekka-stage-bar");
		if ($bar.length) $facts.insertAfter($bar.last()); else $facts.prependTo($layout);
		const name = frm.doc.name;
		frappe.call({
			method: "ekka_windows.ekka_windows_core.timeline.record_facts",
			args: { doctype: frm.doctype, name: name },
			callback: function (r) {
				const found = r.message;
				if (!found || frm.doc.name !== name) return;
				const names = found.names || {};
				const named = function (user) { return names[user] || person(user); };
				if (owner) $facts.find(".ekka-facts-who").text(named(owner));
				if (assigned.length) $facts.find(".ekka-facts-team").text(assigned.map(named).join(", "));
				if (found.at) $facts.find(".ekka-facts-activity").show().find("b").text(when(found.at));
			},
		});
	};
	Object.keys(OWNER).forEach(function (doctype) {
		frappe.ui.form.on(doctype, { refresh: function (frm) { setTimeout(function () { facts(frm); }, 50); } });
	});

	// phone: Last Name sits right under First Name (on a wide screen they are side by side already)
	["Lead", "Contact"].forEach(function (doctype) {
		frappe.ui.form.on(doctype, {
			refresh: function (frm) {
				const first = frm.fields_dict.first_name, last = frm.fields_dict.last_name;
				if (!first || !last || window.innerWidth > 767) return;
				if ($(first.wrapper).next()[0] !== last.wrapper) $(last.wrapper).insertAfter(first.wrapper);
			},
		});
	});

	// ------------------------------------------------------------ lists: who the record is assigned to

	// Assigned To is the person the record is assigned to in this app; the list of names is the one carried over with the older records.
	// Both can be set at the same time.
	const ASSIGN_LISTS = { Lead: "custom_assigned_to", Opportunity: "custom_lead_assigned_to" };
	const assign_filter = function () {
		const list = window.cur_list;
		const route = frappe.get_route() || [];
		if (!list || route[0] !== "List" || !ASSIGN_LISTS[route[1]] || list.doctype !== route[1] || !list.$result || !list.filter_area) return;
		if (list.$result.siblings(".ekka-assign-filter").length) return;
		const doctype = list.doctype, old_field = ASSIGN_LISTS[doctype];
		const $bar = $('<div class="ekka-assign-filter"></div>').insertBefore(list.$result);
		const set = function (fieldname, condition, value) {
			Promise.resolve(list.filter_area.remove(fieldname)).then(function () {
				if (value) return list.filter_area.add([[doctype, fieldname, condition, value]]);
			});
		};
		const $user = $('<div class="ekka-assign-user"></div>').appendTo($bar);
		const user = frappe.ui.form.make_control({
			parent: $user,
			df: {
				fieldtype: "Link", options: "User", fieldname: "ekka_assigned_to", placeholder: __("Assigned To"),
				get_query: function () { return { filters: { enabled: 1, user_type: "System User" } }; },
				change: function () {
					const value = user.get_value() || "";
					if (value === user._ekka_last) return;
					user._ekka_last = value;
					set("_assign", "like", value ? "%" + value + "%" : "");
				},
			},
			only_input: true,
			render_input: true,
		});
		const df = frappe.meta.get_docfield(doctype, old_field);
		if (df && df.options) {
			const $old = $('<select class="form-control input-xs ekka-assign-old"></select>').appendTo($bar);
			$("<option></option>").val("").text(__(df.label) + " (" + __("older records") + ")").appendTo($old);
			String(df.options).split("\n").filter(function (o) { return o; }).forEach(function (o) {
				$("<option></option>").val(o).text(o).appendTo($old);
			});
			$old.on("change", function () { set(old_field, "=", $(this).val()); });
		}
	};

	// ------------------------------------------------------------ Home: today, this week, this month

	const PERIODS = [["day", "Today"], ["week", "This Week"], ["month", "This Month"]];
	const activity = function () {
		const route = frappe.get_route() || [];
		if (route[0] !== "Workspaces" || route[1] !== "Ekka Windows") return;
		const $page = $("#page-Workspaces .layout-main-section").first();
		if (!$page.length) return;
		let $box = $page.children(".ekka-activity");
		if (!$box.length) {
			$box = $('<div class="ekka-activity"><div class="ekka-activity-head"><span class="ekka-home-title">' + __("Activity") +
				'</span><span class="ekka-activity-range"></span><span class="ekka-activity-switch"></span></div>' +
				'<div class="ekka-activity-tiles"></div><div class="ekka-activity-list"></div></div>');
			const $editor = $page.children(".editor-js-container").first();
			if ($editor.length) $box.insertBefore($editor); else $box.prependTo($page);
			PERIODS.forEach(function (p) {
				$('<button type="button" class="btn btn-default btn-xs"></button>').attr("data-period", p[0]).text(__(p[1])).appendTo($box.find(".ekka-activity-switch"));
			});
			$box.on("click", "[data-period]", function () {
				localStorage.setItem("ekka_activity_period", $(this).attr("data-period"));
				$box.removeData("ekka-loaded");
				activity();
			});
			$box.on("click", ".ekka-activity-tile", function () {
				const t = $(this).data("ekka-tile");
				if (!t) return;
				const rows = Object.keys(t.filters || {}).map(function (key) {
					const value = t.filters[key];
					// the list writes this condition with a capital letter
					return Array.isArray(value) ? [t.doctype, key, value[0] === "between" ? "Between" : value[0], value[1]] : [t.doctype, key, "=", value];
				});
				frappe.set_route("List", t.doctype, "List");
				// a list that opens on its own saved view clears the filters a moment later, so the filter is put back until it stays
				let checks = 0, applied = 0;
				const holds = function (list) {
					const now = list.filter_area.get();
					return rows.every(function (row) {
						return now.some(function (f) { return f[1] === row[1] && String(f[2]).toLowerCase() === String(row[2]).toLowerCase(); });
					});
				};
				const apply = function () {
					if (++checks > 9) return;
					const list = window.cur_list, route = frappe.get_route() || [];
					const ready = list && list.doctype === t.doctype && route[0] === "List" && route[1] === t.doctype && list.filter_area && list.$result;
					if (!ready || holds(list) || applied >= 3) {
						setTimeout(apply, 700);
						return;
					}
					applied++;
					Promise.resolve(list.filter_area.clear(false))
						.then(function () { return list.filter_area.add(rows); })
						.then(function () { setTimeout(apply, 700); }, function () { setTimeout(apply, 700); });
				};
				setTimeout(apply, 600);
			});
		}
		const period = localStorage.getItem("ekka_activity_period") || "week";
		if ($box.data("ekka-loaded") === period) return;
		$box.data("ekka-loaded", period);
		$box.find("[data-period]").each(function () { $(this).toggleClass("btn-primary", $(this).attr("data-period") === period).toggleClass("btn-default", $(this).attr("data-period") !== period); });
		frappe.call({ method: "ekka_windows.ekka_windows_core.home.activity", args: { period: period } }).then(function (r) {
			const data = r.message;
			if (!data) return;
			const esc = frappe.utils.escape_html;
			const day = function (d) { return frappe.datetime.str_to_user(d); };
			$box.find(".ekka-activity-range").text(data.from === data.to ? day(data.from) : day(data.from) + " - " + day(data.to));
			const $tiles = $box.find(".ekka-activity-tiles").empty();
			data.tiles.forEach(function (t) {
				$('<div class="ekka-activity-tile"><div class="ekka-activity-count"></div><div class="ekka-activity-label"></div></div>')
					.data("ekka-tile", t).appendTo($tiles)
					.find(".ekka-activity-count").text(t.count).end()
					.find(".ekka-activity-label").text(t.label + (t.in_period ? "" : " (" + __("now") + ")"));
			});
			const rows = data.meetings || [];
			$box.find(".ekka-activity-list").html(
				'<div class="ekka-activity-sub">' + __("Meetings") + " (" + rows.length + ")</div>" +
				(rows.length ? rows.map(function (m) {
					return '<a class="ekka-activity-row" href="/desk/event/' + encodeURIComponent(m.name) + '"><b>' + esc(m.subject || m.name) + "</b><span>" +
						esc(frappe.datetime.str_to_user(m.starts_on)) + (m.custom_meeting_stage ? " · " + esc(m.custom_meeting_stage) : "") + " · " + esc(m.by || "") + "</span></a>";
				}).join("") : '<div class="text-muted small">' + __("No meetings in this period") + "</div>")
			);
		});
	};

	const start = function () {
		side_menu();
		pins();
		assign_filter();
		activity();
	};
	$(function () {
		setTimeout(start, 1200);
		setTimeout(start, 3500);
		if (frappe.router && frappe.router.on) {
			frappe.router.on("change", function () {
				$(".ekka-activity").removeData("ekka-loaded");
				setTimeout(start, 500);
				setTimeout(start, 2000);
			});
		}
	});
})();
