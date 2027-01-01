"""Timeline of a record: who changed what, with the value before and the value after."""

import json
import re

import frappe
from frappe import _
from frappe.utils import cstr, get_datetime, strip_html

# lists whose records keep every change
TRACKED = (
	"Lead", "Opportunity", "Contact", "Customer", "Supplier", "Fabricator Lead", "Event", "Glass Order", "Project",
)
_SKIP_TYPES = {"Section Break", "Column Break", "Tab Break", "HTML", "Button", "Heading", "Fold", "Password"}
_SKIP_FIELDS = {"custom_reminders_sent", "custom_stage_time", "_assign", "_liked_by", "_comments", "_user_tags"}
_COMMENTS = {
	"Comment": _("Note added"),
	"Info": "",
	"Assigned": "",
	"Assignment Completed": "",
	"Attachment": "",
	"Attachment Removed": "",
	"Shared": "",
	"Unshared": "",
	"Label": "",
}
_MAP_LINK = re.compile(r'href="(https://www\.google\.com/maps[^"]+)"')


def setup():
	"""Run after an update: every change on these lists is kept from now on."""
	for doctype in TRACKED:
		if frappe.db.exists("DocType", doctype) and not frappe.get_meta(doctype).track_changes:
			frappe.make_property_setter(
				{"doctype": doctype, "doctype_or_field": "DocType", "property": "track_changes", "value": "1", "property_type": "Check"},
				validate_fields_for_doctype=False,
			)


def _shown(value, df):
	if value in (None, ""):
		return ""
	if df and df.fieldtype == "Check":
		return _("Yes") if cstr(value) in ("1", "True") else _("No")
	# the change log keeps most values already written out; only bare numbers still need their format
	if df and df.fieldtype in ("Currency", "Float", "Percent", "Int") and isinstance(value, (int, float)):
		try:
			return strip_html(cstr(frappe.format(value, df))).strip()
		except Exception:
			return cstr(value)
	return strip_html(cstr(value)).strip()[:300]


@frappe.whitelist()
def history(doctype, name):
	"""Newest first: creation, every changed field with its earlier and its new value, notes, assignments, files."""
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("read")
	meta = doc.meta
	rows = []

	def add(at, by, text, field=None, old=None, new=None, link=None):
		rows.append({"at": cstr(at), "by": by, "text": text, "field": field, "old": old, "new": new, "link": link})

	created = _("{0} created").format(_(doctype))
	if doctype == "Opportunity" and doc.get("opportunity_from") == "Lead" and doc.get("party_name"):
		created = _("Opportunity created from the Lead {0}").format(
			frappe.db.get_value("Lead", doc.party_name, "lead_name") or doc.party_name
		)
	add(doc.creation, doc.owner, created)

	tracked_stage = []
	for version in frappe.get_all(
		"Version",
		filters={"ref_doctype": doctype, "docname": name},
		fields=["owner", "creation", "data"],
		order_by="creation desc",
		limit_page_length=300,
	):
		try:
			data = json.loads(version.data or "{}")
		except ValueError:
			continue
		for change in data.get("changed") or []:
			if len(change) < 3 or change[0] in _SKIP_FIELDS:
				continue
			df = meta.get_field(change[0])
			if not df or df.fieldtype in _SKIP_TYPES or df.hidden:
				continue
			old, new = _shown(change[1], df), _shown(change[2], df)
			if old == new:
				continue
			if change[0] == "sales_stage":
				tracked_stage.append(get_datetime(version.creation))
			add(version.creation, version.owner, None, _(df.label or change[0]), old, new)
		for key, word in (("added", _("Row added to {0}")), ("removed", _("Row removed from {0}"))):
			for row in data.get(key) or []:
				df = meta.get_field(row[0]) if row else None
				if df:
					add(version.creation, version.owner, word.format(_(df.label or row[0])))
		for row in data.get("row_changed") or []:
			df = meta.get_field(row[0]) if row else None
			if not df or len(row) < 4:
				continue
			child = frappe.get_meta(df.options) if df.options else None
			for change in row[3] or []:
				cdf = child.get_field(change[0]) if child and len(change) >= 3 else None
				if not cdf or cdf.fieldtype in _SKIP_TYPES:
					continue
				old, new = _shown(change[1], cdf), _shown(change[2], cdf)
				if old != new:
					add(version.creation, version.owner, None, "{0}: {1}".format(_(df.label), _(cdf.label or change[0])), old, new)

	# stages reached before changes were kept
	if doctype == "Opportunity" and frappe.db.exists("DocType", "Opportunity Stage History"):
		earlier = None
		for stage in frappe.get_all(
			"Opportunity Stage History",
			filters={"opportunity": name},
			fields=["stage", "stage_time", "changed_by"],
			order_by="stage_time asc",
			limit_page_length=200,
		):
			at = get_datetime(stage.stage_time) if stage.stage_time else None
			near = at and any(abs((at - other).total_seconds()) < 90 for other in tracked_stage)
			if at and earlier is not None and stage.stage != earlier and not near:
				add(stage.stage_time, stage.changed_by, None, _("Stage"), earlier, stage.stage)
			earlier = stage.stage

	for comment in frappe.get_all(
		"Comment",
		filters={"reference_doctype": doctype, "reference_name": name, "comment_type": ["in", list(_COMMENTS)]},
		fields=["comment_type", "content", "owner", "comment_email", "creation"],
		order_by="creation desc",
		limit_page_length=200,
	):
		content = cstr(comment.content)
		link = _MAP_LINK.search(content)
		text = strip_html(content).strip()[:400]
		if link and text.endswith("Open map"):
			text = text[: -len("Open map")].strip()
		lead_in = _COMMENTS.get(comment.comment_type)
		add(
			comment.creation, comment.comment_email or comment.owner,
			"{0}: {1}".format(lead_in, text) if lead_in else text,
			link=link.group(1) if link else None,
		)

	_activities(doctype, name, doc, rows, add)

	names = {}
	for row in rows:
		by = row["by"] or ""
		if by not in names:
			# a name kept from the earlier CRM is shown as it is
			names[by] = frappe.db.get_value("User", by, "full_name") or by
		row["by"] = names[by]
	rows.sort(key=lambda row: row["at"], reverse=True)
	return rows


def _have(doctype, fields):
	meta = frappe.get_meta(doctype)
	return [f for f in fields if f in ("name", "owner", "creation") or meta.has_field(f)]


def _check_in_row(event, add, with_subject):
	"""Who reached the meeting and where, with the map link; older check-ins only have the two coordinates."""
	if not event.get("custom_check_in_time"):
		return
	link = event.get("custom_check_in_map")
	latitude, longitude = event.get("custom_latitude"), event.get("custom_longitude")
	if not link and (latitude or longitude):
		link = "https://www.google.com/maps?q={0},{1}".format(latitude, longitude)
	place = event.get("custom_check_in_location") or (
		"{0}, {1}".format(latitude, longitude) if (latitude or longitude) else ""
	)
	by = event.get("custom_check_in_by") or event.owner
	text = _("{0} checked in at {1}").format(by, place) if place else _("{0} checked in").format(by)
	if with_subject:
		text += " ({0}: {1})".format(_("Meeting"), event.get("subject") or event.name)
	add(event.custom_check_in_time, by, text, link=link)


def _activities(doctype, name, doc, rows, add):
	"""Meetings and calls of the record, and where each meeting was checked in."""
	event_fields = _have("Event", [
		"name", "owner", "creation", "subject", "custom_check_in_time", "custom_check_in_by",
		"custom_check_in_location", "custom_check_in_map", "custom_latitude", "custom_longitude",
	])
	if doctype == "Event":
		# a check-in made before the place name was kept has no note of its own
		if not any(row.get("link") for row in rows):
			_check_in_row(doc, add, with_subject=False)
		return

	events = set(frappe.get_all(
		"Event Participants",
		filters={"reference_doctype": doctype, "reference_docname": name, "parenttype": "Event"},
		pluck="parent", limit_page_length=200,
	))
	if frappe.get_meta("Event").has_field("reference_docname"):
		events.update(frappe.get_all(
			"Event", filters={"reference_doctype": doctype, "reference_docname": name}, pluck="name", limit_page_length=200
		))
	if events:
		for event in frappe.get_all("Event", filters={"name": ["in", list(events)]}, fields=event_fields):
			add(event.creation, event.owner, "{0}: {1}".format(_("Meeting added"), event.get("subject") or event.name))
			_check_in_row(event, add, with_subject=True)

	if frappe.db.exists("DocType", "Sales Call") and frappe.get_meta("Sales Call").has_field("reference_name"):
		for call in frappe.get_all(
			"Sales Call",
			filters={"reference_doctype": doctype, "reference_name": name},
			fields=_have("Sales Call", ["name", "owner", "creation", "subject"]),
			limit_page_length=200,
		):
			add(call.creation, call.owner, "{0}: {1}".format(_("Call logged"), call.get("subject") or call.name))


@frappe.whitelist()
def last_activity(doctype, name):
	"""When something was last done on the record: a note, a comment, a meeting, a call, a task or a mail."""
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("read")
	times = []

	def take(source, filters, field="creation"):
		if not frappe.db.exists("DocType", source) or not frappe.get_meta(source).has_field(field) and field != "creation":
			return
		found = frappe.get_all(source, filters=filters, fields=[field], order_by=field + " desc", limit_page_length=1)
		if found and found[0].get(field):
			times.append(get_datetime(found[0].get(field)))

	on_record = {"reference_doctype": doctype, "reference_name": name}
	take("Comment", dict(on_record, comment_type="Comment"))
	take("Communication", on_record)
	take("ToDo", {"reference_type": doctype, "reference_name": name})
	take("Event Participants", {"reference_doctype": doctype, "reference_docname": name, "parenttype": "Event"})
	if frappe.db.exists("DocType", "Sales Call") and frappe.get_meta("Sales Call").has_field("reference_name"):
		take("Sales Call", on_record)
	for note in doc.get("notes") or []:
		if note.get("added_on"):
			times.append(get_datetime(note.added_on))
	return cstr(max(times)) if times else ""


OWNER_FIELDS = {"Lead": "lead_owner", "Opportunity": "opportunity_owner"}


@frappe.whitelist()
def record_facts(doctype, name):
	"""For the strip on top of a record: the last activity, and the names of the owner and of the people it is assigned to."""
	at = last_activity(doctype, name)
	users = set()
	owner = frappe.db.get_value(doctype, name, OWNER_FIELDS[doctype]) if doctype in OWNER_FIELDS else None
	if owner:
		users.add(owner)
	users.update(frappe.get_all(
		"ToDo",
		filters={"reference_type": doctype, "reference_name": name, "status": "Open", "allocated_to": ["is", "set"]},
		pluck="allocated_to", limit_page_length=50,
	))
	return {"at": at, "names": {user: frappe.utils.get_fullname(user) for user in users}}

