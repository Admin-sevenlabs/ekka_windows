"""The Ekka sales pipeline: stage order, probability, category and colour.

The pipeline is kept in the Sales Stage list (Setup > Sales Stages): each stage
carries its probability, its type ("Open", "Won" or "Lost"), its colour and its
place in the order. Stages can be added, changed or removed there, and the
stage rule, the Opportunity Board, the stage bar and the reports follow.

A stage with no type is not part of the pipeline (older values kept on
historical records).
"""

import frappe
from frappe.utils import flt

CATEGORIES = ("Open", "Won", "Lost")
DEFAULT_COLOUR = "#e2e6e9"
_CACHE_KEY = "ekka_pipeline_stages"

# The pipeline the site started with: (stage, probability %, category, colour).
# Used once to fill the Sales Stage list, and as a fallback before that.
STARTING_PIPELINE = [
	("Client Discussion & Pre survey", 20, "Open", "#25b52a"),
	("Review & Requirement Gathering", 10, "Open", "#af38fa"),
	("Quotation Correction Stage", 45, "Open", "#f6c1ff"),
	("Quotation Under Preparation", 50, "Open", "#f6c1ff"),
	("Quotation Completed", 55, "Open", "#af38fa"),
	("Quote Submit to Client", 50, "Open", "#fd8989"),
	("Quote Under Revision", 65, "Open", "#f8e199"),
	("Under Negotiation", 70, "Open", "#9a2e47"),
	("Order Confirmed", 90, "Open", "#25b52a"),
	("Order Proceed to Ekka Manufcuring", 100, "Won", "#5cb3fd"),
	("Manufacturing", 100, "Won", "#ced9ff"),
	("Client Confirmation Pending", 100, "Won", "#c9651a"),
	("Dispatch", 100, "Won", "#add9ff"),
	("Installation Ongoing", 100, "Won", "#fd8989"),
	("Installation Completed", 100, "Won", "#fd8989"),
	("QC Process", 100, "Won", "#25b52a"),
	("Payment Pending – Handover Hold", 100, "Won", "#25b52a"),
	("Handover & Closure", 100, "Won", "#f27e22"),
	("Handover / Payment Pending", 100, "Won", "#c9ba46"),
	("Testimonial / Feedback", 100, "Won", "#af38fa"),
	("Warranty / Ekka care", 100, "Won", "#f5c72f"),
	("Ekka Services", 100, "Won", "#add9ff"),
	("Closed Lost", 0, "Lost", "#eb4d4d"),
	("Dispatch Closed ( METAL)", 90, "Open", "#9a2e47"),
	("Dispatch Closed (Venture)", 95, "Open", "#f27e22"),
]

_STATUS_FOR_CATEGORY = {"Open": "Open", "Won": "Closed", "Lost": "Lost"}

STAGE_FIELDS = {
	"Sales Stage": [
		{
			"fieldname": "custom_probability",
			"label": "Probability (%)",
			"fieldtype": "Percent",
			"insert_after": "stage_name",
			"in_list_view": 1,
		},
		{
			"fieldname": "custom_category",
			"label": "Stage Type",
			"fieldtype": "Select",
			"options": "\nOpen\nWon\nLost",
			"default": "Open",
			"insert_after": "custom_probability",
			"in_list_view": 1,
			"in_standard_filter": 1,
			"description": "Open, Won or Lost. Leave empty to keep the stage out of the pipeline.",
		},
		{
			"fieldname": "custom_sequence",
			"label": "Order",
			"fieldtype": "Int",
			"insert_after": "custom_category",
			"in_list_view": 1,
			"description": "Place of the stage on the stage bar and the board (1 comes first).",
		},
		{
			"fieldname": "custom_colour",
			"label": "Colour",
			"fieldtype": "Color",
			"insert_after": "custom_sequence",
		},
		{
			"fieldname": "custom_alert_group",
			"label": "Alert Group",
			"fieldtype": "Select",
			"options": "\nQuotation\nProduction",
			"insert_after": "custom_colour",
			"in_list_view": 1,
			"description": "The team is told when an opportunity enters this stage. Won stages are always announced.",
		},
	]
}


def get_pipeline():
	"""The pipeline as a list of (stage, probability, category, colour), in order."""
	cached = frappe.cache().get_value(_CACHE_KEY)
	if cached:
		return [tuple(row) for row in cached]

	rows = []
	try:
		if frappe.get_meta("Sales Stage").has_field("custom_category"):
			rows = frappe.get_all(
				"Sales Stage",
				filters={"custom_category": ["in", CATEGORIES]},
				fields=["name", "custom_probability", "custom_category", "custom_colour", "custom_sequence"],
				order_by="custom_sequence asc, creation asc",
				limit_page_length=0,
			)
	except Exception:
		rows = []

	if rows:
		pipeline = [
			(row.name, _number(row.custom_probability), row.custom_category, row.custom_colour or DEFAULT_COLOUR)
			for row in rows
		]
	else:
		pipeline = list(STARTING_PIPELINE)

	frappe.cache().set_value(_CACHE_KEY, pipeline)
	return pipeline


def _number(value):
	value = flt(value)
	return int(value) if value == int(value) else value


def stage_rules():
	"""{stage: (probability, category)}"""
	return {stage: (probability, category) for stage, probability, category, _colour in get_pipeline()}


def stages_in(category):
	return [stage for stage, _p, stage_category, _colour in get_pipeline() if stage_category == category]


def clear_cache(doc=None, method=None, *args, **kwargs):
	frappe.cache().delete_value(_CACHE_KEY)
	# the browser keeps the pipeline it was given at login; drop that copy for everyone
	try:
		frappe.cache().delete_value("bootinfo")
	except Exception:
		pass


def stage_renamed(doc, method=None, old=None, new=None, merge=False):
	"""Stage history keeps the stage as text, so it follows a renamed stage."""
	clear_cache()
	if old and new and old != new:
		frappe.db.sql("update `tabOpportunity Stage History` set stage = %s where stage = %s", (new, old))


def validate_stage(doc, method=None):
	if doc.get("custom_category") and flt(doc.get("custom_probability")) > 100:
		frappe.throw(frappe._("Probability cannot be more than 100."))


# The alert groups the site started with
STARTING_ALERT_GROUPS = {
	"Quotation": (
		"Quotation Correction Stage", "Quotation Under Preparation", "Quotation Completed",
		"Quote Submit to Client", "Quote Under Revision",
	),
	"Production": ("Order Proceed to Ekka Manufcuring", "Manufacturing", "QC Process", "Dispatch"),
}


def alert_group(stage):
	""""Quotation", "Production", "Won" or None for a stage."""
	if not stage:
		return None
	group = None
	if frappe.get_meta("Sales Stage").has_field("custom_alert_group"):
		group = frappe.db.get_value("Sales Stage", stage, "custom_alert_group")
	else:
		for name, stages in STARTING_ALERT_GROUPS.items():
			if stage in stages:
				group = name
	if group:
		return group
	if stage_rules().get(stage, (0, ""))[1] == "Won":
		return "Won"
	return None


def _setup_alert_groups():
	if frappe.db.get_default("ekka_stage_alert_groups_set") or frappe.db.count(
		"Sales Stage", {"custom_alert_group": ["in", list(STARTING_ALERT_GROUPS)]}
	):
		return
	for group, stages in STARTING_ALERT_GROUPS.items():
		for stage in stages:
			if frappe.db.exists("Sales Stage", stage):
				frappe.db.set_value("Sales Stage", stage, "custom_alert_group", group, update_modified=False)
	frappe.db.set_default("ekka_stage_alert_groups_set", 1)


def setup_stages():
	"""Add the pipeline fields to Sales Stage and fill them once from the starting pipeline."""
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	create_custom_fields(STAGE_FIELDS, update=True)
	frappe.clear_cache(doctype="Sales Stage")
	_setup_alert_groups()

	if frappe.db.count("Sales Stage", {"custom_sequence": [">", 0]}):
		clear_cache()
		return

	for index, (stage, probability, category, colour) in enumerate(STARTING_PIPELINE):
		if frappe.db.exists("Sales Stage", stage):
			frappe.db.set_value(
				"Sales Stage",
				stage,
				{
					"custom_probability": probability,
					"custom_category": category,
					"custom_colour": colour,
					"custom_sequence": (index + 1) * 10,
				},
				update_modified=False,
			)
	# stages that were never part of the pipeline stay out of it
	names = [row[0] for row in STARTING_PIPELINE]
	for name in frappe.get_all("Sales Stage", filters={"name": ["not in", names]}, pluck="name"):
		frappe.db.set_value("Sales Stage", name, "custom_category", "", update_modified=False)
	clear_cache()


def boot_session(bootinfo=None, **kwargs):
	"""Send the pipeline to the browser so the board and the server agree."""
	if bootinfo is None:
		return
	bootinfo.ekka_pipeline = [
		{"stage": stage, "probability": probability, "category": category, "colour": colour}
		for stage, probability, category, colour in get_pipeline()
	]


# The stages that follow this one are reached only through it
ORDER_STAGE = "Order Confirmed"
LOST_FIELDS = {
	"Opportunity": [
		{
			"fieldname": "custom_lost_remarks", "label": "Lost Remarks", "fieldtype": "Small Text",
			"insert_after": "lost_reasons", "depends_on": 'eval:doc.status=="Lost"',
		},
		{
			"fieldname": "custom_lost_to", "label": "Competitor / Brand Chosen", "fieldtype": "Data",
			"insert_after": "custom_lost_remarks", "depends_on": 'eval:doc.status=="Lost"',
		},
	]
}


def setup_lost_fields():
	"""Run after an update: where a lost opportunity keeps its remarks and the brand the customer chose."""
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	create_custom_fields(LOST_FIELDS, ignore_validate=True, update=False)


def _later(stage, rules):
	"""A stage that follows Order Confirmed: a won stage, or one of the Dispatch Closed stages kept with the open ones."""
	if not stage:
		return False
	return rules.get(stage, (0, None))[1] == "Won" or stage.lower().startswith("dispatch closed")


def _chain():
	"""The stages up to Order Confirmed, in order. They are taken one step forward at a time."""
	return [stage for stage, _p, category, _c in get_pipeline() if category == "Open" and not stage.lower().startswith("dispatch closed")]


def _stage_before_lost(opportunity, chain):
	"""Where a lost opportunity stood before it was lost, from its stage history."""
	if not frappe.db.exists("DocType", "Opportunity Stage History"):
		return None
	for stage in frappe.get_all(
		"Opportunity Stage History", filters={"opportunity": opportunity},
		order_by="stage_time desc, creation desc", pluck="stage", limit_page_length=50,
	):
		if stage in chain:
			return stage
	return None


def check_stage_move(doc):
	"""A stage after Order Confirmed needs the order confirmed first; a lost stage needs its reason and remarks."""
	if frappe.flags.in_import or frappe.flags.in_migrate or frappe.flags.in_install or frappe.flags.ekka_sync:
		return
	if doc.is_new() and doc.get("custom_zoho_id"):
		return
	if not (doc.is_new() or doc.has_value_changed("sales_stage")):
		return
	rules = stage_rules()
	rule = rules.get(doc.get("sales_stage"))
	if not rule:
		return
	before = None if doc.is_new() else doc.get_doc_before_save()
	earlier = before.get("sales_stage") if before else None
	chain = _chain()
	if not doc.is_new() and doc.get("sales_stage") in chain:
		stood = earlier
		if rules.get(earlier, (0, None))[1] == "Lost":
			stood = _stage_before_lost(doc.name, chain)
		if stood in chain and chain.index(doc.get("sales_stage")) > chain.index(stood) + 1:
			frappe.throw(
				frappe._("The next stage is {0}. A stage in between cannot be skipped.").format(
					frappe.bold(chain[chain.index(stood) + 1])
				),
				title=frappe._("Stages go in order"),
			)
	if _later(doc.get("sales_stage"), rules) and ORDER_STAGE in rules:
		if earlier != ORDER_STAGE and not _later(earlier, rules):
			frappe.throw(
				frappe._("Move the opportunity to {0} first.").format(frappe.bold(ORDER_STAGE)),
				title=frappe._("Order not confirmed yet"),
			)
	if rule[1] == "Lost":
		if not doc.get("lost_reasons"):
			frappe.throw(frappe._("Choose the Reason For Loss."), title=frappe._("Lost opportunity"))
		if doc.meta.has_field("custom_lost_remarks") and not (doc.get("custom_lost_remarks") or "").strip():
			frappe.throw(frappe._("Write the Lost Remarks."), title=frappe._("Lost opportunity"))


def apply_stage_rules(doc, method=None):
	"""Set probability and status from the stage when the stage is new or has changed.

	Stages that are not part of the pipeline (older values kept on historical
	records) keep their probability and status.
	"""
	check_stage_move(doc)
	rule = stage_rules().get(doc.get("sales_stage"))
	if rule and (doc.is_new() or doc.has_value_changed("sales_stage")):
		probability, category = rule
		doc.probability = probability
		doc.status = _STATUS_FOR_CATEGORY[category]

	# sub total, GST, total and remaining follow the amounts entered
	from ekka_windows.ekka_windows_core.accounts import apply_amounts

	apply_amounts(doc)

	# expected revenue follows the amount and the probability
	if doc.meta.has_field("custom_expected_revenue"):
		doc.custom_expected_revenue = (doc.get("opportunity_amount") or 0) * (doc.get("probability") or 0) / 100.0


@frappe.whitelist()
def board_rows(stages=None, mine=0):
	"""The opportunities of the board with what a card shows: mobile, description, Client ID, account, owner, last change."""
	import json

	from frappe.utils import cint, strip_html

	if isinstance(stages, str):
		stages = json.loads(stages or "[]")
	filters = [["Opportunity", "sales_stage", "in", stages or [row[0] for row in get_pipeline()]]]
	if cint(mine):
		filters.append(["Opportunity", "opportunity_owner", "=", frappe.session.user])
	meta = frappe.get_meta("Opportunity")
	wanted = [
		"name", "title", "sales_stage", "opportunity_amount", "expected_closing", "modified", "opportunity_owner",
		"opportunity_from", "party_name", "customer_name",
		"custom_client_id", "custom_mobile", "custom_description", "custom_pending_amount", "custom_account_name",
	]
	fields = [f for f in wanted if f in ("name", "modified") or meta.has_field(f)]
	rows = frappe.get_list("Opportunity", fields=fields, filters=filters, order_by="modified desc", limit_page_length=5000)
	owners = {row.opportunity_owner for row in rows if row.get("opportunity_owner")}
	names = dict(frappe.get_all("User", filters={"name": ["in", list(owners)]}, fields=["name", "full_name"], as_list=True)) if owners else {}
	for row in rows:
		text = " ".join(strip_html(row.pop("custom_description", None) or "").split())
		row["description"] = text[:70] + ("..." if len(text) > 70 else "")
		row["owner_name"] = names.get(row.get("opportunity_owner")) or row.get("opportunity_owner") or ""
		account = row.pop("custom_account_name", None)
		if not account and row.get("opportunity_from") == "Customer":
			account = row.get("customer_name") or row.get("party_name")
		row["account"] = account or ""
		row.pop("party_name", None)
		row.pop("customer_name", None)
		row.pop("opportunity_from", None)
	return rows
