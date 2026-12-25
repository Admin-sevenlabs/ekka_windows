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
})();
