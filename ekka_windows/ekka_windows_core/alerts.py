"""In-app alerts: stage updates, meetings and meeting reminders, and the meeting check-in.

Alerts go to the bell and pop up on screen. No email is sent (type "Alert" never emails).
"""

import json

import frappe
from frappe import _
from frappe.utils import add_to_date, cint, escape_html, flt, format_datetime, get_datetime, now_datetime

from ekka_windows.ekka_windows_core.pipeline import alert_group


# reminder choice -> minutes before the meeting
REMINDERS = {
	"At the time of meeting": 0, "5 minutes before": 5, "10 minutes before": 10, "15 minutes before": 15,
	"30 minutes before": 30, "1 hour before": 60, "2 hours before": 120, "1 day before": 1440,
}
REMINDER_FIELDS = ("custom_reminder", "custom_second_reminder")
MUTED = "ekka_alerts_muted"


def _muted():
	return bool(frappe.flags.in_import or frappe.flags.in_migrate or frappe.cache().get_value(MUTED))


@frappe.whitelist()
def mute_alerts(on=1):
	"""Switch alerts off while records are loaded in bulk. Comes back by itself after an hour."""
	frappe.only_for("System Manager")
	if cint(on):
		frappe.cache().set_value(MUTED, 1, expires_in_sec=3600)
	else:
		frappe.cache().delete_value(MUTED)
	return cint(on)


# ---------------------------------------------------------------- who to tell

def _users_named(text):
	"""Users behind a name kept from the earlier CRM, such as "Rahul Gupta" or "Vishakha + Palak"."""
	text = str(text or "").strip().lower()
	if not text:
		return set()
	users = frappe.get_all("User", filters={"enabled": 1, "user_type": "System User"}, fields=["name", "full_name", "first_name"])
	exact = {u.name for u in users if (u.full_name or "").strip().lower() == text}
	if exact:
		return exact
	words = set(text.replace("+", " ").split())
	return {u.name for u in users if (u.first_name or "").strip().lower() in words}


def _assigned(doc):
	try:
		return set(json.loads(frappe.db.get_value(doc.doctype, doc.name, "_assign") or "[]"))
	except ValueError:
		return set()


def _enabled(users):
	users = {u for u in users if u and u not in ("Administrator", "Guest")}
	if not users:
		return set()
	return set(frappe.get_all("User", filters={"name": ["in", list(users)], "enabled": 1}, pluck="name"))


def _pop(user, title, message, doctype, name, colour="blue", kind=None):
	frappe.publish_realtime(
		"ekka_alert",
		{"title": title, "message": message, "doctype": doctype, "name": name, "colour": colour, "kind": kind},
		user=user,
		after_commit=True,
	)


def _tell(users, title, message, doctype, name, colour="blue", kind=None):
	for user in users:
		frappe.get_doc({
			"doctype": "Notification Log",
			"type": "Alert",
			"subject": "<b>{0}</b>: {1}".format(escape_html(title), escape_html(message)),
			"for_user": user,
			"from_user": frappe.session.user,
			"document_type": doctype,
			"document_name": name,
		}).insert(ignore_permissions=True)
		_pop(user, title, message, doctype, name, colour, kind)


# ---------------------------------------------------------------- opportunity stages

_QUIET_FIELDS = {"sales_stage", "probability", "status", "custom_expected_revenue"}
_QUIET_TYPES = {
	"Section Break", "Column Break", "Tab Break", "HTML", "Button", "Table", "Table MultiSelect",
	"Heading", "Fold", "Image",
}
_NUMBER_TYPES = {"Currency", "Float", "Int", "Percent", "Check"}


def _changed_labels(doc, before):
	"""Labels of the fields a person changed on this save."""
	labels = []
	for df in doc.meta.fields:
		if df.fieldtype in _QUIET_TYPES or df.fieldname in _QUIET_FIELDS or df.hidden or df.read_only:
			continue
		old, new = before.get(df.fieldname), doc.get(df.fieldname)
		if df.fieldtype in _NUMBER_TYPES:
			same = flt(old) == flt(new)
		else:
			same = str(old or "").strip() == str(new or "").strip()
		if not same and df.label and df.label not in labels:
			labels.append(df.label)
	return labels


def stage_alert(doc, method=None):
	"""Tell the people on an opportunity when someone else changes it.

	The creator, the owner and everyone it is assigned to hear about every change.
	Sales managers also hear about quotation, production and won stages.
	Never stops the save itself.
	"""
	try:
		if _muted() or doc.get("custom_zoho_id") and frappe.flags.ekka_sync:
			return
		before = doc.get_doc_before_save()
		if not before:
			return
		me = frappe.session.user
		by = frappe.db.get_value("User", me, "full_name") or me
		client = " ({0})".format(doc.custom_client_id) if doc.get("custom_client_id") else ""
		what = "{0}{1}".format(doc.get("title") or doc.name, client)
		users = _assigned(doc) | {doc.get("opportunity_owner"), doc.owner} | _users_named(doc.get("custom_lead_assigned_to"))

		if doc.has_value_changed("sales_stage"):
			stage = doc.get("sales_stage")
			group = alert_group(stage)
			message = _("{0} moved to {1} by {2}").format(what, stage, by)
			if group:
				users |= set(frappe.get_all("Has Role", filters={"role": "Sales Manager", "parenttype": "User"}, pluck="parent"))
				_pop(me, _(group), message, "Opportunity", doc.name, "green")
			_tell(_enabled(users) - {me}, _(group or "Opportunity"), message, "Opportunity", doc.name, "green")
			return

		labels = _changed_labels(doc, before)
		if not labels:
			return
		shown = ", ".join(labels[:4])
		if len(labels) > 4:
			shown += _(" and {0} more").format(len(labels) - 4)
		message = _("{0} changed by {1}: {2}").format(what, by, shown)
		_tell(_enabled(users) - {me}, _("Opportunity"), message, "Opportunity", doc.name, "blue")
	except Exception:
		frappe.log_error(title="Ekka: stage alert", message=frappe.get_traceback())


# ---------------------------------------------------------------- meetings

def _meeting_users(doc):
	users = _assigned(doc) | {doc.owner} | _users_named(doc.get("custom_zoho_owner"))
	users |= {row.get("email") for row in (doc.get("event_participants") or []) if row.get("email")}
	return _enabled(users)


def meeting_alert(doc, method=None):
	"""A new or moved meeting is announced to the other people on it."""
	try:
		before = doc.get_doc_before_save()
		if _muted() or not doc.starts_on or get_datetime(doc.starts_on) < now_datetime():
			return
		if before and get_datetime(before.starts_on) == get_datetime(doc.starts_on):
			return
		title = _("Meeting moved") if before else _("New meeting")
		message = "{0}, {1}".format(doc.subject, format_datetime(doc.starts_on, "dd-MM-yyyy hh:mm a"))
		_tell(_meeting_users(doc) - {frappe.session.user}, title, message, "Event", doc.name)
	except Exception:
		frappe.log_error(title="Ekka: meeting alert", message=frappe.get_traceback())


def send_meeting_reminders():
	"""Runs every few minutes: reminders that have fallen due."""
	meta = frappe.get_meta("Event")
	if not all(meta.has_field(f) for f in (*REMINDER_FIELDS, "custom_reminders_sent")):
		return 0
	now = now_datetime()
	sent = 0
	rows = frappe.get_all(
		"Event",
		filters={"status": "Open", "starts_on": ["between", [add_to_date(now, minutes=-15), add_to_date(now, minutes=1445)]]},
		or_filters=[["custom_reminder", "is", "set"], ["custom_second_reminder", "is", "set"]],
		fields=["name", "starts_on", "location", "custom_reminders_sent", *REMINDER_FIELDS],
	)
	for row in rows:
		done = (row.custom_reminders_sent or "").split("\n")
		due = []
		for field in REMINDER_FIELDS:
			minutes = REMINDERS.get(row.get(field))
			if minutes is None:
				continue
			key = "{0}@{1}".format(minutes, str(row.starts_on)[:16])
			if key not in done and key not in due and add_to_date(row.starts_on, minutes=-minutes) <= add_to_date(now, minutes=4):
				due.append(key)
		if not due:
			continue
		# marked first, so a problem with one meeting never repeats its reminder
		frappe.db.set_value("Event", row.name, "custom_reminders_sent", "\n".join([d for d in done if d] + due), update_modified=False)
		try:
			doc = frappe.get_doc("Event", row.name)
			message = "{0}, {1}".format(doc.subject, format_datetime(doc.starts_on, "dd-MM-yyyy hh:mm a"))
			if row.location:
				message += ", " + row.location
			# shown as an alarm that stays on screen until the user answers it
			_tell(_meeting_users(doc), _("Meeting reminder"), message, "Event", row.name, "orange", kind="reminder")
			sent += 1
		except Exception:
			frappe.log_error(title="Ekka: meeting reminder", message=frappe.get_traceback())
	return sent


@frappe.whitelist(methods=["POST"])
def check_in(event, latitude, longitude):
	"""Record who reached the meeting, where and when. The time is the server's."""
	doc = frappe.get_doc("Event", event)
	doc.check_permission("read")
	if doc.get("custom_check_in_time"):
		frappe.throw(_("This meeting already has a check-in."))
	latitude, longitude = flt(latitude, 6), flt(longitude, 6)
	if not (-90 <= latitude <= 90 and -180 <= longitude <= 180) or not (latitude or longitude):
		frappe.throw(_("The location could not be read."))
	me = frappe.session.user
	by = frappe.db.get_value("User", me, "full_name") or me
	place = _place_name(latitude, longitude) or "{0}, {1}".format(latitude, longitude)
	url = "https://www.google.com/maps?q={0},{1}".format(latitude, longitude)
	values = {
		"custom_check_in_status": "VISITED",
		"custom_check_in_time": now_datetime().replace(microsecond=0),
		"custom_check_in_by": by,
		"custom_latitude": latitude,
		"custom_longitude": longitude,
	}
	for field, value in (("custom_check_in_location", place), ("custom_check_in_map", url)):
		if doc.meta.has_field(field):
			values[field] = value
	doc.db_set(values)
	doc.add_comment("Info", '{0} <a href="{1}" target="_blank" rel="noopener">{2}</a>'.format(
		escape_html(_("{0} checked in at {1}").format(by, place)), url, _("Open map")
	))
	return {"time": str(values["custom_check_in_time"]), "by": by, "place": place}


CHECK_IN_FROM = ("Opportunity",)


def _meetings_to_check_in(doctype, name):
	"""The open meetings of a record that nobody has checked in to yet, the nearest in time first."""
	linked = frappe.get_all(
		"Event Participants",
		filters={"reference_doctype": doctype, "reference_docname": name, "parenttype": "Event"},
		pluck="parent", limit_page_length=200,
	)
	if not linked:
		return []
	rows = frappe.get_all(
		"Event",
		filters={"name": ["in", linked], "status": "Open", "custom_check_in_time": ["is", "not set"]},
		fields=["name", "subject", "starts_on"], limit_page_length=50,
	)
	now = now_datetime()
	rows.sort(key=lambda row: abs((get_datetime(row.starts_on) - now).total_seconds()) if row.starts_on else 10 ** 12)
	return rows


@frappe.whitelist()
def meetings_to_check_in(doctype, name):
	if doctype not in CHECK_IN_FROM:
		frappe.throw(_("Check-in is not set up for {0}.").format(_(doctype)))
	frappe.get_doc(doctype, name).check_permission("read")
	return [{"name": row.name, "subject": row.subject, "starts_on": str(row.starts_on or "")} for row in _meetings_to_check_in(doctype, name)]


@frappe.whitelist(methods=["POST"])
def check_in_record(doctype, name, latitude, longitude, event=None):
	"""Check in from the record itself: on its open meeting, or on a meeting made now when it has none."""
	if doctype not in CHECK_IN_FROM:
		frappe.throw(_("Check-in is not set up for {0}.").format(_(doctype)))
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("read")
	latitude, longitude = flt(latitude, 6), flt(longitude, 6)
	if not (-90 <= latitude <= 90 and -180 <= longitude <= 180) or not (latitude or longitude):
		frappe.throw(_("The location could not be read."))
	waiting = _meetings_to_check_in(doctype, name)
	if event:
		if event not in [row.name for row in waiting]:
			frappe.throw(_("This meeting is not open for a check-in."))
	elif waiting:
		event = waiting[0].name
	else:
		start = now_datetime().replace(microsecond=0)
		meeting = frappe.new_doc("Event")
		meeting.update({
			"subject": doc.get("title") or doc.get("customer_name") or name,
			"event_category": "Meeting",
			"event_type": "Public",
			"starts_on": start,
			"ends_on": add_to_date(start, minutes=30),
			"status": "Open",
		})
		meeting.append("event_participants", {"reference_doctype": doctype, "reference_docname": name})
		meeting.insert()
		event = meeting.name
	result = check_in(event, latitude, longitude)
	result["event"] = event
	return result


def _place_name(latitude, longitude):
	"""The address at a point, from the open map service. Only the two numbers are sent."""
	import requests

	try:
		response = requests.get(
			"https://nominatim.openstreetmap.org/reverse",
			params={"format": "jsonv2", "lat": latitude, "lon": longitude, "zoom": 18, "addressdetails": 0},
			headers={"User-Agent": "crm-checkin/1.0", "Accept-Language": "en"},
			timeout=6,
		)
		if response.status_code == 200:
			return (response.json().get("display_name") or "")[:240] or None
	except Exception:
		pass
	return None


@frappe.whitelist(methods=["POST"])
def fill_check_in_places(limit=15):
	"""Give earlier check-ins their place name and map link, a few at a time, one request a second."""
	import time

	frappe.only_for("System Manager")
	if not frappe.get_meta("Event").has_field("custom_check_in_location"):
		return {"done": 0, "left": 0}
	filters = {"custom_check_in_time": ["is", "set"], "custom_check_in_location": ["is", "not set"], "custom_latitude": ["!=", 0]}
	rows = frappe.get_all(
		"Event", filters=filters, fields=["name", "custom_latitude", "custom_longitude"],
		order_by="creation asc", limit_page_length=min(cint(limit) or 15, 25),
	)
	done = 0
	for row in rows:
		latitude, longitude = flt(row.custom_latitude, 6), flt(row.custom_longitude, 6)
		place = _place_name(latitude, longitude)
		if not place:
			# the map service did not answer: stop here and carry on in a later run
			break
		frappe.db.set_value("Event", row.name, {
			"custom_check_in_location": place,
			"custom_check_in_map": "https://www.google.com/maps?q={0},{1}".format(latitude, longitude),
		}, update_modified=False)
		done += 1
		time.sleep(1.2)
	frappe.db.commit()
	return {"done": done, "left": frappe.db.count("Event", filters)}


def setup_check_in():
	"""Run after an update: where the check-in was made, as a name and as a map link."""
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	if not frappe.get_meta("Event").has_field("custom_longitude"):
		return
	create_custom_fields({"Event": [
		{"fieldname": "custom_check_in_location", "label": "Check-in Location", "fieldtype": "Small Text",
			"read_only": 1, "insert_after": "custom_longitude"},
		{"fieldname": "custom_check_in_map", "label": "Check-in Location Link", "fieldtype": "Data", "options": "URL",
			"read_only": 1, "insert_after": "custom_check_in_location"},
	]}, update=True)


# ---------------------------------------------------------------- assignment

ASSIGNABLE = ("Lead", "Opportunity")


def _assign(doctype, name, user, by=None):
	"""One to-do for the user on the record, as the right panel makes it. In-app alert only, no email."""
	if frappe.db.exists("ToDo", {"reference_type": doctype, "reference_name": name, "allocated_to": user, "status": "Open"}):
		return False
	title = frappe.db.get_value(doctype, name, "title") or name
	frappe.get_doc({
		"doctype": "ToDo",
		"allocated_to": user,
		"reference_type": doctype,
		"reference_name": name,
		"description": title,
		"priority": "Medium",
		"status": "Open",
		"date": frappe.utils.nowdate(),
		"assigned_by": by or frappe.session.user,
	}).insert(ignore_permissions=True)
	if not frappe.has_permission(doctype, "read", name, user=user):
		frappe.share.add(doctype, name, user, read=1, write=1, flags={"ignore_share_permission": True})
	if user != frappe.session.user and not _muted():
		# rings on screen like a meeting reminder
		_tell({user}, _("Assigned to you"), "{0}: {1}".format(_(doctype), title), doctype, name, "orange", kind="alarm")
	return True


@frappe.whitelist(methods=["POST"])
def assign(doctype, name, user):
	"""Assign a lead or opportunity from its form when nobody is assigned yet."""
	if doctype not in ASSIGNABLE:
		frappe.throw(_("Not allowed"), frappe.PermissionError)
	frappe.has_permission(doctype, "write", name, throw=True)
	if not frappe.db.get_value("User", {"name": user, "enabled": 1, "user_type": "System User"}):
		frappe.throw(_("Choose an active user."))
	_assign(doctype, name, user)
	return sorted(_assigned(frappe._dict(doctype=doctype, name=name)))


def carry_assignees(doc, method=None):
	"""An opportunity made from a lead starts with the people assigned to that lead."""
	try:
		if doc.get("opportunity_from") != "Lead" or not doc.get("party_name") or doc.get("custom_zoho_id"):
			return
		for user in _enabled(_assigned(frappe._dict(doctype="Lead", name=doc.party_name))):
			_assign("Opportunity", doc.name, user)
	except Exception:
		frappe.log_error(title="Ekka: carry assignees", message=frappe.get_traceback())



def no_assignment_email(doc, method=None):
	"""An assignment shows as an alert in the CRM and on the device; it is never emailed."""
	doc.enable_email_assignment = 0
	if doc.meta.has_field("email_notification_types"):
		doc.set("email_notification_types", [
			row for row in (doc.get("email_notification_types") or []) if row.notification_type != "Assignment"
		])


def assignment_emails_off():
	"""Run after an update: the same for the users who are already there."""
	field = frappe.get_meta("Notification Settings").get_field("email_notification_types")
	if field and field.options:
		frappe.db.delete(field.options, {"parenttype": "Notification Settings", "notification_type": "Assignment"})
