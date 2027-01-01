"""Home: what happened in a day, a week or a month."""

import frappe
from frappe import _
from frappe.utils import add_days, cstr, get_first_day, get_last_day, getdate, nowdate

PERIODS = ("day", "week", "month")


def _span(period):
	today = getdate(nowdate())
	if period == "day":
		return today, today
	if period == "month":
		return getdate(get_first_day(today)), getdate(get_last_day(today))
	start = add_days(today, -today.weekday())
	return start, add_days(start, 6)


def _count(doctype, filters):
	"""Counted through the list, so each person gets the count of the records they may see."""
	if not frappe.has_permission(doctype, "read"):
		return None
	return len(frappe.get_list(doctype, filters=filters, pluck="name", limit_page_length=0))


@frappe.whitelist()
def activity(period="week"):
	period = period if period in PERIODS else "week"
	start, end = _span(period)
	span = ["between", [cstr(start), cstr(end)]]

	tiles = []

	def tile(label, doctype, filters, in_period=True):
		count = _count(doctype, filters)
		if count is not None:
			tiles.append({"label": label, "count": count, "doctype": doctype, "filters": filters, "in_period": in_period})

	tile(_("Meetings"), "Event", {"starts_on": span})
	tile(_("New Leads"), "Lead", {"creation": span})
	tile(_("New Opportunities"), "Opportunity", {"creation": span})
	tile(_("Open Opportunities"), "Opportunity", {"status": "Open"}, in_period=False)

	meetings = []
	if frappe.has_permission("Event", "read"):
		fields = ["name", "subject", "starts_on", "owner"]
		if frappe.get_meta("Event").has_field("custom_meeting_stage"):
			fields.append("custom_meeting_stage")
		meetings = frappe.get_list(
			"Event", filters={"starts_on": span}, fields=fields, order_by="starts_on asc", limit_page_length=50
		)
		for row in meetings:
			row["by"] = frappe.utils.get_fullname(row.owner)
			row["starts_on"] = cstr(row.starts_on)

	return {"period": period, "from": cstr(start), "to": cstr(end), "tiles": tiles, "meetings": meetings}
