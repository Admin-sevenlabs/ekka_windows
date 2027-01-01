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

	const start = function () {
		side_menu();
		pins();
	};
	$(function () {
		setTimeout(start, 1200);
		setTimeout(start, 3500);
		if (frappe.router && frappe.router.on) {
			frappe.router.on("change", function () { setTimeout(start, 500); setTimeout(start, 2000); });
		}
	});
})();
