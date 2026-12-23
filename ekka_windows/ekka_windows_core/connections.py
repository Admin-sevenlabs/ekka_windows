"""The Connections tab of the CRM forms shows only leads and opportunities."""


def lead(data=None, **kwargs):
	data = data or {}
	data["fieldname"] = "lead"
	data["non_standard_fieldnames"] = {"Opportunity": "party_name"}
	data["transactions"] = [{"items": ["Opportunity"]}]
	data.pop("internal_links", None)
	return data


def opportunity(data=None, **kwargs):
	# the cards for quotations and supplier quotations are not used
	data = data or {}
	data["transactions"] = []
	data.pop("internal_links", None)
	return data


def customer(data=None, **kwargs):
	data = data or {}
	data["fieldname"] = "customer"
	data["non_standard_fieldnames"] = {"Opportunity": "party_name", "Lead": "customer"}
	data["dynamic_links"] = {"party_name": ["Customer", "opportunity_from"]}
	data["transactions"] = [{"items": ["Lead", "Opportunity"]}]
	data.pop("internal_links", None)
	return data
