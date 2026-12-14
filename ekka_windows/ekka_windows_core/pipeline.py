"""The Ekka sales pipeline: stage order, probability, category and colour.

Category is "Open", "Won" or "Lost". This is the single definition used by the
server-side stage rule and by the Opportunity Board in the browser.
"""

# (stage, probability %, category, colour)
PIPELINE = [
	("Client Discussion & Pre survey", 20, "Open", "#25b52a"),
	("Review & Requirement Gathering", 10, "Open", "#af38fa"),
	("Quotation Correction Stage", 45, "Open", "#f6c1ff"),
	("Measurement Under Review", 40, "Open", "#af38fa"),
	("Quotation Under Preparation", 50, "Open", "#f6c1ff"),
	("Quotation Completed", 55, "Open", "#af38fa"),
	("Quote Submit to Client", 50, "Open", "#fd8989"),
	("Quote Under Revision", 65, "Open", "#f8e199"),
	("Under Negotiation", 70, "Open", "#9a2e47"),
	("Awaiting Client Confirmation", 99, "Open", "#25b52a"),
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

_RULES = {stage: (probability, category) for stage, probability, category, _colour in PIPELINE}

_STATUS_FOR_CATEGORY = {"Open": "Open", "Won": "Closed", "Lost": "Lost"}


def boot_session(bootinfo):
	"""Send the pipeline to the browser so the board and the server agree."""
	bootinfo.ekka_pipeline = [
		{"stage": stage, "probability": probability, "category": category, "colour": colour}
		for stage, probability, category, colour in PIPELINE
	]


def apply_stage_rules(doc, method=None):
	"""Set probability and status from the stage when the stage is new or has changed.

	Stages that are not part of the pipeline (older values kept on historical
	records) keep their probability and status.
	"""
	rule = _RULES.get(doc.get("sales_stage"))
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
