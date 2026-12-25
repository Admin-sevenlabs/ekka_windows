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


OWNER_FIELD = {"Lead": "lead_owner", "Opportunity": "opportunity_owner"}


def _loading():
	return bool(frappe.flags.in_import or frappe.flags.in_migrate or frappe.flags.in_install or frappe.flags.ekka_sync)


def _may_change_owner():
	return "System Manager" in frappe.get_roles()


def set_owner(doc):
	"""The owner of a new lead or opportunity is the user who makes it; a System Manager may name someone else."""
	field = OWNER_FIELD[doc.doctype]
	if _loading() or doc.get("custom_zoho_id"):
		return
	if not doc.get(field) or not _may_change_owner():
		doc.set(field, frappe.session.user)


def lock_owner(doc, method=None):
	"""Only a System Manager changes the owner of a lead or opportunity."""
	field = OWNER_FIELD[doc.doctype]
	if _loading() or doc.is_new() or not doc.has_value_changed(field) or _may_change_owner():
		return
	frappe.throw(
		_("Only a System Manager can change the {0}.").format(_(doc.meta.get_label(field))),
		title=_("Owner not changed"),
	)


def before_insert_lead(doc, method=None):
	"""A copied lead is a new lead: it is not converted or lost, and gets its own Client ID."""
	from ekka_windows.ekka_windows_core.stage_history import assign_client_id

	set_owner(doc)
	if not _from_earlier_crm(doc):
		for field in ("custom_converted", "custom_lost_reason", "custom_lost_remarks"):
			if doc.meta.has_field(field) and doc.get(field):
				doc.set(field, 0 if field == "custom_converted" else None)
		client_id = doc.get("custom_client_id")
		if client_id and frappe.db.exists("Lead", {"custom_client_id": client_id}):
			doc.custom_client_id = None
	assign_client_id(doc)


def _same_mobile(doctype, field, mobile, name, fields):
	"""Other records of the list that carry this mobile, however it was typed in them."""
	rows = frappe.get_all(
		doctype,
		filters={field: ["like", "%" + mobile[-5:]], "name": ["!=", name or ""]},
		fields=["name", field, *fields],
		limit_page_length=200,
	)
	return [row for row in rows if clean_mobile(row.get(field)) == mobile]


def _refuse_duplicate(doctype, row, label):
	frappe.throw(
		_("{0} {1} already has this mobile number. A mobile number is used only once.").format(
			_(doctype), frappe.bold("{0} ({1})".format(label or row.name, row.name))
		),
		title=_("Duplicate mobile number"),
	)


def validate_lead(doc, method=None):
	lock_owner(doc)
	if _loading() or (doc.get("custom_zoho_id") and doc.is_new()):
		return
	if doc.get("mobile_no") and (doc.is_new() or doc.has_value_changed("mobile_no")):
		mobile = clean_mobile(doc.mobile_no)
		if not mobile:
			frappe.throw(_("Mobile must be a valid 10-digit number."), title=_("Check the mobile number"))
		doc.mobile_no = mobile
		# as in the earlier CRM, two leads never share a mobile number
		for row in _same_mobile("Lead", "mobile_no", mobile, doc.name, ["lead_name"]):
			_refuse_duplicate("Lead", row, row.lead_name)
	if doc.get("custom_zoho_id"):
		return
	status = doc.get("custom_lead_status")
	if status in RETIRED_STATUS and (doc.is_new() or doc.has_value_changed("custom_lead_status")):
		# closing the lost lead form puts back the status the lead had before
		if doc.is_new() or frappe.cache().hget("ekka_lost_lead_previous", doc.name) != status:
			frappe.throw(_("Lead Status {0} is not used any more. Use Convert to make an opportunity.").format(frappe.bold(status)))


def _refuse_mobile():
	frappe.throw(_("Mobile must be a valid 10-digit number."), title=_("Check the mobile number"))


def validate_opportunity_mobile(doc, method=None):
	"""A new or changed mobile on an opportunity must be a 10-digit number; older numbers stay as they are."""
	if _from_earlier_crm(doc) and doc.is_new():
		return
	if doc.get("custom_mobile") and (doc.is_new() or doc.has_value_changed("custom_mobile")):
		mobile = clean_mobile(doc.custom_mobile)
		if not mobile:
			_refuse_mobile()
		doc.custom_mobile = mobile
		if _loading():
			return
		# a mobile number belongs to one customer: further opportunities of that customer may carry it
		mine = {doc.get("party_name"), doc.get("custom_client_id"), doc.get("contact_person")} - {None, ""}
		for row in _same_mobile(
			"Opportunity", "custom_mobile", mobile, doc.name, ["title", "party_name", "custom_client_id", "contact_person"]
		):
			if not mine & {row.party_name, row.custom_client_id, row.contact_person}:
				_refuse_duplicate("Opportunity", row, row.title)


def validate_contact_mobile(doc, method=None):
	"""A new or changed number on a contact must be a 10-digit number; older numbers stay as they are."""
	if frappe.flags.in_import or frappe.flags.in_migrate or (doc.get("custom_zoho_id") and doc.is_new()):
		return
	before = doc.get_doc_before_save()
	earlier = {row.phone for row in (before.get("phone_nos") if before else None) or []}
	for row in doc.get("phone_nos") or []:
		if not row.phone or row.phone in earlier:
			continue
		if row.get("is_primary_phone") and not row.get("is_primary_mobile_no"):
			# the Phone field takes a landline: an STD code and number
			if not 6 <= len(re.sub(r"\D", "", row.phone)) <= 13:
				frappe.throw(_("Phone must be a valid number."), title=_("Check the phone number"))
			continue
		mobile = clean_mobile(row.phone)
		if not mobile:
			_refuse_mobile()
		row.phone = mobile
		# the contact's own mobile and phone follow the cleaned number
		if row.get("is_primary_mobile_no"):
			doc.mobile_no = mobile
		if row.get("is_primary_phone"):
			doc.phone = mobile


def before_insert_opportunity(doc, method=None):
	"""A new opportunity takes the Client ID and description of its lead, or gets its own Client ID."""
	from ekka_windows.ekka_windows_core.accounts import _lead_of
	from ekka_windows.ekka_windows_core.stage_history import assign_client_id

	set_owner(doc)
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
