"""Opportunity Board views: what the columns are, what is totalled, and what a card shows."""

import json

import frappe
from frappe import _
from frappe.utils import cint, cstr, strip_html

STORE = "Ekka Analytics View"
KIND = "Kanban"
MAX_FIELDS = 12
_CARD_TYPES = {
	"Data", "Select", "Link", "Currency", "Float", "Int", "Percent", "Date", "Datetime", "Small Text", "Text",
	"Text Editor", "Long Text", "Check", "Phone", "Read Only",
}
_TEXT_TYPES = {"Small Text", "Text", "Text Editor", "Long Text"}
_NUMBER_TYPES = {"Currency", "Float", "Int"}
_EXTRA = [
	{"fieldname": "modified", "label": "Modified Time", "fieldtype": "Datetime", "options": ""},
	{"fieldname": "creation", "label": "Created Time", "fieldtype": "Datetime", "options": ""},
]
_CARD = [
	"custom_mobile", "custom_description", "sales_stage", "custom_client_id", "custom_account_name",
	"opportunity_owner", "opportunity_amount", "modified",
]
STARTING_VIEWS = [
	{"name": "Stage View", "categorize": "sales_stage", "aggregate": "opportunity_amount", "header": "multi", "fields": _CARD},
	{"name": "Pending Amount", "categorize": "sales_stage", "aggregate": "custom_pending_amount", "header": "multi",
		"fields": [f if f != "opportunity_amount" else "custom_pending_amount" for f in _CARD]},
	{"name": "Total Amount", "categorize": "sales_stage", "aggregate": "opportunity_amount", "header": "multi", "fields": _CARD},
]


def _can_edit():
	return bool({"System Manager", "Sales Manager"} & set(frappe.get_roles()))


def _fields():
	meta = frappe.get_meta("Opportunity")
	rows = [
		{"fieldname": df.fieldname, "label": _(df.label), "fieldtype": df.fieldtype, "options": df.options or ""}
		for df in meta.fields
		if df.fieldtype in _CARD_TYPES and df.label and not df.hidden and df.fieldname != "title"
	]
	return rows + [dict(row, label=_(row["label"])) for row in _EXTRA]


def _choices():
	fields = _fields()
	categorize = [
		f for f in fields
		if f["fieldname"] == "sales_stage" or (f["fieldtype"] == "Select" and f["options"])
		or (f["fieldtype"] == "Link" and f["options"] == "User")
	]
	aggregate = [f for f in fields if f["fieldtype"] in _NUMBER_TYPES]
	return fields, categorize, aggregate


def _clean(view):
	fields, categorize, aggregate = _choices()
	known = {f["fieldname"] for f in fields}
	name = " ".join(cstr(view.get("name")).split())[:60]
	if not name:
		frappe.throw(_("Give the kanban view a name."))
	if view.get("categorize") not in {f["fieldname"] for f in categorize}:
		frappe.throw(_("Choose what the columns are (Categorize By)."))
	if view.get("aggregate") not in {f["fieldname"] for f in aggregate}:
		frappe.throw(_("Choose what is totalled (Aggregate By)."))
	chosen = []
	for fieldname in view.get("fields") or []:
		if fieldname in known and fieldname not in chosen:
			chosen.append(fieldname)
	return {
		"name": name,
		"categorize": view["categorize"],
		"aggregate": view["aggregate"],
		"header": "single" if view.get("header") == "single" else "multi",
		"fields": chosen[:MAX_FIELDS],
	}


def _stored():
	rows = []
	for row in frappe.get_all(STORE, filters={"kind": KIND}, fields=["name", "title", "definition"], order_by="creation asc"):
		try:
			view = json.loads(row.definition or "{}")
		except ValueError:
			continue
		view.update({"name": row.title, "id": row.name})
		rows.append(view)
	return rows


def _starting():
	known = {f["fieldname"] for f in _fields()}
	return [
		dict(view, fields=[f for f in view["fields"] if f in known])
		for view in STARTING_VIEWS
		if view["aggregate"] in known
	]


def _write(view, docname=None):
	definition = json.dumps({k: view[k] for k in ("categorize", "aggregate", "header", "fields")})
	if docname:
		frappe.db.set_value(STORE, docname, {"title": view["name"], "definition": definition})
		return docname
	doc = frappe.get_doc({"doctype": STORE, "title": view["name"], "kind": KIND, "definition": definition})
	doc.insert(ignore_permissions=True)
	return doc.name


@frappe.whitelist()
def views():
	"""The kanban views of the board and what a view may be built from."""
	frappe.has_permission("Opportunity", "read", throw=True)
	fields, categorize, aggregate = _choices()
	return {
		"views": _stored() or _starting(),
		"fields": fields,
		"categorize": categorize,
		"aggregate": aggregate,
		"can_edit": _can_edit(),
	}


def _editors_only():
	if not _can_edit():
		frappe.throw(_("Only a System Manager or Sales Manager changes the kanban views."), frappe.PermissionError)


@frappe.whitelist(methods=["POST"])
def save_view(view, previous=None):
	"""Add a kanban view, or change the one called `previous`."""
	_editors_only()
	view = _clean(json.loads(view) if isinstance(view, str) else view)
	stored = _stored()
	if not stored:
		# the first change keeps the starting views beside it
		for row in _starting():
			_write(row)
		stored = _stored()
	current = next((row for row in stored if row["name"] == previous), None) if previous else None
	if any(row["name"].lower() == view["name"].lower() and row is not current for row in stored):
		frappe.throw(_("There is already a kanban view called {0}.").format(frappe.bold(view["name"])))
	_write(view, current["id"] if current else None)
	return view["name"]


@frappe.whitelist(methods=["POST"])
def delete_view(name):
	_editors_only()
	stored = _stored()
	if not stored:
		for row in _starting():
			_write(row)
		stored = _stored()
	if len(stored) < 2:
		frappe.throw(_("The last kanban view cannot be deleted."))
	for row in stored:
		if row["name"] == name:
			frappe.delete_doc(STORE, row["id"], ignore_permissions=True, force=True)
			return True
	return False


@frappe.whitelist()
def rows(stages=None, mine=0, fields=None):
	"""The opportunities of the board, with the fields the chosen view puts on a card."""
	from ekka_windows.ekka_windows_core.pipeline import get_pipeline

	if isinstance(stages, str):
		stages = json.loads(stages or "[]")
	if isinstance(fields, str):
		fields = json.loads(fields or "[]")
	filters = [["Opportunity", "sales_stage", "in", stages or [row[0] for row in get_pipeline()]]]
	if cint(mine):
		filters.append(["Opportunity", "opportunity_owner", "=", frappe.session.user])
	meta = frappe.get_meta("Opportunity")
	info = {f["fieldname"]: f for f in _fields()}
	wanted = [
		"name", "title", "sales_stage", "opportunity_amount", "expected_closing", "modified", "opportunity_owner",
		"opportunity_from", "party_name", "customer_name", "custom_account_name",
	] + [f for f in (fields or []) if f in info]
	select = []
	for fieldname in wanted:
		if fieldname not in select and (fieldname in ("name", "modified", "creation") or meta.has_field(fieldname)):
			select.append(fieldname)
	data = frappe.get_list("Opportunity", fields=select, filters=filters, order_by="modified desc", limit_page_length=5000)
	user_fields = [f for f in select if info.get(f, {}).get("options") == "User" and info[f]["fieldtype"] == "Link"]
	text_fields = [f for f in select if info.get(f, {}).get("fieldtype") in _TEXT_TYPES]
	users = {row.get(f) for row in data for f in user_fields if row.get(f)}
	labels = dict(frappe.get_all("User", filters={"name": ["in", list(users)]}, fields=["name", "full_name"], as_list=True)) if users else {}
	for row in data:
		for fieldname in text_fields:
			text = " ".join(strip_html(cstr(row.get(fieldname))).split())
			row[fieldname] = text[:70] + ("..." if len(text) > 70 else "")
		if not row.get("custom_account_name") and row.get("opportunity_from") == "Customer":
			row["custom_account_name"] = row.get("customer_name") or row.get("party_name") or ""
		for fieldname in ("party_name", "customer_name", "opportunity_from"):
			if fieldname not in (fields or []):
				row.pop(fieldname, None)
	return {"rows": data, "labels": labels}
