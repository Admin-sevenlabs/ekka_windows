// Ekka Windows: the Timeline of a record, with the value before and after every change
frappe.provide("ekka_windows");

(function () {
	const LISTS = ["Lead", "Opportunity", "Contact", "Customer", "Supplier", "Fabricator Lead", "Event", "Glass Order", "Project"];
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const day = function (at) { return frappe.datetime.str_to_user(String(at).slice(0, 10)); };
	const time = function (at) {
		const m = moment(String(at).slice(0, 19), "YYYY-MM-DD HH:mm:ss");
		return m.isValid() ? m.format("hh:mm A") : "";
	};
	const value = function (text) {
		return text ? '<b class="ekka-tl-val">' + esc(text) + "</b>" : '<span class="ekka-tl-blank">' + __("blank") + "</span>";
	};

	const line = function (row) {
		let text;
		if (row.field) {
			text = "<b>" + esc(row.field) + "</b> " + __("was updated from") + " " + value(row.old) + " " + __("to") + " " + value(row.new);
		} else {
			text = esc(row.text);
			// the location link is shown in full, so it can be read, opened or copied
			if (row.link) text += '<div class="ekka-tl-link"><a href="' + esc(row.link) + '" target="_blank" rel="noopener">' + esc(row.link) + "</a></div>";
		}
		return '<div class="ekka-tl-row"><div class="ekka-tl-time">' + esc(time(row.at)) + '</div><div class="ekka-tl-dot"></div>' +
			'<div class="ekka-tl-body"><div class="ekka-tl-text">' + text + '</div><div class="ekka-tl-by">' + __("by") + " " + esc(row.by) + " " + esc(day(row.at)) + "</div></div></div>";
	};

	const draw = function (frm, rows) {
		const $form = $(frm.wrapper);
		$form.find(".ekka-timeline").remove();
		let html = '<div class="ekka-timeline"><div class="ekka-tl-head">' + __("Timeline History") + "</div>";
		let last = "";
		rows.forEach(function (row) {
			const d = day(row.at);
			if (d !== last) {
				html += '<div class="ekka-tl-day">' + esc(d) + "</div>";
				last = d;
			}
			html += line(row);
		});
		if (!rows.length) html += '<div class="ekka-tl-none">' + __("No history yet") + "</div>";
		html += "</div>";
		// in place of the plain activity list, which does not show values
		const $standard = $form.find(".new-timeline").first();
		if ($standard.length) {
			$standard.find(".timeline-items").hide();
			$standard.after(html);
		} else {
			$form.find(".form-footer").first().append(html);
		}
	};

	const load = function (frm) {
		if (frm.is_new()) return;
		const name = frm.doc.name;
		frappe.call({
			method: "ekka_windows.ekka_windows_core.timeline.history",
			args: { doctype: frm.doctype, name: name },
			callback: function (r) {
				if (frm.doc.name !== name) return;
				draw(frm, r.message || []);
			},
		});
	};

	LISTS.forEach(function (doctype) {
		frappe.ui.form.on(doctype, {
			refresh: function (frm) { setTimeout(function () { load(frm); }, 700); },
			after_save: function (frm) { setTimeout(function () { load(frm); }, 1200); },
		});
	});
})();
