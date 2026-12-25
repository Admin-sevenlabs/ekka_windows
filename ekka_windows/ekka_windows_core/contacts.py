"""Contacts: what a converted lead hands over, and the related lists of a contact.

When a lead is converted its details, notes, files, tasks, calls and meetings
follow it to the contact, and to the opportunity when one is made. The contact
page then lists its opportunities and activities.
"""

import frappe
from frappe.utils import escape_html, get_datetime, now_datetime

# contact field: lead field
LEAD_TO_CONTACT = {
	"custom_description": "custom_description",
	"custom_lead_source": "utm_source",
	"custom_mailing_street": "custom_location",
	"custom_mailing_city": "city",
}
CLOSED_TASK = "Order Received"


def contact_of_lead(lead):
	"""The contact made when the lead was converted."""
	if not lead:
		return None
	return frappe.db.get_value("Dynamic Link", {"parenttype": "Contact", "link_doctype": "Lead", "link_name": lead}, "parent")


def contact_values(contact):
	"""What an opportunity shows of its contact person."""
	row = frappe.db.get_value("Contact", contact, ["full_name", "mobile_no", "email_id"], as_dict=True) or {}
	return {
		"contact_person": contact,
		"contact_display": row.get("full_name") or contact,
		"contact_mobile": row.get("mobile_no"),
		"contact_email": row.get("email_id"),
	}


@frappe.whitelist()
def carry_lead_records(lead, contact=None, opportunity=None):
	"""Run after a lead is converted. Safe to run again: nothing is copied twice."""
	from ekka_windows.ekka_windows_core.accounts import _copy_files

	lead_doc = frappe.get_doc("Lead", lead)
	lead_doc.check_permission("write")
	contact = contact if contact and frappe.db.exists("Contact", contact) else None
	opportunity = opportunity if opportunity and frappe.db.exists("Opportunity", opportunity) else None
	done = {"files": 0, "notes": 0, "tasks": 0, "calls": 0, "meetings": 0}

	if contact:
		_fill_contact(lead_doc, contact)
		done["files"] = _copy_files("Lead", lead, "Contact", contact)
	if opportunity:
		_copy_files("Lead", lead, "Opportunity", opportunity)
		if contact and not frappe.db.get_value("Opportunity", opportunity, "contact_person"):
			frappe.db.set_value("Opportunity", opportunity, contact_values(contact), update_modified=False)

	done["notes"] = _carry_notes(lead_doc, contact, opportunity)
	done["tasks"] = _carry_tasks(lead, contact, opportunity)
	done["calls"] = _carry_calls(lead, contact, opportunity)
	done["meetings"] = _carry_meetings(lead, contact, opportunity)
	return done


def _fill_contact(lead_doc, contact):
	meta = frappe.get_meta("Contact")
	fields = [field for field in LEAD_TO_CONTACT if meta.has_field(field)]
	if not fields:
		return
	current = frappe.db.get_value("Contact", contact, fields, as_dict=True) or {}
	values = {}
	for field in fields:
		value = lead_doc.get(LEAD_TO_CONTACT[field])
		if value and not current.get(field):
			values[field] = value
	if values:
		frappe.db.set_value("Contact", contact, values, update_modified=False)


def _carry_notes(lead_doc, contact, opportunity):
	notes = [row for row in (lead_doc.get("notes") or []) if row.get("note")]
	if not notes:
		return 0
	count = 0
	if opportunity:
		target = frappe.get_doc("Opportunity", opportunity)
		have = {(row.note, str(row.added_on)) for row in target.get("notes") or []}
		for row in notes:
			if (row.note, str(row.added_on)) in have:
				continue
			target.append("notes", {"note": row.note, "added_by": row.added_by, "added_on": row.added_on}).db_insert()
			count += 1
	if contact:
		for row in notes:
			author = frappe.db.get_value("User", row.added_by, "full_name") or row.added_by or ""
			content = "<p><b>{0}</b></p>{1}".format(escape_html(author), row.note)
			same = {"reference_doctype": "Contact", "reference_name": contact, "comment_type": "Comment", "content": content}
			if frappe.db.exists("Comment", same):
				continue
			comment = frappe.get_doc(dict(same, doctype="Comment", comment_email=row.added_by, comment_by=author))
			comment.insert(ignore_permissions=True)
			count += 1
	return count


def _carry_tasks(lead, contact, opportunity):
	title = frappe.db.get_value("Opportunity", opportunity, "title") if opportunity else None
	count = 0
	for task in frappe.get_all("Glass Order", filters={"lead": lead}, fields=["name", "contact", "opportunity"]):
		values = {}
		if contact and not task.contact:
			values["contact"] = contact
		if opportunity and not task.opportunity:
			values.update(opportunity=opportunity, opportunity_name=title)
		if values:
			frappe.db.set_value("Glass Order", task.name, values, update_modified=False)
			count += 1
	return count


def _carry_calls(lead, contact, opportunity):
	# a call is about one record: the opportunity when there is one, otherwise the contact
	about = ("Opportunity", opportunity) if opportunity else (("Contact", contact) if contact else None)
	count = 0
	calls = frappe.get_all("Sales Call", filters={"reference_doctype": "Lead", "reference_name": lead}, fields=["name", "contact"])
	for call in calls:
		values = {}
		if contact and not call.contact:
			values["contact"] = contact
		if about:
			values.update(reference_doctype=about[0], reference_name=about[1])
		if values:
			frappe.db.set_value("Sales Call", call.name, values, update_modified=False)
			count += 1
	return count


def _carry_meetings(lead, contact, opportunity):
	meetings = frappe.get_all(
		"Event Participants",
		filters={"parenttype": "Event", "reference_doctype": "Lead", "reference_docname": lead},
		pluck="parent",
	)
	count = 0
	for meeting in set(meetings):
		for doctype, name in (("Contact", contact), ("Opportunity", opportunity)):
			if not name:
				continue
			row = {"parent": meeting, "parenttype": "Event", "reference_doctype": doctype, "reference_docname": name}
			if frappe.db.exists("Event Participants", row):
				continue
			last = frappe.db.count("Event Participants", {"parent": meeting, "parenttype": "Event"})
			frappe.get_doc(dict(row, doctype="Event Participants", parentfield="event_participants", idx=last + 1)).db_insert()
			count += 1
	return count


# ---------------------------------------------------------------- contact page


def _list(doctype, **kwargs):
	"""Rows the user may see; none when the user has no access to that kind of record."""
	try:
		return frappe.get_list(doctype, limit_page_length=200, **kwargs)
	except frappe.PermissionError:
		frappe.clear_last_message()
		return []


@frappe.whitelist()
def related(contact):
	"""Opportunities, notes and activities of a contact."""
	frappe.get_doc("Contact", contact).check_permission("read")
	now = now_datetime()

	opportunities = _list(
		"Opportunity",
		filters={"contact_person": contact},
		fields=["name", "title", "custom_client_id", "sales_stage", "opportunity_amount", "expected_closing", "opportunity_owner"],
		order_by="creation desc",
	)
	for row in opportunities:
		row["owner_name"] = frappe.db.get_value("User", row.get("opportunity_owner"), "full_name") or row.get("opportunity_owner")

	tasks = _list(
		"Glass Order",
		filters={"contact": contact},
		fields=["name", "types_of_glass", "order_status", "record_owner", "opportunity", "opportunity_name", "creation"],
		order_by="creation desc",
	)

	names = frappe.get_all(
		"Event Participants",
		filters={"parenttype": "Event", "reference_doctype": "Contact", "reference_docname": contact},
		pluck="parent",
	)
	meetings = []
	if names:
		meetings = _list(
			"Event",
			filters={"name": ["in", list(set(names))]},
			fields=["name", "subject", "starts_on", "ends_on", "custom_meeting_stage", "owner"],
			order_by="starts_on desc",
		)
	for row in meetings:
		row["owner_name"] = frappe.db.get_value("User", row.get("owner"), "full_name") or row.get("owner")
		ends = row.get("ends_on") or row.get("starts_on")
		row["open"] = bool(ends and get_datetime(ends) >= now)

	calls = _list(
		"Sales Call",
		filters={"contact": contact},
		fields=["name", "subject", "call_type", "call_start_time", "call_duration", "call_owner", "call_status", "call_result"],
		order_by="call_start_time desc",
	)
	for row in calls:
		row["open"] = (row.get("call_status") or "") == "Scheduled"

	notes = frappe.get_all(
		"Comment",
		filters={"reference_doctype": "Contact", "reference_name": contact, "comment_type": "Comment"},
		fields=["name", "content", "comment_by", "owner", "creation"],
		order_by="creation desc",
		limit_page_length=100,
	)

	return {
		"opportunities": opportunities,
		"notes": notes,
		"open_tasks": [row for row in tasks if row.get("order_status") != CLOSED_TASK],
		"closed_tasks": [row for row in tasks if row.get("order_status") == CLOSED_TASK],
		"open_meetings": [row for row in meetings if row["open"]],
		"closed_meetings": [row for row in meetings if not row["open"]],
		"open_calls": [row for row in calls if row["open"]],
		"closed_calls": [row for row in calls if not row["open"]],
	}


# ---------------------------------------------------------------- account, fabricator and owner of a contact

# contact field: the kind of record it names
PARTY_FIELDS = {"custom_account_name": "Customer", "custom_vendor_name": "Supplier"}


def sync_parties(doc, method=None):
	"""Account Name and Vendor Name say the same as the links of the contact, whichever was filled."""
	for field, doctype in PARTY_FIELDS.items():
		if not doc.meta.has_field(field):
			continue
		rows = [row for row in doc.get("links") or [] if row.link_doctype == doctype]
		value = doc.get(field)
		changed = not doc.is_new() and doc.has_value_changed(field)
		if value and (doc.is_new() or changed or not rows):
			# the field was filled or changed: the link follows it
			for row in rows:
				if row.link_name != value:
					doc.remove(row)
			if not any(row.link_name == value for row in rows):
				doc.append("links", {"link_doctype": doctype, "link_name": value})
		elif not value and changed:
			for row in rows:
				doc.remove(row)
		elif rows and (not value or not any(row.link_name == value for row in rows)):
			# the link was added or changed in the table: the field follows it
			doc.set(field, rows[0].link_name)
	if doc.is_new() and doc.meta.has_field("custom_contact_owner") and not doc.get("custom_contact_owner"):
		if not doc.get("custom_zoho_id") and frappe.session.user not in ("Guest",):
			doc.custom_contact_owner = frappe.session.user


# ---------------------------------------------------------------- a new opportunity for a contact


def _linked(contact, doctype):
	return frappe.db.get_value(
		"Dynamic Link", {"parenttype": "Contact", "parent": contact, "link_doctype": doctype}, "link_name"
	)


def _lead_for_contact(doc):
	"""A converted lead standing behind a contact that has neither a lead nor an account."""
	from ekka_windows.ekka_windows_core.leads import clean_mobile

	mobile = clean_mobile(doc.mobile_no or doc.phone)
	if mobile:
		existing = frappe.db.get_value("Lead", {"mobile_no": mobile}, "name")
		if existing:
			return existing, False
	lead = frappe.new_doc("Lead")
	lead.update({
		"salutation": doc.salutation,
		"first_name": doc.first_name or doc.name,
		"last_name": doc.last_name,
		"mobile_no": mobile,
		"email_id": doc.email_id if doc.email_id and not frappe.db.exists("Lead", {"email_id": doc.email_id}) else None,
	})
	for field, value in (
		("custom_converted", 1), ("custom_lead_status", "Lead"), ("utm_source", doc.get("custom_lead_source")),
		("custom_description", doc.get("custom_description")), ("custom_location", doc.get("custom_mailing_street")),
		("city", doc.get("custom_mailing_city")),
	):
		if value and lead.meta.has_field(field):
			lead.set(field, value)
	# the lead belongs to this contact: no second contact is made for it
	lead.create_contact = lambda: doc
	lead.flags.ignore_mandatory = True
	lead.insert(ignore_permissions=True)
	# it stands behind the contact only: it is not an open lead
	frappe.db.set_value("Lead", lead.name, "custom_converted", 1)
	return lead.name, True


@frappe.whitelist(methods=["POST"])
def opportunity_party(contact):
	"""Where a new opportunity of this contact belongs: its account, else its lead."""
	doc = frappe.get_doc("Contact", contact)
	doc.check_permission("read")
	if not frappe.has_permission("Opportunity", "create"):
		frappe.throw(frappe._("You are not allowed to create an opportunity."), frappe.PermissionError)

	account = _linked(contact, "Customer")
	lead = _linked(contact, "Lead")
	if not account and not lead:
		earlier = frappe.db.get_value(
			"Opportunity", {"contact_person": contact}, ["opportunity_from", "party_name"], order_by="creation desc", as_dict=True
		)
		if earlier and earlier.party_name and frappe.db.exists(earlier.opportunity_from, earlier.party_name):
			if earlier.opportunity_from == "Customer":
				account = earlier.party_name
			else:
				lead = earlier.party_name
	if not account and not lead:
		lead, made = _lead_for_contact(doc)
		if not made and not _linked(contact, "Lead"):
			doc.append("links", {"link_doctype": "Lead", "link_name": lead})
			doc.save(ignore_permissions=True)

	values = {
		"opportunity_from": "Customer" if account else "Lead",
		"party_name": account or lead,
		"title": doc.full_name or contact,
		"custom_mobile": doc.mobile_no or doc.phone,
	}
	values.update(contact_values(contact))
	if lead and not account:
		source = frappe.db.get_value("Lead", lead, ["custom_client_id", "custom_location", "state", "utm_source"], as_dict=True) or {}
		values.update({
			"custom_client_id": source.get("custom_client_id"),
			"custom_location": source.get("custom_location"),
			"state": source.get("state"),
			"utm_source": source.get("utm_source"),
		})
	meta = frappe.get_meta("Opportunity")
	return {key: value for key, value in values.items() if value and meta.has_field(key)}


# ---------------------------------------------------------------- records brought over earlier


@frappe.whitelist()
def link_earlier_records(rows):
	"""Contact person of opportunities and mailing address of contacts, for records brought over from the earlier CRM.

	rows: [{"deal": id, "contact": id}] and [{"contact": id, "street": .., "city": ..}], by the ids of the earlier CRM.
	Only blank values are filled, and the records keep their modified time.
	"""
	frappe.only_for("System Manager")
	rows = frappe.parse_json(rows) or []
	meta = frappe.get_meta("Contact")
	done = {"opportunities": 0, "contacts": 0, "not_found": 0}
	for row in rows:
		contact = frappe.db.get_value("Contact", {"custom_zoho_id": str(row.get("contact") or "")}, "name") if row.get("contact") else None
		if not contact:
			done["not_found"] += 1
			continue
		if row.get("deal"):
			opportunity = frappe.db.get_value("Opportunity", {"custom_zoho_id": str(row.get("deal"))}, ["name", "contact_person"], as_dict=True)
			if not opportunity:
				done["not_found"] += 1
			elif not opportunity.contact_person:
				frappe.db.set_value("Opportunity", opportunity.name, contact_values(contact), update_modified=False)
				done["opportunities"] += 1
			continue
		values = {}
		current = frappe.db.get_value("Contact", contact, ["name"] + [f for f in ("custom_mailing_street", "custom_mailing_city") if meta.has_field(f)], as_dict=True)
		for field, key in (("custom_mailing_street", "street"), ("custom_mailing_city", "city")):
			if meta.has_field(field) and row.get(key) and not current.get(field):
				values[field] = row.get(key)
		if values:
			frappe.db.set_value("Contact", contact, values, update_modified=False)
			done["contacts"] += 1
	return done


# one typed field -> (table behind it, column of the table, mark of the row the field shows)
SINGLE_FIELDS = {
	"email_id": ("email_ids", "email_id", "is_primary"),
	"mobile_no": ("phone_nos", "phone", "is_primary_mobile_no"),
	"phone": ("phone_nos", "phone", "is_primary_phone"),
}


def single_fields(doc, method=None):
	"""Email, Mobile and Phone are typed as one field each, as in the earlier CRM; the tables behind them follow."""
	if frappe.flags.in_import or frappe.flags.in_migrate:
		return
	before = None if doc.is_new() else doc.get_doc_before_save()
	for field, (table, column, mark) in SINGLE_FIELDS.items():
		value = (doc.get(field) or "").strip()
		rows = doc.get(table) or []
		if doc.is_new():
			changed = bool(value) and not any((row.get(column) or "").strip() == value for row in rows)
		else:
			changed = before is not None and value != (before.get(field) or "").strip()
		if not changed:
			continue
		shown = next((row for row in rows if row.get(mark)), None)
		if not value:
			if shown:
				doc.remove(shown)
			continue
		same = next((row for row in rows if (row.get(column) or "").strip() == value), None)
		others = [m for _t, _c, m in SINGLE_FIELDS.values() if m != mark and _t == table]
		for row in rows:
			row.set(mark, 0)
		if same:
			same.set(mark, 1)
		elif shown and not any(shown.get(other) for other in others):
			shown.set(column, value)
			shown.set(mark, 1)
		else:
			doc.append(table, {column: value, mark: 1})
