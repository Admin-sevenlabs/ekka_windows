"""Accounts, amounts and attachments: what an account, an opportunity and a meeting show of each other."""

import frappe
from frappe import _
from frappe.utils import flt

# GST charged on the sub total, by what "GST Applied" says ("Yes" is the earlier way of writing 18%)
GST_RATES = {"18%": 18.0, "9%": 9.0, "yes": 18.0}
GST_OPTIONS = "\nNA\n9%\n18%"


def gst_rate(value):
	key = str(value or "").strip().lower()
	return GST_RATES.get(key if key == "yes" else key.rstrip("%") + "%", 0.0)


def setup_gst():
	"""Run after an update: GST Applied offers NA, 9% and 18%, and the GST amount can be typed over."""
	meta = frappe.get_meta("Opportunity")
	if not meta.has_field("custom_gst_applied"):
		return
	applied = frappe.db.get_value("Custom Field", {"dt": "Opportunity", "fieldname": "custom_gst_applied"}, ["name", "fieldtype", "options"], as_dict=True)
	if applied and applied.fieldtype == "Select":
		# earlier answers are rewritten first, so every record still holds one of the choices
		for old, new in (("yes", "18%"), ("18%%", "18%"), ("9%%", "9%"), ("no", "NA")):
			frappe.db.sql(
				"update `tabOpportunity` set custom_gst_applied = %s where lower(trim(custom_gst_applied)) = %s", (new, old)
			)
		left = frappe.db.sql(
			"select count(*) from `tabOpportunity` where ifnull(custom_gst_applied, '') not in %s", (("", "NA", "9%", "18%"),)
		)[0][0]
		if not left and applied.options != GST_OPTIONS:
			frappe.db.set_value("Custom Field", applied.name, {"options": GST_OPTIONS, "default": ""})
	amount = frappe.db.get_value("Custom Field", {"dt": "Opportunity", "fieldname": "custom_gst_amount"}, ["name", "read_only"], as_dict=True)
	if amount and amount.read_only:
		frappe.db.set_value("Custom Field", amount.name, "read_only", 0)
	frappe.clear_cache(doctype="Opportunity")

OPPORTUNITY_FIELDS = [
	"name", "title", "opportunity_amount", "sales_stage", "expected_closing", "custom_client_id",
	"custom_location", "custom_mobile", "status", "opportunity_owner", "custom_account_name", "party_name",
]


# ---------------------------------------------------------------- amounts

def apply_amounts(doc):
	"""Sub total, GST, total and remaining follow the basic amount, discount, freight and advance."""
	if not doc.meta.has_field("custom_basic_amount"):
		return
	advance = flt(doc.get("custom_advance_received"))
	basic = flt(doc.get("custom_basic_amount"))
	if basic:
		sub_total = basic - flt(doc.get("custom_discount_amount"))
		rate = gst_rate(doc.get("custom_gst_applied"))
		gst = round(sub_total * rate / 100.0, 2)
		# the GST amount can be typed over: a value that came in changed, or with a new record, is kept
		typed = flt(doc.get("custom_gst_amount"))
		if rate and typed and (doc.is_new() or doc.has_value_changed("custom_gst_amount")):
			gst = round(typed, 2)
		elif rate and typed and not any(
			doc.has_value_changed(f) for f in ("custom_basic_amount", "custom_discount_amount", "custom_gst_applied")
		):
			gst = round(typed, 2)
		total = sub_total + gst + flt(doc.get("custom_freight_amount"))
		doc.custom_sub_total_amount = sub_total
		doc.custom_gst_amount = gst
		doc.opportunity_amount = total
		doc.custom_pending_amount = total - advance
		return
	# no break-up entered: the remaining amount still follows the total and the advance when either changes
	total = flt(doc.get("opportunity_amount"))
	changed = doc.is_new() or doc.has_value_changed("opportunity_amount") or doc.has_value_changed("custom_advance_received")
	if total and changed and (advance or not doc.is_new()):
		doc.custom_pending_amount = total - advance


# ---------------------------------------------------------------- attachments

def _copy_files(from_doctype, from_name, to_doctype, to_name):
	"""Show the files of one record on another, without storing the file twice."""
	copied = 0
	have = set(frappe.get_all("File", filters={"attached_to_doctype": to_doctype, "attached_to_name": to_name}, pluck="file_url"))
	rows = frappe.get_all(
		"File",
		filters={"attached_to_doctype": from_doctype, "attached_to_name": from_name, "is_folder": 0},
		fields=["file_url", "file_name", "is_private"],
	)
	for row in rows:
		if not row.file_url or row.file_url in have:
			continue
		_attach(row, to_doctype, to_name)
		have.add(row.file_url)
		copied += 1
	return copied


def _attach(row, to_doctype, to_name):
	frappe.flags.ekka_copying_file = True
	try:
		frappe.get_doc({
			"doctype": "File",
			"file_url": row.get("file_url"),
			"file_name": row.get("file_name"),
			"is_private": row.get("is_private"),
			"attached_to_doctype": to_doctype,
			"attached_to_name": to_name,
			"folder": "Home/Attachments",
		}).insert(ignore_permissions=True)
	finally:
		frappe.flags.ekka_copying_file = False


def _lead_of(doc):
	"""The lead an opportunity came from: linked directly, or the lead with the same Client ID."""
	if doc.get("opportunity_from") == "Lead" and doc.get("party_name"):
		return doc.party_name
	if doc.get("custom_lead"):
		return doc.custom_lead
	client_id = doc.get("custom_client_id")
	if not client_id:
		return None
	leads = frappe.get_all("Lead", filters={"custom_client_id": client_id}, fields=["name", "mobile_no"], limit_page_length=20)
	if len(leads) > 1:
		# the same Client ID can be on two clients: only the one with the same mobile is taken
		mobile = _last_ten(doc.get("custom_mobile") or doc.get("contact_mobile"))
		leads = [lead for lead in leads if mobile and _last_ten(lead.mobile_no) == mobile]
	return leads[0].name if len(leads) == 1 else None


def _last_ten(number):
	digits = "".join(c for c in str(number or "") if c.isdigit())
	return digits[-10:] if len(digits) >= 10 else ""


def lead_files_to_opportunity(doc, method=None):
	"""An opportunity made from a lead carries the lead's attachments."""
	try:
		lead = _lead_of(doc)
		if lead:
			_copy_files("Lead", lead, "Opportunity", doc.name)
	except Exception:
		frappe.log_error(frappe.get_traceback(), "Ekka: lead attachments to opportunity")


def meeting_file_to_opportunity(doc, method=None):
	"""A file attached to a meeting also shows on the opportunity the meeting is about."""
	if frappe.flags.ekka_copying_file or doc.get("attached_to_doctype") != "Event" or not doc.get("attached_to_name"):
		return
	try:
		opportunities = frappe.get_all(
			"Event Participants",
			filters={"parent": doc.attached_to_name, "parenttype": "Event", "reference_doctype": "Opportunity"},
			pluck="reference_docname",
		)
		for opportunity in opportunities:
			exists = frappe.db.exists("File", {"attached_to_doctype": "Opportunity", "attached_to_name": opportunity, "file_url": doc.file_url})
			if opportunity and doc.file_url and not exists:
				_attach(doc, "Opportunity", opportunity)
	except Exception:
		frappe.log_error(frappe.get_traceback(), "Ekka: meeting attachment to opportunity")


@frappe.whitelist()
def carry_lead_files(opportunity):
	"""Bring the attachments of the lead onto an opportunity that was converted earlier."""
	doc = frappe.get_doc("Opportunity", opportunity)
	doc.check_permission("write")
	lead = _lead_of(doc)
	return _copy_files("Lead", lead, "Opportunity", doc.name) if lead else 0


# ---------------------------------------------------------------- account page

def _account_opportunities(customer):
	rows = frappe.get_all("Opportunity", filters={"opportunity_from": "Customer", "party_name": customer}, fields=OPPORTUNITY_FIELDS, limit_page_length=500)
	names = {row.name for row in rows}
	if frappe.get_meta("Opportunity").has_field("custom_account_name"):
		for row in frappe.get_all("Opportunity", filters={"custom_account_name": customer}, fields=OPPORTUNITY_FIELDS, limit_page_length=500):
			if row.name not in names:
				rows.append(row)
				names.add(row.name)
	rows.sort(key=lambda row: str(row.expected_closing or ""), reverse=True)
	return rows


def _files_of(doctype, names):
	if not names:
		return []
	return frappe.get_all(
		"File",
		filters={"attached_to_doctype": doctype, "attached_to_name": ["in", names], "is_folder": 0},
		fields=["name", "file_name", "file_url", "file_size", "attached_to_name", "creation", "owner"],
		order_by="creation desc",
		limit_page_length=300,
	)


@frappe.whitelist()
def account_overview(customer):
	"""Opportunities of an account with their notes and attachments."""
	if not frappe.has_permission("Customer", "read", customer):
		frappe.throw(_("Not permitted"), frappe.PermissionError)
	opportunities = _account_opportunities(customer) if frappe.has_permission("Opportunity", "read") else []
	names = [row.name for row in opportunities]
	title_of = {row.name: row.title for row in opportunities}
	notes = []
	if names:
		notes = frappe.get_all(
			"CRM Note",
			filters={"parenttype": "Opportunity", "parent": ["in", names]},
			fields=["parent", "note", "added_by", "added_on"],
			order_by="added_on desc",
			limit_page_length=300,
		)
	files = _files_of("Opportunity", names)
	for row in notes + files:
		row["opportunity"] = row.get("parent") or row.get("attached_to_name")
		row["opportunity_title"] = title_of.get(row["opportunity"])
	return {
		"opportunities": opportunities,
		"notes": notes,
		"files": files,
		"can_create": bool(frappe.has_permission("Opportunity", "create")),
	}


# ---------------------------------------------------------------- meeting page

@frappe.whitelist()
def meeting_related(event):
	"""What the meeting is about: the opportunity or lead, with its details and attachments."""
	if not frappe.has_permission("Event", "read", event):
		frappe.throw(_("Not permitted"), frappe.PermissionError)
	participants = frappe.get_all(
		"Event Participants",
		filters={"parent": event, "parenttype": "Event"},
		fields=["reference_doctype", "reference_docname"],
		order_by="idx",
	)
	related = []
	for row in participants:
		doctype, name = row.reference_doctype, row.reference_docname
		if not name or not frappe.db.exists(doctype, name) or not frappe.has_permission(doctype, "read", name):
			continue
		if doctype == "Opportunity":
			doc = frappe.db.get_value("Opportunity", name, OPPORTUNITY_FIELDS + ["custom_advance_received", "custom_pending_amount"], as_dict=True)
			account = doc.custom_account_name or (doc.party_name if frappe.db.get_value("Opportunity", name, "opportunity_from") == "Customer" else None)
			related.append({
				"doctype": doctype, "name": name, "title": doc.title, "files": _files_of("Opportunity", [name]),
				"details": [
					["Stage", doc.sales_stage], ["Closing Date", doc.expected_closing], ["Client ID", doc.custom_client_id],
					["Account Name", account], ["Mobile", doc.custom_mobile], ["Location", doc.custom_location],
					["Total Amount", doc.opportunity_amount], ["Advance Amount", doc.custom_advance_received],
					["Remaining", doc.custom_pending_amount], ["Opportunity Owner", doc.opportunity_owner],
				],
			})
		elif doctype == "Lead":
			doc = frappe.db.get_value(
				"Lead", name,
				["lead_name", "custom_lead_status", "custom_client_id", "mobile_no", "custom_location", "city", "utm_source", "lead_owner"],
				as_dict=True,
			)
			related.append({
				"doctype": doctype, "name": name, "title": doc.lead_name, "files": _files_of("Lead", [name]),
				"details": [
					["Lead Status", doc.custom_lead_status], ["Client ID", doc.custom_client_id], ["Mobile", doc.mobile_no],
					["Location", doc.custom_location], ["City", doc.city], ["Lead Source", doc.utm_source], ["Lead Owner", doc.lead_owner],
				],
			})
		elif doctype in ("Contact", "Customer"):
			title_field = "full_name" if doctype == "Contact" else "customer_name"
			mobile_field = "mobile_no" if doctype == "Contact" else "custom_mobile"
			doc = frappe.db.get_value(doctype, name, [title_field, mobile_field], as_dict=True)
			related.append({
				"doctype": doctype, "name": name, "title": doc.get(title_field), "files": [],
				"details": [["Mobile", doc.get(mobile_field)]],
			})
	return related


# ---------------------------------------------------------------- accounts board

CATEGORY_FIELD = "custom_category"


def sync_category(doc, method=None):
	"""The board groups accounts by category; keep it the same as the Category of the account."""
	if not doc.meta.has_field(CATEGORY_FIELD):
		return
	moved_on_board = not doc.is_new() and doc.has_value_changed(CATEGORY_FIELD) and not doc.has_value_changed("customer_group")
	if moved_on_board and doc.get(CATEGORY_FIELD) and frappe.db.exists("Customer Group", doc.get(CATEGORY_FIELD)):
		doc.customer_group = doc.get(CATEGORY_FIELD)
	else:
		doc.set(CATEGORY_FIELD, doc.customer_group)


@frappe.whitelist()
def setup_account_board():
	"""Create the category field behind the accounts board, fill it and make the board. Safe to run again."""
	frappe.only_for("System Manager")
	groups = frappe.get_all("Customer Group", filters={"is_group": 0}, pluck="name", order_by="name")
	used = set(frappe.get_all("Customer", pluck="customer_group", distinct=True))
	options = [g for g in groups if g in used] + [g for g in groups if g not in used]
	name = frappe.db.get_value("Custom Field", {"dt": "Customer", "fieldname": CATEGORY_FIELD})
	field = frappe.get_doc("Custom Field", name) if name else frappe.new_doc("Custom Field")
	field.update({
		"dt": "Customer", "fieldname": CATEGORY_FIELD, "label": "Category (Board)", "fieldtype": "Select",
		"options": "\n".join([""] + options), "insert_after": "customer_group", "hidden": 1, "no_copy": 1,
	})
	field.save()
	frappe.clear_cache(doctype="Customer")
	frappe.db.sql("update `tabCustomer` set `{0}` = customer_group where ifnull(`{0}`, '') != ifnull(customer_group, '')".format(CATEGORY_FIELD))
	board = "Accounts by Category"
	if not frappe.db.exists("Kanban Board", board):
		doc = frappe.new_doc("Kanban Board")
		doc.update({"kanban_board_name": board, "reference_doctype": "Customer", "field_name": CATEGORY_FIELD})
		for option in options:
			doc.append("columns", {"column_name": option})
		doc.fields = frappe.as_json(["custom_client_id", "custom_mobile", "account_manager"])
		doc.insert()
	frappe.db.commit()
	return {"options": options, "board": board}


# ---------------------------------------------------------------- lost lead

LOST_STATUS = "Lost lead"


def lost_lead_prompt(doc, method=None):
	"""A lead marked lost without a reason (for example moved on the board) asks the person for the reason."""
	if frappe.flags.in_import or frappe.flags.in_migrate or not doc.meta.has_field("custom_lost_reason"):
		return
	if doc.get("custom_lead_status") != LOST_STATUS or doc.get("custom_lost_reason"):
		return
	before = doc.get_doc_before_save()
	previous = before.get("custom_lead_status") if before else ""
	if previous == LOST_STATUS:
		return
	frappe.cache().hset("ekka_lost_lead_previous", doc.name, previous or "")
	frappe.publish_realtime(
		"ekka_lost_lead",
		{"lead": doc.name, "title": doc.get("lead_name") or doc.name, "previous": previous},
		user=frappe.session.user,
		after_commit=True,
	)


@frappe.whitelist()
def pending_lost_leads():
	"""Leads this person marked lost in the last few minutes that still have no reason."""
	if not frappe.get_meta("Lead").has_field("custom_lost_reason"):
		return []
	rows = frappe.get_all(
		"Lead",
		filters={
			"custom_lead_status": LOST_STATUS,
			"custom_lost_reason": ["is", "not set"],
			"modified_by": frappe.session.user,
			"modified": [">", frappe.utils.add_to_date(frappe.utils.now_datetime(), minutes=-3)],
		},
		fields=["name", "lead_name"],
		limit_page_length=5,
	)
	cache = frappe.cache()
	return [
		{"lead": row.name, "title": row.lead_name or row.name, "previous": cache.hget("ekka_lost_lead_previous", row.name) or ""}
		for row in rows
	]
