"""Stage history of opportunities and the Client ID number of leads.

Every time an opportunity enters a stage a line is kept with the amount,
probability, expected revenue and closing date it had in that stage. A change
to those values while the stage stays the same updates the line of that stage.
"""

import json

import frappe
from frappe import _
from frappe.model.naming import getseries
from frappe.utils import cint, flt, get_datetime, getdate, now_datetime

HISTORY = "Opportunity Stage History"
CLIENT_ID_PREFIX = "ShyamJi-0"


# ---------------------------------------------------------------- stage history


def _user_name():
	return frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user


def _expected(amount, probability):
	return flt(amount) * flt(probability) / 100.0


def record_stage(doc, method=None):
	"""Opportunity saved: keep the stage history up to date. Never stops the save itself."""
	try:
		_record_stage(doc)
	except Exception:
		frappe.log_error(title="Opportunity stage history", message=frappe.get_traceback())


def _record_stage(doc):
	"""Add a line for a new stage, or refresh the line of the current one."""
	stage = doc.get("sales_stage")
	if not stage:
		return
	amount = flt(doc.get("opportunity_amount"))
	values = {
		"stage": stage,
		"amount": amount,
		"probability": flt(doc.get("probability")),
		"expected_revenue": _expected(amount, doc.get("probability")),
		"closing_date": doc.get("expected_closing"),
	}
	last = frappe.get_all(
		HISTORY,
		filters={"opportunity": doc.name},
		fields=["name", "stage", "amount", "probability", "closing_date"],
		order_by="stage_time desc, creation desc",
		limit_page_length=1,
	)
	if last and last[0].stage == stage:
		row = last[0]
		same = (
			flt(row.amount) == flt(amount)
			and flt(row.probability) == values["probability"]
			and str(row.closing_date or "") == str(values["closing_date"] or "")
		)
		if same:
			return
		values.update({"stage_time": now_datetime(), "changed_by": _user_name()})
		frappe.db.set_value(HISTORY, row.name, values, update_modified=False)
		return
	line = frappe.new_doc(HISTORY)
	line.update(values)
	line.opportunity = doc.name
	line.stage_time = now_datetime()
	line.changed_by = _user_name()
	line.flags.ignore_permissions = True
	line.insert()


def remove_history(doc, method=None):
	frappe.db.delete(HISTORY, {"opportunity": doc.name})


@frappe.whitelist()
def get_history(opportunity):
	if not frappe.has_permission("Opportunity", "read", opportunity):
		frappe.throw(_("Not permitted."), frappe.PermissionError)
	rows = frappe.get_all(
		HISTORY,
		filters={"opportunity": opportunity},
		fields=["stage", "amount", "probability", "expected_revenue", "closing_date", "stage_time", "changed_by"],
		order_by="stage_time desc, creation desc",
	)
	newer = None
	for row in rows:
		# days spent in the stage: until the opportunity moved to the next one
		row["duration"] = None
		if newer is not None and row.stage_time and newer:
			row["duration"] = (getdate(newer) - getdate(row.stage_time)).days
		newer = row.stage_time
		row["stage_time"] = str(row.stage_time)[:19] if row.stage_time else None
		row["closing_date"] = str(row.closing_date) if row.closing_date else None
	return rows


@frappe.whitelist()
def import_history(rows):
	"""Load stage lines taken from the earlier CRM. Lines already loaded are skipped."""
	frappe.only_for("System Manager")
	rows = json.loads(rows) if isinstance(rows, str) else rows
	deal_ids = list({str(row.get("deal")) for row in rows})
	names = {}
	if deal_ids:
		for name, zoho_id in frappe.get_all(
			"Opportunity", filters={"custom_zoho_id": ["in", deal_ids]}, fields=["name", "custom_zoho_id"], as_list=True
		):
			names[zoho_id] = name
	line_ids = [str(row.get("id")) for row in rows if row.get("id")]
	existing = set()
	if line_ids:
		existing = set(frappe.get_all(HISTORY, filters={"zoho_id": ["in", line_ids]}, pluck="zoho_id"))
	added = skipped = unmatched = 0
	for row in rows:
		opportunity = names.get(str(row.get("deal")))
		if not opportunity:
			unmatched += 1
			continue
		if str(row.get("id")) in existing:
			skipped += 1
			continue
		line = frappe.new_doc(HISTORY)
		line.opportunity = opportunity
		line.stage = row.get("stage")
		line.amount = flt(row.get("amount"))
		line.probability = flt(row.get("probability"))
		line.expected_revenue = flt(row.get("expected_revenue"))
		line.closing_date = row.get("closing_date") or None
		line.stage_time = get_datetime(str(row.get("time"))[:19].replace("T", " ")) if row.get("time") else None
		line.changed_by = row.get("by")
		line.zoho_id = str(row.get("id"))
		line.flags.ignore_permissions = True
		line.insert()
		added += 1
	return {"added": added, "skipped": skipped, "unmatched": unmatched}


# ---------------------------------------------------------------- client id


def assign_client_id(doc, method=None):
	"""New lead: the next number of the running Client ID series."""
	if doc.get("custom_client_id"):
		return
	doc.custom_client_id = CLIENT_ID_PREFIX + getseries(CLIENT_ID_PREFIX, 1)


@frappe.whitelist()
def client_id_counter(value=None):
	"""Read the last Client ID number given out, or set it (to carry on from another system)."""
	frappe.only_for("System Manager")
	if value not in (None, ""):
		frappe.db.sql(
			"INSERT INTO `tabSeries` (`name`, `current`) VALUES (%s, %s) ON DUPLICATE KEY UPDATE `current` = %s",
			(CLIENT_ID_PREFIX, cint(value), cint(value)),
		)
	current = frappe.db.sql("SELECT `current` FROM `tabSeries` WHERE `name` = %s", (CLIENT_ID_PREFIX,))
	return cint(current[0][0]) if current else 0
