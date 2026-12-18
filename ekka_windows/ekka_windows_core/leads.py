"""Lead rules: status choices, mobile number, Client ID, and what a converted lead passes on."""

import re

import frappe
from frappe import _

# kept on older leads, not offered any more
RETIRED_STATUS = ("Do not Contact", "Opportunity")


def _from_earlier_crm(doc):
	return bool(doc.get("custom_zoho_id")) or frappe.flags.in_import or frappe.flags.in_migrate


def clean_mobile(value):
	"""The 10 digits of an Indian mobile number, or None when it is not one."""
	digits = re.sub(r"[\s\-().]", "", str(value or ""))
	if digits.startswith("+91"):
		digits = digits[3:]
	elif len(digits) == 12 and digits.startswith("91"):
		digits = digits[2:]
	elif len(digits) == 11 and digits.startswith("0"):
		digits = digits[1:]
	return digits if re.fullmatch(r"[6-9][0-9]{9}", digits) else None


def before_insert_lead(doc, method=None):
	"""A copied lead is a new lead: it is not converted or lost, and gets its own Client ID."""
	from ekka_windows.ekka_windows_core.stage_history import assign_client_id

	if not _from_earlier_crm(doc):
		for field in ("custom_converted", "custom_lost_reason", "custom_lost_remarks"):
			if doc.meta.has_field(field) and doc.get(field):
				doc.set(field, 0 if field == "custom_converted" else None)
		client_id = doc.get("custom_client_id")
		if client_id and frappe.db.exists("Lead", {"custom_client_id": client_id}):
			doc.custom_client_id = None
	assign_client_id(doc)


def validate_lead(doc, method=None):
	if _from_earlier_crm(doc):
		return
	if doc.get("mobile_no") and (doc.is_new() or doc.has_value_changed("mobile_no")):
		mobile = clean_mobile(doc.mobile_no)
		if not mobile:
			frappe.throw(_("Mobile must be a valid 10-digit number."), title=_("Check the mobile number"))
		doc.mobile_no = mobile
	status = doc.get("custom_lead_status")
	if status in RETIRED_STATUS and (doc.is_new() or doc.has_value_changed("custom_lead_status")):
		# closing the lost lead form puts back the status the lead had before
		if doc.is_new() or frappe.cache().hget("ekka_lost_lead_previous", doc.name) != status:
			frappe.throw(_("Lead Status {0} is not used any more. Use Convert to make an opportunity.").format(frappe.bold(status)))


def before_insert_opportunity(doc, method=None):
	"""A new opportunity takes the Client ID and description of its lead, or gets its own Client ID."""
	from ekka_windows.ekka_windows_core.accounts import _lead_of
	from ekka_windows.ekka_windows_core.stage_history import assign_client_id

	if _from_earlier_crm(doc):
		return
	lead = _lead_of(doc)
	if lead:
		source = frappe.db.get_value("Lead", lead, ["custom_description", "custom_client_id"], as_dict=True) or {}
		if not doc.get("custom_description") and source.get("custom_description"):
			doc.custom_description = source.get("custom_description")
		if not doc.get("custom_client_id") and source.get("custom_client_id"):
			doc.custom_client_id = source.get("custom_client_id")
		if not doc.get("contact_person"):
			# the contact made when the lead was converted is the contact person of its opportunities
			from ekka_windows.ekka_windows_core.contacts import contact_of_lead, contact_values

			contact = contact_of_lead(lead)
			if contact:
				doc.update(contact_values(contact))
	assign_client_id(doc)


def mark_lead_converted(doc, method=None):
	"""However the opportunity was made, its lead leaves the active lead list."""
	if doc.get("opportunity_from") == "Lead" and doc.get("party_name"):
		if not frappe.db.get_value("Lead", doc.party_name, "custom_converted"):
			frappe.db.set_value("Lead", doc.party_name, "custom_converted", 1)
