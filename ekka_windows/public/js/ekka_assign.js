// Ekka Windows: a lead or opportunity is assigned in one place, the Assign box of the right panel
frappe.provide("ekka_windows");

(function () {
	// the name typed in the earlier field, kept for older records
	const EARLIER = { Lead: "custom_assigned_to", Opportunity: "custom_lead_assigned_to" };

	const assignees = function (frm) {
		if (frm.is_new()) return [];
		const info = (frm.get_docinfo && frm.get_docinfo()) || {};
		const rows = (info.assignments || []).map(function (row) { return row.owner; });
		if (rows.length) return rows;
		try {
			return JSON.parse(frm.doc._assign || "[]");
		} catch (e) {
			return [];
		}
	};

	// the earlier field leaves the form; its value stays readable while nobody is assigned in the right panel
	const earlier_field = function (frm) {
		const fieldname = EARLIER[frm.doctype];
		if (!frm.fields_dict[fieldname]) return;
		const keep = !frm.is_new() && frm.doc[fieldname] && !assignees(frm).length;
		frm.set_df_property(fieldname, "reqd", 0);
		frm.set_df_property(fieldname, "read_only", 1);
		frm.set_df_property(fieldname, "hidden", keep ? 0 : 1);
		if (keep) frm.set_df_property(fieldname, "label", __("Assigned To (earlier)"));
	};

	const handlers = {
		refresh: function (frm) {
			earlier_field(frm);
			// the list of assigned people can arrive a moment after the form
			setTimeout(function () { earlier_field(frm); }, 600);
		},
		after_save: function (frm) {
			const user = frm._ekka_assign;
			if (!user) return;
			frm._ekka_assign = null;
			frappe.call({
				method: "ekka_windows.ekka_windows_core.alerts.assign",
				type: "POST",
				args: { doctype: frm.doctype, name: frm.doc.name, user: user },
				callback: function () { frm.reload_doc(); },
			});
		},
	};

	Object.keys(EARLIER).forEach(function (doctype) {
		frappe.ui.form.on(doctype, handlers);
	});

	// phones and tablets: the right panel of a record (Assign, Attachments, Tags, Share) opens from a button
	const close_side = function () {
		$(".ekka-side-panel").removeClass("ekka-open");
		$(".ekka-side-shade").remove();
	};
	const side_button = function () {
		close_side();
		$(".ekka-side-btn").remove();
		const route = frappe.get_route() || [];
		const frm = window.cur_frm;
		if (route[0] !== "Form" || !frm || frm.is_new() || frm.doctype !== route[1]) return;
		const $side = $(frm.page.wrapper).find(".layout-side-section .form-sidebar").first();
		if (!$side.length) return;
		$side.removeClass("hidden-xs hidden-sm").addClass("ekka-side-panel");
		if (!$side.children(".ekka-side-close").length) {
			$('<a href="#" class="ekka-side-close">&times;</a>').prependTo($side).on("click", function (e) {
				e.preventDefault();
				close_side();
			});
		}
		$('<button type="button" class="ekka-side-btn"></button>')
			.text(__("Assign · Attach"))
			.appendTo(document.body)
			.on("click", function () {
				if ($side.hasClass("ekka-open")) return close_side();
				$('<div class="ekka-side-shade"></div>').appendTo(document.body).on("click", close_side);
				$side.addClass("ekka-open");
			});
	};
	$(document).on("form-refresh", function () { setTimeout(side_button, 300); });
	$(function () {
		if (frappe.router && frappe.router.on) frappe.router.on("change", function () { setTimeout(side_button, 600); });
	});
})();
