"""Reports, dashboards and dashboard tiles that users make themselves.

A user picks a module, the fields, a grouping and filters on the Reports or
Analytics screen. The choice is saved as an "Ekka Analytics View" record and
turned into a query here. The same file lists the records behind a figure
(drill down), for these tiles and for the fixed ones in ``analytics.py``.
"""

import json
from datetime import timedelta

import frappe
from frappe import _
from frappe.utils import cint, cstr, flt, now_datetime

from ekka_windows.ekka_windows_core import analytics as core

VIEW = "Ekka Analytics View"
PAGE_SIZE = 100
MAX_REPORT_ROWS = 20000
MAX_GROUPS = 40

# label on screen, record type, condition that always applies
BUILDER_MODULES = [
	("Leads", "Lead", "t.custom_converted = 0"),
	("Contacts", "Contact", None),
	("Customers", "Customer", None),
	("Opportunities", "Opportunity", None),
	("Glass Orders", "Glass Order", None),
	("Meetings", "Event", None),
	("Calls", "Sales Call", None),
	("Fabricators", "Fabricator", None),
	("Fabricator Leads", "Fabricator Lead", None),
]
FIELD_TYPES = {
	"Data": "text", "Select": "text", "Link": "text", "Small Text": "text", "Phone": "text",
	"Autocomplete": "text", "Read Only": "text", "Dynamic Link": "text",
	"Currency": "currency", "Float": "number", "Int": "number", "Percent": "number",
	"Date": "date", "Datetime": "datetime", "Check": "check",
}
PERIODS = [
	("today", "Today"), ("yesterday", "Yesterday"), ("this_week", "This Week"), ("last_week", "Last Week"),
	("this_month", "This Month"), ("last_month", "Last Month"), ("this_year", "This Year"),
	("last_year", "Last Year"), ("last_7", "Last 7 Days"), ("last_30", "Last 30 Days"), ("last_90", "Last 90 Days"),
]
OPERATORS = {
	"eq": "is", "ne": "is not", "contains": "contains", "not_contains": "does not contain",
	"empty": "is empty", "not_empty": "is not empty", "gt": ">", "lt": "<", "ge": ">=", "le": "<=",
	"period": "in", "in": "is any of",
}
CHART_TYPES = ["column", "bar", "pie", "donut", "funnel"]
# the column that names a record, where the form's own title is not the one people know
TITLE_FIELDS = {"Lead": "lead_name"}
# built-in fields that are not used: the lead status and the stage carry this meaning
HIDDEN_FIELDS = {"Lead": ("status",), "Opportunity": ("status",)}


def _title(doctype):
	"""(column, label) of the field that names a record."""
	meta = frappe.get_meta(doctype)
	columns = frappe.db.get_table_columns(doctype)
	name = TITLE_FIELDS.get(doctype) or meta.get_title_field()
	if name not in columns:
		return "name", "Name"
	field = meta.get_field(name)
	return name, (field.label if field and field.label else "Name")


# ---------------------------------------------------------------- modules and fields


def _module(label):
	for name, doctype, base in BUILDER_MODULES:
		if name == label:
			if not frappe.db.exists("DocType", doctype):
				break
			return {"label": name, "doctype": doctype, "table": "tab" + doctype, "base": base}
	frappe.throw(_("Module {0} is not available.").format(label))


def _fields(doctype):
	"""Every field a user may pick, in form order: name -> label, type, sql."""
	meta = frappe.get_meta(doctype)
	columns = set(frappe.db.get_table_columns(doctype))
	fields = {}

	title, title_label = _title(doctype)
	fields["__title"] = {"label": title_label, "type": "text", "sql": "t.`{0}`".format(title), "link": True}

	for df in meta.fields:
		kind = FIELD_TYPES.get(df.fieldtype)
		if not kind or df.hidden or not df.label or df.fieldname not in columns or df.fieldname == title:
			continue
		if df.fieldname in HIDDEN_FIELDS.get(doctype, ()):
			continue
		sql = "t.`{0}`".format(df.fieldname)
		if df.fieldtype == "Link" and df.options == "User":
			if df.fieldname in ("lead_owner", "opportunity_owner") and "custom_zoho_owner" in columns:
				sql = core._owner(df.fieldname, "custom_zoho_owner")
			else:
				sql = "COALESCE((SELECT u.full_name FROM `tabUser` u WHERE u.name = t.`{0}`), t.`{0}`)".format(df.fieldname)
		entry = {"label": df.label, "type": kind, "sql": sql}
		if df.fieldtype == "Select" and df.options:
			entry["options"] = [o for o in df.options.split("\n") if o]
		if doctype == "Opportunity" and df.fieldname == "sales_stage":
			entry["stage"] = True
		fields[df.fieldname] = entry

	created = "t.creation"
	if "custom_zoho_created_on" in columns:
		created = "COALESCE(TIMESTAMP(t.custom_zoho_created_on), t.creation)"
	fields["__created"] = {"label": "Created Time", "type": "datetime", "sql": created}
	fields["__modified"] = {"label": "Modified Time", "type": "datetime", "sql": "t.modified"}
	return fields


def _field(fields, name):
	if name not in fields:
		frappe.throw(_("Field {0} is not available.").format(name))
	return fields[name]


@frappe.whitelist()
def get_builder_options():
	core._check_access()
	modules = []
	for label, doctype, _base in BUILDER_MODULES:
		if not frappe.db.exists("DocType", doctype):
			continue
		fields = _fields(doctype)
		modules.append({
			"label": label,
			"fields": [
				{"name": name, "label": info["label"], "type": info["type"], "options": info.get("options")}
				for name, info in fields.items()
			],
		})
	return {
		"modules": modules,
		"periods": [{"key": key, "label": label} for key, label in PERIODS],
		"operators": OPERATORS,
		"chart_types": CHART_TYPES,
	}


# ---------------------------------------------------------------- filters


def _period_range(key, now):
	today = now.replace(hour=0, minute=0, second=0, microsecond=0)
	month_start = today.replace(day=1)
	year_start = today.replace(month=1, day=1)
	week_start = today - timedelta(days=(today.weekday() + 1) % 7)
	day = timedelta(days=1)
	ranges = {
		"today": (today, today + day),
		"yesterday": (today - day, today),
		"this_week": (week_start, week_start + 7 * day),
		"last_week": (week_start - 7 * day, week_start),
		"this_month": (month_start, core._shift_months(month_start, 1)),
		"last_month": (core._shift_months(month_start, -1), month_start),
		"this_year": (year_start, year_start.replace(year=year_start.year + 1)),
		"last_year": (year_start.replace(year=year_start.year - 1), year_start),
		"last_7": (today - 6 * day, today + day),
		"last_30": (today - 29 * day, today + day),
		"last_90": (today - 89 * day, today + day),
	}
	if key not in ranges:
		frappe.throw(_("Period {0} is not available.").format(key))
	return ranges[key]


def _condition(fields, rule, params, now):
	info = _field(fields, rule.get("field"))
	sql, kind, op, value = info["sql"], info["type"], rule.get("op"), rule.get("value")
	is_date = kind in ("date", "datetime")
	numeric = kind in ("currency", "number", "check")

	if op in ("empty", "not_empty"):
		if numeric:
			empty = "({0} IS NULL OR {0} = 0)".format(sql)
		elif is_date:
			empty = "({0} IS NULL)".format(sql)
		else:
			empty = "({0} IS NULL OR {0} = '')".format(sql)
		return empty if op == "empty" else "NOT " + empty

	if op == "period":
		if not is_date:
			frappe.throw(_("{0} is not a date.").format(info["label"]))
		start, end = _period_range(value, now)
		params.extend([start, end])
		return "({0} >= %s AND {0} < %s)".format(sql)

	if op == "in":
		values = value if isinstance(value, list) else [v.strip() for v in str(value or "").split(";")]
		values = [v for v in values if v not in (None, "")]
		if not values:
			frappe.throw(_("Enter a value for {0}.").format(info["label"]))
		params.extend(values)
		return "{0} IN ({1})".format(sql, ", ".join(["%s"] * len(values)))

	if value in (None, ""):
		frappe.throw(_("Enter a value for {0}.").format(info["label"]))
	if numeric:
		value = flt(value)
	if is_date:
		sql = "DATE({0})".format(sql)
		value = str(value)[:10]

	if op in ("contains", "not_contains"):
		params.append("%" + str(value) + "%")
		if op == "contains":
			return "{0} LIKE %s".format(sql)
		return "({0} IS NULL OR {0} NOT LIKE %s)".format(sql)

	symbols = {"eq": "=", "ne": "!=", "gt": ">", "lt": "<", "ge": ">=", "le": "<="}
	if op not in symbols:
		frappe.throw(_("Comparison {0} is not available.").format(op))
	params.append(value)
	if op == "ne":
		return "({0} IS NULL OR {0} != %s)".format(sql)
	return "{0} {1} %s".format(sql, symbols[op])


def _where(module, fields, filters, now):
	params = []
	parts = []
	if module["base"]:
		parts.append(module["base"])
	for rule in filters or []:
		parts.append(_condition(fields, rule, params, now))
	return parts, params


def _describe(fields, filters):
	periods = dict(PERIODS)
	out = []
	for rule in filters or []:
		info = fields.get(rule.get("field"))
		if not info:
			continue
		value = rule.get("value")
		if rule.get("op") == "period":
			value = periods.get(value, value)
		if rule.get("op") in ("empty", "not_empty"):
			value = ""
		if isinstance(value, list):
			value = "; ".join(str(v) for v in value)
		out.append([info["label"], OPERATORS.get(rule.get("op"), rule.get("op")), value])
	return out


# ---------------------------------------------------------------- record lists


def _clean(value, kind):
	if value is None:
		return None
	if kind in ("currency", "number"):
		return flt(value)
	if kind == "datetime":
		return str(value)[:16]
	if kind == "date":
		return str(value)[:10]
	if kind == "check":
		return "Yes" if cint(value) else "No"
	return value


def _record_list(doctype, title_sql, created_sql, wheres, params, extra, start, size=PAGE_SIZE):
	"""extra: [(label, sql, type)]. Returns one page of the records that match."""
	condition = (" WHERE " + " AND ".join(wheres)) if wheres else ""
	table = "`tab{0}` t".format(doctype)
	size = min(max(cint(size), 1), 5000)
	total = frappe.db.sql("SELECT COUNT(*) FROM " + table + condition, tuple(params))[0][0]
	selects = ["t.name", title_sql] + [sql for _label, sql, _kind in extra]
	start = max(cint(start), 0)
	data = frappe.db.sql(
		"SELECT {0} FROM {1}{2} ORDER BY {3} DESC, t.name LIMIT {4} OFFSET {5}".format(
			", ".join(selects), table, condition, created_sql, size, start
		),
		tuple(params),
	)
	title_label = _title(doctype)[1]
	rows = []
	for row in data:
		values = [row[1] if row[1] not in (None, "") else row[0]]
		for index, (_label, _sql, kind) in enumerate(extra):
			values.append(_clean(row[2 + index], kind))
		rows.append({"name": row[0], "values": values})
	return {
		"doctype": doctype,
		"total": total,
		"start": start,
		"page_size": size,
		"columns": [{"label": title_label, "type": "text", "link": True}]
		+ [{"label": label, "type": kind} for label, _sql, kind in extra],
		"rows": rows,
	}


# ---------------------------------------------------------------- saved views


def _views(kind):
	out = []
	for row in frappe.get_all(VIEW, filters={"kind": kind}, fields=["name", "title", "definition"], order_by="creation asc"):
		try:
			definition = json.loads(row.definition or "{}")
		except ValueError:
			definition = {}
		out.append({"id": row.name, "title": row.title, "definition": definition})
	return out


def _view(kind, title):
	for view in _views(kind):
		if view["title"] == title:
			return view
	return None


def _store(kind, title, definition, view_id=None):
	if view_id:
		doc = frappe.get_doc(VIEW, view_id)
		if doc.kind != kind:
			frappe.throw(_("Not found."))
	else:
		doc = frappe.new_doc(VIEW)
		doc.kind = kind
	doc.title = title
	doc.definition = json.dumps(definition)
	doc.flags.ignore_permissions = True
	doc.save()
	return doc.name


def _fixed_report_names():
	return [report["name"] for report in core._spec()["reports"]]


def _fixed_dashboard_names():
	return [dashboard["name"] for dashboard in core._spec()["dashboards"]]


def _text(value, limit=140):
	return (str(value or "")).strip()[:limit]


# ---------------------------------------------------------------- reports


def _clean_filters(fields, filters):
	out = []
	for rule in filters or []:
		if not rule or not rule.get("field"):
			continue
		_field(fields, rule["field"])
		if rule.get("op") not in OPERATORS:
			frappe.throw(_("Comparison {0} is not available.").format(rule.get("op")))
		out.append({"field": rule["field"], "op": rule["op"], "value": rule.get("value")})
	return out


@frappe.whitelist()
def save_report(definition, view_id=None):
	core._check_access()
	data = json.loads(definition) if isinstance(definition, str) else definition
	title = _text(data.get("name"))
	if not title:
		frappe.throw(_("Enter a report name."))
	module = _module(data.get("module"))
	fields = _fields(module["doctype"])
	columns = [c for c in (data.get("columns") or []) if c in fields]
	if not columns:
		frappe.throw(_("Choose at least one column."))
	existing = _view("Report", title)
	# a standard report keeps its name when it is changed: the changed one takes its place
	standard = title in _fixed_report_names() and not (cint(data.get("standard")) or (existing and existing["id"] == view_id))
	if standard or (existing and existing["id"] != view_id):
		frappe.throw(_("A report named {0} already exists.").format(title))
	group = data.get("group") if data.get("group") in fields else None
	clean = {
		"name": title,
		"description": _text(data.get("description"), 500),
		"folder": _text(data.get("folder")) or (module["label"] + " Reports"),
		"module": module["label"],
		"columns": columns,
		"group": group,
		"totals": [c for c in (data.get("totals") or []) if c in columns and fields[c]["type"] in ("currency", "number")],
		"filters": _clean_filters(fields, data.get("filters")),
		"sort": data.get("sort") if data.get("sort") in fields else None,
		"sort_desc": 1 if cint(data.get("sort_desc")) else 0,
	}
	_run_custom_report(clean, limit=1)  # fails here, before saving, if something is wrong
	return {"id": _store("Report", title, clean, view_id), "name": title}


@frappe.whitelist()
def delete_view(view_id):
	core._check_access()
	frappe.delete_doc(VIEW, view_id, ignore_permissions=True)
	return True


def custom_reports():
	fixed = _fixed_report_names()
	return [
		{
			"name": view["title"],
			"description": view["definition"].get("description") or None,
			"folder": view["definition"].get("folder") or "",
			"type": "summary" if view["definition"].get("group") else "tabular",
			"custom": True,
			"standard": view["title"] in fixed,
			"id": view["id"],
		}
		for view in _views("Report")
	]


# a standard report in the terms of the report builder, so it can be changed like any other
FIXED_MODULES = {"Deals": "Opportunities", "Fabricators": "Fabricator Leads"}
FIXED_FIELDS = {
	"Deal_Name": "__title", "Name": "__title", "Owner": "opportunity_owner", "Created_Time": "__created",
	"Modified_Time": "__modified", "Account_Name": "custom_account_name", "Account_Name.Account_Name": "custom_account_name",
	"Lead_Name": "lead",
}


def fixed_definition(report):
	module_label = FIXED_MODULES.get(report.get("module"))
	if not module_label:
		return None
	try:
		module = _module(module_label)
	except Exception:
		return None
	fields = _fields(module["doctype"])
	source = core.REPORT_MODULES[report["module"]]["fields"]

	def field(name):
		mapped = FIXED_FIELDS.get(name)
		if not mapped:
			sql = (source.get(name) or {}).get("sql") or ""
			mapped = sql[2:] if sql.startswith("t.") else None
		return mapped if mapped in fields else None

	columns = [c for c in (field(name) for name in report.get("cols") or []) if c]
	filters = []
	if report.get("stages") and "sales_stage" in fields:
		filters.append({"field": "sales_stage", "op": "in", "value": list(report["stages"])})
	if report.get("filter"):
		name, comparator, value = report["filter"]
		mapped = field(name)
		if mapped:
			if value == "${EMPTY}":
				filters.append({"field": mapped, "op": "empty" if comparator == "equal" else "not_empty", "value": None})
			else:
				filters.append({"field": mapped, "op": "eq" if comparator == "equal" else "ne", "value": value})
	group = field((report.get("group") or [None])[0]) if report.get("group") else None
	totals = [c for c in (field(name) for function, name in report.get("aggr") or [] if function == "sum") if c in columns]
	sort = report.get("sort") or None
	return {
		"name": report["name"],
		"description": report.get("desc") or "",
		"folder": core.REPORT_FOLDERS.get(report["module"], ""),
		"module": module_label,
		"columns": columns,
		"group": group,
		"totals": totals,
		"filters": filters,
		"sort": field(sort[0]) if sort else None,
		"sort_desc": 1 if sort and sort[1] == "desc" else 0,
		"standard": 1,
	}


def _run_custom_report(definition, limit=MAX_REPORT_ROWS):
	now = now_datetime()
	module = _module(definition["module"])
	fields = _fields(module["doctype"])
	wheres, params = _where(module, fields, definition.get("filters"), now)
	group = definition.get("group")

	columns = []
	selects = ["t.name"]
	for name in definition["columns"]:
		info = _field(fields, name)
		selects.append(info["sql"])
		columns.append({"label": info["label"], "type": info["type"], "link": bool(info.get("link"))})
	if group:
		selects.append(_field(fields, group)["sql"])

	order = []
	order_params = []
	if group:
		if fields[group].get("stage"):
			order_params = core.stage_names()
			order.append("FIELD({0}, {1})".format(fields[group]["sql"], ", ".join(["%s"] * len(order_params))))
			# stages outside the pipeline come first, each kept together
			order.append(fields[group]["sql"])
		else:
			order.append("{0} IS NULL, {0}".format(fields[group]["sql"]))
	if definition.get("sort"):
		order.append("{0} {1}".format(fields[definition["sort"]]["sql"], "DESC" if definition.get("sort_desc") else "ASC"))
	order.append(fields["__created"]["sql"] + " DESC")

	statement = "SELECT {0} FROM `{1}` t".format(", ".join(selects), module["table"])
	if wheres:
		statement += " WHERE " + " AND ".join(wheres)
	statement += " ORDER BY " + ", ".join(order) + " LIMIT {0}".format(cint(limit))
	data = frappe.db.sql(statement, tuple(params + order_params))

	rows = []
	for row in data:
		values = [_clean(row[1 + index], column["type"]) for index, column in enumerate(columns)]
		if columns[0]["link"] and values[0] in (None, ""):
			values[0] = row[0]
		entry = {"name": row[0], "values": values}
		if group:
			entry["group"] = _clean(row[-1], fields[group]["type"])
			if entry["group"] in (None, ""):
				entry["group"] = core.EMPTY_LABEL
		rows.append(entry)

	return {
		"name": definition["name"],
		"description": definition.get("description") or None,
		"type": "summary" if group else "tabular",
		"folder": definition.get("folder") or "",
		"doctype": module["doctype"],
		"columns": columns,
		"rows": rows,
		"group_label": fields[group]["label"] if group else None,
		"sum_columns": [definition["columns"].index(name) for name in definition.get("totals") or []],
		"refreshed": now.strftime("%Y-%m-%d %H:%M:%S"),
		"filters_text": _describe(fields, definition.get("filters")),
	}


def run_custom_report(name):
	view = _view("Report", name)
	if not view:
		return None
	result = _run_custom_report(view["definition"])
	result.update({"custom": True, "id": view["id"], "definition": view["definition"]})
	if name in _fixed_report_names():
		result["standard"] = True
		result["definition"] = dict(view["definition"], standard=1)
	return result


# ---------------------------------------------------------------- dashboards


@frappe.whitelist()
def save_dashboard(title, view_id=None):
	core._check_access()
	title = _text(title)
	if not title:
		frappe.throw(_("Enter a dashboard name."))
	existing = _view("Dashboard", title)
	if title in _fixed_dashboard_names() or (existing and existing["id"] != view_id):
		frappe.throw(_("A dashboard named {0} already exists.").format(title))
	definition = {"components": []}
	if view_id:
		definition = json.loads(frappe.db.get_value(VIEW, view_id, "definition") or "{}")
	return {"id": _store("Dashboard", title, definition, view_id), "name": title}


def custom_dashboards():
	fixed = _fixed_dashboard_names()
	return [
		{"name": view["title"], "components": len(view["definition"].get("components") or []), "custom": True, "id": view["id"]}
		for view in _views("Dashboard")
		if view["title"] not in fixed and view["title"] != ORDER_VIEW
	]


# ---------------------------------------------------------------- managing dashboards

ORDER_VIEW = "__dashboard_order"
OWNER_FIELDS = {
	"Lead": "lead_owner", "Opportunity": "opportunity_owner", "Customer": "account_manager",
	"Glass Order": "record_owner", "Sales Call": "call_owner", "Fabricator Lead": "record_owner",
}


def _dashboard(name):
	"""(view or None, definition, settings) of a dashboard, fixed or made by a user."""
	view = _view("Dashboard", name)
	if not view and name not in _fixed_dashboard_names():
		frappe.throw(_("Dashboard {0} was not found.").format(name))
	definition = dict((view or {}).get("definition") or {})
	definition.setdefault("components", [])
	settings = dict(definition.get("settings") or {})
	return view, definition, settings


def _put(name, view, definition, settings):
	definition["settings"] = settings
	return _store("Dashboard", name, definition, view["id"] if view else None)


def dashboard_list():
	"""Every dashboard in the order the team keeps them, with its shown name and favourite mark."""
	fixed = core._spec()["dashboards"]
	views = {view["title"]: view for view in _views("Dashboard")}
	order = ((views.get(ORDER_VIEW) or {}).get("definition") or {}).get("order") or []
	rows = []
	for dashboard in fixed:
		settings = ((views.get(dashboard["name"]) or {}).get("definition") or {}).get("settings") or {}
		rows.append({
			"name": dashboard["name"], "label": settings.get("label") or dashboard["name"],
			"favourite": bool(settings.get("favourite")), "deleted": bool(settings.get("deleted")),
		})
	for row in custom_dashboards():
		settings = (views[row["name"]]["definition"] or {}).get("settings") or {}
		rows.append({
			"name": row["name"], "label": row["name"], "custom": True, "id": row["id"],
			"favourite": bool(settings.get("favourite")), "deleted": False,
		})
	rank = {name: index for index, name in enumerate(order)}
	rows.sort(key=lambda row: rank.get(row["name"], len(rank)))
	return rows


@frappe.whitelist()
def owner_options():
	"""The people a dashboard can be filtered to."""
	core._check_access()
	names = set(frappe.get_all(
		"User", filters={"enabled": 1, "user_type": "System User", "name": ["not in", ["Administrator", "Guest"]]}, pluck="full_name"
	))
	for doctype in ("Lead", "Opportunity"):
		if frappe.get_meta(doctype).has_field("custom_zoho_owner"):
			names.update(frappe.get_all(doctype, fields=["custom_zoho_owner"], distinct=True, pluck="custom_zoho_owner"))
	return sorted(name for name in names if name)


def _pack(entries):
	"""Tiles in reading order, twelve columns wide."""
	x = y = row_height = 0
	for entry in entries:
		grid = entry.get("grid") or {}
		small = entry.get("type") == "kpi"
		width = min(cint(grid.get("width")) or (3 if small else 4), 12)
		height = cint(grid.get("height")) or (1 if small else 4)
		if x + width > 12:
			x, y, row_height = 0, y + row_height, 0
		entry["grid"] = {"x": x, "y": y, "width": width, "height": height}
		x += width
		row_height = max(row_height, height)


def assemble(name, now, owner=None):
	"""The tiles of a dashboard after what the team hid, renamed, copied, moved in and reordered."""
	spec = {dashboard["name"]: dashboard for dashboard in core._spec()["dashboards"]}
	view = _view("Dashboard", name)
	fixed = spec.get(name)
	if not fixed and not view:
		return None
	settings = ((view or {}).get("definition") or {}).get("settings") or {}
	owner = _text(owner) or None
	frappe.local.ekka_analytics_owner = owner
	try:
		entries = []
		hidden = set(settings.get("hidden") or [])
		if fixed:
			for index, component in enumerate(fixed["components"]):
				key = "f{0}".format(index)
				if key in hidden:
					continue
				result = core._component_result(component, now)
				result.update({"index": index, "source": name, "key": key})
				entries.append(result)
		for ref in settings.get("refs") or []:
			source = spec.get(ref.get("dashboard"))
			index = cint(ref.get("index"))
			if not source or index >= len(source["components"]):
				continue
			result = core._component_result(source["components"][index], now)
			result.update({"index": index, "source": ref["dashboard"], "key": ref["id"], "ref": True})
			if ref.get("title"):
				result["name"] = ref["title"]
			entries.append(result)
		for result in custom_components(name, now, fixed["components"] if fixed else None) or []:
			result["key"] = result["id"]
			entries.append(result)
	finally:
		frappe.local.ekka_analytics_owner = None

	titles = settings.get("titles") or {}
	favourites = set(settings.get("favourites") or [])
	on_home = _home()
	for entry in entries:
		if titles.get(entry["key"]):
			entry["name"] = titles[entry["key"]]
		entry["favourite"] = entry["key"] in favourites
		entry["home"] = [name, entry["key"]] in on_home
	order = settings.get("order") or []
	if order:
		rank = {key: index for index, key in enumerate(order)}
		entries.sort(key=lambda entry: rank.get(entry["key"], len(rank)))
	if order or hidden or settings.get("refs"):
		_pack(entries)
	out = {
		"name": name, "label": settings.get("label") or name, "components": entries, "owner": owner,
		"favourite": bool(settings.get("favourite")), "description": settings.get("description") or "",
	}
	if not fixed:
		out.update({"custom": True, "id": view["id"]})
	return out


def _component_kind(name, definition, settings, key):
	if any(c.get("id") == key for c in definition["components"]):
		return "custom"
	if any(r.get("id") == key for r in settings.get("refs") or []):
		return "ref"
	if key.startswith("f") and key[1:].isdigit() and name in _fixed_dashboard_names():
		return "fixed"
	frappe.throw(_("Not found."))


def _ref_of(name, settings, key, kind):
	if kind == "fixed":
		return {"dashboard": name, "index": cint(key[1:])}
	ref = [r for r in settings.get("refs") or [] if r.get("id") == key][0]
	return {"dashboard": ref["dashboard"], "index": ref["index"]}


def _shown_title(name, settings, key, kind, definition):
	titles = settings.get("titles") or {}
	if titles.get(key):
		return titles[key]
	if kind == "custom":
		return [c for c in definition["components"] if c.get("id") == key][0].get("name")
	ref = _ref_of(name, settings, key, kind)
	if kind == "ref":
		stored = [r for r in settings.get("refs") or [] if r.get("id") == key][0].get("title")
		if stored:
			return stored
	for dashboard in core._spec()["dashboards"]:
		if dashboard["name"] == ref["dashboard"]:
			return dashboard["components"][cint(ref["index"])]["name"]
	return ""


def _drop(name, definition, settings, key, kind):
	if kind == "custom":
		definition["components"] = [c for c in definition["components"] if c.get("id") != key]
	elif kind == "ref":
		settings["refs"] = [r for r in settings.get("refs") or [] if r.get("id") != key]
	else:
		settings["hidden"] = sorted(set(settings.get("hidden") or []) | {key})
	settings["order"] = [k for k in settings.get("order") or [] if k != key]


@frappe.whitelist(methods=["POST"])
def dashboard_action(dashboard, action, value=None):
	"""What the menus of a dashboard and of its tiles do."""
	core._check_access()
	if isinstance(value, str) and value[:1] in ("{", "["):
		value = json.loads(value)

	if action == "order_dashboards":
		view = _view("Dashboard", ORDER_VIEW)
		names = [_text(name) for name in (value or [])]
		_store("Dashboard", ORDER_VIEW, {"order": names}, view["id"] if view else None)
		return True

	view, definition, settings = _dashboard(dashboard)
	fixed = dashboard in _fixed_dashboard_names()

	if action in ("clone_component", "delete_component", "move_component", "rename_component", "favourite_component"):
		data = value if isinstance(value, dict) else {"key": value}
		key = str(data.get("key") or "")
		kind = _component_kind(dashboard, definition, settings, key)
		title = _shown_title(dashboard, settings, key, kind, definition)
		if action == "rename_component":
			new_title = _text(data.get("title"))
			if not new_title:
				frappe.throw(_("Enter a component name."))
			if kind == "custom":
				for component in definition["components"]:
					if component.get("id") == key:
						component["name"] = new_title
			else:
				settings["titles"] = dict(settings.get("titles") or {}, **{key: new_title})
		elif action == "favourite_component":
			marked = set(settings.get("favourites") or [])
			marked.symmetric_difference_update({key})
			settings["favourites"] = sorted(marked)
		elif action == "delete_component":
			_drop(dashboard, definition, settings, key, kind)
		elif action == "clone_component":
			copy_title = _text(title + " (Copy)")
			if kind == "custom":
				source = [c for c in definition["components"] if c.get("id") == key][0]
				definition["components"].append(dict(source, id=frappe.generate_hash(length=10), name=copy_title))
			else:
				ref = _ref_of(dashboard, settings, key, kind)
				settings["refs"] = (settings.get("refs") or []) + [dict(ref, id=frappe.generate_hash(length=10), title=copy_title)]
		elif action == "move_component":
			target = _text(data.get("to"))
			if not target or target == dashboard:
				frappe.throw(_("Choose another dashboard."))
			target_view, target_definition, target_settings = _dashboard(target)
			if kind == "custom":
				source = [c for c in definition["components"] if c.get("id") == key][0]
				target_definition["components"].append(source)
			else:
				ref = _ref_of(dashboard, settings, key, kind)
				target_settings["refs"] = (target_settings.get("refs") or []) + [
					dict(ref, id=frappe.generate_hash(length=10), title=title)
				]
			_put(target, target_view, target_definition, target_settings)
			_drop(dashboard, definition, settings, key, kind)
		_put(dashboard, view, definition, settings)
		return True

	if action == "reorder":
		settings["order"] = [str(key) for key in (value or [])]
	elif action == "details":
		data = value or {}
		label = _text(data.get("label"))
		if not label:
			frappe.throw(_("Enter a dashboard name."))
		settings["description"] = _text(data.get("description"), 300)
		if fixed:
			settings["label"] = label
		elif label != dashboard:
			if label in _fixed_dashboard_names() or _view("Dashboard", label):
				frappe.throw(_("A dashboard named {0} already exists.").format(label))
			_store("Dashboard", label, dict(definition, settings=settings), view["id"])
			return {"name": label}
	elif action == "favourite":
		settings["favourite"] = not settings.get("favourite")
	elif action == "delete":
		if not fixed:
			frappe.delete_doc(VIEW, view["id"], ignore_permissions=True)
			return True
		settings["deleted"] = True
	elif action == "restore":
		settings["deleted"] = False
	elif action == "clone":
		title = _text(value)
		if not title:
			frappe.throw(_("Enter a dashboard name."))
		if title in _fixed_dashboard_names() or _view("Dashboard", title):
			frappe.throw(_("A dashboard named {0} already exists.").format(title))
		refs = []
		if fixed:
			hidden = set(settings.get("hidden") or [])
			spec = [d for d in core._spec()["dashboards"] if d["name"] == dashboard][0]
			for index in range(len(spec["components"])):
				key = "f{0}".format(index)
				if key not in hidden:
					refs.append({
						"id": frappe.generate_hash(length=10), "dashboard": dashboard, "index": index,
						"title": (settings.get("titles") or {}).get(key),
					})
		for ref in settings.get("refs") or []:
			refs.append(dict(ref, id=frappe.generate_hash(length=10)))
		components = [dict(c, id=frappe.generate_hash(length=10)) for c in definition["components"]]
		_store("Dashboard", title, {"components": components, "settings": {"refs": refs}})
		return {"name": title}
	else:
		frappe.throw(_("Not found."))
	_put(dashboard, view, definition, settings)
	return True


def _clean_component(data):
	title = _text(data.get("name"))
	if not title:
		frappe.throw(_("Enter a component name."))
	kind = data.get("kind") if data.get("kind") in ("chart", "kpi", "target") else "chart"
	module = _module(data.get("module"))
	fields = _fields(module["doctype"])
	function = "sum" if data.get("fn") == "sum" else "count"
	measure = None
	if function == "sum":
		measure = data.get("field")
		if _field(fields, measure)["type"] not in ("currency", "number"):
			frappe.throw(_("{0} cannot be added up.").format(fields[measure]["label"]))
	group = data.get("group") if kind == "chart" else None
	if kind == "chart":
		_field(fields, group)
	component = {
		"id": data.get("id") or frappe.generate_hash(length=10),
		"name": title,
		"kind": kind,
		"module": module["label"],
		"fn": function,
		"field": measure,
		"group": group,
		"viz": data.get("viz") if data.get("viz") in CHART_TYPES else "column",
		"target": flt(data.get("target")) if kind == "target" else None,
		"filters": _clean_filters(fields, data.get("filters")),
	}
	_run_custom_component(component, now_datetime())
	return component


@frappe.whitelist()
def save_component(dashboard, definition):
	"""Add a tile to a dashboard, or change one that a user added earlier."""
	core._check_access()
	data = json.loads(definition) if isinstance(definition, str) else definition
	component = _clean_component(data)
	view = _view("Dashboard", dashboard)
	if not view:
		if dashboard not in _fixed_dashboard_names():
			frappe.throw(_("Dashboard {0} was not found.").format(dashboard))
		view = {"id": None, "definition": {"components": []}}
	components = view["definition"].get("components") or []
	for index, old in enumerate(components):
		if old.get("id") == component["id"]:
			components[index] = component
			break
	else:
		components.append(component)
	_store("Dashboard", dashboard, dict(view["definition"], components=components), view["id"])
	return component["id"]


@frappe.whitelist()
def remove_component(dashboard, component_id):
	core._check_access()
	view = _view("Dashboard", dashboard)
	if not view:
		frappe.throw(_("Dashboard {0} was not found.").format(dashboard))
	components = [c for c in view["definition"].get("components") or [] if c.get("id") != component_id]
	_store("Dashboard", dashboard, dict(view["definition"], components=components), view["id"])
	return True


def _dimension(fields, group):
	info = _field(fields, group)
	if info["type"] in ("date", "datetime"):
		return "month", "CONCAT(YEAR({0}), '-', LPAD(MONTH({0}), 2, '0'))".format(info["sql"])
	if info.get("stage"):
		return "stage", info["sql"]
	return "text", info["sql"]


def _run_custom_component(component, now):
	module = _module(component["module"])
	fields = _fields(module["doctype"])
	wheres, params = _where(module, fields, component.get("filters"), now)
	owner = core.owner_literal()
	owner_field = fields.get(OWNER_FIELDS.get(module["doctype"]) or "")
	if owner and owner_field:
		wheres.append("{0} = {1}".format(owner_field["sql"], owner))
	if component["fn"] == "sum":
		info = _field(fields, component["field"])
		measure_sql = "SUM({0})".format(info["sql"])
		measure = {"label": "Sum of " + info["label"], "currency": info["type"] == "currency"}
	else:
		measure_sql = "COUNT(*)"
		measure = {"label": "Record Count", "currency": False}
	condition = (" WHERE " + " AND ".join(wheres)) if wheres else ""

	result = {
		"name": component["name"],
		"id": component["id"],
		"custom": True,
		"definition": component,
		"type": {"chart": "chart", "kpi": "kpi", "target": "target_meter"}[component["kind"]],
		"viz": component.get("viz") if component["kind"] == "chart" else ("dial" if component["kind"] == "target" else None),
		"target": component.get("target"),
		"measures": [measure],
		"groups": [],
		"dimensions": [],
	}

	if component["kind"] != "chart":
		value = frappe.db.sql("SELECT {0} FROM `{1}` t{2}".format(measure_sql, module["table"], condition), tuple(params))[0][0]
		result["total"] = [flt(value or 0)]
		return result

	kind, dimension_sql = _dimension(fields, component["group"])
	data = frappe.db.sql(
		"SELECT {0}, {1} FROM `{2}` t{3} GROUP BY 1".format(dimension_sql, measure_sql, module["table"], condition),
		tuple(params),
	)
	merged = {}
	for key, value in data:
		key = None if key in (None, "") else key
		merged[key] = merged.get(key, 0) + flt(value or 0)
	groups = []
	for key, value in merged.items():
		if kind == "month":
			label = core._month_label(key) if key else core.EMPTY_LABEL
		elif fields[component["group"]]["type"] == "check":
			label = "Yes" if cint(key) else "No"
		else:
			label = str(key) if key is not None else core.EMPTY_LABEL
		group = {"key": key, "label": label, "values": [value]}
		if kind == "stage":
			group["colour"] = core.stage_colours().get(key)
		groups.append(group)
	if kind == "month":
		groups.sort(key=lambda g: g["key"] or "")
		groups = groups[-MAX_GROUPS:]
	elif kind == "stage":
		order_of = core.stage_order()
		groups.sort(key=lambda g: (order_of.get(g["key"], 999), g["label"]))
	else:
		groups.sort(key=lambda g: -(g["values"][0] or 0))
		groups = groups[:MAX_GROUPS]
	result.update({"total": [sum(merged.values())], "groups": groups, "dimensions": [kind]})
	return result


def custom_components(dashboard, now, fixed_components=None):
	"""The tiles users added to a dashboard, placed below the fixed ones."""
	view = _view("Dashboard", dashboard)
	if not view:
		return None if fixed_components is None else []
	y = 0
	for component in fixed_components or []:
		grid = component.get("grid") or {}
		y = max(y, cint(grid.get("y")) + cint(grid.get("height")))
	x = 0
	row_height = 0
	out = []
	for component in view["definition"].get("components") or []:
		try:
			result = _run_custom_component(component, now)
		except Exception as error:
			result = {
				"name": component.get("name"), "id": component.get("id"), "custom": True, "definition": component,
				"type": "kpi", "viz": None, "total": [None], "groups": [], "measures": [], "dimensions": [],
				"empty_reason": str(error),
			}
		width, height = (3, 1) if component.get("kind") == "kpi" else (4, 4)
		if x + width > 12:
			x, y, row_height = 0, y + row_height, 0
		result["grid"] = {"x": x, "y": y, "width": width, "height": height}
		x += width
		row_height = max(row_height, height)
		out.append(result)
	return out


# ---------------------------------------------------------------- drill down


def _drill_custom(dashboard, component_id, path, start, size, now):
	view = _view("Dashboard", dashboard)
	component = None
	for candidate in (view or {"definition": {}})["definition"].get("components") or []:
		if candidate.get("id") == component_id:
			component = candidate
	if not component:
		frappe.throw(_("Not found."))
	module = _module(component["module"])
	fields = _fields(module["doctype"])
	wheres, params = _where(module, fields, component.get("filters"), now)
	owner = core.owner_literal()
	owner_field = fields.get(OWNER_FIELDS.get(module["doctype"]) or "")
	if owner and owner_field:
		wheres.append("{0} = {1}".format(owner_field["sql"], owner))
	criteria = _describe(fields, component.get("filters"))
	extra = []
	if component.get("group"):
		info = fields[component["group"]]
		kind, dimension_sql = _dimension(fields, component["group"])
		extra.append((info["label"], info["sql"], info["type"]))
		if path:
			key = path[0]
			if key in (None, ""):
				wheres.append("({0} IS NULL OR {0} = '')".format(dimension_sql))
				shown = core.EMPTY_LABEL
			else:
				wheres.append("{0} = %s".format(dimension_sql))
				params.append(key)
				shown = core._month_label(key) if kind == "month" else key
			criteria.append([info["label"], "is", shown])
	if component.get("field"):
		info = fields[component["field"]]
		extra.append((info["label"], info["sql"], info["type"]))
	created = fields["__created"]
	if not any(sql == created["sql"] for _label, sql, _kind in extra):
		extra.append((created["label"], created["sql"], "datetime"))
	result = _record_list(module["doctype"], fields["__title"]["sql"], created["sql"], wheres, params, extra, start, size)
	result.update({"title": component["name"], "criteria": criteria})
	return result


def _criteria_text(query, crit, out):
	if not crit:
		return
	if "group" in crit:
		for child in crit["group"]:
			_criteria_text(query, child, out)
		return
	value = crit.get("v")
	if isinstance(value, str) and value.startswith("${"):
		if value.startswith("${CATEGORY."):
			value = value[len("${CATEGORY.") : -1]
		elif value.startswith("${AGEINDAYS}"):
			value = "Last {0} Days".format(cint(value.split("+")[-1]))
		elif value == "${EMPTY}":
			value = "Empty"
		else:
			value = core.BUCKET_LABELS.get(value, value.strip("${}").title())
	elif isinstance(value, list):
		value = ", ".join(str(v) for v in value)
	label = crit["f"].split(".")[-1].replace("__s", "").replace("_", " ")
	out.append([label, {"equal": "is", "not_equal": "is not", "less_equal": "is", "between": "between"}.get(crit["c"], crit["c"]), value])


def _drill_fixed(dashboard, index, sub, path, start, size, now):
	component = None
	for candidate in core._spec()["dashboards"]:
		if candidate["name"] == dashboard:
			component = candidate["components"][cint(index)]
	if component is None:
		frappe.throw(_("Not found."))
	if sub not in (None, ""):
		component = component["sub"][cint(sub)]

	query = core.Query(component.get("module"), now)
	doctype = query.meta["doctype"]
	wheres = []
	owner_condition = core._owner_condition(query.meta)
	if owner_condition:
		wheres.append(owner_condition)
	criteria = []
	extra = []
	path = list(path or [])

	for depth, group in enumerate(component.get("group") or []):
		has_key = depth < len(path)
		key = path[depth] if has_key else None
		name = group["f"]
		if name.startswith("{{bucket"):
			cases = (component.get("buckets") or [[]])[0]
			if has_key:
				case = cases[cint(key)]
				wheres.append(query.condition(case["crit"]))
				_criteria_text(query, case["crit"], criteria)
			else:
				wheres.append("(" + " OR ".join(query.condition(case["crit"]) for case in cases) + ")")
			for case in cases[:1]:
				field_name = (case["crit"] or {}).get("f")
				if field_name and field_name in query.meta["fields"]:
					info = query.field(field_name)
					extra.append((field_name.replace("_", " "), info["sql"], info.get("kind") or "text"))
			continue
		info = query.field(name)
		label = group.get("label") or name.split(".")[-1].replace("_", " ")
		sql = info["sql"]
		month = group.get("gran") == "month"
		if month:
			sql = "CONCAT(YEAR({0}), '-', LPAD(MONTH({0}), 2, '0'))".format(info["sql"])
		extra.append((label, info["sql"], info.get("kind") or "text"))
		if not has_key:
			continue
		if key in (None, ""):
			wheres.append("({0} IS NULL OR {0} = '')".format(sql))
			criteria.append([label, "is", core.EMPTY_LABEL])
		else:
			wheres.append("{0} = {1}".format(sql, query.param(key)))
			criteria.append([label, "is", core._month_label(key) if month else key])

	for crit in (component.get("filters"), component.get("date_filter")):
		condition = query.condition(crit)
		if condition:
			wheres.append(condition)
			_criteria_text(query, crit, criteria)

	joins_converted = any(relation.startswith("Converted_Contact") for relation in component.get("joins") or [])
	if joins_converted:
		wheres.append("t.custom_converted = 1")
	elif query.meta.get("base") and not query.includes_converted:
		wheres.append(query.meta["base"])

	for aggregate in component.get("aggs") or []:
		if aggregate["fn"] == "sum":
			info = query.field(aggregate["f"])
			extra.append((aggregate.get("label") or aggregate["f"].replace("_", " "), info["sql"], info.get("kind") or "text"))

	created = query.field("Created_Time")
	seen = set()
	columns = []
	for label, sql, kind in extra + [("Created Time", created["sql"], "datetime")]:
		if sql in seen or sql == "NULL":
			continue
		seen.add(sql)
		columns.append((label, sql, {"stage": "text", "check": "check"}.get(kind, kind)))

	title_sql = "t.`{0}`".format(_title(doctype)[0])
	result = _record_list(doctype, title_sql, created["sql"], wheres, query.params, columns, start, size)
	result.update({"title": component["name"], "criteria": criteria})
	return result


@frappe.whitelist()
def drill(dashboard, index=None, sub=None, component_id=None, path=None, start=0, size=PAGE_SIZE, owner=None):
	"""The records behind a figure on a dashboard."""
	core._check_access()
	now = now_datetime()
	frappe.local.ekka_analytics_owner = _text(owner) or None
	path = json.loads(path) if isinstance(path, str) and path else (path or [])
	if component_id:
		return _drill_custom(dashboard, component_id, path, start, size, now)
	try:
		return _drill_fixed(dashboard, index, sub, path, start, size, now)
	except core.NotAvailable:
		return {"title": "", "criteria": [], "columns": [], "rows": [], "total": 0, "start": 0, "page_size": PAGE_SIZE}


# ---------------------------------------------------------------- Home: the tiles a user keeps on the first page

HOME_KEY = "ekka_home_tiles"
MAX_HOME_TILES = 12


def _home():
	"""[[dashboard, tile key], ...] the user put on Home, in the order added."""
	try:
		rows = json.loads(frappe.defaults.get_user_default(HOME_KEY) or "[]")
	except ValueError:
		rows = []
	return [[cstr(row[0]), cstr(row[1])] for row in rows if isinstance(row, list) and len(row) == 2]


@frappe.whitelist(methods=["POST"])
def home_toggle(dashboard, key):
	"""Add a tile to the user's Home, or take it off. Returns whether it is on Home now."""
	core._check_access()
	rows = _home()
	row = [cstr(dashboard), cstr(key)]
	if row in rows:
		rows.remove(row)
	else:
		_dashboard(dashboard)
		if len(rows) >= MAX_HOME_TILES:
			frappe.throw(_("Home shows at most {0} components. Remove one first.").format(MAX_HOME_TILES))
		rows.append(row)
	frappe.defaults.set_user_default(HOME_KEY, json.dumps(rows))
	return row in rows


@frappe.whitelist()
def home_tiles():
	"""The tiles of the user's Home with their figures."""
	if not core.ALLOWED_ROLES.intersection(frappe.get_roles()):
		return {"components": []}
	rows = _home()
	now = now_datetime()
	found = {}
	for dashboard in {row[0] for row in rows}:
		try:
			out = assemble(dashboard, now)
		except Exception:
			out = None
		for entry in (out or {}).get("components") or []:
			found[(dashboard, entry["key"])] = entry
	entries = []
	for dashboard, key in rows:
		entry = found.get((dashboard, key))
		if entry:
			entry = dict(entry, dashboard=dashboard)
			entry["grid"] = {k: v for k, v in (entry.get("grid") or {}).items() if k in ("width", "height")}
			entries.append(entry)
	_pack(entries)
	return {"components": entries}
