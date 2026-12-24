// Ekka Windows: the related lists of a contact - notes, opportunities, open and closed activities
frappe.provide("ekka_windows");

(function () {
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const day = function (value) {
		return value ? frappe.datetime.str_to_user(String(value).slice(0, 10)) : "";
	};
	const when = function (value) {
		return value ? frappe.datetime.str_to_user(value) : "";
	};
	const plain = function (html) {
		return $("<div>").html(html || "").text().trim();
	};
	// a note starts with its writer in bold: the writer goes in the By column, the rest is the note
	const note_parts = function (n) {
		const content = n.content || "";
		const lead_in = /^\s*<p>\s*<b>([^<]*)<\/b>\s*(?:<\/p>|\u2014|-)?/.exec(content);
		return {
			by: (lead_in && lead_in[1].trim()) || n.comment_by || n.owner,
			text: plain(lead_in ? content.slice(lead_in[0].length) : content),
		};
	};
	const open_link = function (doctype, name, label) {
		return '<a href="#" class="ekka-contact-open" data-doctype="' + esc(doctype) + '" data-name="' + esc(name) + '">' + esc(label || name) + "</a>";
	};
	const table = function (heads, rows) {
		let html = "<table><thead><tr>" + heads.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>";
		rows.forEach(function (cells) { html += "<tr>" + cells.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>"; });
		if (!rows.length) html += '<tr><td colspan="' + heads.length + '" class="ekka-tile-empty">No records found</td></tr>';
		return html + "</tbody></table>";
	};
	const block = function (title, count, inner, action) {
		return (
			'<div class="ekka-stage-history"><div class="ekka-stage-history-title">' + esc(title) +
			(count ? ' <span class="ekka-proj-count">' + count + "</span>" : "") + (action || "") +
			'</div><div class="ekka-rep-table">' + inner + "</div></div>"
		);
	};

	// a new opportunity of this contact, under its account or its lead
	const new_opportunity = function (frm) {
		frappe.call({
			method: "ekka_windows.ekka_windows_core.contacts.opportunity_party",
			type: "POST",
			args: { contact: frm.doc.name },
			freeze: true,
		}).then(function (r) {
			if (!r.message) return;
			frappe.new_doc("Opportunity", r.message);
		});
	};

	const activities = function (tasks, meetings, calls) {
		const rows = [];
		tasks.forEach(function (t) {
			rows.push(["Task", open_link("Glass Order", t.name, t.types_of_glass || t.name), esc(t.order_status), esc(day(t.creation)), esc(t.record_owner),
				t.opportunity ? open_link("Opportunity", t.opportunity, t.opportunity_name || t.opportunity) : ""]);
		});
		meetings.forEach(function (m) {
			rows.push(["Meeting", open_link("Event", m.name, m.subject || m.name), esc(m.custom_meeting_stage), esc(when(m.starts_on)), esc(m.owner_name), ""]);
		});
		calls.forEach(function (c) {
			rows.push(["Call", open_link("Sales Call", c.name, c.subject || c.name), esc(c.call_result || c.call_type), esc(when(c.call_start_time)), esc(c.call_owner), ""]);
		});
		return table(["Activity", "Subject", "Status", "Date", "Owner", "Opportunity"], rows);
	};

	ekka_windows.contact_related = function (frm) {
		const $layout = $(frm.layout.wrapper);
		$layout.find(".ekka-contact-related").remove();
		if (frm.is_new()) return;
		const name = frm.doc.name;
		const $box = $('<div class="ekka-contact-related"></div>').appendTo($layout);
		frappe.call({ method: "ekka_windows.ekka_windows_core.contacts.related", args: { contact: name } }).then(function (r) {
			if (!r.message || frm.doc.name !== name) return;
			const d = r.message;
			const notes = (d.notes || []).map(function (n) {
				const note = note_parts(n);
				return [esc(note.text), esc(note.by), esc(when(n.creation))];
			});
			const opportunities = (d.opportunities || []).map(function (o) {
				return [open_link("Opportunity", o.name, o.title || o.name), esc(o.custom_client_id), esc(o.sales_stage),
					o.opportunity_amount ? esc(format_currency(o.opportunity_amount, "INR", 2)) : "", esc(day(o.expected_closing)), esc(o.owner_name)];
			});
			const open_count = d.open_tasks.length + d.open_meetings.length + d.open_calls.length;
			const closed_count = d.closed_tasks.length + d.closed_meetings.length + d.closed_calls.length;
			$box.html(
				block("Notes", notes.length, table(["Note", "By", "On"], notes)) +
				block("Opportunities", opportunities.length, table(["Opportunity Name", "Client ID", "Stage", "Total Amount", "Closing Date", "Opportunity Owner"], opportunities),
					frappe.model.can_create("Opportunity") ? '<button class="btn btn-default btn-xs ekka-contact-new-opp">+ ' + __("New") + "</button>" : "") +
				block("Open Activities", open_count, activities(d.open_tasks, d.open_meetings, d.open_calls)) +
				block("Closed Activities", closed_count, activities(d.closed_tasks, d.closed_meetings, d.closed_calls))
			);
			$box.on("click", ".ekka-contact-new-opp", function (e) {
				e.preventDefault();
				new_opportunity(frm);
			});
			$box.on("click", ".ekka-contact-open", function (e) {
				e.preventDefault();
				frappe.set_route("Form", $(this).attr("data-doctype"), $(this).attr("data-name"));
			});
		});
	};

	frappe.ui.form.on("Contact", {
		refresh: function (frm) { ekka_windows.contact_related(frm); },
	});
})();
