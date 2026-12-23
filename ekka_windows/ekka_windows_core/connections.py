"""The Connections tab of the CRM forms: leads, opportunities and where an opportunity comes from."""

import frappe


def lead(data=None, **kwargs):
	data = data or {}
	data["fieldname"] = "lead"
	data["non_standard_fieldnames"] = {"Opportunity": "party_name"}
	data["transactions"] = [{"items": ["Opportunity"]}]
	data.pop("internal_links", None)
	return data


def opportunity(data=None, **kwargs):
	"""Where the opportunity comes from: its lead, its account and its contact."""
	data = data or {}
	data["fieldname"] = "opportunity"
	data["transactions"] = [{"items": ["Lead", "Customer", "Contact"]}]
	data["internal_links"] = {"Lead": "party_name", "Customer": "party_name", "Contact": "contact_person"}
	data["non_standard_fieldnames"] = {}
	data["method"] = "ekka_windows.ekka_windows_core.connections.opportunity_links"
	return data


def _existing(doctype, names):
	names = [n for n in dict.fromkeys(names) if n]
	if not names:
		return []
	found = set(frappe.get_all(doctype, filters={"name": ["in", names]}, pluck="name"))
	return [n for n in names if n in found]


@frappe.whitelist()
def opportunity_links(doctype, name, items=None):
	"""The lead, account and contact behind an opportunity, for the Connections cards."""
	doc = frappe.get_doc("Opportunity", name)
	doc.check_permission("read")

	leads, accounts = [], []
	if doc.opportunity_from == "Lead":
		leads.append(doc.party_name)
	elif doc.opportunity_from == "Customer":
		accounts.append(doc.party_name)
	accounts.append(doc.get("custom_account_name"))
	leads, accounts = _existing("Lead", leads), _existing("Customer", accounts)
	for lead in leads:
		accounts += _existing("Customer", [frappe.db.get_value("Lead", lead, "customer")])

	contacts = _existing("Contact", [doc.get("contact_person")])
	if not contacts:
		for parent_type, parents in (("Lead", leads), ("Customer", accounts)):
			if parents:
				contacts += frappe.get_all(
					"Dynamic Link",
					filters={"parenttype": "Contact", "link_doctype": parent_type, "link_name": ["in", parents]},
					pluck="parent",
				)
		contacts = _existing("Contact", contacts)

	found = [
		{"doctype": doctype_name, "open_count": 0, "count": len(names), "names": names}
		for doctype_name, names in (("Lead", leads), ("Customer", list(dict.fromkeys(accounts))), ("Contact", contacts))
	]
	return {"count": {"internal_links_found": found, "external_links_found": []}}


def customer(data=None, **kwargs):
	data = data or {}
	data["fieldname"] = "customer"
	data["non_standard_fieldnames"] = {"Opportunity": "party_name", "Lead": "customer"}
	data["dynamic_links"] = {"party_name": ["Customer", "opportunity_from"]}
	data["transactions"] = [{"items": ["Lead", "Opportunity"]}]
	data.pop("internal_links", None)
	return data
